/**
 * equipment 入库批次契约（zod .strict()）：
 * - API：批次列表 / 新建 / 详情 / 完成 / 取消 / 批量入库（rows 数组；单事务整批原子）；
 * - SSR 表单：新建批次（可选批量入库文本）/ 完成/取消动作 / 批量入库文本域；
 * - parseIntakeRows：把「一行一台设备」的逗号分隔文本解析为 rows（无新依赖）。
 * 数据库表 medical_equipment_intake_batches（MEB-）/ medical_equipment.intake_batch_id 见 0016。
 */
import { z } from 'zod';
import { BATCH_STATUSES } from './constants.js';
import {
  assetCodeSchema,
  categoryIdSchema,
  dateSchema,
  idRefSchema,
  itemEnvelope,
  listEnvelope,
  optionalDate,
  optionalMoney,
  optionalRef,
  statusSchema,
} from './schema.js';

/** SSR 列表查询：丢弃空串（分页/筛选参数为空时回退默认）。 */
function dropEmptyStrings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== '') out[k] = v;
  }
  return out;
}

// ---- 视图（API 输出） ----
export const batchViewSchema = z.object({
  id: z.string(),
  batchNo: z.string(),
  intakeDate: z.string(),
  supplierId: z.string().nullable(),
  supplierName: z.string().nullable(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  itemCount: z.number(),
  totalAmount: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  remark: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BatchView = z.infer<typeof batchViewSchema>;

export const batchListResponseSchema = listEnvelope(batchViewSchema);
export const batchResponseSchema = itemEnvelope(batchViewSchema);

// ---- API 查询 / 参数 / 请求体 ----
export const batchListQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: z.enum(BATCH_STATUSES).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type BatchListQuery = z.infer<typeof batchListQuerySchema>;

export const batchIdParamSchema = z.object({ id: idRefSchema('MEB') }).strict();

const batchNoSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, '批次号格式不正确（1–64 位字母/数字/_/-，以字母或数字开头）');

export const createBatchBodySchema = z
  .object({
    batchNo: z.union([batchNoSchema, z.literal('')]).optional(),
    intakeDate: dateSchema,
    supplierId: optionalRef('SUP'),
    departmentId: optionalRef('DEP'),
    remark: z.string().trim().max(2000).default(''),
  })
  .strict();
export type CreateBatchBody = z.infer<typeof createBatchBodySchema>;

export const completeBatchBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CompleteBatchBody = z.infer<typeof completeBatchBodySchema>;

export const cancelBatchBodySchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type CancelBatchBody = z.infer<typeof cancelBatchBodySchema>;

/** 批量入库单行设备（rows[i]）：必填 assetCode/name/categoryId，其余可省略走默认。 */
export const intakeRowSchema = z
  .object({
    assetCode: assetCodeSchema,
    name: z.string().trim().min(1).max(120),
    categoryId: categoryIdSchema,
    departmentId: optionalRef('DEP'),
    supplierId: optionalRef('SUP'),
    responsibleStaffId: optionalRef('STF'),
    model: z.string().trim().max(120).default(''),
    serialNo: z.string().trim().max(120).default(''),
    manufacturer: z.string().trim().max(200).default(''),
    status: statusSchema.default('in_stock'),
    location: z.string().trim().max(200).default(''),
    purchaseAmount: optionalMoney,
    purchasedAt: optionalDate,
    warrantyUntil: optionalDate,
    remark: z.string().trim().max(2000).default(''),
  })
  .strict();
export type IntakeRow = z.infer<typeof intakeRowSchema>;

export const intakeBatchBodySchema = z
  .object({
    rows: z.array(intakeRowSchema).min(1).max(200),
    expectedVersion: z.coerce.number().int().min(1),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type IntakeBatchBody = z.infer<typeof intakeBatchBodySchema>;

// ---- SSR 页面查询 / 表单（application/x-www-form-urlencoded） ----
export const batchListPageQuerySchema = z.preprocess(
  dropEmptyStrings,
  z
    .object({
      q: z.string().trim().max(100).optional(),
      status: z.enum(BATCH_STATUSES).optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
);
export type BatchListPageQuery = z.infer<typeof batchListPageQuerySchema>;

export const batchFormSchema = z
  .object({
    batchNo: z.union([batchNoSchema, z.literal('')]).default(''),
    intakeDate: dateSchema,
    supplierId: z.union([idRefSchema('SUP'), z.literal('')]).default(''),
    departmentId: z.union([idRefSchema('DEP'), z.literal('')]).default(''),
    remark: z.string().trim().max(2000).default(''),
    /** 可选：新建批次时顺带批量入库（一行一台设备，逗号分隔）。 */
    rowsText: z.string().max(60000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type BatchForm = z.infer<typeof batchFormSchema>;

export const batchActionFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    comment: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type BatchActionForm = z.infer<typeof batchActionFormSchema>;

export const batchIntakeFormSchema = z
  .object({
    rowsText: z.string().max(60000).default(''),
    expectedVersion: z.coerce.number().int().min(1),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type BatchIntakeForm = z.infer<typeof batchIntakeFormSchema>;

// ---- 批量入库文本解析（一行一台设备：asset_code, name, category_id, model, purchase_amount, ...） ----
/** 文本列顺序（与表单提示一致）。 */
export const INTAKE_TEXT_COLUMNS = [
  '资产编码',
  '设备名称',
  '设备分类编码',
  '规格型号',
  '采购金额',
  '序列号',
  '采购日期',
  '保修截止日期',
  '存放位置',
  '备注',
] as const;

const INTAKE_FIELD_LABELS: Record<string, string> = {
  assetCode: '资产编码',
  name: '设备名称',
  categoryId: '设备分类编码',
  departmentId: '使用科室',
  supplierId: '供应商',
  responsibleStaffId: '责任人',
  model: '规格型号',
  serialNo: '序列号',
  manufacturer: '生产厂家',
  status: '设备状态',
  location: '存放位置',
  purchaseAmount: '采购金额',
  purchasedAt: '采购日期',
  warrantyUntil: '保修截止日期',
  remark: '备注',
};

export interface IntakeRowsParseError {
  readonly line: number;
  readonly field: string;
  readonly message: string;
}

export type IntakeRowsParseResult =
  | { readonly ok: true; readonly rows: IntakeRow[] }
  | { readonly ok: false; readonly errors: readonly IntakeRowsParseError[] };

export const INTAKE_MAX_ROWS = 200;
/** 除 assetCode/name/categoryId/model/purchaseAmount 外的其余列按位置映射到行字段。 */
const OPTIONAL_TEXT_FIELDS: ReadonlyArray<{ readonly index: number; readonly field: keyof IntakeRow }> = [
  { index: 5, field: 'serialNo' },
  { index: 6, field: 'purchasedAt' },
  { index: 7, field: 'warrantyUntil' },
  { index: 8, field: 'location' },
  { index: 9, field: 'remark' },
];

/**
 * 解析批量入库文本：每行一台设备，英文/中文逗号分隔，空行忽略。
 * 列顺序：资产编码, 设备名称, 设备分类编码, 规格型号, 采购金额, 序列号, 采购日期, 保修截止日期, 存放位置, 备注。
 * 任何一行校验失败返回逐行错误（含行号/字段/原因），调用方不得部分写入。
 */
export function parseIntakeRows(rowsText: string): IntakeRowsParseResult {
  const lines = String(rowsText ?? '').split(/\r?\n/);
  const errors: IntakeRowsParseError[] = [];
  const rows: IntakeRow[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const line = rawLine.trim();
    if (line === '') continue;
    const lineNo = i + 1;
    if (rows.length >= INTAKE_MAX_ROWS) {
      errors.push({ line: lineNo, field: 'rows', message: `单次批量入库最多 ${INTAKE_MAX_ROWS} 台设备` });
      break;
    }
    const cells = line.split(/[,，]/).map((c) => c.trim());
    if (cells.length > INTAKE_TEXT_COLUMNS.length) {
      errors.push({ line: lineNo, field: 'line', message: `列数超过上限（最多 ${INTAKE_TEXT_COLUMNS.length} 列）` });
      continue;
    }
    const candidate: Record<string, unknown> = {
      assetCode: cells[0] ?? '',
      name: cells[1] ?? '',
      categoryId: cells[2] ?? '',
      model: cells[3] ?? '',
      purchaseAmount: cells[4] ?? '',
    };
    for (const opt of OPTIONAL_TEXT_FIELDS) {
      candidate[opt.field] = cells[opt.index] ?? '';
    }
    const parsed = intakeRowSchema.safeParse(candidate);
    if (parsed.success) {
      rows.push(parsed.data);
      continue;
    }
    for (const issue of parsed.error.issues) {
      const key = typeof issue.path[0] === 'string' ? issue.path[0] : '';
      const field = key || 'line';
      const label = INTAKE_FIELD_LABELS[key] ?? key;
      const msg = key === 'assetCode' || key === 'name' || key === 'categoryId' || key === 'purchaseAmount'
        ? issue.message
        : `${label || '字段'}：${issue.message}`;
      errors.push({ line: lineNo, field, message: msg });
    }
  }
  if (rows.length === 0 && errors.length === 0) {
    errors.push({ line: 0, field: 'rows', message: '请至少填写一行设备（每行：资产编码, 设备名称, 设备分类编码, 规格型号, 采购金额）' });
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, rows };
}

/** 校验入库行（API rows 数组逐行再次校验，返回 { row, field, message } 错误列表）。 */
export function validateIntakeRows(rows: readonly unknown[]): readonly IntakeRowsParseError[] {
  const errors: IntakeRowsParseError[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const parsed = intakeRowSchema.safeParse(rows[i]);
    if (parsed.success) continue;
    for (const issue of parsed.error.issues) {
      const key = typeof issue.path[0] === 'string' ? issue.path[0] : '';
      errors.push({ line: i + 1, field: key || 'row', message: issue.message });
    }
  }
  return errors;
}
