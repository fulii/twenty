import {
  defineCommandMenuItem,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS as standard,
} from 'twenty-sdk/define';
import { PANEL, uid } from './ids';

export default defineCommandMenuItem({
  universalIdentifier: uid(48),
  label: 'Draft roadmap proposal from reviewed note',
  shortLabel: 'Draft proposal',
  availabilityType: 'RECORD_SELECTION',
  availabilityObjectUniversalIdentifier: standard.note.universalIdentifier,
  isPinned: true,
  frontComponentUniversalIdentifier: PANEL,
});
