import { defineLogicFunction } from 'twenty-sdk/define';
import {
  type DatabaseEventPayload,
  type ObjectRecordCreateEvent,
} from 'twenty-sdk/logic-function';
import { uuid } from './lib/contracts.ts';
import { gql, intake, lookup, sourceId } from './lib/crm.ts';
import { sharedMail } from './lib/evidence.ts';

type FolderLink = { messageChannelMessageAssociationId: string; messageFolderId: string };
export const onFolderLink = async (
  event: DatabaseEventPayload<ObjectRecordCreateEvent<FolderLink>>,
) => {
  const projectId = process.env.DESK_AUTODRAFT_PROJECT_ID,
    channel = process.env.DESK_MAIL_CHANNEL_ID;
  const { messageFolderId, messageChannelMessageAssociationId } = event.properties.after;
  if (
    !projectId ||
    !channel ||
    !process.env.DESK_MAIL_FOLDER_ID ||
    messageFolderId !== process.env.DESK_MAIL_FOLDER_ID
  )
    return;
  const { association } = await gql<{
    association: { message: { messageThreadId: string; isDraft: boolean } | null } | null;
  }>(
    'query($id:UUID!,$channel:UUID!){association:messageChannelMessageAssociation(filter:{id:{eq:$id},messageChannelId:{eq:$channel}}){message{messageThreadId isDraft}}}',
    { id: uuid(messageChannelMessageAssociationId), channel: uuid(channel) },
  );
  if (
    !association?.message ||
    association.message.isDraft ||
    !association.message.messageThreadId
  )
    return;
  const source = await sharedMail(association.message.messageThreadId);
  const item = await lookup(sourceId(source.key));
  await intake(source, item ?? { projectId: uuid(projectId) }, 'Twenty mail sync');
};
export default defineLogicFunction({
  universalIdentifier: '9861f6c2-be23-4ede-8a64-000000000050',
  name: 'company-desk-mail-draft',
  description:
    'Draft only from newly synchronized evidence in the one explicitly configured shared folder.',
  timeoutSeconds: 120,
  databaseEventTriggerSettings: {
    eventName: 'messageChannelMessageAssociationMessageFolder.created',
  },
  handler: onFolderLink,
});
