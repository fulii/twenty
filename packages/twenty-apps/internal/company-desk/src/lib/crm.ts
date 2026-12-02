import { RestApiClient } from 'twenty-client-sdk/rest';
import { createHash } from 'node:crypto';
import { v5 } from 'uuid';
import { type Brief, type Draft, type Fields, type Snapshot, fields, text, uuid } from './contracts.ts';

// The runtime supplies the triggering member token, or the app role for a native sync event.
export async function gql<TResult>(query: string, variables: Fields = {}, metadata = false): Promise<TResult> {
  const result = await new RestApiClient({ runAs: 'user' }).post<{ data?: TResult; errors?: unknown[] }>(metadata ? '/metadata' : '/graphql', { query, variables });
  if (!result.data || result.errors?.length) throw new Error('Twenty refused the record operation. Check record access and the installed schema.');
  return result.data;
}
export const recordUrl = (type: string, id: string) => `${text(process.env.TWENTY_API_URL, 'Twenty URL').replace(/\/+$/, '')}/object/${type}/${uuid(id)}`;
export const link = (url: string, label: string) => ({ primaryLinkUrl: url, primaryLinkLabel: label, secondaryLinks: [] });
export const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const sourceId = (key: string) => v5(key, '9861f6c2-be23-4ede-8a64-000000000001');
export type Item = {
  id: string; updatedAt: string; name: string; outcome: string; nextAction: string; options: string;
  decision: 'DRAFT' | 'ACCEPTED' | 'REJECTED'; priority: string; projectId: string | null;
  companyId: string | null; opportunityId: string | null; correlation: string | null;
  sourceRevision: string | null; handoff: { key: string } | null; delivery: Snapshot | null; deliveryVersion: number; deliveryCheckedAt:string|null; deskRevision: number;
};
export type Frozen = { itemId: string; projectId: string; workspaceId: string; request: Brief };
const COLUMNS = 'id updatedAt name outcome nextAction options priority decision projectId companyId opportunityId correlation sourceRevision handoff delivery deliveryVersion deliveryCheckedAt deskRevision';
export const lookup = async (id: string) => (await gql<{roadmapItem: Item | null}>(`query($id:UUID!){roadmapItem(filter:{id:{eq:$id}}){${COLUMNS}}}`, { id: uuid(id) })).roadmapItem;
export const requireItem = async (id: unknown) => { const row = await lookup(uuid(id)); if (!row) throw new Error('Roadmap item not found.'); return row; };
export const change = async (item: Item, data: Fields, extra: Fields = {}) => {
  const { updateRoadmapItems } = await gql<{updateRoadmapItems: Item[]}>(`mutation($filter:RoadmapItemFilterInput!,$data:RoadmapItemUpdateInput!){updateRoadmapItems(filter:$filter,data:$data){${COLUMNS}}}`, {
    filter: { id: { eq: item.id }, deskRevision: { eq: item.deskRevision }, ...extra }, data: { ...data, deskRevision: item.deskRevision + 1 },
  });
  if (!updateRoadmapItems[0]) throw new Error('This item changed. Reopen it before retrying.');
  return updateRoadmapItems[0];
};
export const targets = async (value: unknown) => {
  const data = fields(value), projectId = uuid(data.projectId), companyId = data.companyId ? uuid(data.companyId) : null, opportunityId = data.opportunityId ? uuid(data.opportunityId) : null;
  if (opportunityId) {
    const { opportunity } = await gql<{opportunity: {projectId: string | null; companyId: string | null} | null}>('query($id:UUID!){opportunity(filter:{id:{eq:$id}}){projectId companyId}}', {id: opportunityId});
    if (!opportunity || (opportunity.projectId && opportunity.projectId !== projectId) || (opportunity.companyId && companyId && opportunity.companyId !== companyId)) throw new Error('The opportunity does not belong to the selected project / partner.');
    return {projectId, companyId: companyId ?? opportunity.companyId, opportunityId};
  }
  return {projectId, companyId, opportunityId};
};
export type Evidence = { key: string; revision: string; url?: string; label?: string; correlation?: string; suggest: () => Promise<Draft> };
type Targets = Awaited<ReturnType<typeof targets>>;
// A replay into another project must fail loudly, never return the original item.
const sameSelection = (item: Item, selected: Targets) => {
  if (item.projectId !== selected.projectId || item.companyId !== selected.companyId || item.opportunityId !== selected.opportunityId) throw new Error('This evidence already belongs to a different selection. Open the existing item.');
  return item;
};
export const intake = async (source: Evidence, selection: unknown, member: string) => {
  const id = sourceId(source.key), existing = await lookup(id);
  if (existing && source.correlation && existing.sourceRevision !== source.revision) throw new Error('Promotion ID already used for a different proposal.');
  const selected = await targets(selection);
  if (existing) sameSelection(existing, selected);
  if (existing?.sourceRevision === source.revision) return existing;
  const suggestion = await source.suggest();
  const evidence = {sourceRevision: source.revision, lastEvidenceBy: member,
    sourceDraft: [suggestion.title, suggestion.outcome, suggestion.options, suggestion.nextAction].filter(Boolean).join('\n\n'),
    ...(source.url ? {evidence: link(source.url, source.label ?? 'Source')} : {})};
  if (existing) return change(existing, evidence);
  try {
    return (await gql<{createRoadmapItem: Item}>(`mutation($data:RoadmapItemCreateInput!){createRoadmapItem(data:$data){${COLUMNS}}}`, {data: {
      id, ...selected, name: suggestion.title, outcome: suggestion.outcome, nextAction: suggestion.nextAction, options: suggestion.options,
      decision: 'DRAFT', sourceMember:member, correlation: source.correlation ?? null, ...evidence,
    }})).createRoadmapItem;
  } catch (error) {
    const winner = await lookup(id);
    if (winner && winner.sourceRevision === source.revision) return sameSelection(winner, selected);
    throw error;
  }
};
