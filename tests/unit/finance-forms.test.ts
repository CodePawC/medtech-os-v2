/**
 * finance SSR 表单 schema 单元测试：expectedVersion/_idempotencyKey 可选与字段校验（合同/发票/预算/固定资产/状态/变更/执行/折旧）。
 * 与 finance.test.ts（常量/API schema/calc/view-model）互补；不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  assetFormSchema,
  budgetExecutionFormSchema,
  budgetFormSchema,
  budgetStatusFormSchema,
  contractChangeFormSchema,
  contractFormSchema,
  contractStatusFormSchema,
  depreciationFormSchema,
  invoiceFormSchema,
  invoiceStatusFormSchema,
} from '../../server/modules/finance/schema-forms.js';

describe('finance SSR 表单 schema：expectedVersion/_idempotencyKey 可选与字段校验', () => {
  it('合同表单：新建默认值/空串归一化；编辑 expectedVersion；日期先后与未知字段拒绝', () => {
    const c = contractFormSchema.parse({ code: 'CT-01', name: '合同', contractType: 'maintenance_service', counterparty: '某公司', amount: '100.50', startDate: '2027-01-01', endDate: '', projectId: '', status: 'active', description: '', _idempotencyKey: 'k-1' });
    expect(c).toMatchObject({ amount: '100.50', endDate: null, projectId: null, _idempotencyKey: 'k-1' });
    expect(c.expectedVersion).toBeUndefined();
    expect(contractFormSchema.parse({ code: 'CT-01', name: '合同', counterparty: '某公司', expectedVersion: '4' }).expectedVersion).toBe(4);
    expect(contractFormSchema.safeParse({ code: 'CT-01', name: '合同', counterparty: '某公司', startDate: '2027-05-01', endDate: '2027-04-01' }).success).toBe(false);
    expect(contractFormSchema.safeParse({ code: 'CT-01', name: '合同', counterparty: '某公司', extra: 'x' }).success).toBe(false);
    expect(contractStatusFormSchema.parse({ action: 'reopen', expectedVersion: '2', _idempotencyKey: 'k' })).toEqual({ action: 'reopen', expectedVersion: 2, comment: '', _idempotencyKey: 'k' });
    expect(contractStatusFormSchema.safeParse({ action: 'archive' }).success).toBe(false);
    expect(contractChangeFormSchema.parse({ changeDate: '2026-03-01', reason: '变更' })).toMatchObject({ changeType: 'amount', amountDelta: '0', reason: '变更' });
    expect(contractChangeFormSchema.safeParse({ changeDate: '2026-03-01', reason: 'x', amountDelta: '1.234' }).success).toBe(false);
  });

  it('发票表单：方向/合同可选/税额价税可选；状态表单', () => {
    const i = invoiceFormSchema.parse({ direction: 'received', invoiceNo: 'INV-01', title: '', contractId: '', amountExclTax: '100', taxRate: '13', taxAmount: '', totalAmount: '', issueDate: '2026-03-10', remark: '', expectedVersion: '1', _idempotencyKey: 'k' });
    expect(i).toMatchObject({ direction: 'received', contractId: null, taxAmount: null, totalAmount: null, expectedVersion: 1 });
    expect(invoiceFormSchema.safeParse({ invoiceNo: 'INV-01', issueDate: '2026-03-10', taxRate: '101' }).success).toBe(false);
    expect(invoiceFormSchema.safeParse({ invoiceNo: 'INV-01', issueDate: 'bad' }).success).toBe(false);
    expect(invoiceStatusFormSchema.parse({ action: 'pay', expectedVersion: '3' })).toEqual({ action: 'pay', expectedVersion: 3, comment: '' });
  });

  it('预算表单：年度/项目可选/状态；执行表单金额>0', () => {
    const b = budgetFormSchema.parse({ code: 'BDG-01', name: '预算', year: '2026', department: '', projectId: '', category: 'research', amount: '10', status: 'approved', remark: '', expectedVersion: '2', _idempotencyKey: 'k' });
    expect(b).toMatchObject({ year: 2026, projectId: null, category: 'research', status: 'approved', expectedVersion: 2 });
    expect(budgetFormSchema.safeParse({ code: 'BDG-01', name: '预算', year: '1999' }).success).toBe(false);
    expect(budgetStatusFormSchema.parse({ action: 'close', expectedVersion: '1' }).action).toBe('close');
    expect(budgetExecutionFormSchema.parse({ amount: '100.00', expectedVersion: '1', note: '', _idempotencyKey: 'k' })).toMatchObject({ amount: '100.00', expectedVersion: 1 });
    expect(budgetExecutionFormSchema.safeParse({ amount: '0', expectedVersion: 1 }).success).toBe(false);
  });

  it('固定资产表单：残值率默认/设备可选/使用年限；折旧表单资产前缀', () => {
    const a = assetFormSchema.parse({ cardNo: 'FA-01', name: '资产', category: 'software', originalValue: '10000', residualRate: '', usefulLifeYears: '3', depreciationMethod: 'double_declining', startDate: '2026-01-01', usingDepartment: '', responsiblePerson: '', equipmentId: '', status: 'idle', remark: '', expectedVersion: '1' });
    expect(a).toMatchObject({ residualRate: '5.00', usefulLifeYears: 3, equipmentId: null, status: 'idle', expectedVersion: 1 });
    expect(assetFormSchema.safeParse({ cardNo: 'FA-01', name: '资产', startDate: '2026-01-01', usefulLifeYears: '0' }).success).toBe(false);
    expect(depreciationFormSchema.parse({ assetId: 'FA-00000001', period: '2026-01', note: '', _idempotencyKey: 'k' })).toMatchObject({ assetId: 'FA-00000001', period: '2026-01' });
    expect(depreciationFormSchema.safeParse({ assetId: 'CT-00000001', period: '2026-01' }).success).toBe(false);
  });
});
