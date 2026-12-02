export type Fields = Record<string, unknown>;

export const fields = (value: unknown): Fields => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object.');
  return value as Fields;
};
export const text = (value: unknown, label: string, limit = 4000) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) throw new Error(`Invalid ${label}.`);
  return value.trim();
};
export const uuid = (value: unknown) => {
  if (typeof value !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)) throw new Error('Expected a record UUID.');
  return value.toLowerCase();
};
export const exact = (data: Fields, keys: string[]) => {
  if (Object.keys(data).some((key) => !keys.includes(key))) throw new Error('Unexpected field in transfer.');
};
export const httpUrl = (value: unknown, httpsOnly = false) => {
  const url = new URL(text(value, 'link', 2048));
  if (!(httpsOnly ? ['https:'] : ['https:', 'http:']).includes(url.protocol) || url.username || url.password) throw new Error('Invalid link.');
  return url.href;
};
export const draft = (data: Fields) => ({
  title: text(data.title, 'title', 200), outcome: text(data.outcome, 'outcome'),
  nextAction: text(data.nextAction, 'next action'), options: typeof data.options === 'string' ? data.options.trim().slice(0, 4000) : '',
});
export const promotion = (data: Fields) => {
  exact(data, ['schema', 'correlationId', 'title', 'outcome', 'nextAction']);
  if (data.schema !== 'company-proposal.v1') throw new Error('Expected company-proposal.v1.');
  return { ...draft(data), correlationId: uuid(data.correlationId) };
};
const line = (value: unknown, label: string, limit: number) => {
  const result = text(value, label, limit);
  if (/[\r\n]/.test(result)) throw new Error(`${label} must be a single line.`);
  return result;
};
export const brief = (data: Fields, approvedBy: string, approvedAt: string) => {
  exact(data, ['title', 'outcome', 'acceptanceCriteria', 'priority']);
  if (!Array.isArray(data.acceptanceCriteria) || !data.acceptanceCriteria.length || data.acceptanceCriteria.length > 32) throw new Error('Provide 1 to 32 acceptance criteria.');
  return { title: line(data.title, 'engineering title', 200), outcome: text(data.outcome, 'engineering outcome', 8000),
    acceptanceCriteria: data.acceptanceCriteria.map((c) => line(c, 'acceptance criterion', 1000)),
    priority: line(data.priority, 'priority', 80), approval: { approvedBy: uuid(approvedBy), approvedAt } };
};
export const deliverySnapshot = (input: unknown, itemId: string, workspaceId: string) => {
  const data = fields(input);
  const number = (value: unknown) => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new Error('Invalid delivery version or reference number.');
    return value;
  };
  const issue = (value: unknown) => { const v = fields(value); return { number: number(v.number), url: httpUrl(v.url) }; };
  const release = (value: unknown) => { const v = fields(value); return { sha: text(v.sha, 'revision', 128), environment: text(v.environment, 'environment', 160), url: httpUrl(v.url) }; };
  const merge = (value: unknown) => { const v = fields(value); return { sha: v.sha === null ? null : text(v.sha, 'revision', 128), url: httpUrl(v.url) }; };
  const decision = (value:unknown) => {const d=fields(value); return {id:text(d.id,'decision ID',200),url:httpUrl(d.url)};};
  const hold = (value: unknown) => {
    const v = fields(value);
    return { reason: text(v.reason, 'held question'), url: httpUrl(v.url), decision: v.decision === null ? null : decision(v.decision) };
  };
  if (data.itemId !== itemId || data.workspaceId !== workspaceId) throw new Error('Delivery belongs to a different item or workspace.');
  return { itemId, workspaceId, ...(data.lastDecision !== undefined ? {lastDecision:data.lastDecision === null ? null : decision(data.lastDecision)} : {}), version: number(data.version), ticket: issue(data.ticket),
    hold: data.hold === null ? null : hold(data.hold), pr: data.pr === null ? null : issue(data.pr),
    merge: data.merge === null ? null : merge(data.merge), ship: data.ship === null ? null : release(data.ship),
    validation: data.validation === null ? null : release(data.validation) };
};
export type Snapshot = ReturnType<typeof deliverySnapshot>;
export type Draft = ReturnType<typeof draft>;
export type Brief = ReturnType<typeof brief>;
export const googleThread = (value: unknown) => {
  if (typeof value !== 'string' || !/^[a-f\d]{1,32}$/i.test(value)) throw new Error('Expected a Google thread identifier.');
  return value.toLowerCase();
};
export const discordThread = (value: unknown, allowed: string[]) => {
  const match = /^https:\/\/discord\.com\/channels\/(\d{1,20})\/(\d{1,20})\/(\d{1,20})$/.exec(text(value, 'Discord link'));
  if (!match || !allowed.includes(`${match[1]}/${match[2]}`)) throw new Error('Select a permitted company channel and message; DMs are not eligible.');
  return { key: `discord:${match[1]}:${match[2]}:${match[3]}`, url: match[0] };
};

export const partnerFields = ['legal_name','registration_number','tax_id','address','signing_authority'];
export const termsFields = ['description','price','currency','price_basis','tax_treatment','payment_terms'];
