import { defineCommandMenuItem } from 'twenty-sdk/define';
import { PANEL, uid } from './ids';

export default defineCommandMenuItem({
  universalIdentifier: uid(45),
  label: 'Company desk actions',
  shortLabel: 'Company desk',
  availabilityType: 'GLOBAL',
  isPinned: true,
  frontComponentUniversalIdentifier: PANEL,
});
