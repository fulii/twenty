import {
  defineCommandMenuItem,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS as standard,
} from 'twenty-sdk/define';
import { PANEL, uid } from './ids';

export default defineCommandMenuItem({
  universalIdentifier: uid(49),
  label: 'Review partner and terms export',
  shortLabel: 'Review terms',
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: standard.company.universalIdentifier,
  isPinned: true,
  frontComponentUniversalIdentifier: PANEL,
});
