import { writeFileSync } from 'node:fs';

const id = process.argv[2];
if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id ?? '')) {
  throw new Error(
    'Pass the universalIdentifier of the existing Project object (not a record ID).',
  );
}
writeFileSync(
  new URL('./src/project-binding.json', import.meta.url),
  JSON.stringify(id.toLowerCase()),
);
