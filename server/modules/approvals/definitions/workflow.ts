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
