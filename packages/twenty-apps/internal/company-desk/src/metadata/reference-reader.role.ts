import {
  defineRole,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS as standard,
} from 'twenty-sdk/define';
import { ROADMAP, uid } from './ids';

const deny = {
  canReadAllRecords: false,
  canCreateAllRecords: false,
  canUpdateAllRecords: false,
  canSoftDeleteAllRecords: false,
  canDestroyAllRecords: false,
};
export default defineRole({
  universalIdentifier: uid(64),
  label: 'Shared reference reader',
  canBeAssignedToApiKeys: true,
  canBeAssignedToUsers: false,
  canBeAssignedToAgents: false,
  canUpdateAllSettings: false,
  canAccessAllTools: false,
  canAccessAllAgentChatChannels: false,
  recordsPermissions: {
    ...deny,
    objects: [
      { ...deny, objectUniversalIdentifier: uid(60), canReadAllRecords: true },
      // Messaging and activity system objects can have different implicit grants from ordinary CRM objects.
      ...[
        ROADMAP,
        standard.message,
        standard.messageThread,
        standard.messageParticipant,
        standard.messageChannelMessageAssociation,
        standard.messageChannelMessageAssociationMessageFolder,
        standard.note,
        standard.noteTarget,
        standard.task,
        standard.taskTarget,
        standard.attachment,
        standard.timelineActivity,
      ].map((object) => ({
        ...deny,
        objectUniversalIdentifier:
          typeof object === 'string' ? object : object.universalIdentifier,
      })),
    ],
  },
});
