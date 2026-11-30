import { defineView, ViewType } from 'twenty-sdk/define';
import { ROADMAP, uid } from './ids';

export default defineView({
  universalIdentifier: uid(72),
  name: 'Company roadmap',
  objectUniversalIdentifier: ROADMAP,
  type: ViewType.KANBAN,
  icon: 'IconLayoutKanban',
  position: 0,
  mainGroupByFieldMetadataUniversalIdentifier: uid(70),
  groups: ['NOW', 'NEXT', 'LATER', 'UNSCHEDULED'].map((fieldValue, position) => ({
    universalIdentifier: uid(400 + position),
    fieldValue,
    position,
    isVisible: true,
  })),
  fields: [10, 30, 11, 14, 32, 34, 36, 15, 12, 71, 25, 26, 27].map((slot, position) => ({
    universalIdentifier: uid(500 + slot),
    fieldMetadataUniversalIdentifier: uid(slot),
    position,
    isVisible: true,
    size: 180,
  })),
});
