/** S3-c 审批 6 类集成测试共享夹具：新类型列表、合法明细、请求体与表单头。 */
export type T = 'part_replacement' | 'scrap_disposal' | 'loan_extension' | 'overdue_filing' | 'return_factory_repair';
export const NEW_TYPES: readonly T[] = ['part_replacement', 'scrap_disposal', 'loan_extension', 'overdue_filing', 'return_factory_repair'];

export const DETAILS: Record<T, Record<string, unknown>> = {
  part_replacement: {
    equipmentName: '数字化 X 射线摄影系统（DR）', equipmentModel: 'DigitalDiagnost', equipmentSn: 'SN-2022-001', equipmentLocation: '影像科 2 号机房',
    equipmentPurchasePrice: '1200000.00', equipmentPurchaseDate: '2022-01-10', equipmentCumulativeMaintenanceCost: '35000.00',
    partName: '主控数字板', partModel: 'CTL-900', partEstimatedCost: '50000.00',
    faultSymptoms: '设备运行中频繁弹出 0x107F 硬件错误代码并死机锁屏，重启后短时间内再次出现。',
    technicalAssessment: '经示波器量测主控板供电异常，芯片烧毁，不可板级自修，更换必要性充分。',
    downtimeImpact: '停机每日影响约 40 人次检查，临床科室已协调分流。',
    scenePhoto: '',
    quotations: [
      { supplier: '某医疗科技公司', partModel: 'CTL-900', price: '48000.00', leadTimeDays: 7, warrantyMonths: 12, isRecommended: true, notes: '原厂渠道' },
      { supplier: '某设备维修公司', partModel: 'CTL-900-A', price: '45000.00', leadTimeDays: 14, warrantyMonths: 6, isRecommended: false, notes: '兼容件' },
    ],
  },
  scrap_disposal: {
    equipmentName: '数字化 X 射线摄影系统（DR）', equipmentModel: 'DigitalDiagnost', equipmentSn: 'SN-2014-001', equipmentLocation: '影像科 1 号机房',
    equipmentPurchasePrice: '1500000.00', equipmentPurchaseDate: '2014-06-01', equipmentCumulativeMaintenanceCost: '260000.00',
    scrapCategory: 'beyond_repair', technicalEvaluation: '使用年限 12 年，主要元器件老化严重，GB 9706.1 检验不合格，无修复价值。',
    salvageValueEstimate: '500.00', safetyHazardNotice: '已断电并张贴停用警示标识。', suggestedDisposalWay: 'recycle_parts', scenePhoto: '',
  },
  loan_extension: {
    equipmentName: '转运呼吸机 (EMG-VENT-01)', equipmentModel: 'SV300', equipmentSn: 'SN-VENT-01', equipmentLocation: '重症医学科',
    loanId: 'LOAN-2026-0001', originalDueDate: '2026-05-01', requestedDueDate: '2026-05-15',
    extensionReason: '重症患者救治过渡期，科室呼吸机检修尚未完成，申请延期使用。', scenePhoto: '',
  },
  overdue_filing: {
    equipmentName: '数字化 X 射线摄影系统（DR）', equipmentModel: 'DigitalDiagnost', equipmentSn: 'SN-2013-001', equipmentLocation: '影像科 1 号机房',
    equipmentPurchasePrice: '1400000.00', equipmentPurchaseDate: '2013-05-01', equipmentCumulativeMaintenanceCost: '180000.00',
    overdueYears: 3, originalLifespanYears: 10, refurbishDate: '2026-04-01', refurbishProvider: '医学工程中心特种翻新技术部',
    refurbishSummary: '更换高压滤波电容组、主控电源板与管路密封圈组，整机复测合格。',
    partsReplaced: ['高压滤波电容组', '主控电源板'], refurbishCost: '12000.00', stabilityTestDate: '2026-04-10',
    stabilityTestAgency: '山东省医疗器械产品质量检验中心 (CMA/CNAS认证)', stabilityTestReportNo: 'SD-MD-STAB-2026-0819',
    continuousRunHours: 72, electricalSafetyStandard: 'GB 9706.1-2020', extendedValidUntil: '2027-05-31', monitoringFrequency: 'MONTHLY',
    filingNo: 'EXT-2026-0518', technicalAssessment: '经第三方连续 72 小时稳定性试验与电气安全检验合格，具备继续安全服役条件。', scenePhoto: '',
  },
  return_factory_repair: {
    targetEquipmentId: 'EQ-2023-09855', targetEquipmentName: '德国狼牌输尿管硬镜', targetModel: 'Richard Wolf 8703.534', targetCount: 1,
    targetVendor: '德国狼牌医疗 (Richard Wolf GmbH) 技术服务中心', vendorContact: '李海明 (大区售后技术服务经理)', vendorPhone: '13800138000',
    estimatedBudget: '14200.00', estimatedCost: '13500.00', originalPrice: '168000.00', warrantyMonths: 12, draftedBy: '陆涛', draftedRole: '医疗设备科科长 / 主管工程师',
    borrowingHistorySummary: '', clinicalNecessityReason: '设备为泌尿外科手术关键器械，故障导致手术排程受阻，返厂大修具有必要性。',
    clinicalRiskAnalysis: '延误大修将影响泌尿外科急诊手术开展并带来医疗安全隐患。', aiRecommendationReport: '',
    ofFilingNo: '', ofOriginalLifespanYears: '', ofOverdueYears: '', ofRefurbishDate: '', ofRefurbishSummary: '', ofStabilityTestAgency: '',
    ofStabilityTestReportNo: '', ofContinuousRunHours: '', ofDriftRate: '', ofGb9706Result: '', ofValidUntil: '', ofLeadEngineer: '',
    ofMonitoringFrequency: '', ofApprovalDocNo: '', scenePhoto: '',
  },
};

export function bodyOf(type: T, patch: { details?: Record<string, unknown>; title?: string; submit?: boolean; urgency?: string } = {}): Record<string, unknown> {
  return {
    type,
    title: patch.title ?? `S3-c ${type} 集成测试`,
    department: '影像科',
    urgency: patch.urgency ?? (type === 'part_replacement' || type === 'loan_extension' ? 'urgent' : type === 'return_factory_repair' ? 'critical' : 'normal'),
    summary: `${type} 集成测试摘要`,
    details: { ...DETAILS[type], ...(patch.details ?? {}) },
    submit: patch.submit ?? false,
  };
}

export function formHeaders(token: string): Record<string, string> {
  return { cookie: `session=${token}`, origin: 'http://localhost:80', 'content-type': 'application/x-www-form-urlencoded' };
}
