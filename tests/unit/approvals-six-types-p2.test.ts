/**
 * S3-c 审批 6 类单测第 2 部分：守卫（buildGuardData + 共用状态机 hasSubmittableDetails）。
 * 第 1 部分（定义/字段/API body/表单转换/normalize）见 approvals-six-types.test.ts；
 * 第 3 部分（通用 view-model）见 approvals-six-types-p3.test.ts。
 */
import { describe, it, expect } from 'vitest';
import { APPROVAL_TYPE_DEFINITIONS } from '../../server/modules/approvals/definitions/index.js';
import { approvalWorkflow, DECISION_QUICK_TEMPLATES, describeGuardFailure, type ApprovalWorkflowData } from '../../server/modules/approvals/definitions/workflow.js';
import { canExecute } from '../../server/kernel/state-machine.js';
import { buildWorkflowData } from '../../server/modules/approvals/view-model.js';
import type { ApplicationRow } from '../../server/modules/approvals/repository.js';
import { SIX_DETAILS, type SixType } from '../helpers/approvals-six-fixtures.js';

const DETAILS = SIX_DETAILS;

describe('S3-c 守卫：buildGuardData 6 类 + 共用状态机 hasSubmittableDetails', () => {
  const dataOf = (type: SixType, patch: Record<string, unknown> = {}): ApprovalWorkflowData => {
    const def = APPROVAL_TYPE_DEFINITIONS[type];
    const g = def.buildGuardData({ ...DETAILS[type], applicantId: 'USR-A', ...patch });
    return { applicantId: 'USR-A', amountCents: g.amountCents, justification: g.justification, extraOk: g.extraOk, comment: g.comment };
  };
  const submit = (data: ApprovalWorkflowData) => canExecute({ machine: approvalWorkflow, current: 'draft', action: 'submit', actor: { id: 'USR-A', role: 'engineer' }, ctx: { comment: '' }, data });

  it('采购：金额=单价分，论证≥10 字；配件：金额=配件单价分，故障现象≥5 且鉴定≥10；报废：金额=1，技术鉴定≥10', async () => {
    const p = APPROVAL_TYPE_DEFINITIONS.procurement_increase.buildGuardData({ ...DETAILS.procurement_increase, applicantId: 'USR-A' });
    expect(p).toMatchObject({ amountCents: 123456, extraOk: true });
    expect((await submit(dataOf('procurement_increase'))).allowed).toBe(true);
    expect((await submit(dataOf('procurement_increase', { unitPrice: '0.00' }))).code).toBe('STATE_GUARD_FAILED');
    expect((await submit(dataOf('procurement_increase', { justification: '太短' }))).code).toBe('STATE_GUARD_FAILED');

    expect((await submit(dataOf('part_replacement'))).allowed).toBe(true);
    expect((await submit(dataOf('part_replacement', { partEstimatedCost: '0.00' }))).code).toBe('STATE_GUARD_FAILED');
    expect((await submit(dataOf('part_replacement', { faultSymptoms: '短' }))).code).toBe('STATE_GUARD_FAILED');
    expect((await submit(dataOf('part_replacement', { technicalAssessment: '短' }))).code).toBe('STATE_GUARD_FAILED');

    expect((await submit(dataOf('scrap_disposal'))).allowed).toBe(true);
    expect((await submit(dataOf('scrap_disposal', { technicalEvaluation: '太短' }))).code).toBe('STATE_GUARD_FAILED');
  });

  it('借用：延期日期顺序（requested>=original 且非空）与原因≥10；超期：改造支出、技术评估≥10、检验机构/报告号/准用截止三要素；返厂：预算分、必要性≥10、风险分析≥5', async () => {
    expect((await submit(dataOf('loan_extension'))).allowed).toBe(true);
    expect((await submit(dataOf('loan_extension', { requestedDueDate: '2026-04-01' }))).code).toBe('STATE_GUARD_FAILED');
    expect((await submit(dataOf('loan_extension', { requestedDueDate: '' }))).code).toBe('STATE_GUARD_FAILED');
    expect((await submit(dataOf('loan_extension', { extensionReason: '太短' }))).code).toBe('STATE_GUARD_FAILED');

    expect((await submit(dataOf('overdue_filing'))).allowed).toBe(true);
    expect((await submit(dataOf('overdue_filing', { stabilityTestAgency: '' }))).code).toBe('STATE_GUARD_FAILED');
    expect((await submit(dataOf('overdue_filing', { stabilityTestReportNo: '' }))).code).toBe('STATE_GUARD_FAILED');
    expect((await submit(dataOf('overdue_filing', { extendedValidUntil: '' }))).code).toBe('STATE_GUARD_FAILED');
    expect((await submit(dataOf('overdue_filing', { technicalAssessment: '太短' }))).code).toBe('STATE_GUARD_FAILED');

    const rf = APPROVAL_TYPE_DEFINITIONS.return_factory_repair.buildGuardData({ ...DETAILS.return_factory_repair, applicantId: 'USR-A' });
    expect(rf).toMatchObject({ amountCents: 1420000, extraOk: true });
    expect((await submit(dataOf('return_factory_repair'))).allowed).toBe(true);
    expect((await submit(dataOf('return_factory_repair', { estimatedBudget: '0.00' }))).code).toBe('STATE_GUARD_FAILED');
    expect((await submit(dataOf('return_factory_repair', { clinicalNecessityReason: '太短' }))).code).toBe('STATE_GUARD_FAILED');
    expect((await submit(dataOf('return_factory_repair', { clinicalRiskAnalysis: '短' }))).code).toBe('STATE_GUARD_FAILED');
  });

  it('状态机 7 状态/8 转换共用；buildWorkflowData 保留采购 unitPriceCents 并填充 6 类通用 amountCents', () => {
    expect(approvalWorkflow.states).toHaveLength(7);
    expect(approvalWorkflow.transitions).toHaveLength(8);
    expect(DECISION_QUICK_TEMPLATES.approve.length).toBeGreaterThanOrEqual(2);
    expect(DECISION_QUICK_TEMPLATES.reject.length).toBeGreaterThanOrEqual(2);
    const app = { id: 'APR-1', type: 'part_replacement', applicant_id: 'USR-A', status: 'draft', current_node: null, version: 1 } as ApplicationRow;
    const wf = buildWorkflowData(app, { ...DETAILS.part_replacement });
    expect(wf.unitPriceCents).toBeUndefined();
    expect(wf.amountCents).toBe(5000000);
    const proc = buildWorkflowData({ ...app, type: 'procurement_increase' }, { ...DETAILS.procurement_increase });
    expect(proc.unitPriceCents).toBe(123456);
    expect(proc.amountCents).toBe(123456);
  });

  it('守卫失败业务提示（describeGuardFailure）：采购 4 字论证给可操作文案；6 类各自缺失项均有明确提示；守卫通过返回 null', () => {
    const guardOf = (type: SixType, patch: Record<string, unknown> = {}) => {
      const wf = dataOf(type, patch);
      return describeGuardFailure({ type, action: 'submit', actorId: 'USR-A', applicantId: 'USR-A', data: wf });
    };
    const short = guardOf('procurement_increase', { justification: '论证说明' });
    expect(short).toContain('论证说明不少于 10 字');
    expect(short).toContain('当前 4 字');
    expect(short).not.toBe('守卫未通过：submit');
    expect(guardOf('procurement_increase', { unitPrice: '0.00' })).toContain('单价需大于 0');
    expect(guardOf('procurement_increase')).toBeNull();
    expect(guardOf('part_replacement', { faultSymptoms: '短' })).toContain('故障现象不少于 5 字');
    expect(guardOf('part_replacement', { technicalAssessment: '短' })).toContain('技术鉴定不少于 10 字');
    expect(guardOf('part_replacement')).toBeNull();
    expect(guardOf('scrap_disposal', { technicalEvaluation: '太短' })).toContain('技术鉴定详述不少于 10 字');
    expect(guardOf('scrap_disposal')).toBeNull();
    expect(guardOf('loan_extension', { requestedDueDate: '2026-04-01' })).toContain('不得早于原定归还日期');
    expect(guardOf('loan_extension', { extensionReason: '太短' })).toContain('延期原因不少于 10 字');
    expect(guardOf('loan_extension')).toBeNull();
    expect(guardOf('overdue_filing', { stabilityTestAgency: '' })).toContain('72 小时稳定性检验机构');
    expect(guardOf('overdue_filing')).toBeNull();
    expect(guardOf('return_factory_repair', { clinicalRiskAnalysis: '短' })).toContain('风险分析不少于 5 字');
    expect(guardOf('return_factory_repair')).toBeNull();
    expect(describeGuardFailure({ type: 'procurement_increase', action: 'submit', actorId: 'USR-B', applicantId: 'USR-A', data: dataOf('procurement_increase') })).toContain('仅申请人');
    expect(describeGuardFailure({ type: 'procurement_increase', action: 'reject', actorId: 'USR-B', applicantId: 'USR-A', data: dataOf('procurement_increase'), comment: ' ' })).toContain('驳回必须填写审批意见');
    expect(describeGuardFailure({ type: 'procurement_increase', action: 'approve', actorId: 'USR-A', applicantId: 'USR-A', data: dataOf('procurement_increase') })).toContain('申请人不得审批');
  });
});
