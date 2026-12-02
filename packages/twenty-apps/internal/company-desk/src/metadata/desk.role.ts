import {
  defineApplicationRole,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS as standard,
  SystemPermissionFlag,
} from 'twenty-sdk/define';
import { relations, ROADMAP, uid } from './ids';

export default defineApplicationRole({
  universalIdentifier: uid(42),
  label: 'Company desk application',
  canBeAssignedToUsers: false,
  canBeAssignedToAgents: false,
  canBeAssignedToApiKeys: false,
  permissionFlagUniversalIdentifiers: [SystemPermissionFlag.AI],
  recordsPermissions: {
    canReadAllRecords: false,
    canCreateAllRecords: false,
    canUpdateAllRecords: false,
    canSoftDeleteAllRecords: false,
    canDestroyAllRecords: false,
    objects: [
      ROADMAP,
      uid(60),
      ...relations.map(({ target }) => target),
      standard.note.universalIdentifier,
      standard.message.universalIdentifier,
      standard.messageThread.universalIdentifier,
      standard.messageChannelMessageAssociation.universalIdentifier,
      standard.messageChannelMessageAssociationMessageFolder.universalIdentifier,
    ].map((objectUniversalIdentifier) => ({
      objectUniversalIdentifier,
      canReadAllRecords: true,
      canCreateAllRecords: [ROADMAP, uid(60)].includes(objectUniversalIdentifier),
      canUpdateAllRecords: [ROADMAP, uid(60)].includes(objectUniversalIdentifier),
      canSoftDeleteAllRecords: false,
      canDestroyAllRecords: false,
    })),
  },
});
