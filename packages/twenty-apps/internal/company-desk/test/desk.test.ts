import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from 'graphql';
import { deskAction } from '../src/desk.logic-function.ts';
import { onFolderLink } from '../src/mail-sync.logic-function.ts';
import { accountantExport } from '../src/lib/accountant.ts';
import {
  type Fields,
  type Snapshot,
  deliverySnapshot,
  discordThread,
} from '../src/lib/contracts.ts';
import { type Item, sourceId } from '../src/lib/crm.ts';

const id = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const member = { workspaceMemberId: id(1), userWorkspaceId: id(2) },
  project = id(3),
  company = id(4),
  workspace = id(5),
  channel = id(6),
  folder = id(7),
  thread = id(8);
const now = '2026-01-02T10:00:00.000Z',
  base = 'https://crm.example.test/twenty',
  delivery = 'https://delivery.example.test';
const proposal = {
  title: 'Review onboarding',
  outcome: 'Reduce needless steps',
  options: 'Test first',
  nextAction: 'Review the flow',
};
const engineering = {
  title: 'Remove duplicate prompt',
  outcome: 'Onboarding prompts once',
  priority: 'NORMAL',
  acceptanceCriteria: ['One confirmation per account'],
};
const targets = { projectId: project, companyId: company };
const run = (input: Fields) => deskAction(input, member);
const event = (f = folder) =>
  ({
    properties: { after: { messageChannelMessageAssociationId: id(10), messageFolderId: f } },
  }) as Parameters<typeof onFolderLink>[0];

test('selected intake, sync event, signed-in review, frozen handoff and selected readback', async (t) => {
  const rows = new Map<string, Item>(),
    references = new Map<
      string,
      {
        name: string;
        revision: number;
        projection: { delivery: Snapshot | null; outcome: string };
      }
    >(),
    values = new Map<string, unknown>(),
    // Lookups that miss once, as when a concurrent create lands between lookup and create.
    racing = new Set<string>();
  const calls: string[] = [],
    posted: string[] = [];
  let sourceVersion = 1,
    shared = true,
    responseStatus = 202,
    cmVersion = 1,
    confirmedShip = false,
    labels = 0;
  const raw = 'RESERVED-SOURCE-MARKER from sample@example.test',
    unrelated = 'UNSELECTED-MARKER';
  for (const [key, value] of Object.entries({
    TWENTY_API_URL: base,
    TWENTY_APP_ACCESS_TOKEN: 'fixture-member',
    TWENTY_APP_APPLICATION_ACCESS_TOKEN: 'fixture-app',
    DESK_CM_PROJECT_ID: project,
    DESK_CM_WORKSPACE_ID: workspace,
    DESK_CM_URL: delivery,
    DESK_CM_TOKEN: 'fixture-delivery',
    DESK_APPROVERS: member.workspaceMemberId,
    DESK_MAIL_CHANNEL_ID: channel,
    DESK_MAIL_FOLDER_ID: folder,
    DESK_AUTODRAFT_PROJECT_ID: project,
  }))
    process.env[key] = value;
  const json = (data: unknown, status = 200) => Response.json(data, { status });
  const itemId = sourceId('gmail:abcdef'),
    link = (k: string) => `${delivery}/${k}`;
  const snapshot = () => ({
    itemId,
    workspaceId: workspace,
    version: cmVersion,
    ticket: { number: 1, url: link('tickets/1') },
    hold: null,
    pr: { number: 2, url: link('pull/2') },
    merge: { sha: 'abc', url: link('merge') },
    ship: confirmedShip ? { sha: 'abc', environment: 'demo', url: link('ship') } : null,
    validation: confirmedShip ? { sha: 'abc', environment: 'demo', url: link('check') } : null,
    lastDecision: { id: 'hold-one', url: link('hold') },
  });
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith(delivery)) {
      assert.equal(url, `${delivery}/api/roadmap/${workspace}/items/${itemId}`);
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture-delivery');
      if (init?.method === 'POST') posted.push(String(init.body));
      return json(responseStatus === 202 ? { pending: true } : snapshot(), responseStatus);
    }
    assert.ok(url === `${base}/graphql` || url === `${base}/metadata`, url);
    const { query: q, variables: v } = JSON.parse(String(init?.body));
    parse(q);
    const ok = (data: unknown) => json({ data });
    const edges = (nodes: unknown[]) => ({
      edges: nodes.map((node) => ({ node })),
      pageInfo: { hasNextPage: false },
    });
    if (q.includes('isSharedGoogleMessageFolder')) {
      assert.deepEqual(v, { channelId: channel, folderId: folder });
      return ok({ isSharedGoogleMessageFolder: shared });
    }
    if (q.includes('association:messageChannelMessageAssociation('))
      return ok({ association: { message: { messageThreadId: thread, isDraft: false } } });
    if (q.includes('messages(first:100') && q.includes('messageChannelMessageAssociations'))
      return ok({
        messages: edges(
          [1, 2].map((n) => ({
            id: id(n + 10),
            updatedAt: String(sourceVersion),
            messageChannelMessageAssociations: edges([
              {
                messageChannelId: n === 1 ? channel : id(99),
                messageThreadExternalId: 'abcdef',
                messageFolders: edges([{ messageFolderId: folder }]),
              },
            ]),
          })),
        ),
      });
    if (q.includes('messages(first:100') && q.includes('receivedAt:AscNullsLast')) {
      assert.deepEqual(v.ids, [id(11)]);
      return ok({
        messages: edges([{ id: id(11), subject: 'Example', text: raw, receivedAt: now }]),
      });
    }
    if (q.includes('mutation Generate')) {
      assert.ok(JSON.stringify(v.input.input).includes(raw));
      assert.ok(!JSON.stringify(v).includes(unrelated));
      assert.equal(v.input.scope, undefined);
      labels++;
      return ok({
        generate: { success: true, object: { ...proposal, title: `Draft ${sourceVersion}` } },
      });
    }
    if (q.includes('GetAppKeyValue'))
      return ok({ appKeyValue: values.has(v.key) ? { value: values.get(v.key) } : null });
    if (q.includes('SetAppKeyValue')) {
      values.set(v.input.key, v.input.value);
      return ok({ setAppKeyValue: v.input });
    }
    if (q.includes('roadmapItem(filter:'))
      return ok({ roadmapItem: racing.delete(v.id) ? null : (rows.get(v.id) ?? null) });
    if (q.includes('createRoadmapItem(')) {
      if (rows.has(v.data.id)) return json({ errors: [{ message: 'Duplicate PK' }] });
      const row = {
        ...v.data,
        priority: 'NORMAL',
        updatedAt: now,
        deskRevision: 0,
        delivery: null,
        handoff: null,
        deliveryVersion: 0,
      };
      rows.set(row.id, row);
      return ok({ createRoadmapItem: row });
    }
    if (q.includes('updateRoadmapItems(')) {
      const row = rows.get(v.filter.id.eq);
      if (
        !row ||
        row.deskRevision !== v.filter.deskRevision.eq ||
        (v.filter.deliveryVersion && row.deliveryVersion !== v.filter.deliveryVersion.eq)
      )
        return ok({ updateRoadmapItems: [] });
      Object.assign(row, v.data);
      return ok({ updateRoadmapItems: [row] });
    }
    if (q.includes('companyReference(filter:'))
      return ok({ companyReference: references.get(v.id) ?? null });
    if (q.includes('createCompanyReference(')) {
      references.set(v.data.id, { ...v.data, revision: 0 });
      return ok({ createCompanyReference: { id: v.data.id } });
    }
    if (q.includes('updateCompanyReferences(')) {
      const ref = references.get(v.filter.id.eq);
      assert.equal(ref?.revision, v.filter.revision.eq);
      Object.assign(ref!, v.data);
      return ok({ updateCompanyReferences: [{ id: v.filter.id.eq }] });
    }
    if (q.includes('note(filter:')) return ok({ note: { id: v.id, updatedAt: now } });
    throw new Error(`Unexpected operation: ${q}`);
  });
  await assert.rejects(
    deskAction(
      { action: 'dispatch', approvedBy: member.workspaceMemberId },
      { workspaceMemberId: null, userWorkspaceId: null },
    ),
    /Sign in/,
  );
  await onFolderLink(event(id(77)));
  assert.equal(calls.length, 0);
  delete process.env.DESK_AUTODRAFT_PROJECT_ID;
  await onFolderLink(event());
  assert.equal(calls.length, 0);
  process.env.DESK_AUTODRAFT_PROJECT_ID = project;
  shared = false;
  await assert.rejects(
    run({ action: 'intake', kind: 'mail', sourceId: thread, targets }),
    /not connected/,
  );
  assert.equal(labels, 0);
  shared = true;
  await onFolderLink(event());
  await onFolderLink(event());
  assert.equal(rows.size, 1);
  assert.equal(labels, 1);
  assert.equal(rows.get(itemId)?.decision, 'DRAFT');
  assert.deepEqual(posted, []);
  const item = rows.get(itemId)!;
  item.companyId = company;
  await run({ action: 'decision', itemId, decision: 'REJECTED', confirm: true });
  sourceVersion = 2;
  await onFolderLink(event());
  assert.equal(rows.size, 1);
  assert.equal(item.decision, 'REJECTED');
  assert.equal(item.name, 'Draft 1');
  assert.equal(labels, 2);
  await run({
    action: 'intake',
    kind: 'note',
    sourceId: id(19),
    googleThreadId: 'abcdef',
    proposal,
    targets,
  });
  assert.equal(rows.size, 1);
  assert.equal(item.decision, 'REJECTED');
  await assert.rejects(
    run({ action: 'dispatch', itemId, confirm: true, brief: engineering }),
    /Accept/,
  );
  assert.deepEqual(posted, []);
  await run({ action: 'decision', itemId, decision: 'ACCEPTED', confirm: true });
  assert.deepEqual(posted, []);
  delete process.env.DESK_APPROVERS;
  await assert.rejects(
    run({ action: 'dispatch', itemId, confirm: true, brief: engineering }),
    /permission/,
  );
  process.env.DESK_APPROVERS = member.workspaceMemberId;
  await assert.rejects(
    run({ action: 'dispatch', itemId, confirm: true, brief: { ...engineering, source: raw } }),
    /Unexpected/,
  );
  assert.match(
    String(await run({ action: 'dispatch', itemId, confirm: true, brief: engineering })),
    /pending/,
  );
  assert.equal(references.size, 0);
  responseStatus = 200;
  await run({ action: 'retry', itemId });
  await run({ action: 'retry', itemId });
  assert.equal(new Set(posted).size, 1);
  const sent = JSON.parse(posted[0]);
  assert.deepEqual(sent, {
    ...engineering,
    approval: { approvedBy: member.workspaceMemberId, approvedAt: sent.approval.approvedAt },
  });
  assert.ok(Date.parse(sent.approval.approvedAt));
  assert.equal(item.delivery?.ship, null);
  assert.equal(item.delivery?.validation, null);
  await run({ action: 'share', itemId, confirm: true });
  assert.equal(references.size, 1);
  const published = JSON.stringify(references.get(itemId)?.projection);
  assert.ok(
    !/sourceDraft|example@test|RESERVED-SOURCE|receipt|evidence|approval|holding@/.test(
      published,
    ),
  );
  item.outcome = 'Unshared later edit';
  cmVersion = 3;
  confirmedShip = true;
  await run({ action: 'refresh', itemId });
  cmVersion = 2;
  confirmedShip = false;
  await run({ action: 'refresh', itemId });
  assert.equal(item.deliveryVersion, 3);
  assert.equal(references.get(itemId)?.projection.outcome, proposal.outcome);
  assert.equal(references.get(itemId)?.projection.delivery?.version, 3);
  assert.equal(item.delivery?.lastDecision?.id, 'hold-one');
  // A member with update rights edits the mirrored delivery fields directly.
  const forged = {
    ...snapshot(),
    version: 99,
    ship: { sha: 'f0f', environment: 'demo', url: link('forged-ship') },
    validation: { sha: 'f0f', environment: 'demo', url: link('forged-check') },
  };
  Object.assign(item, { delivery: forged, deliveryVersion: 99 });
  cmVersion = 4;
  confirmedShip = true;
  await run({ action: 'refresh', itemId });
  assert.deepEqual(references.get(itemId)?.projection.delivery, snapshot());
  assert.equal(item.deliveryVersion, 4);
  assert.deepEqual(item.delivery, snapshot());
  Object.assign(item, { delivery: forged, deliveryVersion: 99 });
  await run({ action: 'share', itemId, confirm: true });
  assert.deepEqual(references.get(itemId)?.projection.delivery, snapshot());
  const promotion = {
    schema: 'company-proposal.v1',
    correlationId: id(25),
    title: 'Approved title',
    outcome: 'Reviewed outcome',
    nextAction: 'Review',
  };
  await run({ action: 'intake', kind: 'promotion', proposal: promotion, targets });
  await run({ action: 'intake', kind: 'promotion', proposal: promotion, targets });
  assert.equal(rows.size, 2);
  const promoted = sourceId(`promotion:${promotion.correlationId}`),
    elsewhere = { projectId: id(30), companyId: company };
  await assert.rejects(
    run({ action: 'intake', kind: 'promotion', proposal: promotion, targets: elsewhere }),
    /different selection/,
  );
  racing.add(promoted);
  await assert.rejects(
    run({ action: 'intake', kind: 'promotion', proposal: promotion, targets: elsewhere }),
    /different selection/,
  );
  assert.equal(racing.size, 0);
  assert.equal(rows.get(promoted)?.projectId, project);
  assert.equal(rows.size, 2);
  await assert.rejects(
    run({
      action: 'intake',
      kind: 'promotion',
      proposal: { ...promotion, title: 'Different' },
      targets,
    }),
    /already used/,
  );
  await assert.rejects(
    run({
      action: 'intake',
      kind: 'promotion',
      proposal: { ...promotion, privateEntry: 'attic' },
      targets,
    }),
    /Unexpected/,
  );
});

test('accounting and Discord exports are explicit and allowlisted', () => {
  const data = {
    companyId: company,
    opportunityId: id(8),
    partnerVersion: 1,
    termsVersion: 2,
    partner: { legal_name: 'Example Partner' },
    terms: {
      description: 'Example service',
      price: '12.50',
      currency: 'EUR',
      price_basis: 'net',
    },
  };
  const exportRows = (payload: Fields) =>
    accountantExport(
      payload,
      member.workspaceMemberId,
      'example',
      now,
      `${base}/object/company/${company}`,
      `${base}/object/opportunity/${id(8)}`,
    );
  assert.throws(() => exportRows(data), /Review/);
  const exported = exportRows({ ...data, confirm: true });
  assert.equal(exported.schema, 'accountant.company/v1');
  assert.deepEqual(exported.records[0].data, data.partner);
  assert.equal(exported.records[1].approved_by, member.workspaceMemberId);
  assert.deepEqual(exported.records[1].data, {
    ...data.terms,
    partner_id: company,
    partner_version: 1,
  });
  assert.throws(
    () => exportRows({ ...data, confirm: true, terms: { ...data.terms, signature: true } }),
    /Unexpected/,
  );
  assert.throws(
    () => exportRows({ ...data, confirm: true, terms: { price: '12.500' } }),
    /decimal/,
  );
  assert.equal(
    discordThread('https://discord.com/channels/111/222/333', ['111/222']).key,
    'discord:111:222:333',
  );
  assert.throws(
    () => discordThread('https://discord.com/channels/@me/222/333', ['111/222']),
    /DMs/,
  );
  assert.throws(
    () => discordThread('https://discord.com/channels/111/444/333', ['111/222']),
    /permitted/,
  );
  assert.throws(
    () => deliverySnapshot({ itemId: id(50), workspaceId: workspace }, id(51), workspace),
    /different/,
  );
});
