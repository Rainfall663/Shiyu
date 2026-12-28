import { readFile } from 'node:fs/promises';

const directory = new URL('../src/packages/shared/dictionaries/', import.meta.url);
const files = [
  ['subject-codes.v1.json', 'subjectCode'],
  ['region-codes.v1.json', 'regionCode']
];
const codePattern = /^[a-z][a-z0-9_]+$/;
const allRetired = new Set();

for (const [fileName, dictionaryName] of files) {
  const dictionary = JSON.parse(await readFile(new URL(fileName, directory), 'utf8'));
  if (dictionary.dictionary !== dictionaryName || dictionary.version !== '1.0.0' || dictionary.status !== 'active') {
    throw new Error(`Invalid dictionary metadata: ${fileName}`);
  }
  if (!Array.isArray(dictionary.items) || dictionary.items.length === 0) throw new Error(`Dictionary has no items: ${fileName}`);
  if (!Array.isArray(dictionary.retiredCodes)) throw new Error(`retiredCodes is required: ${fileName}`);
  const active = new Set();
  for (const item of dictionary.items) {
    if (!codePattern.test(item.code)) throw new Error(`Invalid code ${item.code} in ${fileName}`);
    if (item.status !== 'active' || !item.name) throw new Error(`Invalid item ${item.code} in ${fileName}`);
    if (active.has(item.code)) throw new Error(`Duplicate active code ${item.code}`);
    active.add(item.code);
  }
  for (const code of dictionary.retiredCodes) {
    if (!codePattern.test(code)) throw new Error(`Invalid retired code ${code} in ${fileName}`);
    if (active.has(code) || allRetired.has(code)) throw new Error(`Reused retired code ${code}`);
    allRetired.add(code);
  }
  for (const item of dictionary.items) {
    if (item.parentCode && !active.has(item.parentCode) && dictionaryName === 'regionCode') {
      throw new Error(`Unknown region parent ${item.parentCode}`);
    }
  }
}

const rules = JSON.parse(await readFile(new URL('region-subject-rules.v1.json', directory), 'utf8'));
if (rules.dictionary !== 'regionSubjectRules' || rules.version !== '1.0.0' || rules.status !== 'active' || rules.defaultEnabled !== true) {
  throw new Error('Invalid region-subject rules metadata');
}
if (!Array.isArray(rules.items) || !Array.isArray(rules.retiredCodes)) throw new Error('Invalid region-subject rules collections');

const fixture = JSON.parse(await readFile(new URL('../src/packages/db/fixtures/v1-minimal.fixture.json', import.meta.url), 'utf8'));
const activeSubjectCodes = new Set(JSON.parse(await readFile(new URL('subject-codes.v1.json', directory), 'utf8')).items.map((item) => item.code));
const activeRegionCodes = new Set(JSON.parse(await readFile(new URL('region-codes.v1.json', directory), 'utf8')).items.map((item) => item.code));
for (const requirement of fixture.requirements) {
  if (requirement.subjectCode && !activeSubjectCodes.has(requirement.subjectCode)) throw new Error(`Fixture uses inactive subject code ${requirement.subjectCode}`);
  if (requirement.regionCode && !activeRegionCodes.has(requirement.regionCode)) throw new Error(`Fixture uses inactive region code ${requirement.regionCode}`);
}

console.log('Dictionary validation passed: subjectCode 1.0.0, regionCode 1.0.0, retired-code protection enabled');
