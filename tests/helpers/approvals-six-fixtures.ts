/** S3-c 审批 6 类单测共享夹具：类型列表与合法明细样例。 */
export const SIX_TYPES = [
  'procurement_increase',
  'part_replacement',
  'scrap_disposal',
  'loan_extension',
  'overdue_filing',
  'return_factory_repair',
] as const;

export type SixType = (typeof SIX_TYPES)[number];

export const SIX_DETAILS: Record<SixType, Record<string, unknown>> = {
  procurement_increase: {
    deviceName: 'DR 球管', deviceCategory: 'imaging', deviceModel: 'X-100', quantity: 2, unitPrice: '1234.56',
    budgetAmount: '5000.00', budgetSource: '2026 年设备更新专项', supplierName: '某医疗设备公司', supplierPhone: '13800138000',
    procurementMethod: 'competitive', comparisonCount: 3, comparisonSummary: '三家比价', justification: '设备老化导致检查排队，需增配以保障临床诊疗需求。',
    expectedBenefit: '日均检查量提升 30%', expectedDeliveryAt: '2026-03-01', contactName: '张三', contactPhone: '13900139000',
  },
  part_replacement: {
    equipmentName: '数字化 X 射线摄影系统（DR）', partName: '主控数字板', partEstimatedCost: '50000.00',
    faultSymptoms: '设备运行中频繁弹出 0x107F 硬件错误代码并死机锁屏。', technicalAssessment: '经示波器量测主控板供电异常，芯片烧毁，不可板级自修，更换必要性充分。',
    quotations: [{ supplier: '某医疗科技公司', partModel: 'CTL-900', price: '48000.00', leadTimeDays: 7, warrantyMonths: 12, isRecommended: true, notes: '原厂渠道' }],
  },
  scrap_disposal: {
    equipmentName: 'DR 球管', technicalEvaluation: '使用年限 12 年，主要元器件老化严重，GB 9706.1 检验不合格，无修复价值。',
    salvageValueEstimate: '500.00', scrapCategory: 'beyond_repair', suggestedDisposalWay: 'recycle_parts',
  },
  loan_extension: {
    equipmentName: '转运呼吸机', loanId: 'LOAN-2026-0001', originalDueDate: '2026-05-01', requestedDueDate: '2026-05-15',
    extensionReason: '重症患者救治过渡期，科室呼吸机检修尚未完成，申请延期使用。',
  },
  overdue_filing: {
    equipmentName: 'DR 球管', refurbishCost: '12000.00', stabilityTestAgency: '山东省医疗器械产品质量检验中心 (CMA/CNAS认证)',
    stabilityTestReportNo: 'SD-MD-STAB-2026-0819', extendedValidUntil: '2027-05-31', monitoringFrequency: 'MONTHLY',
    technicalAssessment: '经第三方连续 72 小时稳定性试验与电气安全检验合格，具备继续安全服役条件。', partsReplaced: ['高压滤波电容组', '主控电源板'],
  },
  return_factory_repair: {
    targetEquipmentName: '德国狼牌输尿管硬镜', targetVendor: '德国狼牌医疗 (Richard Wolf GmbH) 技术服务中心', estimatedBudget: '14200.00',
    clinicalNecessityReason: '设备为泌尿外科手术关键器械，故障导致手术排程受阻，返厂大修具有必要性。',
    clinicalRiskAnalysis: '延误大修将影响泌尿外科急诊手术开展并带来医疗安全隐患。',
  },
};
