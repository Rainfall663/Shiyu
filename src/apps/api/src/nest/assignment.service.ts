import { randomUUID } from 'node:crypto';
import { AuthError } from '@shiyu/auth';
import { resolveTransition, NEW_STATE } from '@shiyu/state-machine';

export interface AssignmentRecord { id: string; requirementId: string; teacherId: string; applicationId: string; status: '待家长确认'; escrowState: '未托管'; quotedRate: number | null; createdAt: number; updatedAt: number; }

export class AssignmentService {
  private readonly assignments = new Map<string, AssignmentRecord>();
  constructor(private readonly context: { get(): any }) {}

  async assign(requirementId: string, teacherId: string, applicationId: string): Promise<AssignmentRecord> {
    const context = this.context.get();
    const requirement = await context.requirementRepository.getRequirement(requirementId);
    if (!requirement) throw new AuthError('NOT_FOUND', '需求不存在');
    if (requirement.status !== '已发布') throw new AuthError('CONFLICT', '只有已发布需求可以指派');
    await context.operationRules.assertEnabled(String(requirement.regionCode), String(requirement.subjectCode));
    const application = await context.applicationRepository.getApplication(applicationId);
    if (!application || application.requirementId !== requirementId || application.teacherId !== teacherId) throw new AuthError('NOT_FOUND', '投递不存在');
    if (application.status !== '通过') throw new AuthError('CONFLICT', '只有已通过投递可以指派');
    const active = [...this.assignments.values()].find((item) => item.requirementId === requirementId);
    if (active) throw new AuthError('CONFLICT', '该需求已有活跃指派');
    resolveTransition({ entity: 'assignment', from: NEW_STATE, event: 'assign', actor: 'admin' });
    if (context.assignmentRepository) return context.assignmentRepository.assign({ requirementId, teacherId, applicationId, quotedRate: application.quotedRate ?? null });
    const now = Math.floor(Date.now() / 1000);
    const record: AssignmentRecord = { id: randomUUID(), requirementId, teacherId, applicationId, status: '待家长确认', escrowState: '未托管', quotedRate: application.quotedRate ?? null, createdAt: now, updatedAt: now };
    this.assignments.set(record.id, record);
    if (context.escrow?.register) {
      const parent = await context.users.findById(requirement.parentId);
      const teacher = await context.users.findById(teacherId);
      await context.escrow.register(record, requirement, parent?.phoneEnc ?? null, teacher?.phoneEnc ?? null);
    }
    if (typeof context.requirementRepository.lockForAssignment === 'function') await context.requirementRepository.lockForAssignment(requirementId);
    if (typeof context.applicationRepository.markAssigned === 'function') await context.applicationRepository.markAssigned(applicationId);
    return { ...record };
  }

  async confirm(assignmentId: string, actor: 'parent' | 'teacher'): Promise<AssignmentRecord> {
    const context = this.context.get();
    if (context.assignmentRepository) return context.assignmentRepository.confirm(assignmentId, actor, actor === 'parent' ? context.parentId : context.teacherId);
    const item = this.assignments.get(assignmentId);
    if (!item) throw new AuthError('NOT_FOUND', '指派不存在');
    const event = actor === 'parent' ? 'parent_confirm' : 'teacher_confirm';
    const next = resolveTransition({ entity: 'assignment', from: item.status, event, actor });
    item.status = next.to as AssignmentRecord['status'];
    item.updatedAt = Math.floor(Date.now() / 1000);
    await context.escrow?.updateStatus?.(assignmentId, item.status);
    return { ...item };
  }

  async reject(assignmentId: string, actor: 'parent' | 'teacher'): Promise<AssignmentRecord> {
    const context = this.context.get();
    if (context.assignmentRepository) return context.assignmentRepository.reject(assignmentId, actor === 'parent' ? context.parentId : context.teacherId);
    const item = this.assignments.get(assignmentId);
    if (!item) throw new AuthError('NOT_FOUND', '指派不存在');
    const next = resolveTransition({ entity: 'assignment', from: item.status, event: 'reject_or_timeout', actor });
    item.status = next.to as AssignmentRecord['status'];
    item.updatedAt = Math.floor(Date.now() / 1000);
    return { ...item };
  }

  async timeout(assignmentId: string): Promise<AssignmentRecord> {
    const item = this.assignments.get(assignmentId);
    if (!item) throw new AuthError('NOT_FOUND', '指派不存在');
    const next = resolveTransition({ entity: 'assignment', from: item.status, event: 'reject_or_timeout', actor: 'system' });
    item.status = next.to as AssignmentRecord['status'];
    item.updatedAt = Math.floor(Date.now() / 1000);
    return { ...item };
  }
}
