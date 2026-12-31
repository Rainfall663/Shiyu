export type MachineEntity = 'requirement' | 'application' | 'assignment' | 'trialSession' | 'matchRun' | 'ranking';
export type ActorRole = 'parent' | 'teacher' | 'admin' | 'system';

export const NEW_STATE = '__NEW__' as const;

export interface TransitionRequest {
  entity: MachineEntity;
  from: string;
  event: string;
  actor: ActorRole;
}

export interface TransitionResult {
  entity: MachineEntity;
  event: string;
  actor: ActorRole;
  from: string;
  to: string;
}

interface TransitionRule {
  entity: MachineEntity;
  from: readonly string[];
  event: string;
  to: string;
  actors: readonly ActorRole[];
}

const adminActors: readonly ActorRole[] = ['admin', 'system'];

const transitionRules: readonly TransitionRule[] = [
  { entity: 'requirement', from: [NEW_STATE, '草稿'], event: 'publish', to: '已发布', actors: ['parent', 'admin'] },
  { entity: 'requirement', from: ['已发布'], event: 'assign', to: '已锁定', actors: ['admin'] },
  { entity: 'requirement', from: ['已锁定'], event: 'trial_failed_requeue', to: '已发布', actors: ['system'] },
  { entity: 'requirement', from: ['已锁定'], event: 'trial_success_complete', to: '已完成', actors: ['system'] },
  { entity: 'requirement', from: ['已发布'], event: 'expire', to: '已过期', actors: ['system'] },
  { entity: 'requirement', from: ['草稿', '已发布'], event: 'parent_cancel', to: '已关闭', actors: ['parent'] },
  { entity: 'requirement', from: ['已锁定'], event: 'settlement_close', to: '已关闭', actors: ['system'] },
  { entity: 'requirement', from: ['已锁定'], event: 'w1_debt_ban', to: '已封禁', actors: adminActors },
  { entity: 'requirement', from: ['已发布'], event: 'moderation_close', to: '已关闭', actors: ['admin'] },
  { entity: 'requirement', from: ['草稿', '已发布'], event: 'guardian_revoke_close', to: '已关闭', actors: ['parent', 'system'] },

  { entity: 'assignment', from: [NEW_STATE], event: 'assign', to: '待家长确认', actors: ['admin'] },
  { entity: 'assignment', from: ['待家长确认'], event: 'parent_confirm', to: '待教员确认', actors: ['parent'] },
  { entity: 'assignment', from: ['待教员确认'], event: 'teacher_confirm', to: '待支付', actors: ['teacher'] },
  { entity: 'assignment', from: ['待家长确认', '待教员确认'], event: 'reject_or_timeout', to: '已终止', actors: ['parent', 'teacher', 'system'] },
  { entity: 'assignment', from: ['待教员确认'], event: 'deposit_required', to: '待押金', actors: ['system'] },
  { entity: 'assignment', from: ['待押金'], event: 'deposit_completed', to: '待支付', actors: ['parent', 'system'] },
  { entity: 'assignment', from: ['待押金'], event: 'deposit_timeout_or_abandon', to: '已终止', actors: ['parent', 'system'] },
  { entity: 'assignment', from: ['待支付'], event: 'escrow_confirmed', to: '对接中', actors: ['admin', 'system'] },
  { entity: 'assignment', from: ['待支付'], event: 'teacher_abandon', to: '已终止', actors: ['teacher', 'system'] },
  { entity: 'assignment', from: ['对接中'], event: 'trial_success', to: '已完成', actors: ['system'] },
  { entity: 'assignment', from: ['对接中'], event: 'trial_not_converted', to: '已终止', actors: ['parent', 'teacher', 'system'] },

  { entity: 'trialSession', from: [NEW_STATE], event: 'submit_time', to: '待教员确认时段', actors: ['parent'] },
  { entity: 'trialSession', from: ['待教员确认时段'], event: 'teacher_confirm_time', to: '待开课', actors: ['teacher'] },
  { entity: 'trialSession', from: ['待教员确认时段'], event: 'cancel_before_start', to: '已取消', actors: ['parent', 'teacher', 'system'] },
  { entity: 'trialSession', from: ['待开课'], event: 'both_started', to: '试课中·第1小时', actors: ['system'] },
  { entity: 'trialSession', from: ['待开课'], event: 'only_parent_started', to: '已取消(S6挂起)', actors: ['system'] },
  { entity: 'trialSession', from: ['待开课'], event: 'only_teacher_started', to: '已取消', actors: ['system'] },
  { entity: 'trialSession', from: ['待开课'], event: 'neither_started', to: '已取消', actors: ['system'] },
  { entity: 'trialSession', from: ['试课中·第1小时'], event: 'stop_or_teacher_end_hour1', to: '已结束·未签约', actors: ['parent', 'teacher'] },
  { entity: 'trialSession', from: ['试课中·第1小时'], event: 'hour1_reached', to: '边界待确认', actors: ['system'] },
  { entity: 'trialSession', from: ['边界待确认'], event: 'both_continue', to: '试课中·第2小时', actors: ['parent', 'teacher', 'system'] },
  { entity: 'trialSession', from: ['边界待确认'], event: 'boundary_decline_or_timeout', to: '已结束·未签约', actors: ['parent', 'teacher', 'system'] },
  { entity: 'trialSession', from: ['试课中·第2小时'], event: 'hour2_end_or_parent_stop', to: '已结束·待支付', actors: ['parent', 'system'] },
  { entity: 'trialSession', from: ['试课中·第2小时'], event: 'teacher_end_hour2', to: '已结束·未签约（S7）', actors: ['teacher'] },
  { entity: 'trialSession', from: ['已结束·待支付'], event: 'payment_confirmed', to: '待申报', actors: ['parent', 'admin', 'system'] },
  { entity: 'trialSession', from: ['已结束·待支付'], event: 'payment_overdue_review', to: '待欠费复核', actors: ['system'] },
  { entity: 'trialSession', from: ['待欠费复核'], event: 'arrears_claim_open', to: '白嫖申报中', actors: ['admin'] },
  { entity: 'trialSession', from: ['待欠费复核'], event: 'arrears_not_confirmed', to: '已结束·未签约', actors: ['admin'] },
  { entity: 'trialSession', from: ['白嫖申报中'], event: 'w1_finalized', to: '已结束·未签约', actors: ['admin', 'system'] },
  { entity: 'trialSession', from: ['待申报'], event: 'both_success', to: '已结束·已签约', actors: ['system'] },
  { entity: 'trialSession', from: ['待申报'], event: 'single_declaration', to: '待对方响应', actors: ['parent', 'teacher'] },
  { entity: 'trialSession', from: ['待对方响应'], event: 'counter_confirm_success', to: '已结束·已签约', actors: ['parent', 'teacher', 'system'] },
  { entity: 'trialSession', from: ['待对方响应'], event: 'counter_confirm_failure', to: '已结束·未签约', actors: ['parent', 'teacher', 'system'] },
  { entity: 'trialSession', from: ['待对方响应'], event: 'counter_dispute', to: 'R1', actors: ['parent', 'teacher', 'system'] },
  { entity: 'trialSession', from: ['待对方响应'], event: 'counter_timeout', to: '已结束·未签约', actors: ['system'] },

  { entity: 'matchRun', from: [NEW_STATE], event: 'trigger', to: '运行中', actors: ['admin'] },
  { entity: 'matchRun', from: ['运行中'], event: 'complete', to: '已完成', actors: ['system'] },
  { entity: 'matchRun', from: ['运行中'], event: 'fail', to: '失败', actors: ['system', 'admin'] },
  { entity: 'matchRun', from: ['运行中'], event: 'cancel', to: '已取消', actors: ['admin'] },

  { entity: 'ranking', from: [NEW_STATE], event: 'trigger', to: '运行中', actors: ['admin'] },
  { entity: 'ranking', from: ['运行中'], event: 'complete', to: '已完成', actors: ['system'] },
  { entity: 'ranking', from: ['运行中'], event: 'degrade', to: '降级', actors: ['system'] },
  { entity: 'ranking', from: ['降级'], event: 'retry', to: '运行中', actors: ['system'] },
  { entity: 'ranking', from: ['降级'], event: 'exhaust', to: '失败', actors: ['system'] },
  { entity: 'ranking', from: ['运行中', '降级', '已完成', '失败'], event: 'archive', to: '已存档', actors: ['system'] }
];

export function resolveTransition(request: TransitionRequest): TransitionResult {
  const rule = transitionRules.find(
    (candidate) =>
      candidate.entity === request.entity &&
      candidate.event === request.event &&
      candidate.from.includes(request.from) &&
      candidate.actors.includes(request.actor)
  );

  if (!rule) {
    throw new Error(
      `Invalid state transition: ${request.entity}.${request.event} from ${request.from} by ${request.actor}`
    );
  }

  return {
    entity: request.entity,
    event: request.event,
    actor: request.actor,
    from: request.from,
    to: rule.to
  };
}

export function listTransitions(entity: MachineEntity, from: string): ReadonlyArray<TransitionResult> {
  return transitionRules
    .filter((rule) => rule.entity === entity && rule.from.includes(from))
    .flatMap((rule) =>
      rule.actors.map((actor) => ({
        entity,
        event: rule.event,
        actor,
        from,
        to: rule.to
      }))
    );
}
