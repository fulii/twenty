import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifestOf = (relative) =>
  JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'));
const app = manifestOf('../package.json');
for (const [dependency, pkg] of [
  ['twenty', 'twenty-cli'],
  ['twenty-sdk', 'twenty-sdk'],
  ['twenty-client-sdk', 'twenty-client-sdk'],
]) {
  assert.equal(
    app.devDependencies[dependency],
    manifestOf(`../../../../${pkg}/package.json`).version,
    `align ${dependency} to the merged Twenty release`,
  );
}
const result = JSON.parse(readFileSync(0, 'utf8'));
assert.equal(result.ok, true);
assert.deepEqual(result.warnings, []);
const {
  objects,
  views,
  navigationMenuItems,
  roles,
  logicFunctions,
  commandMenuItems,
  frontComponents,
} = result.data.manifest;
const roadmap = objects.find((o) => o.nameSingular === 'roadmapItem');
const field = (name) => roadmap.fields.find((f) => f.name === name).universalIdentifier;
const board = views.find((v) => v.name === 'Company roadmap'),
  project = views.find((v) => v.name === 'Roadmap by project');
assert.equal(board.mainGroupByFieldMetadataUniversalIdentifier, field('horizon'));
assert.deepEqual(
  board.groups.sort((a, b) => a.position - b.position).map((g) => g.fieldValue),
  ['NOW', 'NEXT', 'LATER', 'UNSCHEDULED'],
);
assert.equal(project.mainGroupByFieldMetadataUniversalIdentifier, field('project'));
assert.equal(project.shouldDisplayGroupsAsTabs, true);
for (const view of [board, project]) {
  assert.ok(
    navigationMenuItems.some((n) => n.viewUniversalIdentifier === view.universalIdentifier),
  );
  const shown = new Set(
    view.fields.filter((f) => f.isVisible).map((f) => f.fieldMetadataUniversalIdentifier),
  );
  for (const name of [
    'project',
    'company',
    'opportunity',
    'priority',
    'outcome',
    'nextAction',
    'decisionOwner',
    'businessBlocker',
    'heldQuestion',
    'ticket',
    'validatedShipment',
  ])
    assert.ok(shown.has(field(name)), `${view.name} omits ${name}`);
}
const reader = roles.find((r) => r.label === 'Shared reference reader');
assert.deepEqual(
  reader.recordsPermissions.objects
    .filter((o) => o.canReadAllRecords)
    .map((o) => o.objectUniversalIdentifier),
  [objects.find((o) => o.nameSingular === 'companyReference').universalIdentifier],
);
assert.ok(
  reader.recordsPermissions.objects.every(
    (o) => !o.canCreateAllRecords && !o.canUpdateAllRecords,
  ),
);
assert.ok(
  logicFunctions.some(
    (f) =>
      f.databaseEventTriggerSettings?.eventName ===
      'messageChannelMessageAssociationMessageFolder.created',
  ),
);
assert.ok(
  logicFunctions.some(
    (f) =>
      f.httpRouteTriggerSettings?.isAuthRequired &&
      f.httpRouteTriggerSettings.path === '/company-desk/action',
  ),
);
assert.equal(commandMenuItems.length, 5);
assert.ok(
  commandMenuItems.every(
    (c) => c.frontComponentUniversalIdentifier === frontComponents[0].universalIdentifier,
  ),
);
console.log(
  'Native roadmap views, project links, commands, sync trigger and selected-reference role verified.',
);
