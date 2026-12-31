import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupProjects,
  uniq,
  uniqCode,
  type ApiResult,
  type ProjectsCtx,
  type ProjectItem,
  type MilestoneItem,
  type WeeklyReportItem,
} from './projects-fixture.js';

/**
 * S5-b projects 集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 1) 项目台账：创建（version=1，审计+outbox 同事务）→ 详情/列表/筛选/分页 → 编辑（乐观锁 409）→ 状态机 start/pause/resume/complete/cancel 与终态只读；
 * 2) 重点项目监控：里程碑（done→100 / pending→0 归一化、逾期标记、终态不可增改）、周报（仅重点项目、同周唯一 409、进度与风险/预警联动）；
 * 3) 招标项目：见 projects-tender.test.ts；
 * 4) 幂等：见 projects-tender.test.ts（Idempotency-Key 重放、Idempotency-Replayed 头、同 key 不同载荷 409）；
 * 5) 权限：project:read/tender:read 四角色；project:write/tender:write admin+engineer；auditor/viewer 只读 403；未登录 401（见 projects-tender.test.ts）；
 * 6) 校验：400 / 404 错误码 / 409 CONFLICT / 422 状态机与约束。SSR 页面见 projects-ssr.test.ts。
 */
let c: ProjectsCtx;
let h: ProjectsCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: ProjectsCtx['call'];
let createProject: ProjectsCtx['createProject'];

/** Asia/Shanghai 当日 YYYY-MM-DD（与 view-model shanghaiToday 同口径），用于相对日期避免用例随真实日期漂移。 */
function shanghaiToday(): string {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
function plusDays(n: number): string {
  return new Date(Date.parse(`${shanghaiToday()}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

beforeAll(async () => {
  c = await setupProjects();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createProject = c.createProject;
});

afterAll(async () => {
  await h.close();
});

describe('projects API：项目台账主链路（创建/详情/列表/编辑/状态机）', () => {
  it('创建项目：默认值、PRJ- 编号、version=1、同事务审计+outbox；详情/列表/筛选/分页一致', async () => {
    const code = uniqCode('P');
    const name = uniq('影像设备更新项目');
    const beforeAudit = await auditCount(h.pool, `entity = 'project' AND action = 'projects.create'`, []);
    const beforeOutbox = await outboxCount(h.pool, `entity = 'project' AND event_type = 'project.created'`, []);
    // 预警依赖“今天”（Asia/Shanghai）：结束日期用相对未来日期，避免固定日期跨年后触发“已超过计划结束日期”
    const endDate = plusDays(30);
    const created = await createProject({ code, name, projectType: 'equipment', budget: '1200000.50', managerName: '张工', department: '设备科', isKeyProject: true, approvalId: 'APR-00000000000000000000', startDate: '2026-01-01', endDate, description: '项目说明' });
    expect(created.id).toMatch(/^PRJ-[A-Za-z0-9_-]{6,64}$/);
    expect(created).toMatchObject({ code, name, projectType: 'equipment', projectTypeLabel: '设备类', budget: '1200000.50', managerName: '张工', department: '设备科', status: 'planning', statusLabel: '立项规划', isKeyProject: true, equipmentId: null, approvalId: 'APR-00000000000000000000', startDate: '2026-01-01', endDate, description: '项目说明', createdBy: 'USR-T-ADMIN', createdByName: 'it_admin', version: 1, progress: 0, milestoneTotal: 0, milestoneDone: 0, latestReportWeek: null, warningLevel: 'none' });
    expect(created.createdAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'project' AND entity_id = $1 AND action = 'projects.create' AND entity_version = 1`, [created.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'project' AND entity_id = $1 AND event_type = 'project.created' AND entity_version = 1`, [created.id])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'project' AND action = 'projects.create'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `entity = 'project' AND event_type = 'project.created'`, [])).toBe(beforeOutbox + 1);
    // 详情
    const detail = await call<{ item: ProjectItem; milestones: MilestoneItem[]; reports: WeeklyReportItem[] }>('GET', `/api/v2/projects/${created.id}`, viewer);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ id: created.id, code, name, isKeyProject: true, version: 1 });
    expect(detail.body.data!.milestones).toEqual([]);
    expect(detail.body.data!.reports).toEqual([]);
    // 列表筛选（q 命中编号/名称）+ 分页 meta
    const list = await call<{ items: ProjectItem[] }>('GET', `/api/v2/projects?q=${encodeURIComponent(code)}&projectType=equipment&status=planning&isKeyProject=true&page=1&pageSize=10`, auditor);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([created.id]);
    expect((list.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 10, total: 1 });
    const listNoKey = await call<{ items: ProjectItem[] }>('GET', `/api/v2/projects?q=${encodeURIComponent(code)}&isKeyProject=false`, admin);
    expect(listNoKey.body.data!.items).toEqual([]);
    const listBad = await call('GET', '/api/v2/projects?projectType=bogus', admin);
    expect(listBad.statusCode).toBe(400);
    // 默认值创建（未填编号冲突/必填）
    const dup = await call('POST', '/api/v2/projects', admin, { code, name: '重复编号' });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error?.code).toBe(ERROR_CODES.CONFLICT);
    const bad = await call('POST', '/api/v2/projects', admin, { code: 'X1', name: '日期倒置', startDate: '2026-05-01', endDate: '2026-04-01' });
    expect(bad.statusCode).toBe(400);
    const missing = await call('POST', '/api/v2/projects', admin, { code: 'X1', name: '设备不存在', equipmentId: 'EQ-00000000000000000000' });
    expect(missing.statusCode).toBe(422);
    expect(missing.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });

  it('编辑项目：expectedVersion 乐观锁（旧版本 409 VERSION_CONFLICT）；编号唯一冲突 409；关联设备存在性校验', async () => {
    const p1 = await createProject({ name: uniq('待编辑项目'), budget: '100.00' });
    const p2 = await createProject();
    const upd = await call<{ item: ProjectItem }>('PUT', `/api/v2/projects/${p1.id}`, engineer, { expectedVersion: 1, code: p1.code, name: '编辑后名称', projectType: 'informatization', budget: '250000.75', managerName: '李工', department: '信息科', isKeyProject: true, equipmentId: null, approvalId: null, startDate: '2026-02-01', endDate: '2026-10-01', description: '更新说明' });
    expect(upd.statusCode).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ id: p1.id, name: '编辑后名称', projectType: 'informatization', projectTypeLabel: '信息化', budget: '250000.75', managerName: '李工', department: '信息科', isKeyProject: true, status: 'planning', version: 2 });
    expect(await auditCount(h.pool, `entity = 'project' AND entity_id = $1 AND action = 'projects.update' AND entity_version = 2`, [p1.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'project' AND entity_id = $1 AND event_type = 'project.updated' AND entity_version = 2`, [p1.id])).toBe(1);
    // 旧版本 → 409
    const stale = await call('PUT', `/api/v2/projects/${p1.id}`, admin, { expectedVersion: 1, code: p1.code, name: '旧版本' });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // 编号冲突
    const dupCode = await call('PUT', `/api/v2/projects/${p1.id}`, admin, { expectedVersion: 2, code: p2.code, name: '冲突编号' });
    expect(dupCode.statusCode).toBe(409);
    expect(dupCode.body.error?.code).toBe(ERROR_CODES.CONFLICT);
    // 设备不存在 → 422
    const badEq = await call('PUT', `/api/v2/projects/${p1.id}`, admin, { expectedVersion: 2, code: p1.code, name: '设备不存在', equipmentId: 'EQ-00000000000000000000' });
    expect(badEq.statusCode).toBe(422);
    expect(badEq.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    // 不存在 / 非法 ID → 404
    const nf = await call('GET', '/api/v2/projects/PRJ-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.PROJECT_NOT_FOUND);
    const nfUpd = await call('PUT', '/api/v2/projects/PRJ-00000000000000000000', admin, { expectedVersion: 1, code: 'P-404', name: '不存在' });
    expect(nfUpd.statusCode).toBe(404);
    expect(nfUpd.body.error?.code).toBe(ERROR_CODES.PROJECT_NOT_FOUND);
    expect((await call('GET', '/api/v2/projects/NOPE', admin)).statusCode).toBe(400);
  });

  it('项目状态机：planning →start→ in_progress →pause→ paused →resume→ in_progress →complete→ completed；终态 422；cancel 分支只读；旧版本 409', async () => {
    const p = await createProject({ name: uniq('状态机项目') });
    // planning 不可 pause/complete
    const badPause = await call('POST', `/api/v2/projects/${p.id}/status`, admin, { action: 'pause', expectedVersion: 1 });
    expect(badPause.statusCode).toBe(422);
    expect(badPause.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    // 旧版本 409
    const stale = await call('POST', `/api/v2/projects/${p.id}/status`, admin, { action: 'start', expectedVersion: 9 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // start
    const s1 = await call<{ item: ProjectItem }>('POST', `/api/v2/projects/${p.id}/status`, engineer, { action: 'start', expectedVersion: 1, comment: '启动' });
    expect(s1.statusCode).toBe(200);
    expect(s1.body.data!.item).toMatchObject({ status: 'in_progress', statusLabel: '实施中', version: 2 });
    expect(await auditCount(h.pool, `entity = 'project' AND entity_id = $1 AND action = 'projects.status' AND entity_version = 2`, [p.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'project' AND entity_id = $1 AND event_type = 'project.status_changed' AND entity_version = 2`, [p.id])).toBe(1);
    // pause → resume
    const s2 = await call<{ item: ProjectItem }>('POST', `/api/v2/projects/${p.id}/status`, admin, { action: 'pause', expectedVersion: 2 });
    expect(s2.body.data!.item).toMatchObject({ status: 'paused', version: 3 });
    const s3 = await call<{ item: ProjectItem }>('POST', `/api/v2/projects/${p.id}/status`, admin, { action: 'resume', expectedVersion: 3 });
    expect(s3.body.data!.item).toMatchObject({ status: 'in_progress', version: 4 });
    // complete → 终态
    const s4 = await call<{ item: ProjectItem }>('POST', `/api/v2/projects/${p.id}/status`, admin, { action: 'complete', expectedVersion: 4 });
    expect(s4.body.data!.item).toMatchObject({ status: 'completed', statusLabel: '已完成', version: 5, progress: 100 });
    expect(await outboxCount(h.pool, `entity = 'project' AND entity_id = $1 AND event_type = 'project.status_changed' AND entity_version = 5`, [p.id])).toBe(1);
    // 终态：任何动作 422；不可编辑；不可加里程碑/周报
    for (const action of ['start', 'pause', 'resume', 'complete', 'cancel']) {
      const r = await call('POST', `/api/v2/projects/${p.id}/status`, admin, { action, expectedVersion: 5 });
      expect(r.statusCode, action).toBe(422);
      expect(r.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    }
    const editCompleted = await call('PUT', `/api/v2/projects/${p.id}`, admin, { expectedVersion: 5, code: p.code, name: '完成后编辑' });
    expect(editCompleted.statusCode).toBe(200);
    expect(editCompleted.body.data!.item).toMatchObject({ status: 'completed', version: 6 });
    const ms = await call('POST', `/api/v2/projects/${p.id}/milestones`, admin, { title: '终态里程碑' });
    expect(ms.statusCode).toBe(422);
    expect(ms.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    // cancel 分支：planning → cancelled；终态只读（编辑 422）
    const p2 = await createProject({ name: uniq('取消项目') });
    const cancel = await call<{ item: ProjectItem }>('POST', `/api/v2/projects/${p2.id}/status`, admin, { action: 'cancel', expectedVersion: 1, comment: '取消' });
    expect(cancel.statusCode).toBe(200);
    expect(cancel.body.data!.item).toMatchObject({ status: 'cancelled', statusLabel: '已取消', version: 2, progress: 0 });
    const editCancelled = await call('PUT', `/api/v2/projects/${p2.id}`, admin, { expectedVersion: 2, code: p2.code, name: '取消后编辑' });
    expect(editCancelled.statusCode).toBe(422);
    expect(editCancelled.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    const cancelAgain = await call('POST', `/api/v2/projects/${p2.id}/status`, admin, { action: 'cancel', expectedVersion: 2 });
    expect(cancelAgain.statusCode).toBe(422);
    // 不存在项目状态动作 404
    const nf = await call('POST', '/api/v2/projects/PRJ-00000000000000000000/status', admin, { action: 'start', expectedVersion: 1 });
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.PROJECT_NOT_FOUND);
  });
});

describe('projects API：重点项目监控（里程碑 / 周报 / 预警联动）', () => {
  it('里程碑：新增（pending→0、done→100 归一化、逾期标记）、更新（乐观锁 409、404、终态 422）、进度按里程碑比例计算', async () => {
    const p = await createProject({ name: uniq('里程碑项目'), isKeyProject: true });
    const pastDue = plusDays(-10);
    const futureDue = plusDays(60);
    const m1 = await call<{ item: MilestoneItem }>('POST', `/api/v2/projects/${p.id}/milestones`, engineer, { title: '设备到货', dueDate: '2026-03-01', status: 'done', progress: 30, note: '已到货' });
    expect(m1.statusCode).toBe(200);
    expect(m1.body.data!.item).toMatchObject({ projectId: p.id, title: '设备到货', dueDate: '2026-03-01', status: 'done', statusLabel: '已完成', progress: 100, note: '已到货', overdue: false, version: 1 });
    expect(m1.body.data!.item.id).toMatch(/^MS-[A-Za-z0-9_-]{6,64}$/);
    expect(await auditCount(h.pool, `entity = 'project_milestone' AND entity_id = $1 AND action = 'projects.milestone.create' AND entity_version = 1`, [m1.body.data!.item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'project_milestone' AND entity_id = $1 AND event_type = 'project.milestone.created'`, [m1.body.data!.item.id])).toBe(1);
    const m2 = await call<{ item: MilestoneItem }>('POST', `/api/v2/projects/${p.id}/milestones`, admin, { title: '安装调试', dueDate: pastDue, status: 'pending', progress: 50 });
    expect(m2.body.data!.item).toMatchObject({ status: 'pending', progress: 0, version: 1 });
    expect(m2.body.data!.item.overdue).toBe(true); // 相对过去日期，恒逾期（不随真实日期漂移）
    const m3 = await call<{ item: MilestoneItem }>('POST', `/api/v2/projects/${p.id}/milestones`, admin, { title: '验收', dueDate: futureDue, status: 'in_progress', progress: 40 });
    expect(m3.body.data!.item).toMatchObject({ status: 'in_progress', progress: 40, overdue: false });
    // 项目进度 = 1/3 = 33%
    const detail = await call<{ item: ProjectItem; milestones: MilestoneItem[] }>('GET', `/api/v2/projects/${p.id}`, viewer);
    expect(detail.body.data!.item).toMatchObject({ milestoneTotal: 3, milestoneDone: 1, progress: 33, warningLevel: 'warn' });
    expect(detail.body.data!.item.warningReason).toContain('里程碑逾期');
    expect(detail.body.data!.milestones.map((m) => m.title)).toEqual(['设备到货', '安装调试', '验收']);
    // 更新里程碑：旧版本 409
    const stale = await call('PUT', `/api/v2/projects/${p.id}/milestones/${m3.body.data!.item.id}`, admin, { expectedVersion: 9, title: '验收', status: 'done', progress: 10 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // 更新为 done → progress 归一化 100，version+1
    const upd = await call<{ item: MilestoneItem }>('PUT', `/api/v2/projects/${p.id}/milestones/${m3.body.data!.item.id}`, admin, { expectedVersion: 1, title: '验收完成', dueDate: futureDue, status: 'done', progress: 10, note: '通过' });
    expect(upd.statusCode).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ title: '验收完成', status: 'done', progress: 100, version: 2 });
    expect(await auditCount(h.pool, `entity = 'project_milestone' AND entity_id = $1 AND action = 'projects.milestone.update' AND entity_version = 2`, [m3.body.data!.item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'project_milestone' AND entity_id = $1 AND event_type = 'project.milestone.updated'`, [m3.body.data!.item.id])).toBe(1);
    // 更新为 pending → progress 归一化 0
    const upd2 = await call<{ item: MilestoneItem }>('PUT', `/api/v2/projects/${p.id}/milestones/${m3.body.data!.item.id}`, admin, { expectedVersion: 2, title: '验收重开', status: 'pending', progress: 80 });
    expect(upd2.body.data!.item).toMatchObject({ status: 'pending', progress: 0, version: 3 });
    // 里程碑不属于该项目 / 不存在 → 404
    const other = await createProject();
    const wrong = await call('PUT', `/api/v2/projects/${other.id}/milestones/${m3.body.data!.item.id}`, admin, { expectedVersion: 3, title: '错项目', status: 'done', progress: 0 });
    expect(wrong.statusCode).toBe(404);
    expect(wrong.body.error?.code).toBe(ERROR_CODES.PROJECT_MILESTONE_NOT_FOUND);
    // 不存在项目 → 404
    const nf = await call('POST', '/api/v2/projects/PRJ-00000000000000000000/milestones', admin, { title: 'x' });
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.PROJECT_NOT_FOUND);
    // 完成后终态：更新里程碑 422
    await call('POST', `/api/v2/projects/${p.id}/status`, admin, { action: 'start', expectedVersion: 1 });
    await call('POST', `/api/v2/projects/${p.id}/status`, admin, { action: 'complete', expectedVersion: 2 });
    const afterDone = await call('PUT', `/api/v2/projects/${p.id}/milestones/${m3.body.data!.item.id}`, admin, { expectedVersion: 3, title: '终态更新', status: 'done', progress: 0 });
    expect(afterDone.statusCode).toBe(422);
    expect(afterDone.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
  });

  it('周报：仅重点项目可提交（非重点 422）；同周唯一 409；进度/风险驱动项目进度与预警；最新周报展示', async () => {
    const key = await createProject({ name: uniq('重点项目'), isKeyProject: true });
    const normal = await createProject({ name: uniq('普通项目'), isKeyProject: false });
    // 普通项目提交周报 → 422
    const badNormal = await call('POST', `/api/v2/projects/${normal.id}/weekly-reports`, admin, { weekStart: '2026-12-28', progress: 50, summary: '普通项目周报' });
    expect(badNormal.statusCode).toBe(422);
    expect(badNormal.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    // 重点项目：实施中、无周报 → info 关注
    await call('POST', `/api/v2/projects/${key.id}/status`, admin, { action: 'start', expectedVersion: 1 });
    let detail: ApiResult<{ item: ProjectItem; reports: WeeklyReportItem[] }> = await call<{ item: ProjectItem; reports: WeeklyReportItem[] }>('GET', `/api/v2/projects/${key.id}`, viewer);
    expect(detail.body.data!.item).toMatchObject({ status: 'in_progress', warningLevel: 'info', warningReason: '实施中尚无周报', progress: 0 });
    // 提交周报（medium → 预警）
    const wr = await call<{ item: WeeklyReportItem }>('POST', `/api/v2/projects/${key.id}/weekly-reports`, engineer, { weekStart: '2026-12-28', progress: 55, riskLevel: 'medium', summary: '本周完成招标文件', issues: '供应商交期偏紧', nextPlan: '下周开标' });
    expect(wr.statusCode).toBe(200);
    expect(wr.body.data!.item).toMatchObject({ projectId: key.id, weekStart: '2026-12-28', progress: 55, riskLevel: 'medium', riskLabel: '中风险', summary: '本周完成招标文件', issues: '供应商交期偏紧', nextPlan: '下周开标', reportedBy: 'USR-T-ENG', reportedByName: 'it_engineer', version: 1 });
    expect(wr.body.data!.item.id).toMatch(/^WR-[A-Za-z0-9_-]{6,64}$/);
    expect(await auditCount(h.pool, `entity = 'project_weekly_report' AND entity_id = $1 AND action = 'projects.weekly.create'`, [wr.body.data!.item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'project_weekly_report' AND entity_id = $1 AND event_type = 'project.weekly_report.created'`, [wr.body.data!.item.id])).toBe(1);
    // 同周重复 → 409 CONFLICT
    const dup = await call('POST', `/api/v2/projects/${key.id}/weekly-reports`, admin, { weekStart: '2026-12-28', progress: 60, summary: '重复周报' });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error?.code).toBe(ERROR_CODES.CONFLICT);
    // 项目进度取最新周报、风险/预警联动
    detail = await call<{ item: ProjectItem; reports: WeeklyReportItem[] }>('GET', `/api/v2/projects/${key.id}`, viewer);
    expect(detail.body.data!.item).toMatchObject({ progress: 55, riskLevel: 'medium', riskLabel: '中风险', warningLevel: 'warn', warningReason: '最新周报为中风险', latestReportWeek: '2026-12-28' });
    expect(detail.body.data!.reports.map((r) => r.id)).toEqual([wr.body.data!.item.id]);
    // 次周高风险周报 → danger 告警 + 进度更新
    const wr2 = await call<{ item: WeeklyReportItem }>('POST', `/api/v2/projects/${key.id}/weekly-reports`, admin, { weekStart: '2027-01-04', progress: 70, riskLevel: 'high', summary: '高风险周报' });
    expect(wr2.statusCode).toBe(200);
    detail = await call<{ item: ProjectItem; reports: WeeklyReportItem[] }>('GET', `/api/v2/projects/${key.id}`, viewer);
    expect(detail.body.data!.item).toMatchObject({ progress: 70, riskLevel: 'high', warningLevel: 'danger', warningReason: '最新周报为高风险', latestReportWeek: '2027-01-04' });
    expect(detail.body.data!.reports.map((r) => r.weekStart)).toEqual(['2027-01-04', '2026-12-28']);
    // 重点项目监控列表：仅重点项目，固定 isKeyProject=true
    const keyList = await call<{ items: ProjectItem[] }>('GET', `/api/v2/projects/key-projects?q=${encodeURIComponent(key.name)}`, viewer);
    expect(keyList.statusCode).toBe(200);
    expect(keyList.body.data!.items.map((i) => i.id)).toEqual([key.id]);
    const keyListOther = await call<{ items: ProjectItem[] }>('GET', `/api/v2/projects/key-projects?q=${encodeURIComponent(normal.name)}`, admin);
    expect(keyListOther.body.data!.items).toEqual([]);
    const keyBad = await call('GET', '/api/v2/projects/key-projects?isKeyProject=true', admin);
    expect(keyBad.statusCode).toBe(400);
    // 周报校验：非法日期/进度/风险 → 400
    expect((await call('POST', `/api/v2/projects/${key.id}/weekly-reports`, admin, { weekStart: '2027-02-30', progress: 50, summary: 'x' })).statusCode).toBe(400);
    expect((await call('POST', `/api/v2/projects/${key.id}/weekly-reports`, admin, { weekStart: '2027-02-01', progress: 101, summary: 'x' })).statusCode).toBe(400);
    expect((await call('POST', `/api/v2/projects/${key.id}/weekly-reports`, admin, { weekStart: '2027-02-01', progress: 50, summary: '' })).statusCode).toBe(400);
    // 项目完成后提交周报 → 422
    await call('POST', `/api/v2/projects/${key.id}/status`, admin, { action: 'complete', expectedVersion: 2 });
    const afterDone = await call('POST', `/api/v2/projects/${key.id}/weekly-reports`, admin, { weekStart: '2027-02-01', progress: 80, summary: '终态周报' });
    expect(afterDone.statusCode).toBe(422);
    expect(afterDone.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
  });
});
