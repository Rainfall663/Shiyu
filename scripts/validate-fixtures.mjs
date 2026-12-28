import { readFile } from 'node:fs/promises';

const fileUrl = new URL('../src/packages/db/fixtures/v1-minimal.fixture.json', import.meta.url);
const fixture = JSON.parse(await readFile(fileUrl, 'utf8'));

const requiredCollections = [
  'users',
  'childProfiles',
  'guardianConsents',
  'requirements',
  'depositAccounts',
  'trialSessions',
  'fundOperations',
  'riskSignals'
];

if (fixture.persisted !== false) {
  throw new Error('Fixture must declare persisted=false');
}

for (const collection of requiredCollections) {
  if (!Array.isArray(fixture[collection]) || fixture[collection].length === 0) {
    throw new Error(`Fixture collection is missing or empty: ${collection}`);
  }
}

const ids = new Set();
for (const collection of requiredCollections) {
  for (const item of fixture[collection]) {
    if (item.id) {
      if (ids.has(item.id)) throw new Error(`Duplicate fixture id: ${item.id}`);
      ids.add(item.id);
    }
  }
}

const exists = (collection, id) => fixture[collection].some((item) => item.id === id);
for (const child of fixture.childProfiles) {
  if (!exists('users', child.parentId)) throw new Error(`Unknown child parent: ${child.parentId}`);
}
for (const consent of fixture.guardianConsents) {
  if (!exists('users', consent.parentId)) throw new Error(`Unknown consent parent: ${consent.parentId}`);
  if (!exists('childProfiles', consent.childProfileId)) throw new Error(`Unknown consent child: ${consent.childProfileId}`);
}
for (const requirement of fixture.requirements) {
  if (!exists('users', requirement.parentId)) throw new Error(`Unknown requirement parent: ${requirement.parentId}`);
  if (!exists('childProfiles', requirement.childProfileId)) throw new Error(`Unknown requirement child: ${requirement.childProfileId}`);
  if (!exists('guardianConsents', requirement.guardianConsentId)) throw new Error(`Unknown requirement consent: ${requirement.guardianConsentId}`);
}
for (const deposit of fixture.depositAccounts) {
  if (!exists('requirements', deposit.requirementId)) throw new Error(`Unknown deposit requirement: ${deposit.requirementId}`);
}
for (const trial of fixture.trialSessions) {
  if (!exists('requirements', trial.requirementId)) throw new Error(`Unknown trial requirement: ${trial.requirementId}`);
  if (!exists('users', trial.teacherId)) throw new Error(`Unknown trial teacher: ${trial.teacherId}`);
}

console.log(`Fixture check passed: ${ids.size} unique entities and references`);
