/**
 * 审批 6 类声明式定义公共类型与字段元数据（S3-c；本目录豁免行数门禁）：
 * - 每个审批类型一份 definitions/<type>.ts，声明 zod schema / 归一化 / 字段元数据 / 默认值 / 字段标签 / 列表摘要 / 分组 / 打印 / 移动卡片；
 * - 共用同一 workflow（definitions/workflow.ts）与通用 renderer（approval-form/detail/print 模板 + service/view-model）；
 * - 字段元数据覆盖：标签、必填、选项、inputmode、脱敏（sensitive）、分步（stepNo）、打印（printable）、附件拍照（capture）。
 * - 金额一律以字符串（NUMERIC(14,2)）或分整数运算，禁止 JSONB/payload。
 */
import { z } from 'zod';
import { parseMoneyToCents, formatCents, MAX_MONEY_CENTS } from './money.js';

export { parseMoneyToCents, formatCents, MAX_MONEY_CENTS };
export { toCentsSafe, formatMoneyNumber, moneyStringSchema, optionalMoneyStringSchema, dateStringSchema, optionalNumberSchema, blankDefaultNumberSchema, normOptionalMoney, normRequiredMoney } from './money.js';

export const APPROVAL_TYPES = [
  'procurement_increase',
  'part_replacement',
  'scrap_disposal',
  'loan_extension',
  'overdue_filing',
  'return_factory_repair',
] as const;
export type ApprovalType = (typeof APPROVAL_TYPES)[number];

export const APPROVAL_TYPE_LABELS: Record<ApprovalType, string> = {
  procurement_increase: '采购增配',
  part_replacement: '高额配件更换',
  scrap_disposal: '设备报废技术鉴定',
  loan_extension: '应急借用延期特批',
  overdue_filing: '超期服役整修备案',
  return_factory_repair: '精密器械返厂大修',
};

/** 列表/选择页短标签（对齐 v1 6 类标签）。 */
export const APPROVAL_TYPE_SHORT_LABELS: Record<ApprovalType, string> = {
  procurement_increase: '临床增配/采购论证',
  part_replacement: '高额配件更换/重大维修',
  scrap_disposal: '设备报废技术鉴定',
  loan_extension: '应急借用延期特批',
  overdue_filing: '超期服役整修备案',
  return_factory_repair: '精密器械返厂大修',
};

/** 表单/详情通用字段元数据（比采购样板 FormFieldDef 扩展 group/stepNo/sensitive/printable/capture/quickFill）。 */
export interface FieldMeta {
  readonly name: string;
  readonly label: string;
  readonly type: 'text' | 'textarea' | 'number' | 'money' | 'select' | 'date' | 'tel' | 'image';
  readonly required: boolean;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  readonly placeholder?: string;
  readonly hint?: string;
  readonly inputMode?: 'text' | 'decimal' | 'numeric' | 'tel';
  readonly maxLength?: number;
  readonly min?: number;
  readonly max?: number;
  /** number 输入步长（HTML step 属性，字符串） */
  readonly step?: string;
  /** 分步表单步骤号（1..N；未设置视为 1） */
  readonly stepNo?: number;
  /** 分组标题（渲染为 fieldset 分组；空串归入默认分组） */
  readonly group?: string;
  /** 脱敏：金额/联系电话等（无 approval:decide 权限时脱敏） */
  readonly sensitive?: boolean;
  /** 是否参与打印总表（默认 true） */
  readonly printable?: boolean;
  /** 附件拍照字段（accept="image/*" capture="environment"；占位字段，不落对象存储） */
  readonly capture?: boolean;
  /** 快速填充模板（如故障现象/技术鉴定草稿；由前端 JS 写入） */
  readonly quickFill?: readonly { readonly label: string; readonly value: string }[];
}

/** 采购旧导出 FormFieldDef（与 FieldMeta 同形，保留兼容）。 */
export type FormFieldDef = FieldMeta;

/** 详情展示项（预计算 label/value；模板只展示）。 */
export interface DetailFieldView {
  readonly label: string;
  readonly value: string;
  readonly group: string;
  readonly sensitive?: boolean;
  readonly empty?: boolean;
  /** 显式格式化（无对应表单字段元数据的计算列使用，如采购总金额）。 */
  readonly format?: 'money' | 'phone';
}

/** 详情分组（预计算分组标题 + 字段列表）。 */
export interface DetailGroupView {
  readonly title: string;
  readonly fields: readonly DetailFieldView[];
}

/** 列表卡片摘要（预计算 4 项：主信息/次信息/金额/日期）。 */
export interface ListSummaryView {
  readonly primary: string;
  readonly secondary: string;
  readonly amount: string;
  readonly date: string;
}

/** 移动卡片/打印元数据。 */
export interface PrintMeta {
  readonly title: string;
  readonly subtitle: string;
  readonly redHeader: string;
  readonly footerNote: string;
}

/** 子表元数据（关系型子表：供应商报价 / 替换零部件清单）。 */
export interface ChildTableMeta {
  readonly key: 'quotations' | 'parts';
  readonly title: string;
  readonly columns: readonly { readonly key: string; readonly label: string; readonly kind?: 'money' | 'text' | 'bool' }[];
}

/** 状态机守卫数据（6 类共用；字段按类型填充）。 */
export interface ApprovalGuardData {
  readonly applicantId: string;
  readonly amountCents: number;
  readonly justification: string;
  /** 附加布尔守卫：如 loan_extension 的 requestedDueDate >= originalDueDate（schema 已保证，提交时再兜底） */
  readonly extraOk: boolean;
  readonly comment: string;
}

export interface ApprovalTypeDefinition {
  readonly type: ApprovalType;
  readonly label: string;
  /** 列表/详情简短说明 */
  readonly description: string;
  /** 新建页标题（与 e2e 断言 `发起采购增配申请` 保持兼容） */
  readonly createTitle: string;
  /** 表单面板标题（通用 renderer 使用；采购保持 `采购增配申请信息`） */
  readonly panelTitle: string;
  readonly fields: readonly FieldMeta[];
  readonly defaults: Readonly<Record<string, string>>;
  /** 提交守卫业务提示（通用错误文案之外的业务提示） */
  readonly submitHint: string;
  /** 打印元数据（红头/标题/副标题/页脚说明） */
  readonly print: PrintMeta;
  /** 字段名 → 中文标签（详情/打印/时间线用） */
  readonly fieldLabels: Readonly<Record<string, string>>;
  /** 字段名 → 分组（详情/打印用） */
  readonly fieldGroups: Readonly<Record<string, string>>;
  /** 子表字段（供应商报价 / 替换零部件清单） */
  readonly childTables?: readonly ChildTableMeta[];
  /** 从数据库行（camelCase 规范字段）转为详情展示项（脱敏前；由 view-model 统一处理脱敏/格式化） */
  readonly toDetailFields: (row: Record<string, unknown>) => DetailFieldView[];
  /** 列表摘要（预计算；金额按权限脱敏在 view-model 统一处理） */
  readonly toListSummary: (row: Record<string, unknown>, sensitive: boolean) => ListSummaryView;
  /** 构建状态机守卫数据（提交守卫等按类型读取） */
  readonly buildGuardData: (row: Record<string, unknown>) => ApprovalGuardData;
  /** 额外只读详情项（计算列/派生展示；如采购「总金额」= 单价 × 数量），不参与表单输入。 */
  readonly computedDetailFields?: (row: Record<string, unknown>) => DetailFieldView[];
}

export const URGENCY_VALUES = ['normal', 'urgent', 'critical'] as const;
export type Urgency = (typeof URGENCY_VALUES)[number];
export const urgencySchema = z.enum(URGENCY_VALUES);

/** 公共申请字段（6 类共用）。 */
export const applicationShape = {
  title: z.string().trim().min(2).max(200),
  department: z.string().trim().min(1).max(100),
  urgency: urgencySchema.default('normal'),
  summary: z.string().trim().max(4000).default(''),
};

/** 公共申请字段元数据（6 类共用；分步/分组由各类型字段自带）。 */
export const COMMON_FIELDS: readonly FieldMeta[] = [
  { name: 'title', label: '呈批/申请标题', type: 'text', required: true, maxLength: 200, placeholder: '如：影像科 DR 球管增配申请', group: '申请基本信息', stepNo: 1 },
  { name: 'department', label: '申报科室', type: 'text', required: true, maxLength: 100, placeholder: '如：重症医学科 (ICU)', group: '申请基本信息', stepNo: 1 },
  { name: 'urgency', label: '紧迫度等级', type: 'select', required: true, group: '申请基本信息', stepNo: 1, options: [
    { value: 'critical', label: '特急（影响抢救停机/急危重症）' },
    { value: 'urgent', label: '加急（借调超期/高负荷）' },
    { value: 'normal', label: '普通（常规论证）' },
  ] },
  { name: 'summary', label: '申请摘要', type: 'textarea', required: false, maxLength: 4000, group: '申请基本信息', stepNo: 1, hint: '简要说明申请背景与用途' },
];

/** 选项列表辅助。 */
export function optionList<T extends string>(values: readonly T[], labels: Record<T, string>): { value: T; label: string }[] {
  return values.map((v) => ({ value: v, label: labels[v] }));
}

/** 公共申请字段标签（所有类型共用）。 */
export const COMMON_FIELD_LABELS: Readonly<Record<string, string>> = {
  title: '呈批/申请标题',
  department: '申报科室',
  urgency: '紧迫度等级',
  summary: '申请摘要',
};

/** 将字段元数据转换为 字段名→标签 / 字段名→分组 映射（含公共字段）。 */
export function buildFieldLabels(fields: readonly FieldMeta[]): Record<string, string> {
  const out: Record<string, string> = { ...COMMON_FIELD_LABELS };
  for (const f of fields) out[f.name] = f.label;
  return out;
}

export function buildFieldGroups(fields: readonly FieldMeta[]): Record<string, string> {
  const out: Record<string, string> = { title: '申请基本信息', department: '申请基本信息', urgency: '申请基本信息', summary: '申请基本信息' };
  for (const f of fields) out[f.name] = f.group ?? '申请信息';
  return out;
}

/** 按字段元数据顺序从行生成详情项（空值显示 '—'，标记 empty；sensitive 字段由 view-model 脱敏）。 */
export function detailFieldsFromRow(fields: readonly FieldMeta[], row: Record<string, unknown>, skip: readonly string[] = []): DetailFieldView[] {
  const out: DetailFieldView[] = [];
  for (const f of fields) {
    if (skip.includes(f.name)) continue;
    const raw = row[f.name];
    const value = raw === null || raw === undefined ? '' : String(raw);
    out.push({ label: f.label, value: value === '' ? '—' : value, group: f.group ?? '申请信息', sensitive: f.sensitive, empty: value === '' });
  }
  return out;
}
