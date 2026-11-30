import {
  defineCommandMenuItem,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS as standard,
} from 'twenty-sdk/define';
import { PANEL, uid } from './ids';

export default defineCommandMenuItem({
  universalIdentifier: uid(47),
  label: 'Draft roadmap proposal from thread',
  shortLabel: 'Draft proposal',
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: standard.messageThread.universalIdentifier,
  isPinned: true,
  frontComponentUniversalIdentifier: PANEL,
});
