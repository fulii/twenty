import { partnerFields, termsFields, exact, fields, httpUrl, text, uuid, type Fields } from './contracts.ts';
import { gql, recordUrl } from './crm.ts';

const version = (value: unknown) => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2147483647) throw new Error('Version must be a positive integer.');
  return value;
};
const selected = (value: unknown, keys: string[]) => {
  const data = fields(value); exact(data,keys);
  return Object.fromEntries(keys.filter((k) => data[k] != null && data[k] !== '').map((k) => [k, text(data[k], k)]));
};
export const accountantExport = (data: Fields, member: string, companyKey: string, now: string, companyUrl: string, termsUrl: string) => {
  if (data.confirm !== true || !companyKey) throw new Error('Review the selected company and terms before exporting.');
  const companyId = uuid(data.companyId), termsId = uuid(data.opportunityId), partnerVersion = version(data.partnerVersion);
  const partner = selected(data.partner,partnerFields), terms = selected(data.terms,termsFields);
  if ((terms.price && !/^\d{1,14}(?:\.\d{1,2})?$/.test(terms.price)) || (terms.currency && !/^[A-Z]{3}$/.test(terms.currency)) || (terms.price_basis && !['net','gross'].includes(terms.price_basis))) throw new Error('Check the decimal price, currency and price basis; leave unknowns empty.');
  const attribution = {approved_at:now,approved_by:uuid(member)};
  return {schema:'accountant.company/v1',company:companyKey,records:[
    {kind:'partner',id:companyId,version:partnerVersion,source_url:httpUrl(companyUrl,true),...attribution,data:partner},
    {kind:'terms',id:termsId,version:version(data.termsVersion),source_url:httpUrl(termsUrl,true),...attribution,data:{partner_id:companyId,partner_version:partnerVersion,...terms}},
  ]};
};
export const accountingSource = async (companyId: string, opportunityId: string) => {
  const {company,opportunity} = await gql<{company:{name:string;legalName:string|null;registrationNumber:string|null;taxNumber:string|null;address:Record<string,string|null>|null}|null;opportunity:{id:string;name:string;companyId:string|null}|null}>(
    'query($company:UUID!,$deal:UUID!){company(filter:{id:{eq:$company}}){name legalName registrationNumber taxNumber address{addressStreet1 addressStreet2 addressCity addressPostcode addressState addressCountry}} opportunity(filter:{id:{eq:$deal}}){id name companyId}}', {company:uuid(companyId),deal:uuid(opportunityId)});
  if (!company || !opportunity || opportunity.companyId !== companyId) throw new Error('Select an existing opportunity belonging to this company.');
  return {companyName:company.name,opportunityName:opportunity.name,partner:{legal_name:company.legalName ?? '',registration_number:company.registrationNumber ?? '',tax_id:company.taxNumber ?? '',address:Object.values(company.address ?? {}).filter(Boolean).join(', '),signing_authority:''},companyUrl:recordUrl('company',companyId),termsUrl:recordUrl('opportunity',opportunityId)};
};
