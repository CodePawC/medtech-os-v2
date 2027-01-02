/**
 * terminals 验收入库批次契约：terminal_intake_batches（TEB-；batch_no 唯一）。
 * 仅 draft 可挂设备/批量入库（设备 intakeBatchId 指向批次，service 校验 status=draft）；
 * complete 重算 item_count/total_amount 并置 completed；cancel 若已挂设备 422 LEDGER_INVALID_STATE；
 * 批量入库（API rows 数组 + SSR rowsText 文本域）：单事务整批原子，任一行失败 422 带行号且不产生部分数据。
 */
import { z } from 'zod';
import { TERMINAL_BATCH_STATUSES, TERMINAL_DEVICE_TYPES, TERMINAL_STATUSES, type TerminalDeviceType } from './constants.js';
import {
  assetCodeSchema,
  batchIdSchema,
  categoryIdSchema,
  dateSchema,
  expectedVersionSchema,
  hostnameSchema,
  idRefSchema,
  ipSchema,
  itemEnvelope,
  listEnvelope,
  macSchema,
  normalizePageQuery,
  optionalDate,
  optionalMoney,
  optionalRef,
} from './schema-base.js';

const batchStatusSchema = z.enum(TERMINAL_BATCH_STATUSES);
const batchNoSchema = z.string().trim().min(1).max(64);

export const terminalBatchViewSchema = z.object({
  id: z.string(),
  batchNo: z.string(),
  supplierId: z.string().nullable(),
  supplierName: z.string().nullable(),
  departmentId: z.string().nullable(),
  departmentName: z.string().nullable(),
  intakeDate: z.string(),
  itemCount: z.number(),
  totalAmount: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  remark: z.string(),
  createdBy: z.string(),
  createdByName: z.string().nullable(),
  version: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TerminalBatchView = z.infer<typeof terminalBatchViewSchema>;

export const terminalBatchListResponseSchema = listEnvelope(terminalBatchViewSchema);
export const terminalBatchResponseSchema = itemEnvelope(terminalBatchViewSchema);

const batchListFields = {
  q: z.string().trim().max(100).optional(),
  status: batchStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const listTerminalBatchesQuerySchema = z.object(batchListFields).strict();
export type ListTerminalBatchesQuery = z.infer<typeof listTerminalBatchesQuerySchema>;

export const terminalBatchIdParamSchema = z.object({ id: batchIdSchema }).strict();

export const createTerminalBatchBodySchema = z
  .object({
    batchNo: batchNoSchema,
    supplierId: z.union([idRefSchema('SUP', '供应商编号'), z.literal(''), z.null()]).optional(),
    departmentId: z.union([idRefSchema('DEP', '科室编号'), z.literal(''), z.null()]).optional(),
    intakeDate: dateSchema,
    remark: z.string().trim().max(2000).default(''),
  })
  .strict();
export type CreateTerminalBatchBody = z.infer<typeof createTerminalBatchBodySchema>;

export const terminalBatchActionBodySchema = z
  .object({ expectedVersion: expectedVersionSchema, _idempotencyKey: z.string().trim().max(128).optional() })
  .strict();
export type TerminalBatchActionBody = z.infer<typeof terminalBatchActionBodySchema>;

// ---- API 批量入库（rows 数组；单事务整批原子） ----
/** 设备类型枚举（中文标签映射见 TERMINAL_INTAKE_DEVICE_TYPE_MAP；错误文案统一为「设备类型不合法」）。 */
const intakeTypeSchema = z.enum(TERMINAL_DEVICE_TYPES, { message: '设备类型不合法' });
/** 批量入库单行设备（rows[i]）：必填 assetCode/name/categoryId，其余可省略走默认；保修截止不早于采购日期。 */
export const terminalIntakeRowSchema = z
  .object({
    assetCode: assetCodeSchema,
    name: z.string().trim().min(1).max(120),
    categoryId: categoryIdSchema,
    departmentId: optionalRef('DEP', '科室编号'),
    supplierId: optionalRef('SUP', '供应商编号'),
    responsibleStaffId: optionalRef('STF', '员工编号'),
    deviceType: intakeTypeSchema.default('other'),
    hostname: hostnameSchema.default(''),
    ipAddress: ipSchema.default(''),
    macAddress: macSchema.default(''),
    osName: z.string().trim().max(120).default(''),
    spec: z.string().trim().max(500).default(''),
    model: z.string().trim().max(120).default(''),
    serialNo: z.string().trim().max(120).default(''),
    manufacturer: z.string().trim().max(200).default(''),
    status: z.enum(TERMINAL_STATUSES).default('in_stock'),
    location: z.string().trim().max(200).default(''),
    purchaseAmount: optionalMoney,
    purchasedAt: optionalDate,
    warrantyUntil: optionalDate,
    remark: z.string().trim().max(2000).default(''),
  })
  .strict()
  .refine(
    (r) => !r.purchasedAt || !r.warrantyUntil || r.warrantyUntil >= r.purchasedAt,
    { message: '保修截止日期不能早于采购日期', path: ['warrantyUntil'] },
  );
export type TerminalIntakeRow = z.infer<typeof terminalIntakeRowSchema>;

export const terminalIntakeBatchBodySchema = z
  .object({
    rows: z.array(terminalIntakeRowSchema).min(1).max(200),
    expectedVersion: expectedVersionSchema,
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type TerminalIntakeBatchBody = z.infer<typeof terminalIntakeBatchBodySchema>;

export const terminalBatchIntakeFormSchema = z
  .object({
    rowsText: z.string().max(60000).default(''),
    expectedVersion: expectedVersionSchema,
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type TerminalBatchIntakeForm = z.infer<typeof terminalBatchIntakeFormSchema>;

// ---- 批量入库文本解析（一行一台设备，逗号分隔；列顺序见 TERMINAL_INTAKE_TEXT_COLUMNS） ----
/** 文本列顺序（17 列；与表单提示、PR 描述、单测一致）。 */
export const TERMINAL_INTAKE_TEXT_COLUMNS = [
  '资产编码',
  '设备名称',
  '设备分类编码',
  '设备类型',
  '主机名',
  'IP 地址',
  'MAC 地址',
  '操作系统',
  '规格',
  '型号',
  '序列号',
  '生产厂家',
  '采购金额',
  '采购日期',
  '保修截止日期',
  '存放位置',
  '备注',
] as const;

/** 设备类型中文标签 → 英文枚举（英文枚举值本身亦接受，大小写不敏感）。 */
export const TERMINAL_INTAKE_DEVICE_TYPE_MAP: Readonly<Record<string, TerminalDeviceType>> = {
  台式机: 'desktop',
  台式电脑: 'desktop',
  笔记本: 'laptop',
  笔记本电脑: 'laptop',
  打印机: 'printer',
  PDA: 'pda',
  网络设备: 'network',
  其他: 'other',
  其他终端: 'other',
};

/** 单次批量入库最大行数（API 与 SSR 共用）。 */
export const TERMINAL_INTAKE_MAX_ROWS = 200;

const INTAKE_FIELD_LABELS: Readonly<Record<string, string>> = {
  assetCode: '资产编码',
  name: '设备名称',
  categoryId: '设备分类编码',
  deviceType: '设备类型',
  hostname: '主机名',
  ipAddress: 'IP 地址',
  macAddress: 'MAC 地址',
  osName: '操作系统',
  spec: '规格',
  model: '型号',
  serialNo: '序列号',
  manufacturer: '生产厂家',
  purchaseAmount: '采购金额',
  purchasedAt: '采购日期',
  warrantyUntil: '保修截止日期',
  location: '存放位置',
  remark: '备注',
};

/** 直接给出 issue 文案的列（不追加「字段：」前缀）。 */
const DIRECT_MESSAGE_FIELDS = new Set(['assetCode', 'name', 'categoryId', 'deviceType', 'hostname', 'ipAddress', 'macAddress', 'purchaseAmount', 'purchasedAt', 'warrantyUntil']);

export interface TerminalIntakeRowError {
  readonly line: number;
  readonly field: string;
  readonly message: string;
}

export type TerminalIntakeRowsParseResult =
  | { readonly ok: true; readonly rows: TerminalIntakeRow[] }
  | { readonly ok: false; readonly errors: readonly TerminalIntakeRowError[] };

/** 把设备类型单元格归一为英文枚举：空串 → other；英文枚举（大小写不敏感）；中文标签映射；非法返回 null。 */
export function normalizeIntakeDeviceType(cell: string): string | null {
  const v = cell.trim();
  if (v === '') return 'other';
  const lower = v.toLowerCase();
  if ((TERMINAL_DEVICE_TYPES as readonly string[]).includes(lower)) return lower;
  return TERMINAL_INTAKE_DEVICE_TYPE_MAP[v] ?? TERMINAL_INTAKE_DEVICE_TYPE_MAP[v.toUpperCase()] ?? null;
}

function issueMessage(key: string, issue: { message: string }): string {
  if (DIRECT_MESSAGE_FIELDS.has(key)) return issue.message;
  const label = INTAKE_FIELD_LABELS[key] ?? key;
  return `${label || '字段'}：${issue.message}`;
}

/**
 * 解析批量入库文本：每行一台设备，英文/中文逗号分隔，空行忽略，最多 200 行。
 * 列顺序：资产编码, 设备名称, 设备分类编码, 设备类型, 主机名, IP 地址, MAC 地址, 操作系统, 规格, 型号,
 *         序列号, 生产厂家, 采购金额, 采购日期, 保修截止日期, 存放位置, 备注。
 * 任何一行校验失败返回逐行错误（含行号/字段/原因），调用方不得部分写入。
 */
export function parseIntakeRows(rowsText: string): TerminalIntakeRowsParseResult {
  const lines = String(rowsText ?? '').split(/\r?\n/);
  const errors: TerminalIntakeRowError[] = [];
  const rows: TerminalIntakeRow[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const line = rawLine.trim();
    if (line === '') continue;
    const lineNo = i + 1;
    if (rows.length >= TERMINAL_INTAKE_MAX_ROWS) {
      errors.push({ line: lineNo, field: 'rows', message: `单次批量入库最多 ${TERMINAL_INTAKE_MAX_ROWS} 台设备` });
      break;
    }
    const cells = line.split(/[,，]/).map((c) => c.trim());
    if (cells.length > TERMINAL_INTAKE_TEXT_COLUMNS.length) {
      errors.push({ line: lineNo, field: 'line', message: `列数超过上限（最多 ${TERMINAL_INTAKE_TEXT_COLUMNS.length} 列）` });
      continue;
    }
    const rawType = cells[3] ?? '';
    const deviceType = normalizeIntakeDeviceType(rawType);
    if (deviceType === null) {
      errors.push({ line: lineNo, field: 'deviceType', message: '设备类型不合法（可选：desktop/laptop/printer/pda/network/other 或 台式机/笔记本/打印机/PDA/网络设备/其他）' });
      continue;
    }
    const candidate: Record<string, unknown> = {
      assetCode: cells[0] ?? '',
      name: cells[1] ?? '',
      categoryId: cells[2] ?? '',
      deviceType,
      hostname: cells[4] ?? '',
      ipAddress: cells[5] ?? '',
      macAddress: cells[6] ?? '',
      osName: cells[7] ?? '',
      spec: cells[8] ?? '',
      model: cells[9] ?? '',
      serialNo: cells[10] ?? '',
      manufacturer: cells[11] ?? '',
      purchaseAmount: cells[12] ?? '',
      purchasedAt: cells[13] ?? '',
      warrantyUntil: cells[14] ?? '',
      location: cells[15] ?? '',
      remark: cells[16] ?? '',
    };
    const parsed = terminalIntakeRowSchema.safeParse(candidate);
    if (parsed.success) {
      rows.push(parsed.data);
      continue;
    }
    for (const issue of parsed.error.issues) {
      const key = typeof issue.path[0] === 'string' ? issue.path[0] : '';
      errors.push({ line: lineNo, field: key || 'line', message: issueMessage(key, issue) });
    }
  }
  if (rows.length === 0 && errors.length === 0) {
    errors.push({
      line: 0,
      field: 'rows',
      message: '请至少填写一行设备（每行：资产编码, 设备名称, 设备分类编码, 设备类型, 主机名, IP 地址, MAC 地址, 操作系统, 规格, 型号, 序列号, 生产厂家, 采购金额, 采购日期, 保修截止日期, 存放位置, 备注）',
    });
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, rows };
}

/** 校验入库行（API rows 数组逐行再次校验，返回 { line, field, message } 错误列表；line 从 1 起）。 */
export function validateIntakeRows(rows: readonly unknown[]): readonly TerminalIntakeRowError[] {
  const errors: TerminalIntakeRowError[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const parsed = terminalIntakeRowSchema.safeParse(rows[i]);
    if (parsed.success) continue;
    for (const issue of parsed.error.issues) {
      const key = typeof issue.path[0] === 'string' ? issue.path[0] : '';
      errors.push({ line: i + 1, field: key || 'row', message: issueMessage(key, issue) });
    }
  }
  return errors;
}

// ---- SSR ----
export const terminalBatchListPageQuerySchema = z.preprocess(normalizePageQuery, z.object(batchListFields).strict());
export type TerminalBatchListPageQuery = z.infer<typeof terminalBatchListPageQuerySchema>;

export const terminalBatchFormSchema = z
  .object({
    batchNo: z.string().trim().min(1).max(64),
    supplierId: z.union([idRefSchema('SUP', '供应商编号'), z.literal('')]).default(''),
    departmentId: z.union([idRefSchema('DEP', '科室编号'), z.literal('')]).default(''),
    intakeDate: dateSchema,
    remark: z.string().trim().max(2000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type TerminalBatchForm = z.infer<typeof terminalBatchFormSchema>;
