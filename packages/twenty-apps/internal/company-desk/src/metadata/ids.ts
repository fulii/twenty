import { STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS as standard } from 'twenty-sdk/define';
import project from '../project-binding.json';

// Slots identify installed metadata across rebuilds. Never renumber or reuse one.
export const uid = (slot: number) =>
  `9861f6c2-be23-4ede-8a64-${String(slot).padStart(12, '0')}`;
export const ROADMAP = uid(1);
export const PANEL = uid(2);
export const relations = [
  { name: 'project', label: 'Brand project', target: project, slot: 30 },
  {
    name: 'company',
    label: 'Partner / studio',
    target: standard.company.universalIdentifier,
    slot: 32,
  },
  {
    name: 'opportunity',
    label: 'Opportunity',
    target: standard.opportunity.universalIdentifier,
    slot: 34,
  },
  {
    name: 'decisionOwner',
    label: 'Waiting on',
    target: standard.workspaceMember.universalIdentifier,
    slot: 36,
  },
] as const;
