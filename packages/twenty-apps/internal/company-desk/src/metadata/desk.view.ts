import { defineView, ViewType } from 'twenty-sdk/define';
import { ROADMAP, uid } from './ids';

export default defineView({
  universalIdentifier: uid(40),
  objectUniversalIdentifier: ROADMAP,
  name: 'Roadmap by project',
  icon: 'IconMap',
  type: ViewType.TABLE,
  position: 1,
  mainGroupByFieldMetadataUniversalIdentifier: uid(30),
  shouldDisplayGroupsAsTabs: true,
  shouldHideEmptyGroups: true,
  fields: [30, 70, 10, 11, 32, 34, 14, 15, 36, 12, 71, 25, 26, 27].map((slot, position) => ({
    universalIdentifier: uid(300 + slot),
    fieldMetadataUniversalIdentifier: uid(slot),
    position,
    size: [10, 11, 12].includes(slot) ? 250 : 170,
    isVisible: true,
  })),
});
