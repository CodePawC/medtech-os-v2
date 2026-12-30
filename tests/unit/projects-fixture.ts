/**
 * projects 单元测试共享夹具：行对象工厂 + 只读 fixture（不访问 DB / 网络）。
 * 供 projects.test.ts（schema / view-model）与 projects-page.test.ts（page-model）复用。
 */
import type { ProjectRow, MilestoneRow, WeeklyReportRow } from '../../server/modules/projects/repository.js';
import type { BidderRow, TenderRow } from '../../server/modules/projects/repository-tender.js';

export const CREATED = new Date('2026-01-02T03:04:05Z'); // Asia/Shanghai 2026-01-02 11:04
export const TODAY = '2026-06-30';

export function pRow(overrides: Partial<ProjectRow> = {}): ProjectRow {
  return {
    id: 'PRJ-ABCDEF123456',
    code: 'PRJ-2026-001',
    name: '影像设备更新项目',
    project_type: 'equipment',
    budget: '1200000.00',
    manager_name: '张工',
    department: '设备科',
    status: 'in_progress',
    is_key_project: true,
    equipment_id: null,
    equipment_name: null,
    approval_id: null,
    start_date: '2026-01-01',
    end_date: '2026-12-31',
    description: '项目说明',
    created_by: 'USR-T-ADMIN',
    created_by_name: '系统管理员',
    version: 2,
    milestone_total: 4,
    milestone_done: 1,
    overdue_milestones: 0,
    latest_report_week: null,
    latest_progress: null,
    latest_risk: null,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

export function msRow(overrides: Partial<MilestoneRow> = {}): MilestoneRow {
  return { id: 'MS-ABCDEF123456', project_id: 'PRJ-ABCDEF123456', title: '设备到货验收', due_date: '2026-05-01', status: 'in_progress', progress: 50, note: '', version: 1, created_at: CREATED, updated_at: CREATED, ...overrides };
}

export function wrRow(overrides: Partial<WeeklyReportRow> = {}): WeeklyReportRow {
  return { id: 'WR-ABCDEF123456', project_id: 'PRJ-ABCDEF123456', week_start: '2026-06-22', progress: 60, risk_level: 'medium', summary: '本周总结', issues: '', next_plan: '', reported_by: 'USR-T-ENG', reported_by_name: '工程师', version: 1, created_at: CREATED, updated_at: CREATED, ...overrides };
}

export function tRow(overrides: Partial<TenderRow> = {}): TenderRow {
  return { id: 'TND-ABCDEF123456', code: 'TND-2026-001', title: '影像设备公开招标', project_id: null, project_name: null, method: 'open', budget: '900000.00', announcement_date: null, bid_deadline: null, bid_opening_date: null, status: 'planned', award_winner_name: '', award_amount: null, award_date: null, result_note: '', description: '', created_by: 'USR-T-ADMIN', created_by_name: '系统管理员', bidder_count: 0, version: 1, created_at: CREATED, updated_at: CREATED, ...overrides };
}

export function bRow(overrides: Partial<BidderRow> = {}): BidderRow {
  return { id: 'BD-ABCDEF123456', tender_id: 'TND-ABCDEF123456', supplier_name: '某医疗科技有限公司', quote_amount: '880000.00', contact_name: '李经理', contact_phone: '13800000000', bid_status: 'submitted', score: null, remark: '', version: 1, created_at: CREATED, updated_at: CREATED, ...overrides };
}
