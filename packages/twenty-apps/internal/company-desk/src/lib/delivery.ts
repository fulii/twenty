import { kv } from 'twenty-sdk/logic-function';
import { brief, deliverySnapshot, fields, httpUrl, text, uuid, type Fields, type Snapshot } from './contracts.ts';
import { change, gql, link, recordUrl, type Frozen, type Item } from './crm.ts';
import { splitList } from './evidence.ts';

// Verified service snapshots live in KV; the CRM delivery fields are a member-writable display mirror.
const deliveryKey = (itemId: string) => `delivery:${uuid(itemId)}`;
const verifiedDelivery = async (itemId: string) => {
  const stored = await kv.get<Snapshot>(deliveryKey(itemId));
  return stored ? deliverySnapshot(stored, itemId, uuid(process.env.DESK_CM_WORKSPACE_ID)) : null;
};
const projection = (item: Item, delivery: Snapshot | null) => ({ schema: 'company-reference.v1', itemId: item.id, itemUrl: recordUrl('roadmapItem', item.id),
  correlationId: item.correlation ? uuid(item.correlation) : null, title: text(item.name, 'title', 200), outcome: text(item.outcome, 'outcome'),
  nextAction: text(item.nextAction, 'next action'), origin: 'twenty', updatedAt: item.updatedAt, delivery });
type Reference = ReturnType<typeof projection>;
type Shared = {revision: number; projection: Reference};
export const shareReference = async (item: Item, explicit: boolean): Promise<Reference | undefined> => {
  const {companyReference: shared} = await gql<{companyReference: Shared | null}>('query($id:UUID!){companyReference(filter:{id:{eq:$id}}){revision projection}}', {id:item.id});
  const delivery = await verifiedDelivery(item.id);
  if (!explicit && (!shared || !delivery || (shared.projection.delivery?.version ?? 0) >= delivery.version)) return;
  // Refresh only technical evidence. Later edits to business text need a new explicit share.
  const next = explicit ? projection(item, delivery) : {...shared!.projection, updatedAt:item.updatedAt, delivery};
  if (shared) {
    if ((shared.projection.delivery?.version ?? 0) > (next.delivery?.version ?? 0)) throw new Error('A newer delivery is already shared. Reopen this item.');
    const {updateCompanyReferences} = await gql<{updateCompanyReferences:{id:string}[]}>('mutation($filter:CompanyReferenceFilterInput!,$data:CompanyReferenceUpdateInput!){updateCompanyReferences(filter:$filter,data:$data){id}}', {filter:{id:{eq:item.id},revision:{eq:shared.revision}},data:{name:next.title,projection:next,revision:shared.revision + 1}});
    if (!updateCompanyReferences.length) throw new Error('Shared reference changed. Retry with the current item.');
  } else {
    await gql('mutation($data:CompanyReferenceCreateInput!){createCompanyReference(data:$data){id}}', {data:{id:item.id,name:next.title,projection:next}});
  }
  return next;
};
export const deliveryUpdate = (snapshot: Snapshot) => ({delivery:snapshot, deliveryVersion:snapshot.version,
  ticket:link(snapshot.ticket.url, `Ticket #${snapshot.ticket.number}`), heldQuestion:snapshot.hold?.reason ?? '',
  ...(snapshot.validation && snapshot.ship && snapshot.validation.sha === snapshot.ship.sha && snapshot.validation.environment === snapshot.ship.environment
    ? {validatedShipment:link(snapshot.validation.url, `${snapshot.validation.environment} · ${snapshot.validation.sha}`)} : {}),
});
const config = (item: Item) => {
  const base = httpUrl(process.env.DESK_CM_URL), workspaceId = uuid(process.env.DESK_CM_WORKSPACE_ID), token = text(process.env.DESK_CM_TOKEN, 'delivery token');
  if (!item.projectId || item.projectId !== process.env.DESK_CM_PROJECT_ID) throw new Error('Delivery is not configured for this project.');
  return {workspaceId, token, endpoint:`${base.replace(/\/+$/, '')}/api/roadmap/${workspaceId}/items/${uuid(item.id)}`};
};
export const sendOrRefresh = async (item: Item, action: 'dispatch'|'retry'|'refresh', data: Fields, member: string) => {
  const {workspaceId,token,endpoint} = config(item);
  if (action !== 'refresh' && item.decision !== 'ACCEPTED') throw new Error('Accept the proposal locally before handing off.');
  if (action !== 'refresh' && !splitList(process.env.DESK_APPROVERS).includes(member)) throw new Error('No handoff permission for this member. A draft was not dispatched.');
  if (action === 'dispatch') {
    if (item.decision !== 'ACCEPTED' || item.handoff || data.confirm !== true) throw new Error('Accept the proposal and explicitly confirm the reviewed engineering brief first.');
    const request = brief(fields(data.brief), member, new Date().toISOString());
    const key = crypto.randomUUID();
    // Immutable private receipt; a writable CRM field alone cannot authorize a dispatch or change the brief.
    await kv.set(`handoff:${key}`, {itemId:item.id, projectId:item.projectId, workspaceId, request});
    item = await change(item, {handoff:{key,approvedBy:member,approvedAt:request.approval.approvedAt}}, {decision:{eq:'ACCEPTED'},projectId:{eq:item.projectId}});
  }
  const receipt = item.handoff && await kv.get<Frozen>(`handoff:${uuid(item.handoff.key)}`);
  if (!receipt || receipt.itemId !== item.id || receipt.workspaceId !== workspaceId || receipt.projectId !== item.projectId) throw new Error('No verified engineering approval for this item.');
  const post = action !== 'refresh';
  const response = await fetch(endpoint,{method:post?'POST':'GET', redirect:'error', signal:AbortSignal.timeout(12000), headers:{Authorization:`Bearer ${token}`,...(post?{'Content-Type':'application/json'}:{})}, ...(post?{body:JSON.stringify(receipt.request)}:{})});
  if (response.status === 202) return 'Filing pending. Retry the frozen handoff; no delivery verified.';
  if (response.status === 404 && !post) return 'Not filed. Retry the frozen handoff.';
  if (response.status === 409) throw new Error('Delivery has a conflicting brief. Check the original ticket before taking action.');
  if (!response.ok) throw new Error(`Delivery service returned ${response.status}. The approval is retained for retry.`);
  const snapshot = deliverySnapshot(await response.json(),item.id,workspaceId);
  const stored = await verifiedDelivery(item.id);
  const verified = stored && stored.version >= snapshot.version ? stored : snapshot;
  if (verified === snapshot) await kv.set(deliveryKey(item.id), snapshot);
  item=await change(item,{...deliveryUpdate(verified),deliveryCheckedAt:new Date().toISOString()}, {deliveryVersion:{eq:item.deliveryVersion}});
  await shareReference(item,false);
  return `Delivery version ${verified.version}. Open the item for its separate hold, PR, merge, ship and validation evidence.`;
};
