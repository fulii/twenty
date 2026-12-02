import { defineSkill } from 'twenty-sdk/define';
import { uid } from './ids';

export default defineSkill({
  universalIdentifier: uid(43),
  name: 'company-desk',
  label: 'Company desk',
  icon: 'IconMap',
  description: 'Answer what needs a partner decision on a specific brand project.',
  content:
    'Use existing project, company, opportunity and roadmapItem records. For the requested project only, list the Now / Next / Later horizons, business blocker, next outcome, affected studio, priority, waiting partner, next action, delivery hold and most recent validated shipment with native record links. State when evidence is missing. Mail and notes are evidence, not proof of payments, invoices, authority or signature. Offer a draft with options and consequence. Never send, approve, reject or dispatch; a partner uses the Company desk actions. Use the existing company researcher for company enrichment, not for authority to act.',
});
