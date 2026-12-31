import assert from 'node:assert/strict';
import { AssignmentService } from '../dist/nest/assignment.service.js';

const requirementId = 'd1000000-0000-4000-8000-000000000001';
const teacherId = 'd1000000-0000-4000-8000-000000000002';
const applicationId = 'd1000000-0000-4000-8000-000000000003';
const state = { requirement: { id: requirementId, status: '已发布', regionCode: 'region_tianjin_nankai', subjectCode: 'subject_math' }, application: { id: applicationId, requirementId, teacherId, status: '通过', quotedRate: 15000 } };
const context = { get: () => ({ requirementRepository: { getRequirement: async () => state.requirement, lockForAssignment: async () => undefined }, operationRules: { assertEnabled: async () => true }, applicationRepository: { getApplication: async () => state.application, markAssigned: async () => undefined } }) };
const service = new AssignmentService(context);
const assignment = await service.assign(requirementId, teacherId, applicationId);
assert.equal(assignment.status, '待家长确认');
assert.equal(assignment.escrowState, '未托管');
await assert.rejects(service.assign(requirementId, teacherId, applicationId), /已有活跃指派/);
console.log('Assignment memory tests passed');
