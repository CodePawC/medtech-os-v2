/**
 * fixed-assets SSR 表单 schema（application/x-www-form-urlencoded）：
 * 卡片新建/编辑/状态变更/折旧计提，变更申请创建/审批/驳回/撤销，盘点单创建/明细盘点/完成/取消，
 * 导入批次（CSV 粘贴文本解析为行）/处理/取消，对账单创建/计算/关闭/取消。
 */
import { z } from 'zod';
import {
  ASSET_CATEGORIES,
  ASSET_STATUSES,
  CHANGE_TYPES,
  DEPRECIATION_METHODS,
  IMPORT_CSV_COLUMNS,
  INVENTORY_ITEM_RESULTS,
} from './constants.js';
import {
  cardNoSchema,
  dateSchema,
  idRefSchema,
  moneySchema,
  optionalCardNo,
  optionalDate,
  optionalIdRef,
  optionalMoney,
  optionalResidualRate,
  periodSchema,
  residualRateSchema,
} from './schema-common.js';
import { importRowInputSchema } from './schema-ledgers.js';

export const assetFormSchema = z
  .object({
    cardNo: optionalCardNo,
    name: z.string().trim().min(1).max(200),
    category: z.enum(ASSET_CATEGORIES).default('medical_equipment'),
    originalValue: moneySchema.default('0'),
    residualRate: residualRateSchema,
    usefulLifeYears: z.coerce.number().int().min(1).max(100).default(5),
    depreciationMethod: z.enum(DEPRECIATION_METHODS).default('straight_line'),
    startDate: dateSchema,
    usingDepartment: z.string().trim().max(100).default(''),
    responsiblePerson: z.string().trim().max(100).default(''),
    equipmentId: optionalIdRef('EQ', '设备编号'),
    status: z.enum(ASSET_STATUSES).default('in_use'),
    remark: z.string().trim().max(1000).default(''),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type AssetForm = z.infer<typeof assetFormSchema>;

export const assetStatusFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1),
    status: z.enum(ASSET_STATUSES),
    comment: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type AssetStatusForm = z.infer<typeof assetStatusFormSchema>;

export const depreciateFormSchema = z
  .object({
    period: periodSchema,
    note: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type DepreciateForm = z.infer<typeof depreciateFormSchema>;

/** 批量计提折旧表单（期间 + 备注；与单卡计提同字段规则）。 */
export const batchDepreciateFormSchema = z
  .object({
    period: periodSchema,
    note: z.string().trim().max(500).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type BatchDepreciateForm = z.infer<typeof batchDepreciateFormSchema>;

export const changeFormSchema = z
  .object({
    assetId: idRefSchema('FA', '资产编号'),
    changeType: z.enum(CHANGE_TYPES),
    targetAssetId: optionalIdRef('FA', '目标资产编号'),
    fromDepartment: z.string().trim().max(100).default(''),
    toDepartment: z.string().trim().max(100).default(''),
    fromPerson: z.string().trim().max(100).default(''),
    toPerson: z.string().trim().max(100).default(''),
    amount: moneySchema.default('0'),
    allocatedAmount: optionalMoney,
    allocationRatio: optionalMoney.refine((v) => v === null || Number(v) <= 100, '分摊比例应在 0–100 之间'),
    reason: z.string().trim().min(1).max(1000),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ChangeForm = z.infer<typeof changeFormSchema>;

export const changeDecisionFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1).optional(),
    comment: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ChangeDecisionForm = z.infer<typeof changeDecisionFormSchema>;

export const inventoryFormSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    remark: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type InventoryForm = z.infer<typeof inventoryFormSchema>;

export const inventoryActionFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type InventoryActionForm = z.infer<typeof inventoryActionFormSchema>;

export const inventoryItemFormSchema = z
  .object({
    result: z.enum(INVENTORY_ITEM_RESULTS).refine((v) => v !== 'pending', '请选择盘点结果'),
    actualLocation: z.string().trim().max(200).default(''),
    remark: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type InventoryItemForm = z.infer<typeof inventoryItemFormSchema>;

export const importFormSchema = z
  .object({
    batchNo: z.string().trim().min(1).max(64),
    sourceFilename: z.string().trim().max(300).default(''),
    remark: z.string().trim().max(1000).default(''),
    importMode: z.literal('merge_by_card_no').optional(),
    rowsText: z.string().max(200000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ImportForm = z.infer<typeof importFormSchema>;

export const importActionFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ImportActionForm = z.infer<typeof importActionFormSchema>;

export const reconciliationFormSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    period: periodSchema,
    note: z.string().trim().max(1000).default(''),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ReconciliationForm = z.infer<typeof reconciliationFormSchema>;

export const reconciliationActionFormSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1).optional(),
    _idempotencyKey: z.string().trim().max(128).optional(),
  })
  .strict();
export type ReconciliationActionForm = z.infer<typeof reconciliationActionFormSchema>;

export { optionalDate, optionalMoney, optionalResidualRate, cardNoSchema };

/** CSV 单元格拆分（支持双引号包裹与 "" 转义）。 */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] as string;
    if (inQuote) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuote = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuote = true;
    } else if (ch === ',' || ch === '\t') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const CSV_HEADER_ALIASES: Record<string, string> = {
  cardno: 'cardNo',
  card_no: 'cardNo',
  '卡片编号': 'cardNo',
  assetname: 'assetName',
  asset_name: 'assetName',
  name: 'assetName',
  '资产名称': 'assetName',
  '名称': 'assetName',
  category: 'category',
  '资产分类': 'category',
  '分类': 'category',
  originalvalue: 'originalValue',
  original_value: 'originalValue',
  '原值': 'originalValue',
  residualrate: 'residualRate',
  residual_rate: 'residualRate',
  '残值率': 'residualRate',
  usefullifeyears: 'usefulLifeYears',
  useful_life_years: 'usefulLifeYears',
  '使用年限': 'usefulLifeYears',
  depreciationmethod: 'depreciationMethod',
  depreciation_method: 'depreciationMethod',
  '折旧方法': 'depreciationMethod',
  startdate: 'startDate',
  start_date: 'startDate',
  '启用日期': 'startDate',
  usingdepartment: 'usingDepartment',
  using_department: 'usingDepartment',
  '使用科室': 'usingDepartment',
  responsibleperson: 'responsiblePerson',
  responsible_person: 'responsiblePerson',
  '责任人': 'responsiblePerson',
};

/**
 * 粘贴 CSV 文本 → 导入行数组（纯函数）：首行若为表头（含 cardNo/assetName/资产名称 等别名）则按表头列映射，
 * 否则按 IMPORT_CSV_COLUMNS 默认列顺序；跳过空行与以 # 开头的注释行。
 */
export function parseImportCsv(text: string): { rows: z.infer<typeof importRowInputSchema>[]; error: string | null } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
  if (lines.length === 0) return { rows: [], error: '请粘贴至少一行导入数据（CSV/TSV）' };
  const first = splitCsvLine(lines[0] as string);
  const mappedHeader = first.map((h) => CSV_HEADER_ALIASES[h.toLowerCase()] ?? CSV_HEADER_ALIASES[h] ?? null);
  const hasHeader = mappedHeader.some((h) => h !== null);
  const columns: string[] = hasHeader ? mappedHeader.map((h, i) => h ?? (IMPORT_CSV_COLUMNS[i] ?? '')) : [...IMPORT_CSV_COLUMNS];
  const dataLines = hasHeader ? lines.slice(1) : lines;
  if (dataLines.length === 0) return { rows: [], error: 'CSV 仅包含表头，没有数据行' };
  if (dataLines.length > 500) return { rows: [], error: '单次导入最多 500 行，请拆分批次' };
  const rows: z.infer<typeof importRowInputSchema>[] = [];
  for (const line of dataLines) {
    const cells = splitCsvLine(line);
    const raw: Record<string, string> = {};
    columns.forEach((col, idx) => {
      if (col !== '') raw[col] = cells[idx] ?? '';
    });
    const parsed = importRowInputSchema.safeParse(raw);
    if (!parsed.success) return { rows: [], error: '导入行格式无法解析，请检查 CSV 列' };
    rows.push(parsed.data);
  }
  return { rows, error: null };
}
