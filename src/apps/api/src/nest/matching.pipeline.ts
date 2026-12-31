import { createHash } from 'node:crypto';

export const MATCHING_VERSION = 'l1-l3-1.0.0';
export const MATCHING_DEDUP_MINUTES = 10;
export const MATCHING_MAPPING_VERSIONS = Object.freeze({ subjectCode: '1.0.0', regionCode: '1.0.0', grade: '1.0.0' });
export const MATCHING_PARAMS = Object.freeze({
  version: MATCHING_VERSION,
  dedupMinutes: MATCHING_DEDUP_MINUTES,
  degradeThreshold: 3,
  homeDistanceKm: 25,
  degradedDistanceKm: 40,
  priceTolerance: 1.15,
  weights: { subject: 35, time: 25, distance: 15, price: 10, will: 10, credit: 5 },
  embeddingModel: 'fixture-embedding-1024',
  embeddingDimensions: 1024
});

export interface TimeSlot { dow: number; start: string; end: string }
export type Gender = '男' | '女';

export interface MatchingRequirement {
  id: string;
  status: string;
  version: number;
  subjectCode: string | null;
  grade: string | null;
  regionCode: string | null;
  serviceMode: string | null;
  listType: string | null;
  hourlyRate: number | null;
  sessionHours: number | null;
  weeklyFreq: number | null;
  totalSessions: number | null;
  freqMin?: number | null;
  timeReq?: TimeSlot[] | null;
  genderPref?: Gender | '不限' | null;
  schoolPref?: string | null;
  detail?: string | null;
}

export interface MatchingTeacher {
  teacherId: string;
  status: string;
  subjects: string[];
  gradeRange: string[];
  serviceModes: string[];
  availability: TimeSlot[];
  regionCode: string | null;
  geoLat: number | null;
  geoLng: number | null;
  expectedPrice: number | null;
  creditScore: number | null;
  certificationStatus: string | null;
  isListed: boolean;
  schoolTags: string[];
  gender?: Gender | null;
  applicationStatus?: string | null;
  viewed?: boolean;
  hasActiveAssignment?: boolean;
  embedding?: number[] | null;
  text?: string;
}

export interface PipelineCandidate {
  teacherId: string;
  sawRank: number;
  finalRank: number;
  totalScore: number;
  subscores: Record<string, unknown>;
  reason: string;
  warnings: string[];
  degradedFlags: string[];
  outcome: '未处理';
}

export interface PipelineResult {
  candidates: PipelineCandidate[];
  degradedStages: string[];
  counterfactuals: { budgetPlus25Percent: number; distance40km: number };
  config: typeof MATCHING_PARAMS;
}

const SUBJECT_ADJACENCY: Record<string, string[]> = {
  math: ['physics', 'chemistry', 'olympiad_math', 'programming'],
  physics: ['math', 'chemistry'],
  chemistry: ['math', 'physics'],
  chinese: ['history', 'geography', 'politics'],
  history: ['chinese', 'geography', 'politics'],
  geography: ['chinese', 'history', 'politics'],
  politics: ['chinese', 'history', 'geography'],
  biology: ['chemistry'],
  english: []
};

const REGION_CENTROIDS: Record<string, [number, number]> = {
  region_tianjin: [39.084, 117.201],
  region_tianjin_nankai: [39.113, 117.151]
};

const SLOT_TEMPLATES: Record<string, TimeSlot[]> = {
  工作日晚: [1, 2, 3, 4, 5].map((dow) => ({ dow, start: '19:00', end: '21:30' })),
  周六上午: [{ dow: 6, start: '09:00', end: '12:00' }],
  周六下午: [{ dow: 6, start: '14:00', end: '18:00' }],
  周六晚上: [{ dow: 6, start: '19:00', end: '21:30' }],
  周日上午: [{ dow: 7, start: '09:00', end: '12:00' }],
  周日下午: [{ dow: 7, start: '14:00', end: '18:00' }],
  周日晚上: [{ dow: 7, start: '19:00', end: '21:30' }],
  假期白天: [6, 7].map((dow) => ({ dow, start: '09:00', end: '18:00' }))
};

export function normalizeTimeSlots(values: unknown): TimeSlot[] {
  if (!Array.isArray(values)) return [];
  const result: TimeSlot[] = [];
  for (const value of values) {
    if (typeof value === 'string') {
      result.push(...(SLOT_TEMPLATES[value] ?? []));
      continue;
    }
    if (!value || typeof value !== 'object') continue;
    const slot = value as Record<string, unknown>;
    const dow = Number(slot.dow);
    const start = String(slot.start ?? '');
    const end = String(slot.end ?? '');
    if (!Number.isInteger(dow) || dow < 1 || dow > 7 || !/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) continue;
    if (toMinutes(end) <= toMinutes(start)) continue;
    result.push({ dow, start, end });
  }
  return result;
}

function toMinutes(value: string): number {
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

export function timeOverlapHours(requirementSlots: TimeSlot[], teacherSlots: TimeSlot[]): { overlapHours: number; requiredHours: number } {
  let overlapMinutes = 0;
  let requiredMinutes = 0;
  for (let dow = 1; dow <= 7; dow += 1) {
    const req = mergeIntervals(requirementSlots.filter((s) => s.dow === dow).map((s) => [toMinutes(s.start), toMinutes(s.end)] as [number, number]));
    const tea = mergeIntervals(teacherSlots.filter((s) => s.dow === dow).map((s) => [toMinutes(s.start), toMinutes(s.end)] as [number, number]));
    for (const [start, end] of req) requiredMinutes += end - start;
    for (const [aStart, aEnd] of req) {
      for (const [bStart, bEnd] of tea) {
        const start = Math.max(aStart, bStart);
        const end = Math.min(aEnd, bEnd);
        if (end > start) overlapMinutes += end - start;
      }
    }
  }
  return { overlapHours: Math.round((overlapMinutes / 60) * 100) / 100, requiredHours: Math.round((requiredMinutes / 60) * 100) / 100 };
}

export function gradeOrdinalRange(value: string): number[] {
  const text = String(value ?? '').trim();
  if (!text) return [];
  if (text === '学前') return [0];
  if (text === '其他') return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  if (text === '小学') return [1, 2, 3, 4, 5, 6];
  if (text === '初中' || text === '初一以下' || text === '初级中学') return [7, 8, 9];
  if (text === '高中' || text === '高级中学') return [10, 11, 12];
  const chinese: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
  const primary = text.match(/^小学([一二三四五六1-6])$/);
  if (primary) { const n = chinese[primary[1]] ?? Number(primary[1]); return [n]; }
  const junior = text.match(/^初([一二三1-3])$/);
  if (junior) { const n = chinese[junior[1]] ?? Number(junior[1]); return [6 + n]; }
  const senior = text.match(/^高([一二三1-3])$/);
  if (senior) { const n = chinese[senior[1]] ?? Number(senior[1]); return [9 + n]; }
  const numeric = text.match(/^(1[0-2]|[1-9])$/);
  if (numeric) return [Number(numeric[1])];
  return [];
}

function gradeMatches(requirementGrade: string | null, teacherRanges: string[]): boolean {
  const required = gradeOrdinalRange(requirementGrade ?? '');
  if (required.length === 0) return true;
  const allowed = new Set<number>();
  for (const range of teacherRanges) for (const ordinal of gradeOrdinalRange(range)) allowed.add(ordinal);
  for (const target of required) {
    if (allowed.has(target)) return true;
    for (const ordinal of allowed) if (Math.abs(ordinal - target) <= 1) return true;
  }
  return false;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const radius = 6371;
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(a)));
}

function regionCentroid(regionCode: string | null): [number, number] | null {
  return regionCode && REGION_CENTROIDS[regionCode] ? REGION_CENTROIDS[regionCode] : null;
}

export function cosineSimilarity(a: number[], b: number[]): number | null {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return null;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index += 1) {
    dot += a[index] * b[index];
    normA += a[index] * a[index];
    normB += b[index] * b[index];
  }
  if (normA === 0 || normB === 0) return null;
  return Math.max(-1, Math.min(1, dot / Math.sqrt(normA * normB)));
}

/** Deterministic local fixture embedding: hashed lexical features, 1024 dimensions, L2-normalized. */
export function fixtureEmbedding(text: string, dimensions = MATCHING_PARAMS.embeddingDimensions): number[] {
  const vector = new Array<number>(dimensions).fill(0);
  const normalized = String(text ?? '').toLowerCase();
  const tokens = normalized.match(/[a-z0-9]+|[\u4e00-\u9fff]/g) ?? [];
  const features: string[] = [...tokens];
  for (let index = 0; index + 1 < tokens.length; index += 1) features.push(`${tokens[index]}${tokens[index + 1]}`);
  for (const feature of features) {
    const digest = createHash('sha256').update(feature, 'utf8').digest();
    const slot = digest.readUInt32BE(0) % dimensions;
    const sign = (digest.readUInt8(4) & 1) === 0 ? 1 : -1;
    vector[slot] += sign;
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return norm === 0 ? vector : vector.map((value) => value / norm);
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function subjectAccepted(requirementSubject: string | null, teacher: MatchingTeacher): boolean {
  if (!requirementSubject) return false;
  const canonical = (value: string) => value.replace(/^subject_/, '');
  const required = canonical(requirementSubject);
  const owned = teacher.subjects.map(canonical);
  if (owned.includes(required)) return true;
  return (SUBJECT_ADJACENCY[required] ?? []).some((adjacent) => owned.includes(adjacent));
}

function schoolPreferenceScore(schoolPref: string | null | undefined, teacher: MatchingTeacher): number {
  if (!schoolPref || schoolPref === '不限') return 1;
  if (schoolPref === '本校优先') return teacher.schoolTags.some((tag) => ['本校', '师范类', '985', '211'].includes(tag)) ? 1 : 0.7;
  return teacher.schoolTags.includes(schoolPref) ? 1 : 0.7;
}

function willScore(status: string | null | undefined, viewed: boolean | undefined): number {
  if (status === '通过') return 100;
  if (status === '待审') return 90;
  if (viewed) return 50;
  return 40;
}

interface Stage { name: string; relaxGender: boolean; relaxDistance: boolean; relaxGrade: boolean; flags: string[] }
const STAGES: Stage[] = [
  { name: 'L0', relaxGender: false, relaxDistance: false, relaxGrade: false, flags: [] },
  { name: 'L1', relaxGender: true, relaxDistance: false, relaxGrade: false, flags: ['L1_GENDER_SOFT'] },
  { name: 'L2', relaxGender: true, relaxDistance: true, relaxGrade: false, flags: ['L1_GENDER_SOFT', 'L2_DISTANCE_40KM'] },
  { name: 'L3', relaxGender: true, relaxDistance: true, relaxGrade: true, flags: ['L1_GENDER_SOFT', 'L2_DISTANCE_40KM', 'L3_GRADE_RELEASED'] }
];

function evaluateStage(requirement: MatchingRequirement, teachers: MatchingTeacher[], requirementEmbedding: number[] | null, stage: Stage, budgetMultiplier: number = 1, distanceKm: number = MATCHING_PARAMS.homeDistanceKm): PipelineCandidate[] {
  const candidates: Array<PipelineCandidate & { sawScore: number }> = [];
  const network = requirement.serviceMode === '网络';
  const reqSlots = normalizeTimeSlots(requirement.timeReq ?? []);
  const reqCentroid = regionCentroid(requirement.regionCode);
  const reqGrade = requirement.grade ?? '';
  for (const teacher of teachers) {
    if (teacher.status !== '正常' || teacher.certificationStatus !== '通过' || !teacher.isListed) continue;
    if (teacher.hasActiveAssignment) continue;
    if (teacher.applicationStatus && ['拒绝', '被指派', '已匹配他人'].includes(teacher.applicationStatus)) continue;
    if (!subjectAccepted(requirement.subjectCode, teacher)) continue;
    if (!stage.relaxGrade && !gradeMatches(reqGrade, teacher.gradeRange)) continue;
    if (!requirement.serviceMode || !teacher.serviceModes.includes(requirement.serviceMode)) continue;
    const time = timeOverlapHours(reqSlots, normalizeTimeSlots(teacher.availability));
    const needFreq = requirement.listType === '频课' ? (requirement.weeklyFreq ?? 1) : (requirement.freqMin ?? 1);
    const sessionHours = requirement.sessionHours ?? 1;
    if (reqSlots.length > 0) {
      const fitSessions = Math.floor((time.overlapHours + 1e-9) / sessionHours);
      if (fitSessions < needFreq) continue;
    }
    const requiredGender = requirement.genderPref && requirement.genderPref !== '不限' ? requirement.genderPref : null;
    const genderMismatch = requiredGender !== null && teacher.gender !== requiredGender;
    if (genderMismatch && !stage.relaxGender) continue;
    if (requirement.hourlyRate !== null && requirement.hourlyRate !== undefined) {
      const priceCeiling = budgetMultiplier > 1 ? budgetMultiplier : MATCHING_PARAMS.priceTolerance;
      if (teacher.expectedPrice !== null && teacher.expectedPrice !== undefined && teacher.expectedPrice > requirement.hourlyRate * priceCeiling) continue;
    }
    let distance: number | null = null;
    if (!network) {
      const teacherCoords = teacher.geoLat !== null && teacher.geoLng !== null ? [teacher.geoLat, teacher.geoLng] as [number, number] : regionCentroid(teacher.regionCode);
      if (reqCentroid && teacherCoords) distance = haversineKm(reqCentroid[0], reqCentroid[1], teacherCoords[0], teacherCoords[1]);
      const effectiveDistanceKm = Math.max(distanceKm, stage.relaxDistance ? MATCHING_PARAMS.degradedDistanceKm : 0);
      if (distance !== null && distance > effectiveDistanceKm) continue;
    }
    const warnings: string[] = [];
    let sSubject = 100 * schoolPreferenceScore(requirement.schoolPref, teacher);
    const sTime = reqSlots.length > 0 && time.requiredHours > 0 ? (time.overlapHours / time.requiredHours) * 100 : 50;
    if (reqSlots.length === 0) warnings.push('TIME_REQ_MISSING_NEUTRAL');
    let sDistance = 0;
    if (!network) {
      if (distance === null) { sDistance = 50; warnings.push('TEACHER_LOCATION_MISSING_NEUTRAL'); }
      else if (distance <= 2) sDistance = 100;
      else if (distance <= 5) sDistance = 90;
      else if (distance <= 10) sDistance = 75;
      else if (distance <= 15) sDistance = 55;
      else if (distance <= 25) sDistance = 35;
      else sDistance = 20;
    }
    let sPrice = 70;
    const budget = requirement.hourlyRate;
    const expected = teacher.expectedPrice;
    if (budget !== null && budget !== undefined && expected !== null && expected !== undefined) {
      if (expected <= budget) sPrice = 100;
      else sPrice = Math.max(70, 100 - 30 * ((expected - budget) / (0.15 * budget)));
    }
    const sWill = willScore(teacher.applicationStatus, teacher.viewed);
    const sCredit = Math.max(0, Math.min(100, teacher.creditScore ?? 85));
    const fitSessions = Math.floor((time.overlapHours + 1e-9) / sessionHours);
    const weights = network ? { ...MATCHING_PARAMS.weights, distance: 0 } : { ...MATCHING_PARAMS.weights };
    const weightSum = weights.subject + weights.time + weights.distance + weights.price + weights.will + weights.credit;
    let saw = (sSubject * weights.subject + sTime * weights.time + sDistance * weights.distance + sPrice * weights.price + sWill * weights.will + sCredit * weights.credit) / weightSum;
    if (genderMismatch) saw = Math.max(0, saw - 30);
    let semanticCosine = 0.5;
    let semanticDelta = 0;
    let semanticAvailable = false;
    if (requirementEmbedding && teacher.embedding) {
      const similarity = cosineSimilarity(requirementEmbedding, teacher.embedding);
      if (similarity !== null) {
        semanticCosine = Math.max(0, Math.min(1, similarity));
        semanticDelta = 10 * semanticCosine - 5;
        semanticAvailable = true;
      }
    }
    if (!semanticAvailable) warnings.push('SEMANTIC_MISSING_NEUTRAL');
    const totalScore = round2(Math.max(0, Math.min(100, saw + semanticDelta)));
    const flags = [...stage.flags];
    if (teacher.viewed === undefined) warnings.push('VIEW_EVIDENCE_MISSING');
    const reason = `科目匹配；时间重叠${time.overlapHours}h；${network ? '网络授课' : `距离${distance === null ? '未知' : distance.toFixed(1) + 'km'}`}；语义${round2(semanticCosine)}`.slice(0, 256);
    candidates.push({
      teacherId: teacher.teacherId,
      sawRank: 0,
      finalRank: 0,
      totalScore,
      sawScore: round2(saw),
      subscores: {
        s_subj: round2(sSubject), s_time: round2(sTime), s_dist: round2(sDistance), s_price: round2(sPrice), s_will: sWill, s_credit: round2(sCredit),
        semanticCosine: round2(semanticCosine), semanticDelta: round2(semanticDelta), sawScore: round2(saw), membershipBonus: 0, distanceKm: distance === null ? null : round2(distance),
        overlapHours: time.overlapHours, requiredHours: time.requiredHours, fitSessions,
        semDelta: round2(semanticDelta), deltaS: round2(semanticDelta), A: fitSessions, H_I: time.overlapHours,
        H_R: time.requiredHours, memberBonus: 0
      },
      reason,
      warnings,
      degradedFlags: flags,
      outcome: '未处理'
    });
  }
  const bySaw = [...candidates].sort((a, b) => b.sawScore - a.sawScore || a.teacherId.localeCompare(b.teacherId));
  bySaw.forEach((candidate, index) => { candidate.sawRank = index + 1; });
  const byFinal = [...candidates].sort((a, b) => b.totalScore - a.totalScore || a.teacherId.localeCompare(b.teacherId));
  byFinal.forEach((candidate, index) => { candidate.finalRank = index + 1; });
  return byFinal.map(({ sawScore: _sawScore, ...candidate }) => candidate);
}

export function runMatchingPipeline(input: { requirement: MatchingRequirement; teachers: MatchingTeacher[]; requirementEmbedding?: number[] | null }): PipelineResult {
  const { requirement, teachers } = input;
  // Embedding vectors are produced by an embedding provider (fixture provider in tests/reproduction mode).
  // Per PRD error handling, a missing vector must contribute semantic correction 0 (cos=0.5 -> delta 0),
  // never be synthesized implicitly inside the scoring pipeline.
  const requirementEmbedding = input.requirementEmbedding ?? null;
  const withEmbeddings = teachers.map((teacher) => ({
    ...teacher,
    embedding: Array.isArray(teacher.embedding) && teacher.embedding.length > 0 ? teacher.embedding : null
  }));
  let chosen: PipelineCandidate[] = [];
  let chosenStage = STAGES[0];
  for (const stage of STAGES) {
    const candidates = evaluateStage(requirement, withEmbeddings, requirementEmbedding, stage);
    if (candidates.length >= MATCHING_PARAMS.degradeThreshold || stage.name === 'L3') {
      chosen = candidates;
      chosenStage = stage;
      break;
    }
  }
  const counterfactuals = {
    budgetPlus25Percent: evaluateStage(requirement, withEmbeddings, requirementEmbedding, STAGES[0], 1.25).length,
    distance40km: evaluateStage(requirement, withEmbeddings, requirementEmbedding, STAGES[0], 1, MATCHING_PARAMS.degradedDistanceKm).length
  };
  return { candidates: chosen, degradedStages: chosenStage.flags, counterfactuals, config: MATCHING_PARAMS };
}

/** Canonical JSON used for run snapshots and cache fingerprints (stable key order). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}
