/**
 * equipment CSV 导出契约与列映射（P7-E，纯函数无 SQL/IO）：
 * - exportEquipmentQuerySchema：与列表相同筛选（q/categoryId/departmentId/status/intakeBatchId），无 page/pageSize，.strict()；
 * - EQUIPMENT_CSV_HEADERS / equipmentCsvRow：18 列，顺序与 equipmentViewSchema 一致（日期 YYYY-MM-DD、金额原样字符串）；
 * - 公式注入清洗与引号转义由 shared/csv.ts 的 toCsv 统一处理。
 */
import { z } from 'zod';
import { categoryIdSchema, idRefSchema, statusSchema } from './schema.js';
import type { EquipmentView } from './schema.js';

export const exportEquipmentQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    categoryId: categoryIdSchema.optional(),
    departmentId: idRefSchema('DEP').optional(),
    status: statusSchema.optional(),
    intakeBatchId: idRefSchema('MEB').optional(),
  })
  .strict();
export type ExportEquipmentQuery = z.infer<typeof exportEquipmentQuerySchema>;

export const EQUIPMENT_CSV_HEADERS = [
  '资产编码',
  '设备名称',
  '设备分类',
  '设备状态',
  '使用科室',
  '供应商',
  '责任人',
  '规格型号',
  '序列号',
  '生产厂家',
  '存放位置',
  '采购金额',
  '采购日期',
  '保修截止',
  '入库批次号',
  '备注',
  '创建时间',
  '更新时间',
] as const;

/** 视图 → CSV 行（18 列，空值输出空串；金额保持 numeric 原样字符串，日期 YYYY-MM-DD）。 */
export function equipmentCsvRow(v: EquipmentView): string[] {
  return [
    v.assetCode,
    v.name,
    v.categoryName,
    v.statusLabel,
    v.departmentName ?? '',
    v.supplierName ?? '',
    v.responsibleStaffName ?? '',
    v.model,
    v.serialNo,
    v.manufacturer,
    v.location,
    v.purchaseAmount ?? '',
    v.purchasedAt ?? '',
    v.warrantyUntil ?? '',
    v.intakeBatchNo ?? '',
    v.remark,
    v.createdAt,
    v.updatedAt,
  ];
}
