import { defineObject, FieldType } from 'twenty-sdk/define';
import { uid } from './ids';

export default defineObject({
  universalIdentifier: uid(60),
  nameSingular: 'companyReference',
  namePlural: 'companyReferences',
  labelSingular: 'Shared company reference',
  labelPlural: 'Shared company references',
  isSearchable: false,
  isUICreatable: false,
  isUIEditable: false,
  labelIdentifierFieldMetadataUniversalIdentifier: uid(61),
  fields: [
    {
      universalIdentifier: uid(61),
      name: 'name',
      label: 'Selected item',
      type: FieldType.TEXT,
    },
    {
      universalIdentifier: uid(62),
      name: 'projection',
      label: 'Approved reference',
      type: FieldType.RAW_JSON,
      isUIEditable: false,
    },
    {
      universalIdentifier: uid(63),
      name: 'revision',
      label: 'Reference revision',
      type: FieldType.NUMBER,
      defaultValue: 0,
      isUIEditable: false,
    },
  ],
});
