import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie, auditCount } from './auth-fixture.js';
import {
  setupProjects,
  uniq,
  uniqCode,
  type ProjectsCtx,
  type ProjectItem,
  type MilestoneItem,
  type WeeklyReportItem,
} from './projects-fixture.js';

/**
 * S5-b projects SSR 页面与表单集成测试（真实 PG + buildApp + Eta 模板）：
 * /projects 列表（筛选/分页/预警徽标）、/projects/new、/projects/:id、/projects/:id/edit、表单 POST（CSRF Origin、415、400 回显、409 版本冲突）、
 * 状态动作/里程碑/周报表单；/key-projects 监控卡片；
 * 权限（engineer 可写、auditor/viewer 只读 403、未登录 302 /login?next=…）；无内联脚本/样式；基础导航项目入口。
 * 招标 SSR 见 tenders-ssr.test.ts。
 */

let c: ProjectsCtx;
let h: ProjectsCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: ProjectsCtx['call'];
let createProject: ProjectsCtx['createProject'];
let formHeaders: ProjectsCtx['formHeaders'];
let postForm: ProjectsCtx['postForm'];
let getPage: ProjectsCtx['getPage'];

const NO_INLINE = (body: string): void => {
  expect(body).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
  expect(body).not.toMatch(/\son[a-z]+\s*=\s*["']/i);
  expect(body).not.toMatch(/\shx-on[a-z:-]*\s*=/i);
  expect(body).not.toMatch(/\shx-vals\s*=\s*["']js:/i);
  expect(body).not.toMatch(/\sstyle\s*=\s*["']/i);
};

beforeAll(async () => {
  c = await setupProjects();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createProject = c.createProject;
  formHeaders = c.formHeaders;
  postForm = c.postForm;
  getPage = c.getPage;
});

afterAll(async () => {
  await h.close();
});

describe('projects SSR：列表 / 新建 / 详情 / 编辑 / 表单（CSRF、415、400、409、权限）', () => {
  it('GET /projects：admin/engineer 显示新建入口；auditor/viewer 无新建入口；筛选/分页/预警徽标渲染；未登录 302；无内联脚本/样式', async () => {
    const key = await createProject({ name: uniq('SSR重点项目'), isKeyProject: true });
    await call('POST', `/api/v2/projects/${key.id}/status`, admin, { action: 'start', expectedVersion: 1 });
    const pub = await createProject({ name: uniq('SSR普通项目') });
    const res = await getPage(admin, `/projects?q=${encodeURIComponent('SSR')}&page=1&pageSize=10`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h1 id="projects-title">项目台账</h1>');
    expect(res.body).toContain('新建项目');
    expect(res.body).toContain('href="/projects/new"');
    expect(res.body).toContain(key.name);
    expect(res.body).toContain(pub.name);
    expect(res.body).toContain('重点项目');
    expect(res.body).toContain('关注：实施中尚无周报');
    expect(res.body).toContain('/public/css/projects.css');
    expect(res.body).toContain('href="/projects"');
    expect(res.body).toContain('<span>项目台账</span>');
    for (const href of ['/inspections', '/lifecycle', '/negotiations', '/portal/public', '/finance', '/incentive']) {
      expect(res.body).toContain(`href="${href}"`);
    }
    expect(res.body).toContain('href="/key-projects"');
    expect(res.body).toContain('href="/tenders"');
    expect(res.body).toContain(`href="/projects/${key.id}"`);
    expect(res.body).toContain(`href="/projects/${key.id}/edit"`);
    NO_INLINE(res.body);
    // 筛选回显（类型/状态/重点项目下拉）
    const filtered = await getPage(admin, '/projects?projectType=equipment&status=in_progress&isKeyProject=true');
    expect(filtered.statusCode).toBe(200);
    expect(filtered.body).toMatch(/<option value="equipment" selected>/);
    expect(filtered.body).toMatch(/<option value="in_progress" selected>/);
    expect(filtered.body).toMatch(/<option value="true" selected>/);
    // engineer 可新建；auditor/viewer 无新建入口
    const engRes = await getPage(engineer, '/projects');
    expect(engRes.statusCode).toBe(200);
    expect(engRes.body).toContain('href="/projects/new"');
    for (const token of [auditor, viewer]) {
      const r = await getPage(token, '/projects');
      expect(r.statusCode).toBe(200);
      expect(r.body).not.toContain('href="/projects/new"');
      expect(r.body).not.toContain(`href="/projects/${key.id}/edit"`);
      expect(r.body).toContain('项目台账');
    }
    // 未登录 → 302 /login?next=
    const anon = await getPage(null, '/projects');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Fprojects');
    // 非法查询参数：fastify schema 校验 → 400，不 500
    expect((await getPage(admin, '/projects?page=0&status=bogus')).statusCode).toBe(400);
  });

  it('GET /projects/new：admin/engineer 200 表单字段；viewer 403；POST /projects：CSRF 缺失 403、非表单 415、校验失败 400 回显、成功 302 详情；重复编号 409 回显', async () => {
    const page = await getPage(admin, '/projects/new');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('新建项目');
    expect(page.body).toContain('name="code"');
    expect(page.body).toContain('name="isKeyProject"');
    expect(page.body).toContain('name="_idempotencyKey"');
    expect(page.body).toContain('name="status"');
    NO_INLINE(page.body);
    expect((await getPage(engineer, '/projects/new')).statusCode).toBe(200);
    expect((await getPage(viewer, '/projects/new')).statusCode).toBe(403);
    expect((await getPage(auditor, '/projects/new')).statusCode).toBe(403);
    // 缺少 Origin / X-Requested-With → CSRF 403
    const noCsrf = await h.app.inject({
      method: 'POST',
      url: '/projects',
      headers: { cookie: String(sessionCookie(admin).cookie ?? ''), 'content-type': 'application/x-www-form-urlencoded' },
      payload: `code=${uniqCode('NC')}&name=x&projectType=equipment&budget=0&isKeyProject=false&status=planning`,
    });
    expect(noCsrf.statusCode).toBe(403);
    // 非表单 Content-Type → 415
    const notForm = await h.app.inject({ method: 'POST', url: '/projects', headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: { code: 'x' } });
    expect(notForm.statusCode).toBe(415);
    expect(notForm.body).toBe('仅支持表单提交');
    // 校验失败（空名称）→ 400 回显
    const invalid = await postForm(admin, '/projects', 'code=BAD1&name=&projectType=equipment&budget=0&isKeyProject=false&status=planning');
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain('请检查必填项与格式');
    // 日期倒置 → 400
    const badDate = await postForm(admin, '/projects', `code=${uniqCode('BD')}&name=${encodeURIComponent('日期倒置')}&projectType=equipment&budget=0&isKeyProject=false&status=planning&startDate=2027-05-01&endDate=2027-04-01`);
    expect(badDate.statusCode).toBe(400);
    // 成功创建（engineer）→ 302 /projects/PRJ-…
    const code = uniqCode('SP');
    const name = uniq('SSR表单项目');
    const ok = await postForm(engineer, '/projects', `code=${code}&name=${encodeURIComponent(name)}&projectType=equipment&budget=120000.50&managerName=${encodeURIComponent('张工')}&department=${encodeURIComponent('设备科')}&status=planning&isKeyProject=true&equipmentId=&approvalId=&startDate=2027-01-01&endDate=2027-12-31&description=${encodeURIComponent('SSR 项目说明')}&_idempotencyKey=ssr-it-prj-${Date.now()}`);
    expect(ok.statusCode).toBe(302);
    const loc = ok.location ?? '';
    expect(loc).toMatch(/^\/projects\/PRJ-[A-Za-z0-9_-]+$/);
    const id = loc.slice('/projects/'.length);
    const detail = await call<{ item: ProjectItem }>('GET', `/api/v2/projects/${id}`, admin);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ code, name, projectType: 'equipment', budget: '120000.50', managerName: '张工', department: '设备科', status: 'planning', isKeyProject: true, startDate: '2027-01-01', endDate: '2027-12-31', description: 'SSR 项目说明', createdBy: 'USR-T-ENG', version: 1 });
    expect(await auditCount(h.pool, `entity = 'project' AND entity_id = $1 AND action = 'projects.create' AND entity_version = 1`, [id])).toBe(1);
    // 重复编号 → 409 回显（重新渲染表单）
    const dup = await postForm(admin, '/projects', `code=${code}&name=${encodeURIComponent('重复编号')}&projectType=equipment&budget=0&isKeyProject=false&status=planning`);
    expect(dup.statusCode).toBe(409);
    expect(dup.body).toContain('项目编号已存在');
    expect(dup.body).toContain('name="code"');
    // viewer POST → 403
    expect((await postForm(viewer, '/projects', `code=${uniqCode('V')}&name=x&projectType=equipment&budget=0&isKeyProject=false&status=planning`)).statusCode).toBe(403);
  });

  it('GET /projects/:id 详情 + POST 状态/里程碑/周报表单 + 编辑（乐观锁 409、已取消编辑 422、不存在 404）', async () => {
    const code = uniqCode('SD');
    const createRes = await postForm(admin, '/projects', `code=${code}&name=${encodeURIComponent(uniq('SSR详情项目'))}&projectType=equipment&budget=50000&managerName=&department=&status=planning&isKeyProject=true&equipmentId=&approvalId=&startDate=&endDate=&description=&_idempotencyKey=ssr-it-d-${Date.now()}`);
    expect(createRes.statusCode).toBe(302);
    const id = (createRes.location ?? '').slice('/projects/'.length);
    // admin 详情（planning + 重点项目）：可编辑、启动/取消动作；可加里程碑；无周报表单？(canAddWeekly=canWrite && !terminal && isKeyProject → true)
    const draftPage = await getPage(admin, `/projects/${id}`);
    expect(draftPage.statusCode).toBe(200);
    expect(draftPage.body).toContain('编辑项目');
    expect(draftPage.body).toContain(`href="/projects/${id}/edit"`);
    expect(draftPage.body).toContain(`action="/projects/${id}/status"`);
    expect(draftPage.body).toContain('name="action" value="start"');
    expect(draftPage.body).toContain('name="action" value="cancel"');
    expect(draftPage.body).not.toContain('name="action" value="pause"');
    expect(draftPage.body).toContain(`action="/projects/${id}/milestones"`);
    expect(draftPage.body).toContain(`action="/projects/${id}/weekly-reports"`);
    expect(draftPage.body).toContain('重点项目');
    expect(draftPage.body).toContain('预警：');
    NO_INLINE(draftPage.body);
    // 编辑页
    const editPage = await getPage(admin, `/projects/${id}/edit`);
    expect(editPage.statusCode).toBe(200);
    expect(editPage.body).toContain('编辑项目');
    expect(editPage.body).toContain('name="expectedVersion" value="1"');
    expect(editPage.body).not.toContain('name="status"');
    NO_INLINE(editPage.body);
    // viewer/auditor 编辑页 403；详情页只读（无编辑/动作/里程碑/周报表单）
    for (const token of [viewer, auditor]) {
      expect((await getPage(token, `/projects/${id}/edit`)).statusCode).toBe(403);
      const ro = await getPage(token, `/projects/${id}`);
      expect(ro.statusCode).toBe(200);
      expect(ro.body).not.toContain('编辑项目');
      expect(ro.body).not.toContain(`action="/projects/${id}/status"`);
      expect(ro.body).not.toContain(`action="/projects/${id}/milestones"`);
      expect(ro.body).not.toContain(`action="/projects/${id}/weekly-reports"`);
      expect(ro.body).toContain('SSR详情项目');
    }
    // SSR 启动（表单）→ 302 详情
    const startRes = await postForm(admin, `/projects/${id}/status`, 'action=start&expectedVersion=1&comment=&_idempotencyKey=ssr-start-1');
    expect(startRes.statusCode).toBe(302);
    expect(startRes.location).toBe(`/projects/${id}`);
    let api = await call<{ item: ProjectItem; milestones: MilestoneItem[]; reports: WeeklyReportItem[] }>('GET', `/api/v2/projects/${id}`, admin);
    expect(api.body.data!.item).toMatchObject({ status: 'in_progress', version: 2 });
    // 非法动作（planning 阶段的 pause 已过时：in_progress 不可 start）→ 422 渲染错误页
    const badAction = await postForm(admin, `/projects/${id}/status`, 'action=start&expectedVersion=2');
    expect(badAction.statusCode).toBe(422);
    expect(badAction.body).toContain('状态变更失败');
    // 旧版本 → 409 错误页
    const staleAction = await postForm(admin, `/projects/${id}/status`, 'action=pause&expectedVersion=1');
    expect(staleAction.statusCode).toBe(409);
    // 非表单 415
    const notForm = await h.app.inject({ method: 'POST', url: `/projects/${id}/status`, headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: { action: 'pause', expectedVersion: 2 } });
    expect(notForm.statusCode).toBe(415);
    // SSR 新增里程碑
    const msRes = await postForm(engineer, `/projects/${id}/milestones`, `title=${encodeURIComponent('到货验收')}&dueDate=2027-03-01&status=pending&progress=10&note=&_idempotencyKey=ssr-ms-1`);
    expect(msRes.statusCode).toBe(302);
    expect(msRes.location).toBe(`/projects/${id}`);
    api = await call<{ item: ProjectItem; milestones: MilestoneItem[]; reports: WeeklyReportItem[] }>('GET', `/api/v2/projects/${id}`, admin);
    expect(api.body.data!.item).toMatchObject({ milestoneTotal: 1, milestoneDone: 0, version: 2 });
    const ms = api.body.data!.milestones[0]!;
    expect(ms).toMatchObject({ title: '到货验收', status: 'pending', progress: 0 });
    // 详情页显示里程碑与更新表单
    const detailWithMs = await getPage(admin, `/projects/${id}`);
    expect(detailWithMs.body).toContain('到货验收');
    expect(detailWithMs.body).toContain(`action="/projects/${id}/milestones/${ms.id}"`);
    // SSR 更新里程碑（done → 进度 100）
    const msUpd = await postForm(admin, `/projects/${id}/milestones/${ms.id}`, `expectedVersion=1&title=${encodeURIComponent('到货验收完成')}&dueDate=2027-03-01&status=done&progress=20&note=${encodeURIComponent('已验收')}&_idempotencyKey=ssr-ms-2`);
    expect(msUpd.statusCode).toBe(302);
    api = await call<{ item: ProjectItem; milestones: MilestoneItem[]; reports: WeeklyReportItem[] }>('GET', `/api/v2/projects/${id}`, admin);
    expect(api.body.data!.milestones[0]).toMatchObject({ title: '到货验收完成', status: 'done', progress: 100, note: '已验收', version: 2 });
    // 里程碑校验失败 → 400
    const msBad = await postForm(admin, `/projects/${id}/milestones`, 'title=&status=pending&progress=200');
    expect(msBad.statusCode).toBe(400);
    expect(msBad.body).toContain('请检查里程碑名称与进度');
    // SSR 提交周报
    const wrRes = await postForm(engineer, `/projects/${id}/weekly-reports`, `weekStart=2027-01-04&progress=40&riskLevel=medium&summary=${encodeURIComponent('本周完成到货验收')}&issues=${encodeURIComponent('供应商交期偏紧')}&nextPlan=${encodeURIComponent('下周安装')}&_idempotencyKey=ssr-wr-1`);
    expect(wrRes.statusCode).toBe(302);
    expect(wrRes.location).toBe(`/projects/${id}`);
    api = await call<{ item: ProjectItem; milestones: MilestoneItem[]; reports: WeeklyReportItem[] }>('GET', `/api/v2/projects/${id}`, admin);
    expect(api.body.data!.item).toMatchObject({ progress: 40, riskLevel: 'medium', warningLevel: 'warn', latestReportWeek: '2027-01-04' });
    expect(api.body.data!.reports[0]).toMatchObject({ weekStart: '2027-01-04', progress: 40, riskLevel: 'medium', summary: '本周完成到货验收', issues: '供应商交期偏紧', nextPlan: '下周安装' });
    const detailWithReport = await getPage(admin, `/projects/${id}`);
    expect(detailWithReport.body).toContain('本周完成到货验收');
    expect(detailWithReport.body).toContain('最新周报');
    // 同周重复周报 → 409 错误页
    const dupWr = await postForm(admin, `/projects/${id}/weekly-reports`, 'weekStart=2027-01-04&progress=50&riskLevel=low&summary=x');
    expect(dupWr.statusCode).toBe(409);
    // 周报校验失败 → 400
    const badWr = await postForm(admin, `/projects/${id}/weekly-reports`, 'weekStart=2027-01-11&progress=101&riskLevel=low&summary=');
    expect(badWr.statusCode).toBe(400);
    expect(badWr.body).toContain('请检查周起始日、进度（0–100）与本周总结');
    // SSR 编辑（expectedVersion=2）→ 302；旧版本 409；viewer 403
    const editRes = await postForm(admin, `/projects/${id}`, `expectedVersion=2&code=${code}&name=${encodeURIComponent('SSR详情项目-改')}&projectType=informatization&budget=60000&managerName=&department=&isKeyProject=true&equipmentId=&approvalId=&startDate=&endDate=&description=&_idempotencyKey=ssr-edit-1`);
    expect(editRes.statusCode).toBe(302);
    expect(editRes.location).toBe(`/projects/${id}`);
    api = await call<{ item: ProjectItem; milestones: MilestoneItem[]; reports: WeeklyReportItem[] }>('GET', `/api/v2/projects/${id}`, admin);
    expect(api.body.data!.item).toMatchObject({ name: 'SSR详情项目-改', projectType: 'informatization', budget: '60000.00', status: 'in_progress', version: 3 });
    const staleEdit = await postForm(admin, `/projects/${id}`, `expectedVersion=2&code=${code}&name=${encodeURIComponent('旧版本')}&projectType=equipment&budget=0&isKeyProject=false`);
    expect(staleEdit.statusCode).toBe(409);
    expect(staleEdit.body).toContain('版本冲突');
    expect((await postForm(viewer, `/projects/${id}`, `expectedVersion=3&code=${code}&name=x&projectType=equipment&budget=0&isKeyProject=false`)).statusCode).toBe(403);
    // 取消 → 详情只读提示、编辑页 422、无编辑/动作/表单入口
    const cancelRes = await postForm(admin, `/projects/${id}/status`, 'action=cancel&expectedVersion=3&comment=&_idempotencyKey=ssr-cancel-1');
    expect(cancelRes.statusCode).toBe(302);
    const cancelledPage = await getPage(admin, `/projects/${id}`);
    expect(cancelledPage.statusCode).toBe(200);
    expect(cancelledPage.body).toContain('项目已取消，资料只读。');
    expect(cancelledPage.body).not.toContain('编辑项目');
    expect(cancelledPage.body).not.toContain(`action="/projects/${id}/status"`);
    expect(cancelledPage.body).not.toContain(`action="/projects/${id}/milestones"`);
    expect((await getPage(admin, `/projects/${id}/edit`)).statusCode).toBe(422);
    // 不存在项目详情 → 404 页面；非法 ID → 404 页面
    const missingPage = await getPage(admin, '/projects/PRJ-00000000000000000000');
    expect(missingPage.statusCode).toBe(404);
    expect(missingPage.body).toContain('项目不存在');
    expect((await getPage(admin, '/projects/NOPE')).statusCode).toBe(404);
    expect((await getPage(admin, '/projects/PRJ-00000000000000000000/edit')).statusCode).toBe(404);
  });

  it('GET /key-projects：重点项目监控卡片（仅重点项目、风险/最新周报/预警/需关注计数）；auditor/viewer 可读无编辑入口', async () => {
    const key = await createProject({ name: uniq('监控重点项目'), isKeyProject: true });
    await createProject({ name: uniq('监控普通项目'), isKeyProject: false });
    await call('POST', `/api/v2/projects/${key.id}/status`, admin, { action: 'start', expectedVersion: 1 });
    await call('POST', `/api/v2/projects/${key.id}/weekly-reports`, admin, { weekStart: '2027-01-04', progress: 30, riskLevel: 'high', summary: '高风险周报' });
    const res = await getPage(viewer, `/key-projects?q=${encodeURIComponent('监控')}`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h1 id="key-title">重点项目监控</h1>');
    expect(res.body).toContain(key.name);
    expect(res.body).not.toContain('监控普通项目');
    expect(res.body).toContain('风险：高风险');
    expect(res.body).toContain('告警：最新周报为高风险');
    expect(res.body).toContain('最新周报 2027-01-04');
    expect(res.body).toContain(`href="/projects/${key.id}"`);
    expect(res.body).not.toContain('href="/projects/new"');
    expect(res.body).toContain('需关注');
    expect(res.body).toContain('/public/css/projects.css');
    NO_INLINE(res.body);
    // 无筛选命中
    const empty = await getPage(admin, `/key-projects?q=${encodeURIComponent('不存在的关键字zzz')}`);
    expect(empty.statusCode).toBe(200);
    expect(empty.body).toContain('暂无符合条件的重点项目');
    // 未登录 302
    const anon = await getPage(null, '/key-projects');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Fkey-projects');
  });
});
