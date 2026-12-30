/**
 * incentive SSR 表单与筛选下拉视图模型（纯函数，无 SQL）：规则/商品 新建与编辑表单、
 * 积分发放/人工调整表单、兑换申请表单、筛选下拉（分类/启用/状态/流水类型/科室/用户/规则/商品/榜单维度）。
 */
import {
  LEDGER_ENTRY_TYPE_LABELS,
  LEDGER_ENTRY_TYPES,
  LEADERBOARD_PERIOD_LABELS,
  LEADERBOARD_PERIODS,
  LEADERBOARD_SCOPE_LABELS,
  LEADERBOARD_SCOPES,
  REDEMPTION_STATUS_LABELS,
  REDEMPTION_STATUSES,
  REWARD_CATEGORIES,
  REWARD_CATEGORY_LABELS,
  RULE_CATEGORIES,
  RULE_CATEGORY_LABELS,
} from './constants.js';
import type { RewardView, RuleView } from './schema-views.js';
import {
  fld,
  formVm,
  optionList,
  selectOptions,
  withAllOption,
  withEmptyOption,
  type FormFieldVm,
  type IncentiveFormVm,
  type OptionPair,
  type SelectOptionVm,
} from './page-model.js';

const BOOL_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'true', label: '是' },
  { value: 'false', label: '否' },
];

function boolOptions(current: boolean): SelectOptionVm[] {
  return BOOL_OPTIONS.map((o) => ({ ...o, selected: (o.value === 'true') === current }));
}

// ---- 规则表单 ----

export function buildRuleForm(mode: 'create' | 'edit', rule: RuleView | null, idempotencyKey: string): IncentiveFormVm {
  const isEdit = mode === 'edit' && rule !== null;
  const fields: FormFieldVm[] = [
    fld('code', '规则编码', 'text', rule ? rule.code : '', { required: true, maxLength: 64, placeholder: '如 repair_completed', hint: '3–64 位小写字母/数字/下划线，字母开头' }),
    fld('name', '规则名称', 'text', rule ? rule.name : '', { required: true, maxLength: 100 }),
    fld('category', '规则分类', 'select', rule ? rule.category : 'repair', { required: true, options: selectOptions(RULE_CATEGORIES, RULE_CATEGORY_LABELS, rule ? rule.category : 'repair') }),
    fld('points', '积分值', 'number', rule ? String(rule.points) : '', { required: true, placeholder: '1–100000 的正整数' }),
    fld('maxPerMonth', '每月上限（分）', 'number', rule && rule.maxPerMonth !== null ? String(rule.maxPerMonth) : '', { placeholder: '留空表示不限' }),
    fld('description', '规则说明', 'textarea', rule ? rule.description : '', { maxLength: 500 }),
  ];
  if (!isEdit) {
    fields.push(fld('isActive', '创建后立即启用', 'select', 'true', { options: boolOptions(true) }));
  }
  return formVm({
    mode,
    title: isEdit ? '编辑积分规则' : '新建积分规则',
    action: isEdit ? `/incentive/rules/${rule.id}` : '/incentive/rules',
    fields,
    expectedVersion: isEdit ? rule.version : null,
    idempotencyKey,
    submitLabel: isEdit ? '保存修改' : '创建规则',
    cancelHref: isEdit ? `/incentive/rules/${rule.id}` : '/incentive/rules',
  });
}

export function buildRuleFilterSelects(filter: { category?: string; active?: string }): { categoryOptions: SelectOptionVm[]; activeOptions: SelectOptionVm[] } {
  return {
    categoryOptions: withAllOption('全部分类', filter.category, RULE_CATEGORIES, RULE_CATEGORY_LABELS),
    activeOptions: [
      { value: '', label: '全部状态', selected: !filter.active },
      { value: 'true', label: '启用中', selected: filter.active === 'true' },
      { value: 'false', label: '已停用', selected: filter.active === 'false' },
    ],
  };
}

// ---- 积分发放 / 调整表单 ----

export function buildAwardForm(idempotencyKey: string, userOptions: OptionPair[], ruleOptions: OptionPair[]): IncentiveFormVm {
  const fields: FormFieldVm[] = [
    fld('userId', '目标用户', 'select', '', { required: true, options: withEmptyOption('请选择用户', '', userOptions) }),
    fld('ruleId', '积分规则（可选）', 'select', '', { options: withEmptyOption('不指定规则（直接给分）', '', ruleOptions), hint: '指定规则时默认按规则积分值发放并校验每月上限' }),
    fld('points', '发放积分（未指定规则时必填）', 'number', '', { placeholder: '1–1000000 的正整数' }),
    fld('sourceType', '来源类型（可选）', 'select', '', {
      options: withEmptyOption('按规则/人工自动判定', '', [
        { value: 'workorder', label: '工单完工' },
        { value: 'inspection', label: '巡检合格' },
        { value: 'project', label: '项目里程碑' },
        { value: 'rule', label: '规则发放' },
        { value: 'manual', label: '人工调整' },
      ]),
    }),
    fld('sourceId', '来源单号（可选）', 'text', '', { maxLength: 100, placeholder: '如 WO-...，同来源同类型不可重复发放' }),
    fld('occurredOn', '发生日期（可选）', 'date', '', { hint: '留空为今天（Asia/Shanghai）' }),
    fld('note', '备注', 'textarea', '', { maxLength: 500 }),
  ];
  return formVm({
    mode: 'create',
    title: '发放积分',
    action: '/incentive/points/award',
    fields,
    expectedVersion: null,
    idempotencyKey,
    submitLabel: '确认发放',
    cancelHref: '/incentive/points',
  });
}

export function buildAdjustForm(idempotencyKey: string, userOptions: OptionPair[], presetUserId = ''): IncentiveFormVm {
  const fields: FormFieldVm[] = [
    fld('userId', '目标用户', 'select', presetUserId, { required: true, options: withEmptyOption('请选择用户', presetUserId, userOptions) }),
    fld('points', '调整积分（非零整数）', 'number', '', { required: true, placeholder: '正数加分 / 负数减分，-1000000–1000000' }),
    fld('occurredOn', '发生日期（可选）', 'date', '', { hint: '留空为今天（Asia/Shanghai）' }),
    fld('note', '调整原因', 'textarea', '', { maxLength: 500 }),
  ];
  return formVm({
    mode: 'create',
    title: '人工调整积分',
    action: '/incentive/points/adjust',
    fields,
    expectedVersion: null,
    idempotencyKey,
    submitLabel: '确认调整',
    cancelHref: '/incentive/points',
  });
}

export function buildPointFilterSelects(
  filter: { departmentId?: string },
  departments: OptionPair[],
): { departmentOptions: SelectOptionVm[] } {
  return { departmentOptions: withEmptyOption('全部科室', filter.departmentId ?? '', departments) };
}

export function buildLedgerFilterSelects(
  filter: { userId?: string; entryType?: string },
  users: OptionPair[],
): { entryTypeOptions: SelectOptionVm[]; userOptions: SelectOptionVm[] } {
  return {
    entryTypeOptions: withAllOption('全部类型', filter.entryType, LEDGER_ENTRY_TYPES, LEDGER_ENTRY_TYPE_LABELS),
    userOptions: withEmptyOption('全部用户', filter.userId ?? '', users),
  };
}

// ---- 兑换商品表单 ----

export function buildRewardForm(mode: 'create' | 'edit', reward: RewardView | null, idempotencyKey: string): IncentiveFormVm {
  const isEdit = mode === 'edit' && reward !== null;
  const fields: FormFieldVm[] = [
    fld('code', '商品编号', 'text', reward ? reward.code : '', { required: true, maxLength: 32, placeholder: '如 THERMOS_500', hint: '3–32 位字母/数字/下划线/连字符' }),
    fld('name', '商品名称', 'text', reward ? reward.name : '', { required: true, maxLength: 100 }),
    fld('category', '商品分类', 'select', reward ? reward.category : 'daily', { required: true, options: selectOptions(REWARD_CATEGORIES, REWARD_CATEGORY_LABELS, reward ? reward.category : 'daily') }),
    fld('pointsCost', '所需积分', 'number', reward ? String(reward.pointsCost) : '', { required: true, placeholder: '1–1000000 的正整数' }),
    fld('stock', '库存数量', 'number', reward ? String(reward.stock) : '0', { required: true, placeholder: '非负整数' }),
    fld('description', '商品说明', 'textarea', reward ? reward.description : '', { maxLength: 1000 }),
  ];
  if (!isEdit) {
    fields.push(fld('isActive', '创建后立即上架', 'select', 'true', { options: boolOptions(true) }));
  }
  return formVm({
    mode,
    title: isEdit ? '编辑兑换商品' : '新建兑换商品',
    action: isEdit ? `/incentive/rewards/${reward.id}` : '/incentive/rewards',
    fields,
    expectedVersion: isEdit ? reward.version : null,
    idempotencyKey,
    submitLabel: isEdit ? '保存修改' : '创建商品',
    cancelHref: isEdit ? `/incentive/rewards/${reward.id}` : '/incentive/rewards',
  });
}

export function buildRewardFilterSelects(filter: { category?: string; active?: string }): { categoryOptions: SelectOptionVm[]; activeOptions: SelectOptionVm[] } {
  return {
    categoryOptions: withAllOption('全部分类', filter.category, REWARD_CATEGORIES, REWARD_CATEGORY_LABELS),
    activeOptions: [
      { value: '', label: '全部状态', selected: !filter.active },
      { value: 'true', label: '已上架', selected: filter.active === 'true' },
      { value: 'false', label: '已下架', selected: filter.active === 'false' },
    ],
  };
}

// ---- 兑换申请表单 ----

export function buildRedeemForm(idempotencyKey: string, rewards: RewardView[], presetRewardId = ''): IncentiveFormVm {
  const options = rewards.map((r) => ({ value: r.id, label: `${r.name}（${r.pointsCost} 分 · 库存 ${r.stock}）` }));
  const fields: FormFieldVm[] = [
    fld('rewardId', '兑换商品', 'select', presetRewardId, { required: true, options: withEmptyOption('请选择商品', presetRewardId, options) }),
    fld('quantity', '兑换数量', 'number', '1', { required: true, hint: '1–10 件' }),
    fld('remark', '备注', 'textarea', '', { maxLength: 500 }),
  ];
  return formVm({
    mode: 'create',
    title: '提交兑换申请',
    action: '/incentive/redemptions',
    fields,
    expectedVersion: null,
    idempotencyKey,
    submitLabel: '提交申请',
    cancelHref: '/incentive/rewards',
  });
}

export function buildRedemptionFilterSelects(filter: { status?: string }, rewardOptions: OptionPair[]): { statusOptions: SelectOptionVm[]; rewardOptions: SelectOptionVm[] } {
  return {
    statusOptions: withAllOption('全部状态', filter.status, REDEMPTION_STATUSES, REDEMPTION_STATUS_LABELS),
    rewardOptions: withEmptyOption('全部商品', '', rewardOptions),
  };
}

// ---- 榜单筛选 ----

export function buildLeaderboardFilterSelects(filter: { scope: string; period: string }): { scopeOptions: SelectOptionVm[]; periodOptions: SelectOptionVm[] } {
  return {
    scopeOptions: optionList(LEADERBOARD_SCOPES.map((s) => ({ value: s, label: LEADERBOARD_SCOPE_LABELS[s] })), filter.scope),
    periodOptions: optionList(LEADERBOARD_PERIODS.map((p) => ({ value: p, label: LEADERBOARD_PERIOD_LABELS[p] })), filter.period),
  };
}

export function buildRuleOptions(rules: RuleView[]): OptionPair[] {
  return rules.map((r) => ({ value: r.id, label: `${r.name}（${r.points} 分）` }));
}
