import { defineField, FieldType, RelationType } from 'twenty-sdk/define';
import { relations, ROADMAP, uid } from './ids';

const { slot, target } = relations[0];
export default defineField({
  universalIdentifier: uid(slot + 1),
  objectUniversalIdentifier: target,
  name: 'roadmapItems',
  label: 'Roadmap items',
  icon: 'IconMap',
  type: FieldType.RELATION,
  relationTargetObjectMetadataUniversalIdentifier: ROADMAP,
  relationTargetFieldMetadataUniversalIdentifier: uid(slot),
  universalSettings: { relationType: RelationType.ONE_TO_MANY },
});
