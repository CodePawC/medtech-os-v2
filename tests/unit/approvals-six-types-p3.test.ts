/**
 * S3-c 审批 6 类单测第 3 部分：通用 view-model（详情分组/脱敏、子表、列表摘要、表单回显、tabs）。
 * 第 1 部分见 approvals-six-types.test.ts；第 2 部分（守卫）见 approvals-six-types-p2.test.ts。
 */
import { describe, it, expect } from 'vitest';
import { APPROVAL_TYPE_DEFINITIONS } from '../../server/modules/approvals/definitions/index.js';
import {
  procurementIncreaseDefinition,
  PROCUREMENT_INCREASE_DEFAULTS,
} from '../../server/modules/approvals/definitions/procurement-increase.js';
import {
  partReplacementDefinition,
  PART_REPLACEMENT_DEFAULTS,
} from '../../server/modules/approvals/definitions/part-replacement.js';
import { scrapDisposalDefinition } from '../../server/modules/approvals/definitions/scrap-disposal.js';
import { loanExtensionDefinition } from '../../server/modules/approvals/definitions/loan-extension.js';
import { overdueFilingDefinition, OVERDUE_FILING_DEFAULTS } from '../../server/modules/approvals/definitions/overdue-filing.js';
import { returnFactoryRepairDefinition } from '../../server/modules/approvals/definitions/return-factory-repair.js';
import {
  buildDetailGroups,
  buildChildTables,
  toListItemView,
  toDetailsView,
  buildApprovalView,
  buildFormValues,
  buildTabViews,
} from '../../server/modules/approvals/view-model.js';
import type { ApplicationRow, ApplicationSummaryRow, DetailsRow } from '../../server/modules/approvals/repository.js';
import { SIX_DETAILS, type SixType } from '../helpers/approvals-six-fixtures.js';

const DETAILS = SIX_DETAILS;

describe('S3-c 通用 view-model：详情分组/脱敏、子表、列表摘要、表单回显', () => {
  it('buildDetailGroups：按 group 聚合；敏感字段明文/脱敏；select 中文标签；计算列（采购总金额）纳入；无 scenePhoto 与公共字段', () => {
    const p = buildDetailGroups(procurementIncreaseDefinition, { ...DETAILS.procurement_increase, totalAmount: '2469.12', scenePhoto: 'x.jpg' }, true);
    const pText = JSON.stringify(p);
    expect(pText).toContain('设备名称');
    expect(pText).toContain('¥2469.12');
    expect(pText).not.toContain('scenePhoto');
    expect(p.find((g) => g.title === '申请基本信息')).toBeUndefined();
    expect(p.find((g) => g.title === '设备与预算')?.fields.some((f) => f.label === '总金额（元）' && f.value === '¥2469.12')).toBe(true);
    const pMasked = JSON.stringify(buildDetailGroups(procurementIncreaseDefinition, { ...DETAILS.procurement_increase, totalAmount: '2469.12' }, false));
    expect(pMasked).toContain('¥ ****');
    expect(pMasked).not.toContain('¥2469.12');
    expect(pMasked).toContain('138****8000');
    expect(pMasked).not.toContain('13800138000');

    const s = buildDetailGroups(scrapDisposalDefinition, { ...DETAILS.scrap_disposal }, true);
    const sFields = s.flatMap((g) => g.fields);
    expect(sFields.find((f) => f.label === '报废类别')?.value).toBe('严重损毁无修复价值');
    expect(sFields.find((f) => f.label === '建议处置方式')?.value).toBe('拆解回收可用零部件');
    expect(sFields.find((f) => f.label === '残值估算（元）')?.value).toBe('¥500.00');
    expect(sFields.find((f) => f.label === '设备型号')?.value).toBe('—');
    expect(sFields.find((f) => f.label === '设备型号')?.empty).toBe(true);
    // 脱敏：残值金额
    const sMasked = buildDetailGroups(scrapDisposalDefinition, { ...DETAILS.scrap_disposal }, false);
    expect(sMasked.flatMap((g) => g.fields).find((f) => f.label === '残值估算（元）')?.value).toBe('¥ ****');
    // 借用延期日期顺序字段
    const l = buildDetailGroups(loanExtensionDefinition, { ...DETAILS.loan_extension }, true).flatMap((g) => g.fields);
    expect(l.find((f) => f.label === '原定归还日期')?.value).toBe('2026-05-01');
    expect(l.find((f) => f.label === '申请延期至日期')?.value).toBe('2026-05-15');
    // 返厂：联系电话脱敏
    const rMasked = buildDetailGroups(returnFactoryRepairDefinition, { ...DETAILS.return_factory_repair, vendorPhone: '13800138000' }, false).flatMap((g) => g.fields);
    expect(rMasked.find((f) => f.label === '厂家联系方式')?.value).toBe('138****8000');
  });

  it('buildChildTables：配件报价子表（金额脱敏、推荐 是/否）；超期零部件清单', () => {
    const pq = buildChildTables(partReplacementDefinition, { ...DETAILS.part_replacement }, true);
    expect(pq).toHaveLength(1);
    expect(pq[0]).toMatchObject({ key: 'quotations', title: '供应商报价比选' });
    expect(pq[0]?.rows[0]).toMatchObject({ supplier: '某医疗科技公司', price: '¥48000.00', isRecommended: '是', leadTimeDays: '7' });
    const pqMasked = buildChildTables(partReplacementDefinition, { ...DETAILS.part_replacement }, false);
    expect(pqMasked[0]?.rows[0]?.price).toBe('¥ ****');
    const pqEmpty = buildChildTables(partReplacementDefinition, { ...DETAILS.part_replacement, quotations: undefined }, true);
    expect(pqEmpty[0]?.rows).toEqual([]);

    const op = buildChildTables(overdueFilingDefinition, { ...DETAILS.overdue_filing }, true);
    expect(op[0]).toMatchObject({ key: 'parts', title: '更换主要零部件清单' });
    expect(op[0]?.rows.map((r) => r.partName)).toEqual(['高压滤波电容组', '主控电源板']);
    // 采购/借用/报废/返厂无子表
    for (const t of ['procurement_increase', 'scrap_disposal', 'loan_extension', 'return_factory_repair'] as const) {
      expect(buildChildTables(APPROVAL_TYPE_DEFINITIONS[t], DETAILS[t], true)).toEqual([]);
    }
  });

  it('toListSummary：6 类摘要（主/次/金额/日期）与脱敏规则', () => {
    const cases: Array<[SixType, Record<string, unknown>, string, string, string, string]> = [
      ['procurement_increase', { ...DETAILS.procurement_increase, estimatedBudget: '98000.00', expectedDeliveryAt: '2026-03-01' }, 'DR 球管', '某医疗设备公司', '98000.00', '2026-03-01'],
      ['part_replacement', { ...DETAILS.part_replacement, equipmentPurchaseDate: '2022-01-10' }, '数字化 X 射线摄影系统（DR）', '主控数字板', '50000.00', '2022-01-10'],
      ['scrap_disposal', { ...DETAILS.scrap_disposal, equipmentPurchaseDate: '2014-06-01' }, 'DR 球管', 'beyond_repair', '500.00', '2014-06-01'],
      ['loan_extension', { ...DETAILS.loan_extension }, '转运呼吸机', 'LOAN-2026-0001', '', '2026-05-15'],
      ['overdue_filing', { ...DETAILS.overdue_filing }, 'DR 球管', '山东省医疗器械产品质量检验中心 (CMA/CNAS认证)', '12000.00', '2027-05-31'],
      ['return_factory_repair', { ...DETAILS.return_factory_repair, ofValidUntil: '2027-05-31' }, '德国狼牌输尿管硬镜', '德国狼牌医疗 (Richard Wolf GmbH) 技术服务中心', '14200.00', '2027-05-31'],
    ];
    for (const [t, row, primary, secondary, amount, date] of cases) {
      const plain = APPROVAL_TYPE_DEFINITIONS[t].toListSummary(row, true);
      expect(plain).toEqual({ primary, secondary, amount, date });
      const masked = APPROVAL_TYPE_DEFINITIONS[t].toListSummary(row, false);
      expect(masked.primary).toBe(primary);
      expect(masked.amount).toBe(amount === '' ? '' : '¥ ****');
    }
  });

  it('toListItemView：列表行 s_* 摘要 + 采购旧字段兼容；金额按权限脱敏；类型标签中文', () => {
    const row = {
      id: 'APR-1', type: 'part_replacement', title: '配件更换', applicant_id: 'USR-A', department: '影像科', urgency: 'urgent', summary: '',
      status: 'pending_dept', current_node: 'dept', version: 2, submitted_at: null, decided_at: null, archived_at: null,
      created_at: new Date('2026-01-01T00:00:00Z'), updated_at: new Date('2026-01-01T00:00:00Z'), applicant_name: '工程师',
      device_name: null, supplier_name: null, total_amount: null, budget_amount: null,
      s_primary: 'DR', s_secondary: '主控数字板', s_amount: '50000.00', s_date: '2022-01-10',
    } as unknown as ApplicationSummaryRow;
    const plain = toListItemView(row, true);
    expect(plain).toMatchObject({ typeLabel: '高额配件更换', primary: 'DR', secondary: '主控数字板', amount: '¥50000.00', date: '2022-01-10', deviceName: 'DR', supplierName: '主控数字板', totalAmount: '¥50000.00', statusLabel: '待科室审批', nodeLabel: '科室审批' });
    expect(toListItemView(row, false).amount).toBe('¥ ****');
    const proc = toListItemView({ ...row, type: 'procurement_increase', s_primary: 'DR 球管', s_secondary: '某公司', s_amount: '98000.00', device_name: 'DR 球管', supplier_name: '某公司', total_amount: '2469.12', budget_amount: '5000.00' } as ApplicationSummaryRow, true);
    expect(proc).toMatchObject({ typeLabel: '采购增配', deviceName: 'DR 球管', supplierName: '某公司', totalAmount: '¥2469.12', budgetAmount: '¥5000.00', amount: '¥98000.00' });
  });

  it('toDetailsView：采购旧详情 21 字段形状；明文/脱敏', () => {
    const d: DetailsRow = { ...DETAILS.procurement_increase, totalAmount: '2469.12', deviceCategory: 'imaging', procurementMethod: 'competitive' };
    const plain = toDetailsView(d, true);
    expect(plain).toMatchObject({ deviceName: 'DR 球管', deviceCategoryLabel: '影像设备', quantity: 2, unitPrice: '¥1234.56', totalAmount: '¥2469.12', budgetAmount: '¥5000.00', supplierPhone: '13800138000', procurementMethodLabel: '竞争性采购（比价）', redacted: false });
    const masked = toDetailsView(d, false);
    expect(masked).toMatchObject({ unitPrice: '¥ ****', totalAmount: '¥ ****', supplierPhone: '138****8000', contactPhone: '139****9000', redacted: true });
  });

  it('buildApprovalView：6 类通用结构（groups/childTables/print/details 兼容）；无审批权限角色 actions 不含同意/驳回', async () => {
    const app = { id: 'APR-1', type: 'part_replacement', title: '配件更换', applicant_id: 'USR-A', department: '影像科', urgency: 'urgent', summary: '', status: 'pending_dept', current_node: 'dept', version: 2, submitted_at: null, decided_at: null, archived_at: null, created_at: new Date('2026-01-01T00:00:00Z'), updated_at: new Date('2026-01-01T00:00:00Z'), applicant_name: '工程师' } as ApplicationRow;
    const input = { app, details: { ...DETAILS.part_replacement }, attachments: [], audits: [], storageConfigured: false };
    const admin = await buildApprovalView({ userId: 'USR-ADM', role: 'admin', permissions: ['approval:read', 'approval:decide'] }, input);
    expect(admin).toMatchObject({ type: 'part_replacement', typeLabel: '高额配件更换', typeShortLabel: '高额配件更换/重大维修', statusLabel: '待科室审批' });
    expect(admin.groups.length).toBeGreaterThan(0);
    expect(admin.childTables).toHaveLength(1);
    expect(admin.print.title).toBe('大型医疗设备高额配件更换与重大维修审批表');
    expect(admin.details).toEqual({ redacted: false });
    expect(admin.actions.map((a) => a.action)).toEqual(['approve', 'reject']);
    const viewer = await buildApprovalView({ userId: 'USR-V', role: 'viewer', permissions: ['approval:read'] }, input);
    expect(viewer.actions).toEqual([]);
    expect(viewer.details).toEqual({ redacted: true });
    expect(JSON.stringify(viewer.groups)).toContain('¥ ****');
    expect(JSON.stringify(viewer.groups)).not.toContain('¥50000.00');
  });

  it('buildFormValues：超期 partsReplacedText 回显；配件 q1_* 报价回显；采购扩展字段与总金额不进入表单值', () => {
    const app = { id: 'APR-1', type: 'overdue_filing', title: '超期', applicant_id: 'USR-A', department: '影像科', urgency: 'normal', summary: '', status: 'draft', current_node: null, version: 1, submitted_at: null, decided_at: null, archived_at: null, created_at: new Date(), updated_at: new Date() } as ApplicationRow;
    const vals = buildFormValues(app, { ...OVERDUE_FILING_DEFAULTS, ...DETAILS.overdue_filing, partsReplaced: ['高压滤波电容组', '主控电源板'] }, 'overdue_filing');
    expect(vals.partsReplacedText).toBe('高压滤波电容组\n主控电源板');
    expect(vals.title).toBe('超期');
    expect(vals.equipmentName).toBe('DR 球管');
    const pApp = { ...app, type: 'part_replacement' } as ApplicationRow;
    const pVals = buildFormValues(pApp, { ...PART_REPLACEMENT_DEFAULTS, ...DETAILS.part_replacement }, 'part_replacement');
    expect(pVals.q1_supplier).toBe('某医疗科技公司');
    expect(pVals.q1_price).toBe('48000.00');
    expect(pVals.q1_isRecommended).toBe('true');
    expect(pVals.q2_supplier).toBe('');
    const procApp = { ...app, type: 'procurement_increase' } as ApplicationRow;
    const procVals = buildFormValues(procApp, { ...PROCUREMENT_INCREASE_DEFAULTS, ...DETAILS.procurement_increase, targetEquipmentName: '危重症转运呼吸机', totalAmount: '2469.12' }, 'procurement_increase');
    expect(procVals.targetEquipmentName).toBe('危重症转运呼吸机');
    expect(procVals.totalAmount).toBeUndefined();
    expect(buildFormValues(null, null)).toEqual({});
  });

  it('buildTabViews：保留 q/type/urgency 筛选参数并切换 tab', () => {
    const tabs = buildTabViews('in_progress', { pending_me: null, my_submitted: null, in_progress: null, approved: null, rejected: null, all: null }, { q: 'DR', type: 'scrap_disposal', urgency: 'urgent' });
    expect(tabs).toHaveLength(6);
    const active = tabs.find((t) => t.active);
    expect(active?.key).toBe('in_progress');
    expect(active?.href).toContain('tab=in_progress');
    expect(active?.href).toContain('type=scrap_disposal');
    expect(active?.href).toContain('q=DR');
    expect(active?.href).toContain('urgency=urgent');
  });
});
