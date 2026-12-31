/**
 * 审批状态机定义（蓝图 §3.6 二 / S2-b 最小样板）：
 * 7 状态：draft → pending_dept → pending_engineering → pending_committee → approved / rejected → archived。
 * 状态/动作/角色/守卫全部显式声明，由 kernel/state-machine 通用 runtime 执行（本文件豁免行数门禁）。
 * 角色基于 actor.role（主角色）：admin / engineer 可参与科室与工程节点，终审（委员会）仅 admin；归档仅 admin。
 * 审批凭证 = operator_id + 时间 + 意见（不做伪电子签名）。
 */
import type { StateMachineDefinition } from '../../../kernel/state-machine.js';

export const APPROVAL_STATUSES = [
  'draft',
  'pending_dept',
  'pending_engineering',
  'pending_committee',
  'approved',
  'rejected',
  'archived',
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_NODES = ['dept', 'engineering', 'committee'] as const;
export type ApprovalNode = (typeof APPROVAL_NODES)[number];

export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = {
  draft: '草稿',
  pending_dept: '待科室审批',
  pending_engineering: '待工程审批',
  pending_committee: '待委员会审批',
  approved: '已通过',
  rejected: '已驳回',
  archived: '已归档',
};

export const APPROVAL_NODE_LABELS: Record<ApprovalNode, string> = {
  dept: '科室审批',
  engineering: '工程审批',
  committee: '委员会终审',
};

/** 状态 → 当前节点（与 0003 迁移 CHECK approval_applications_node_matches_status 一致）。 */
export const STATUS_NODE: Record<ApprovalStatus, ApprovalNode | null> = {
  draft: null,
  pending_dept: 'dept',
  pending_engineering: 'engineering',
  pending_committee: 'committee',
  approved: null,
  rejected: null,
  archived: null,
};

export function nodeOfStatus(status: string): ApprovalNode | null {
  return (STATUS_NODE as Record<string, ApprovalNode | null>)[status] ?? null;
}

export function isApprovalStatus(value: string): value is ApprovalStatus {
  return (APPROVAL_STATUSES as readonly string[]).includes(value);
}

/** 审批动作（与 approval_audit_logs_action_valid CHECK 一致）。 */
export const APPROVAL_AUDIT_ACTIONS = ['create', 'update', 'submit', 'approve', 'reject', 'archive'] as const;
export type ApprovalAuditAction = (typeof APPROVAL_AUDIT_ACTIONS)[number];

export const APPROVAL_ACTION_LABELS: Record<ApprovalAuditAction, string> = {
  create: '发起申请',
  update: '修改草稿',
  submit: '提交审批',
  approve: '同意',
  reject: '驳回',
  archive: '归档',
};

/** 状态机数据（从 approval_applications + 分类型明细表映射；6 类共用，字段按类型由 definitions 填充）。 */
export interface ApprovalWorkflowData {
  readonly applicantId: string;
  /** 采购增配旧字段（兼容既有单测与调用方）；6 类通用字段见 amountCents。 */
  readonly unitPriceCents?: number;
  /** 6 类通用守卫金额（分）：采购=单价、配件=预估配件单价、报废/借用=1、超期=改造支出、返厂=预估大修预算。 */
  readonly amountCents?: number;
  readonly justification: string;
  /** 附加布尔守卫（缺省视为 true；如配件故障现象≥5 字、借用延期日期顺序、超期检验三要素、返厂风险分析≥5 字）。 */
  readonly extraOk?: boolean;
  readonly comment: string;
}

export interface ApprovalWorkflowCtx {
  readonly comment?: string;
}

const isApplicant = ({ actor, data }: { actor: { id: string }; data: ApprovalWorkflowData }): boolean =>
  actor.id === data.applicantId;

/** 申请人不得自审（同意/驳回均适用）。 */
const notApplicant = ({ actor, data }: { actor: { id: string }; data: ApprovalWorkflowData }): boolean =>
  actor.id !== data.applicantId;

/** 提交守卫：金额大于 0、论证/鉴定/原因不少于 10 字且类型附加守卫通过（草稿阶段可暂不满足）。 */
const hasSubmittableDetails = ({ data }: { data: ApprovalWorkflowData }): boolean =>
  (data.amountCents ?? data.unitPriceCents ?? 0) > 0 &&
  data.justification.trim().length >= 10 &&
  data.extraOk !== false;

/** 驳回守卫：必须填写审批意见（approval_audit_logs_reject_requires_comment 同规则）。 */
const rejectCommentRequired = ({ ctx }: { ctx: ApprovalWorkflowCtx }): boolean =>
  (ctx.comment ?? '').trim().length > 0;

/** 提交守卫可操作提示：按审批类型与明细缺失项生成业务文案（不改 kernel 通用错误语义，由 approvals 层转换）。 */
export interface GuardFailureInput {
  readonly type: string;
  readonly action: 'submit' | 'approve' | 'reject' | 'archive';
  readonly actorId: string;
  readonly applicantId: string;
  readonly data: ApprovalWorkflowData;
  readonly comment?: string;
}

/** 提交守卫业务提示：与各类型 submitHint / buildGuardData 的 extraOk 条件保持一致。 */
const SUBMIT_HINT: Record<string, string> = {
  procurement_increase: '提交前需单价大于 0 且论证说明不少于 10 字',
  part_replacement: '提交前需预估配件单价大于 0、故障现象不少于 5 字且技术鉴定不少于 10 字',
  scrap_disposal: '提交前需技术鉴定详述不少于 10 字',
  loan_extension: '提交前需填写申请延期至日期且延期原因不少于 10 字（不得早于原定归还日期）',
  overdue_filing: '提交前需填写 72 小时稳定性检验机构、检测报告编号与特许准用截止日期，且稳定性测试结论与电气安全鉴定不少于 10 字',
  return_factory_repair: '提交前需预估大修总预算大于 0、临床必要性不少于 10 字且风险分析不少于 5 字',
};

/** 返回守卫失败的业务提示；守卫通过返回 null。 */
export function describeGuardFailure(input: GuardFailureInput): string | null {
  const { type, action, actorId, applicantId, data, comment } = input;
  if (action === 'approve') return actorId === applicantId ? '申请人不得审批本人提交的申请' : null;
  if (action === 'reject') {
    if (actorId === applicantId) return '申请人不得审批本人提交的申请';
    if ((comment ?? '').trim().length === 0) return '驳回必须填写审批意见';
    return null;
  }
  if (action !== 'submit') return null;
  if (actorId !== applicantId) return '仅申请人可提交本人发起的申请';
  const issues: string[] = [];
  const amount = data.amountCents ?? data.unitPriceCents ?? 0;
  if (!(amount > 0)) {
    const label: Record<string, string> = {
      procurement_increase: '单价',
      part_replacement: '预估配件单价',
      return_factory_repair: '预估大修总预算',
    };
    issues.push(`${label[type] ?? '金额'}需大于 0`);
  }
  const textLen = data.justification.trim().length;
  if (textLen < 10) issues.push(`论证/鉴定说明不少于 10 字（当前 ${textLen} 字）`);
  if (data.extraOk === false) issues.push('类型附加条件未满足');
  if (issues.length > 0) {
    const hint = SUBMIT_HINT[type];
    return hint ? `${hint}（${issues.join('；')}）` : `提交前需：${issues.join('；')}`;
  }
  return null;
}

const STAFF_ROLES = ['admin', 'engineer'] as const;
const FINAL_ROLES = ['admin'] as const;

export const approvalWorkflow: StateMachineDefinition<ApprovalWorkflowCtx, ApprovalWorkflowData> = {
  id: 'approvals.procurement_increase',
  initial: 'draft',
  states: APPROVAL_STATUSES,
  terminal: ['archived'],
  transitions: [
    {
      action: 'submit',
      from: ['draft'],
      to: 'pending_dept',
      roles: STAFF_ROLES,
      guards: [isApplicant, hasSubmittableDetails],
      effects: [],
    },
    {
      action: 'approve',
      from: ['pending_dept'],
      to: 'pending_engineering',
      roles: STAFF_ROLES,
      guards: [notApplicant],
      effects: [],
    },
    {
      action: 'approve',
      from: ['pending_engineering'],
      to: 'pending_committee',
      roles: STAFF_ROLES,
      guards: [notApplicant],
      effects: [],
    },
    {
      action: 'approve',
      from: ['pending_committee'],
      to: 'approved',
      roles: FINAL_ROLES,
      guards: [notApplicant],
      effects: [],
    },
    {
      action: 'reject',
      from: ['pending_dept'],
      to: 'rejected',
      roles: STAFF_ROLES,
      guards: [notApplicant, rejectCommentRequired],
      effects: [],
    },
    {
      action: 'reject',
      from: ['pending_engineering'],
      to: 'rejected',
      roles: STAFF_ROLES,
      guards: [notApplicant, rejectCommentRequired],
      effects: [],
    },
    {
      action: 'reject',
      from: ['pending_committee'],
      to: 'rejected',
      roles: FINAL_ROLES,
      guards: [notApplicant, rejectCommentRequired],
      effects: [],
    },
    {
      action: 'archive',
      from: ['approved', 'rejected'],
      to: 'archived',
      roles: FINAL_ROLES,
      guards: [],
      effects: [],
    },
  ],
};

/** 审批意见快捷模板（同意可选、驳回必填时可一键带入；模板只展示，预填逻辑在 service）。 */
export const DECISION_QUICK_TEMPLATES: Record<'approve' | 'reject', readonly string[]> = {
  approve: ['情况属实，同意按流程采购。', '同意，请严格按预算执行。', '论证充分，同意。'],
  reject: ['预算不足，暂缓采购，请调整后重新申报。', '论证不充分，请补充比价与效益分析材料。', '供应商资质待核验，驳回。'],
};
