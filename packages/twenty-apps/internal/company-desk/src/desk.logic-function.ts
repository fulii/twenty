import { defineLogicFunction } from 'twenty-sdk/define';
import {
  kv,
  type LogicFunctionExecutionContext,
  type RoutePayload,
} from 'twenty-sdk/logic-function';
import { accountingSource, accountantExport } from './lib/accountant.ts';
import { fields, text, uuid } from './lib/contracts.ts';
import { change, gql, hash, intake, recordUrl, requireItem } from './lib/crm.ts';
import { sendOrRefresh, shareReference } from './lib/delivery.ts';
import { sourceFor } from './lib/evidence.ts';

export const deskAction = async (
  input: unknown,
  context: Pick<LogicFunctionExecutionContext, 'userWorkspaceId' | 'workspaceMemberId'>,
) => {
  if (!context.userWorkspaceId || !context.workspaceMemberId)
    throw new Error('Sign in to Twenty as a workspace member.');
  const member = uuid(context.workspaceMemberId),
    data = fields(input);
  if (data.action === 'choices') {
    const table = text(data.table, 'record type', 20);
    if (!['projects', 'companies', 'opportunities'].includes(table))
      throw new Error('Unsupported record type.');
    const search = String(data.search ?? '')
      .trim()
      .slice(0, 100);
    const result = await gql<{ rows: { edges: { node: { id: string; name: string } }[] } }>(
      `query($pattern:String!){rows:${table}(first:30,filter:{name:{ilike:$pattern}},orderBy:[{name:AscNullsLast}]){edges{node{id name}}}}`,
      { pattern: `%${search}%` },
    );
    return result.rows.edges.map(({ node }) => node);
  }
  if (data.action === 'intake') {
    const item = await intake(await sourceFor(data), data.targets, member);
    return {
      itemId: item.id,
      itemUrl: recordUrl('roadmapItem', item.id),
      decision: item.decision,
    };
  }
  if (data.action === 'accounting-preview' || data.action === 'accounting-export') {
    const companyId = uuid(data.companyId),
      opportunityId = uuid(data.opportunityId);
    const source = await accountingSource(companyId, opportunityId);
    if (data.action === 'accounting-preview') return source;
    const envelope = accountantExport(
      data,
      member,
      text(process.env.DESK_ACCOUNTANT_COMPANY, 'accounting company key', 128),
      new Date().toISOString(),
      source.companyUrl,
      source.termsUrl,
    );
    for (const [index, record] of envelope.records.entries()) {
      const key = `accountant:${envelope.company}:${record.kind}:${record.id}:${record.version}`;
      const prior = await kv.get<typeof record>(key);
      if (prior) {
        const digest = (r: typeof record) =>
          hash(Object.entries(r.data).sort(([a], [b]) => a.localeCompare(b)));
        if (digest(prior) !== digest(record))
          throw new Error('Approved values have changed. Use the next version.');
        envelope.records[index] = prior;
      } else await kv.set(key, record);
    }
    return envelope;
  }
  const item = await requireItem(data.itemId);
  if (data.action === 'open') return item;
  if (data.action === 'decision') {
    if (item.handoff)
      throw new Error('Already handed off. Change delivery scope at its original ticket.');
    if (!['ACCEPTED', 'REJECTED'].includes(String(data.decision)))
      throw new Error('Choose accept or reject.');
    if (data.confirm !== true) throw new Error('Explicit partner decision required.');
    await change(item, {
      decision: data.decision,
      decisionBy: member,
      decidedAt: new Date().toISOString(),
    });
    return 'Decision saved locally. Nothing was dispatched.';
  }
  if (data.action === 'share' && data.confirm === true) return shareReference(item, true);
  if (data.action === 'dispatch' || data.action === 'retry' || data.action === 'refresh')
    return sendOrRefresh(item, data.action, data, member);
  throw new Error('Unknown company desk action.');
};
const handler = async (event: RoutePayload, context: LogicFunctionExecutionContext) => {
  try {
    return { value: await deskAction(event.body, context) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Company desk action failed.' };
  }
};
export default defineLogicFunction({
  universalIdentifier: '9861f6c2-be23-4ede-8a64-000000000044',
  name: 'company-desk',
  description: 'Explicit partner actions on selected roadmap records and evidence.',
  timeoutSeconds: 120,
  handler,
  httpRouteTriggerSettings: {
    path: '/company-desk/action',
    httpMethod: 'POST',
    isAuthRequired: true,
  },
});
