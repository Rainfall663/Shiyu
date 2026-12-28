import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface DictionaryItem {
  code: string;
  name: string;
  status: 'active';
  sortOrder?: number;
  level?: 'city' | 'district';
  parentCode?: string;
}

interface DictionaryFile {
  dictionary: 'subjectCode' | 'regionCode';
  version: string;
  status: 'active';
  items: DictionaryItem[];
  retiredCodes: string[];
}

const dictionaryDirectoryCandidates = [
  resolve(dirname(fileURLToPath(import.meta.url)), '../../../../packages/shared/dictionaries'),
  resolve(process.cwd(), 'src/packages/shared/dictionaries')
];
const dictionaryDirectory = dictionaryDirectoryCandidates.find((directory) => existsSync(directory));
if (!dictionaryDirectory) throw new Error('Shared dictionary directory is missing');
const dictionaryRoot = dictionaryDirectory as string;

function readDictionary(fileName: string, expectedName: DictionaryFile['dictionary']): DictionaryFile {
  const file = resolve(dictionaryRoot, fileName);
  const dictionary = JSON.parse(readFileSync(file, 'utf8')) as DictionaryFile;
  if (dictionary.dictionary !== expectedName || dictionary.version !== '1.0.0' || dictionary.status !== 'active') {
    throw new Error(`Unsupported ${expectedName} dictionary version or status`);
  }
  return dictionary;
}

export const subjectDictionary = readDictionary('subject-codes.v1.json', 'subjectCode');
export const regionDictionary = readDictionary('region-codes.v1.json', 'regionCode');

function codeSet(dictionary: DictionaryFile) {
  return new Set(dictionary.items.filter((item) => item.status === 'active').map((item) => item.code));
}

const activeSubjectCodes = codeSet(subjectDictionary);
const activeRegionCodes = codeSet(regionDictionary);
const retiredSubjectCodes = new Set(subjectDictionary.retiredCodes);
const retiredRegionCodes = new Set(regionDictionary.retiredCodes);

export const dictionaryVersions = {
  subjectCode: subjectDictionary.version,
  regionCode: regionDictionary.version
} as const;

export function isActiveDictionaryCode(dictionary: 'subjectCode' | 'regionCode', code: string): boolean {
  return dictionary === 'subjectCode' ? activeSubjectCodes.has(code) : activeRegionCodes.has(code);
}

export function isRetiredDictionaryCode(dictionary: 'subjectCode' | 'regionCode', code: string): boolean {
  return dictionary === 'subjectCode' ? retiredSubjectCodes.has(code) : retiredRegionCodes.has(code);
}

export function dictionaryLabel(dictionary: 'subjectCode' | 'regionCode', code: string): string | null {
  const source = dictionary === 'subjectCode' ? subjectDictionary : regionDictionary;
  return source.items.find((item) => item.code === code)?.name ?? null;
}
