import { defineApplication } from 'twenty-sdk/define';
import { uid } from './metadata/ids';

const setting = (slot: number, label: string, description: string) => ({
  universalIdentifier: uid(slot),
  label,
  description,
});
export default defineApplication({
  universalIdentifier: uid(3),
  displayName: 'Company desk',
  description: 'Shared project outcomes, selected evidence and reviewed engineering handoffs.',
  applicationVariables: {
    DESK_MAIL_CHANNEL_ID: setting(
      100,
      'Shared mail channel ID',
      'Only explicitly selected threads in this shared Google channel are eligible.',
    ),
    DESK_MAIL_FOLDER_ID: setting(
      101,
      'Allowed mail folder ID',
      'Required. Only messages in this existing synced folder can become evidence.',
    ),
    DESK_DISCORD_CHANNELS: setting(
      102,
      'Allowed Discord channels',
      'Comma-separated guild/channel IDs. Empty disables Discord evidence.',
    ),
    DESK_AUTODRAFT_PROJECT_ID: setting(
      109,
      'Enable shared-folder drafts for project ID',
      'Opt in to draft-only intake on newly synced folder links. Empty disables it; no backfill.',
    ),
    DESK_CM_PROJECT_ID: setting(
      103,
      'Delivery project record ID',
      'Only this existing brand project may hand off engineering work.',
    ),
    DESK_CM_WORKSPACE_ID: setting(
      104,
      'Delivery workspace ID',
      'The one allowed delivery workspace for this pilot.',
    ),
    DESK_CM_URL: setting(
      105,
      'Delivery service URL',
      'Base URL of the configured delivery service.',
    ),
    DESK_CM_TOKEN: {
      ...setting(106, 'Delivery token', 'Workspace-bound roadmap-only token.'),
      isSecret: true,
    },
    DESK_APPROVERS: setting(
      107,
      'Approved partner member IDs',
      'Explicitly authorized workspace member UUIDs, comma-separated. Empty disables dispatch.',
    ),
    DESK_ACCOUNTANT_COMPANY: setting(
      108,
      'Accounting company key',
      'Operator-selected accounting company key. Empty disables partner export.',
    ),
  },
});
