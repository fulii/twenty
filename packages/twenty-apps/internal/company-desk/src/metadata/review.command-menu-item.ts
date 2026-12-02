import { defineCommandMenuItem } from 'twenty-sdk/define';
import { PANEL, ROADMAP, uid } from './ids';

export default defineCommandMenuItem({
  universalIdentifier: uid(46),
  label: 'Review roadmap item',
  shortLabel: 'Review / handoff',
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: ROADMAP,
  isPinned: true,
  frontComponentUniversalIdentifier: PANEL,
});
