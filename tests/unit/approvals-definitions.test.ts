import { describe, it, expect } from 'vitest';
import { approvalWorkflow, DECISION_QUICK_TEMPLATES, nodeOfStatus } from '../../server/modules/approvals/definitions/workflow.js';
import {
  normalizeProcurementIncrease,
  parseMoneyToCents,
  formatCents,
  PROCUREMENT_INCREASE_FIELDS,
  procurementIncreaseFormSchema,
} from '../../server/modules/approvals/definitions/procurement-increase.js';
import { canExecute } from '../../server/kernel/state-machine.js';
import { listApprovalsQuerySchema, listPageQuerySchema } from '../../server/modules/approvals/schema.js';
import { maskMoney, maskPhone } from '../../server/shared/pii.js';

const details = {
  deviceName: 'DR 球管',
  deviceCategory: 'imaging',
  deviceModel: 'X-100',
  quantity: 2,
  unitPrice: '1234.56',
  budgetAmount: '5000.00',
  budgetSource: '设备专项',
  supplierName: '某医疗设备公司',
  supplierPhone: '13800138000',
  procurementMethod: 'competitive' as const,
  comparisonCount: 3,
  comparisonSummary: '三家比价',
  justification: '设备老化导致检查排队，需增配以保障临床诊疗需求。',
  expectedBenefit: '日均检查量提升 30%',
  expectedDeliveryAt: '2026-03-01',
  contactName: '张三',
  contactPhone: '13900139000',
};

describe('approvals/definitions：采购增配声明式定义', () => {
  it('金额按分整数计算：total_amount = unit_price × quantity，最多两位小数', () => {
    expect(parseMoneyToCents('1234.56')).toBe(123456);
    expect(parseMoneyToCents(19.9)).toBe(1990);
    expect(formatCents(246912)).toBe('2469.12');
    expect(() => parseMoneyToCents('12.345')).toThrow();
    expect(() => parseMoneyToCents('-1')).toThrow();
    expect(() => parseMoneyToCents('abc')).toThrow();
    const n = normalizeProcurementIncrease({ title: 'DR 球管增配', department: '影像科', urgency: 'urgent', summary: '摘要', details });
    expect(n.totalAmountCents).toBe(246912);
    expect(n.input.details.totalAmount).toBe('2469.12');
    expect(n.input.details.unitPrice).toBe('1234.56');
  });

  it('归一化拒绝超出 NUMERIC(14,2) 范围的总金额', () => {
    expect(() =>
      normalizeProcurementIncrease({
        title: '超限',
        department: '影像科',
        urgency: 'normal',
        summary: '',
        details: { ...details, quantity: 10000, unitPrice: '999999999999.99' },
      }),
    ).toThrow();
  });

  it('字段元数据显式声明必填/类型/选项/inputmode，供通用 renderer 渲染', () => {
    const byName = new Map(PROCUREMENT_INCREASE_FIELDS.map((f) => [f.name, f]));
    expect(byName.get('title')?.required).toBe(true);
    expect(byName.get('unitPrice')?.inputMode).toBe('decimal');
    expect(byName.get('urgency')?.options?.map((o) => o.value)).toEqual(['normal', 'urgent', 'critical']);
    expect(byName.get('procurementMethod')?.options?.length).toBe(4);
    expect(byName.get('expectedDeliveryAt')?.type).toBe('date');
  });

  it('SSR 表单 schema：扁平字段 + intent 默认 draft；拒绝未知字段；日期格式校验', () => {
    const base = {
      title: 'DR 球管增配',
      department: '影像科',
      urgency: 'normal',
      summary: '',
      deviceName: 'DR 球管',
      deviceCategory: 'imaging',
      deviceModel: '',
      quantity: '2',
      unitPrice: '100.00',
      budgetAmount: '300.00',
      budgetSource: '专项',
      supplierName: '供应商',
      supplierPhone: '',
      procurementMethod: 'competitive',
      comparisonCount: '1',
      comparisonSummary: '',
      justification: '',
      expectedBenefit: '',
      expectedDeliveryAt: '',
      contactName: '',
      contactPhone: '',
    };
    const ok = procurementIncreaseFormSchema.safeParse(base);
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.intent).toBe('draft');
      expect(ok.data.quantity).toBe(2);
    }
    expect(procurementIncreaseFormSchema.safeParse({ ...base, evil: '1' }).success).toBe(false);
    expect(procurementIncreaseFormSchema.safeParse({ ...base, expectedDeliveryAt: '2026/03/01' }).success).toBe(false);
    expect(procurementIncreaseFormSchema.safeParse({ ...base, unitPrice: '1.234' }).success).toBe(false);
    const submitOk = procurementIncreaseFormSchema.safeParse({ ...base, intent: 'submit' });
    expect(submitOk.success).toBe(true);
    // 编辑模式隐藏域 expectedVersion：字符串数字 → number；非法值拒绝（SSR 编辑保存必须接受该字段）
    const editOk = procurementIncreaseFormSchema.safeParse({ ...base, intent: 'draft', expectedVersion: '3', _idempotencyKey: 'ssr-edit-1' });
    expect(editOk.success).toBe(true);
    if (editOk.success) expect(editOk.data.expectedVersion).toBe(3);
    expect(procurementIncreaseFormSchema.safeParse({ ...base, expectedVersion: '0' }).success).toBe(false);
    expect(procurementIncreaseFormSchema.safeParse({ ...base, expectedVersion: '1.5' }).success).toBe(false);
    expect(procurementIncreaseFormSchema.safeParse({ ...base, expectedVersion: 'abc' }).success).toBe(false);
  });
});

describe('approvals/definitions：SSR 列表筛选归一化（空字符串 type/urgency → undefined）', () => {
  it('listPageQuerySchema：清空筛选（?type=&urgency=）通过并归一化为 undefined；API schema 仍严格拒绝空字符串；未知参数/非法枚举拒绝', () => {
    const cleared = listPageQuerySchema.safeParse({ tab: 'all', type: '', urgency: '', q: '', page: '1', pageSize: '20' });
    expect(cleared.success).toBe(true);
    if (cleared.success) {
      expect(cleared.data.type).toBeUndefined();
      expect(cleared.data.urgency).toBeUndefined();
      expect(cleared.data.tab).toBe('all');
    }
    expect(listPageQuerySchema.safeParse({ type: '', urgency: 'urgent' }).success).toBe(true);
    expect(listPageQuerySchema.safeParse({ type: 'procurement_increase', urgency: '' }).success).toBe(true);
    expect(listPageQuerySchema.safeParse({ type: 'bogus' }).success).toBe(false);
    expect(listPageQuerySchema.safeParse({ urgency: 'bogus' }).success).toBe(false);
    expect(listPageQuerySchema.safeParse({ type: '', evil: '1' }).success).toBe(false);
    // API 列表契约保持严格：空字符串不是合法枚举
    expect(listApprovalsQuerySchema.safeParse({ type: '' }).success).toBe(false);
    expect(listApprovalsQuerySchema.safeParse({ urgency: '' }).success).toBe(false);
  });
});

describe('approvals/definitions：7 状态审批状态机', () => {
  const data = { applicantId: 'USR-APPLICANT', unitPriceCents: 100, justification: '论证说明足够十个字以上。', comment: '' };
  const actor = (id: string, role: string) => ({ id, role });

  it('状态与节点映射与 0003 迁移 CHECK 一致', () => {
    expect(nodeOfStatus('draft')).toBeNull();
    expect(nodeOfStatus('pending_dept')).toBe('dept');
    expect(nodeOfStatus('pending_engineering')).toBe('engineering');
    expect(nodeOfStatus('pending_committee')).toBe('committee');
    expect(nodeOfStatus('approved')).toBeNull();
    expect(nodeOfStatus('rejected')).toBeNull();
    expect(nodeOfStatus('archived')).toBeNull();
  });

  it('完整链路：draft → pending_dept → pending_engineering → pending_committee → approved → archived', async () => {
    const chain: Array<[string, string, string, { id: string; role: string }]> = [
      ['draft', 'submit', 'pending_dept', actor('USR-APPLICANT', 'engineer')],
      ['pending_dept', 'approve', 'pending_engineering', actor('USR-OTHER', 'engineer')],
      ['pending_engineering', 'approve', 'pending_committee', actor('USR-OTHER2', 'engineer')],
      ['pending_committee', 'approve', 'approved', actor('USR-ADMIN', 'admin')],
      ['approved', 'archive', 'archived', actor('USR-ADMIN', 'admin')],
    ];
    for (const [from, action, to, who] of chain) {
      const res = await canExecute({ machine: approvalWorkflow, current: from, action, actor: who, ctx: { comment: '同意' }, data });
      expect(res.allowed, `${from} --${action}--> ${to}`).toBe(true);
    }
  });

  it('申请人不得自审；委员会终审仅 admin；驳回必须填写意见；非法流转 422', async () => {
    const self = await canExecute({ machine: approvalWorkflow, current: 'pending_dept', action: 'approve', actor: actor('USR-APPLICANT', 'engineer'), ctx: { comment: '' }, data });
    expect(self.allowed).toBe(false);
    const engineerFinal = await canExecute({ machine: approvalWorkflow, current: 'pending_committee', action: 'approve', actor: actor('USR-OTHER', 'engineer'), ctx: { comment: '' }, data });
    expect(engineerFinal.allowed).toBe(false);
    const adminFinal = await canExecute({ machine: approvalWorkflow, current: 'pending_committee', action: 'approve', actor: actor('USR-ADMIN', 'admin'), ctx: { comment: '' }, data });
    expect(adminFinal.allowed).toBe(true);
    const noComment = await canExecute({ machine: approvalWorkflow, current: 'pending_dept', action: 'reject', actor: actor('USR-OTHER', 'engineer'), ctx: { comment: '  ' }, data });
    expect(noComment.allowed).toBe(false);
    const badState = await canExecute({ machine: approvalWorkflow, current: 'approved', action: 'approve', actor: actor('USR-ADMIN', 'admin'), ctx: { comment: '' }, data });
    expect(badState.allowed).toBe(false);
    const viewer = await canExecute({ machine: approvalWorkflow, current: 'pending_dept', action: 'approve', actor: actor('USR-VIEW', 'viewer'), ctx: { comment: '' }, data });
    expect(viewer.allowed).toBe(false);
    const archiveEngineer = await canExecute({ machine: approvalWorkflow, current: 'approved', action: 'archive', actor: actor('USR-ENG', 'engineer'), ctx: { comment: '' }, data });
    expect(archiveEngineer.allowed).toBe(false);
  });

  it('提交守卫：单价 > 0 且论证说明 ≥ 10 字', async () => {
    const applicant = actor('USR-APPLICANT', 'engineer');
    const okRes = await canExecute({ machine: approvalWorkflow, current: 'draft', action: 'submit', actor: applicant, ctx: {}, data });
    expect(okRes.allowed).toBe(true);
    const shortJustification = await canExecute({ machine: approvalWorkflow, current: 'draft', action: 'submit', actor: applicant, ctx: {}, data: { ...data, justification: '太短' } });
    expect(shortJustification.allowed).toBe(false);
    const zeroPrice = await canExecute({ machine: approvalWorkflow, current: 'draft', action: 'submit', actor: applicant, ctx: {}, data: { ...data, unitPriceCents: 0 } });
    expect(zeroPrice.allowed).toBe(false);
  });

  it('快捷意见模板：同意/驳回各 ≥2 条，驳回模板可直接带入', () => {
    expect(DECISION_QUICK_TEMPLATES.approve.length).toBeGreaterThanOrEqual(2);
    expect(DECISION_QUICK_TEMPLATES.reject.length).toBeGreaterThanOrEqual(2);
    for (const t of [...DECISION_QUICK_TEMPLATES.approve, ...DECISION_QUICK_TEMPLATES.reject]) expect(t.trim().length).toBeGreaterThan(0);
  });
});

describe('shared/pii：金额/手机号脱敏', () => {
  it('maskMoney：有效金额 → ¥ ****；非法 → ***；空 → 空串', () => {
    expect(maskMoney('12345.67')).toBe('¥ ****');
    expect(maskMoney('0')).toBe('¥ ****');
    expect(maskMoney('')).toBe('');
    expect(maskMoney('abc')).toBe('***');
  });
  it('maskPhone：保留前 3 后 4', () => {
    expect(maskPhone('13800138000')).toBe('138****8000');
  });
});
