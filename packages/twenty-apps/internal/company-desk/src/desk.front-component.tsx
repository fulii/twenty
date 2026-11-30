import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { RestApiClient } from 'twenty-client-sdk/rest';
import { defineFrontComponent } from 'twenty-sdk/define';
import { useFrontComponentExecutionContext } from 'twenty-sdk/front-component';
import { partnerFields, termsFields, type Fields, type Snapshot } from './lib/contracts';
import type { Item } from './lib/crm';

const run = async <TResult,>(data: Fields) => {
  const result = await new RestApiClient({ runAs: 'user' }).post<{
    value: TResult;
    error?: string;
  }>('/s/company-desk/action', data);
  if (result.error) throw new Error(result.error);
  return result.value;
};
const readValue = (event: SyntheticEvent) => {
  const e = event as unknown as {
    detail?: { value?: string };
    value?: string;
    target?: { value?: string };
  };
  return e.detail?.value ?? e.value ?? e.target?.value ?? '';
};
const Field = ({
  label,
  value,
  set,
  multi = false,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  multi?: boolean;
}) => {
  const props = {
    value,
    onChange: (e: SyntheticEvent) => set(readValue(e)),
    onInput: (e: SyntheticEvent) => set(readValue(e)),
  };
  return (
    <label style={{ display: 'grid', gap: 4 }}>
      {label}
      {multi ? <textarea {...props} rows={3} /> : <input {...props} />}
    </label>
  );
};
type Choice = { id: string; name: string };
const Picker = ({
  table,
  label,
  value,
  set,
}: {
  table: string;
  label: string;
  value: string;
  set: (v: string) => void;
}) => {
  const [search, setSearch] = useState(''),
    [choices, setChoices] = useState<Choice[]>([]),
    [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      run<Choice[]>({ action: 'choices', table, search })
        .then((rows) => {
          if (current) {
            setChoices(rows);
            setError('');
          }
        })
        .catch(() => {
          if (current) setError(`Cannot load ${label}.`);
        });
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [table, search, label]);
  return (
    <div>
      <Field label={`Find ${label}`} value={search} set={setSearch} />
      <label>
        {label}{' '}
        <select value={value} onChange={(e) => set(readValue(e))}>
          <option value="">Select…</option>
          {value && !choices.some((c) => c.id === value) && (
            <option value={value}>{value}</option>
          )}
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {error && <span role="alert">{error}</span>}
    </div>
  );
};
const Delivery = ({ data }: { data: Snapshot | null }) =>
  !data ? (
    <p>No delivery evidence yet.</p>
  ) : (
    <section>
      <h4>Delivery · version {data.version}</h4>
      <p>
        <a href={data.ticket.url}>Ticket #{data.ticket.number}</a>
      </p>
      <p>
        Hold:{' '}
        {data.hold ? (
          <>
            <a href={data.hold.url}>{data.hold.reason}</a>{' '}
            {data.hold.decision && <a href={data.hold.decision.url}>Original decision</a>}
          </>
        ) : (
          'None reported'
        )}
      </p>
      {data.lastDecision && (
        <p>
          Last resolved decision: <a href={data.lastDecision.url}>{data.lastDecision.id}</a>
        </p>
      )}
      <p>
        Pull request: {data.pr ? <a href={data.pr.url}>#{data.pr.number}</a> : 'Not reported'}
      </p>
      <p>
        Merge:{' '}
        {data.merge ? (
          <a href={data.merge.url}>{data.merge.sha ?? 'Merge evidence'}</a>
        ) : (
          'Not reported'
        )}
      </p>
      <p>
        Deployment:{' '}
        {data.ship ? (
          <a href={data.ship.url}>
            {data.ship.environment} · {data.ship.sha}
          </a>
        ) : (
          'Not reported'
        )}
      </p>
      <p>
        Validation:{' '}
        {data.validation ? (
          <a href={data.validation.url}>
            {data.validation.environment} · {data.validation.sha}
          </a>
        ) : (
          'Not verified'
        )}
      </p>
    </section>
  );

const Desk = ({ object, id }: { object: string; id: string }) => {
  const [mode, setMode] = useState(
    object === 'roadmapItem'
      ? 'review'
      : object === 'company'
        ? 'accounting'
        : object === 'note'
          ? 'note'
          : object === 'messageThread'
            ? 'mail'
            : 'promotion',
  );
  const [values, setValues] = useState<Record<string, string>>({
    itemId: object === 'roadmapItem' ? id : '',
    sourceId: ['note', 'messageThread'].includes(object) ? id : '',
    companyId: object === 'company' ? id : '',
    projectId: object === 'project' ? id : '',
    partnerVersion: '1',
    termsVersion: '1',
  });
  const [item, setItem] = useState<Item | null>(null),
    [result, setResult] = useState(''),
    [itemLink, setItemLink] = useState(''),
    [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false),
    [accountingReady, setAccountingReady] = useState('');
  const inFlight = useRef(false),
    get = (k: string) => values[k] ?? '',
    set = (k: string, v: string) => setValues((old) => ({ ...old, [k]: v }));
  const input = (key: string, label: string, multi = false) => (
    <Field key={key} label={label} value={get(key)} set={(v) => set(key, v)} multi={multi} />
  );
  const pick = (key: string, table: string, label: string) => (
    <Picker table={table} label={label} value={get(key)} set={(v) => set(key, v)} />
  );
  const targets = {
    projectId: get('projectId'),
    companyId: get('companyId'),
    opportunityId: get('opportunityId'),
  };
  const ids = `${targets.companyId}/${targets.opportunityId}`;
  const refreshItem = async (itemId: string) => {
    const row = await run<Item>({ action: 'open', itemId });
    setItem(row);
  };
  const act = async (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setResult('');
    setItemLink('');
    setStatus('');
    try {
      await work();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  useEffect(() => {
    if (object !== 'roadmapItem' || !id) return;
    let current = true;
    run<Item>({ action: 'open', itemId: id })
      .then((row) => {
        if (current) setItem(row);
      })
      .catch(() => {
        if (current) setStatus('Could not open the selected item.');
      });
    return () => {
      current = false;
    };
  }, [object, id]);
  const decision = async (value: string) => {
    if (!item) return;
    setStatus(
      await run<string>({
        action: 'decision',
        itemId: item.id,
        decision: value,
        confirm: true,
      }),
    );
    await refreshItem(item.id);
  };
  const delivery = async (action: string) => {
    if (!item) return;
    try {
      setStatus(
        await run<string>({
          action,
          itemId: item.id,
          ...(action === 'dispatch'
            ? {
                confirm: true,
                brief: {
                  title: get('engineeringTitle'),
                  outcome: get('engineeringOutcome'),
                  acceptanceCriteria: get('criteria')
                    .split('\n')
                    .map((s) => s.trim())
                    .filter(Boolean),
                  priority: item.priority,
                },
              }
            : {}),
        }),
      );
    } finally {
      await refreshItem(item.id);
    }
  };
  return (
    <main style={{ padding: 16, display: 'grid', gap: 12, maxWidth: 640, margin: 'auto' }}>
      <h3>Company desk</h3>
      <label>
        Action{' '}
        <select
          value={mode}
          onChange={(e) => {
            setMode(readValue(e));
            setResult('');
            setStatus('');
            setItemLink('');
          }}
        >
          <option value="promotion">Import reviewed promotion</option>
          <option value="mail">Selected shared Gmail thread</option>
          <option value="note">Reviewed source note</option>
          <option value="discord">Selected company Discord message</option>
          <option value="review">Review / delivery</option>
          <option value="accounting">Reviewed partner and terms</option>
        </select>
      </label>
      {['promotion', 'mail', 'note', 'discord'].includes(mode) && (
        <>
          {mode === 'promotion'
            ? input('transfer', 'Paste reviewed company-proposal.v1', true)
            : mode === 'discord'
              ? input('sourceUrl', 'Allowed Discord message permalink')
              : input(
                  'sourceId',
                  mode === 'mail'
                    ? 'Selected Twenty message thread ID'
                    : 'Selected Twenty note ID',
                )}
          {mode === 'note' &&
            input('googleThreadId', 'Google provider thread ID, if known (optional)')}
          {(mode === 'note' || mode === 'discord') && (
            <>
              {input('title', 'Reviewed proposal title')}
              {input('outcome', 'Reviewed outcome', true)}
              {input('options', 'Options and consequences', true)}
              {input('nextAction', 'Next decision / action', true)}
            </>
          )}
          {pick('projectId', 'projects', 'brand project')}
          {pick('companyId', 'companies', 'partner / studio (optional)')}
          {pick('opportunityId', 'opportunities', 'opportunity (optional)')}
          <p>
            Creates or revises one draft from this source. Nothing is sent to customers or
            engineering.
          </p>
          <button
            disabled={busy || !targets.projectId}
            onClick={() =>
              act(async () => {
                const proposal =
                  mode === 'promotion'
                    ? JSON.parse(get('transfer'))
                    : {
                        title: get('title'),
                        outcome: get('outcome'),
                        options: get('options'),
                        nextAction: get('nextAction'),
                      };
                const r = await run<{ itemId: string; itemUrl: string; decision: string }>({
                  action: 'intake',
                  kind: mode,
                  sourceId: get('sourceId'),
                  sourceUrl: get('sourceUrl'),
                  googleThreadId: get('googleThreadId'),
                  proposal,
                  targets,
                });
                setItemLink(r.itemUrl);
                set('itemId', r.itemId);
                setStatus(`Proposal linked · ${r.decision}.`);
              })
            }
          >
            Create or revise proposal
          </button>
        </>
      )}
      {mode === 'review' && (
        <>
          {input('itemId', 'Selected roadmap item ID')}
          <button disabled={busy} onClick={() => act(() => refreshItem(get('itemId')))}>
            Open selected item
          </button>
          {item && item.id === get('itemId') && (
            <>
              <h4>{item.name}</h4>
              <p>{item.outcome}</p>
              <p>Next: {item.nextAction}</p>
              <p>{item.options}</p>
              <strong>
                {item.decision} · {item.priority}
              </strong>
              <p>
                Correct business fields and links on the native roadmap record. A partner
                decision stays in Twenty unless you separately approve a handoff.
              </p>
              {!item.handoff && (
                <>
                  <button disabled={busy} onClick={() => act(() => decision('ACCEPTED'))}>
                    Accept proposal locally
                  </button>
                  <button disabled={busy} onClick={() => act(() => decision('REJECTED'))}>
                    Reject proposal locally
                  </button>
                </>
              )}
              <Delivery data={item.delivery} />
              {item.deliveryCheckedAt && <p>Last checked: {item.deliveryCheckedAt}</p>}
              {item.decision === 'ACCEPTED' && !item.handoff && (
                <>
                  <h4>Engineering handoff</h4>
                  <p>
                    Write a separate engineering brief. Only the following fields, business
                    priority ({item.priority}), your member ID and approval time go to
                    delivery. Do not copy correspondence or addresses.
                  </p>
                  {input('engineeringTitle', 'Engineering title')}
                  {input('engineeringOutcome', 'Engineering outcome', true)}
                  {input('criteria', 'Acceptance criteria · one per line', true)}
                  <button
                    disabled={
                      busy ||
                      !get('engineeringTitle') ||
                      !get('engineeringOutcome') ||
                      !get('criteria')
                    }
                    onClick={() => act(() => delivery('dispatch'))}
                  >
                    Approve this brief and create one delivery ticket
                  </button>
                </>
              )}
              {item.handoff && (
                <>
                  <button disabled={busy} onClick={() => act(() => delivery('refresh'))}>
                    Refresh delivery evidence
                  </button>
                  <button disabled={busy} onClick={() => act(() => delivery('retry'))}>
                    Retry the frozen approved brief
                  </button>
                </>
              )}
              <p>
                Share only this title, outcome, next action, stable IDs, record link, update
                time and delivery facts. No source material is shared.
              </p>
              <button
                disabled={busy}
                onClick={() =>
                  act(async () =>
                    setResult(
                      JSON.stringify(
                        await run({ action: 'share', itemId: item.id, confirm: true }),
                        null,
                        2,
                      ),
                    ),
                  )
                }
              >
                Share selected reference
              </button>
            </>
          )}
        </>
      )}
      {mode === 'accounting' && (
        <>
          {pick('companyId', 'companies', 'partner company')}
          {pick('opportunityId', 'opportunities', 'terms opportunity')}
          <button
            disabled={busy || !targets.companyId || !targets.opportunityId}
            onClick={() =>
              act(async () => {
                const r = await run<{ partner: Record<string, string> }>({
                  action: 'accounting-preview',
                  ...targets,
                });
                setValues((v) => ({
                  ...v,
                  ...Object.fromEntries(termsFields.map((k) => [k, ''])),
                  ...r.partner,
                }));
                setAccountingReady(ids);
              })
            }
          >
            Preview selected CRM fields
          </button>
          {accountingReady === ids && (
            <>
              <p>
                Confirm only sourced fields. Blank means unknown. This does not sign, invoice
                or authorize payment.
              </p>
              {input('partnerVersion', 'Partner record version')}
              {partnerFields.map((k) => input(k, k.replaceAll('_', ' ')))}
              {input('termsVersion', 'Terms record version')}
              {termsFields.map((k) => input(k, k.replaceAll('_', ' ')))}
              <button
                disabled={busy}
                onClick={() =>
                  act(async () =>
                    setResult(
                      JSON.stringify(
                        await run({
                          action: 'accounting-export',
                          ...targets,
                          confirm: true,
                          partnerVersion: Number(get('partnerVersion')),
                          termsVersion: Number(get('termsVersion')),
                          partner: Object.fromEntries(partnerFields.map((k) => [k, get(k)])),
                          terms: Object.fromEntries(termsFields.map((k) => [k, get(k)])),
                        }),
                        null,
                        2,
                      ),
                    ),
                  )
                }
              >
                Approve fields and export partner / terms
              </button>
            </>
          )}
        </>
      )}
      {busy && <p role="status">Working…</p>}
      {status && <p role="status">{status}</p>}
      {itemLink && <a href={itemLink}>Open native roadmap item</a>}
      {result && (
        <label>
          Approved transfer · copy this JSON
          <textarea readOnly rows={12} value={result} style={{ width: '100%' }} />
        </label>
      )}
    </main>
  );
};
const CompanyDesk = () => {
  const id = useFrontComponentExecutionContext((c) =>
    c.selectedRecordIds.length === 1 ? c.selectedRecordIds[0] : (c.recordId ?? ''),
  );
  const object = useFrontComponentExecutionContext(
    (c) => c.selectedObjectMetadata?.nameSingular ?? '',
  );
  return <Desk key={`${object}:${id}`} id={id} object={object} />;
};
export default defineFrontComponent({
  universalIdentifier: '9861f6c2-be23-4ede-8a64-000000000002',
  name: 'company-desk-actions',
  description: 'Review and act on one selected shared record.',
  component: CompanyDesk,
});
