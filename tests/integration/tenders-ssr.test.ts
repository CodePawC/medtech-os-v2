/**
 * S5-b tenders SSR 页面与表单集成测试（真实 PG + buildApp + Eta 模板）：
 * /tenders 列表/新建/详情/编辑/动作/投标人表单；CSRF 缺失 403、非表单 415、400 回显、409 版本冲突、404 页面；
 * 权限（engineer 可写、viewer/auditor 只读 403、未登录 302 /login?next=…）；无内联脚本/样式。
 * 项目 SSR 见 projects-ssr.test.ts。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie } from './auth-fixture.js';
import {
  setupProjects,
  uniq,
  uniqCode,
  type ProjectsCtx,
  type TenderItem,
  type BidderItem,
} from './projects-fixture.js';

let c: ProjectsCtx;
let h: ProjectsCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: ProjectsCtx['call'];
let createProject: ProjectsCtx['createProject'];
let createTender: ProjectsCtx['createTender'];
let createBidder: ProjectsCtx['createBidder'];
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
  createTender = c.createTender;
  createBidder = c.createBidder;
  formHeaders = c.formHeaders;
  postForm = c.postForm;
  getPage = c.getPage;
});

afterAll(async () => {
  await h.close();
});

describe('tenders SSR：列表 / 新建 / 详情 / 编辑 / 流程动作 / 投标人表单', () => {
  it('GET /tenders：列表渲染（投标人数/中标结果/编辑入口按权限）；GET /tenders/new 200（viewer 403）；未登录 302；无内联脚本/样式', async () => {
    const t = await createTender({ title: uniq('SSR招标项目'), method: 'open', budget: '900000.00', bidDeadline: '2027-03-01' });
    await createBidder(t.id, { supplierName: uniq('SSR投标人') });
    const res = await getPage(admin, `/tenders?q=${encodeURIComponent('SSR招标')}&method=open&status=planned`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h1 id="tenders-title">招标项目</h1>');
    expect(res.body).toContain('新建招标项目');
    expect(res.body).toContain('href="/tenders/new"');
    expect(res.body).toContain(t.title);
    expect(res.body).toContain('1 家');
    expect(res.body).toContain('¥900000.00');
    expect(res.body).toContain(`href="/tenders/${t.id}"`);
    expect(res.body).toContain(`href="/tenders/${t.id}/edit"`);
    expect(res.body).toContain('/public/css/projects.css');
    expect(res.body).toMatch(/<option value="open" selected>/);
    NO_INLINE(res.body);
    const viewerRes = await getPage(viewer, '/tenders');
    expect(viewerRes.statusCode).toBe(200);
    expect(viewerRes.body).not.toContain('href="/tenders/new"');
    expect(viewerRes.body).not.toContain(`href="/tenders/${t.id}/edit"`);
    expect((await getPage(viewer, '/tenders/new')).statusCode).toBe(403);
    expect((await getPage(auditor, '/tenders/new')).statusCode).toBe(403);
    const newPage = await getPage(engineer, '/tenders/new');
    expect(newPage.statusCode).toBe(200);
    expect(newPage.body).toContain('新建招标项目');
    expect(newPage.body).toContain('name="code"');
    expect(newPage.body).toContain('name="method"');
    expect(newPage.body).toContain('name="projectId"');
    NO_INLINE(newPage.body);
    const anon = await getPage(null, '/tenders');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Ftenders');
  });

  it('POST /tenders：CSRF 缺失 403、非表单 415、校验 400、成功 302；SSR 编辑（409 旧版本）；投标人登记/更新表单；全链动作 + 定标表单 + 终态只读', async () => {
    const proj = await createProject({ name: uniq('SSR招标关联项目') });
    // CSRF 缺失
    const noCsrf = await h.app.inject({
      method: 'POST',
      url: '/tenders',
      headers: { cookie: String(sessionCookie(admin).cookie ?? ''), 'content-type': 'application/x-www-form-urlencoded' },
      payload: `code=${uniqCode('NC')}&title=x&method=open&budget=0`,
    });
    expect(noCsrf.statusCode).toBe(403);
    // 非表单 415
    const notForm = await h.app.inject({ method: 'POST', url: '/tenders', headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: { code: 'x' } });
    expect(notForm.statusCode).toBe(415);
    // 校验失败 400
    const invalid = await postForm(admin, '/tenders', 'code=BAD1&title=&method=open&budget=0');
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain('请检查必填项与格式');
    // 日期倒置 400
    const badDate = await postForm(admin, '/tenders', `code=${uniqCode('TD')}&title=x&method=open&budget=0&announcementDate=2027-03-10&bidDeadline=2027-03-01`);
    expect(badDate.statusCode).toBe(400);
    // 成功创建（engineer）→ 302 /tenders/TND-…
    const code = uniqCode('ST');
    const title = uniq('SSR表单招标');
    const ok = await postForm(engineer, '/tenders', `code=${code}&title=${encodeURIComponent(title)}&projectId=${proj.id}&method=open&budget=900000.00&announcementDate=&bidDeadline=2027-03-01&bidOpeningDate=2027-03-05&description=${encodeURIComponent('SSR 招标说明')}&_idempotencyKey=ssr-it-tnd-${Date.now()}`);
    expect(ok.statusCode).toBe(302);
    const loc = ok.location ?? '';
    expect(loc).toMatch(/^\/tenders\/TND-[A-Za-z0-9_-]+$/);
    const id = loc.slice('/tenders/'.length);
    let api = await call<{ item: TenderItem }>('GET', `/api/v2/tenders/${id}`, admin);
    expect(api.body.data!.item).toMatchObject({ code, title, projectId: proj.id, projectName: proj.name, method: 'open', budget: '900000.00', bidDeadline: '2027-03-01', bidOpeningDate: '2027-03-05', status: 'planned', description: 'SSR 招标说明', createdBy: 'USR-T-ENG', version: 1 });
    // 重复编号 409 回显
    const dup = await postForm(admin, '/tenders', `code=${code}&title=${encodeURIComponent('重复编号')}&method=open&budget=0`);
    expect(dup.statusCode).toBe(409);
    expect(dup.body).toContain('招标编号已存在');
    // admin 详情（planned）：编辑/公告/取消；投标人登记表单；无定标表单
    const plannedPage = await getPage(admin, `/tenders/${id}`);
    expect(plannedPage.statusCode).toBe(200);
    expect(plannedPage.body).toContain(title);
    expect(plannedPage.body).toContain('编辑招标项目');
    expect(plannedPage.body).toContain(`href="/tenders/${id}/edit"`);
    expect(plannedPage.body).toContain(`action="/tenders/${id}/action"`);
    expect(plannedPage.body).toContain('name="action" value="announce"');
    expect(plannedPage.body).toContain('name="action" value="cancel"');
    expect(plannedPage.body).not.toContain('name="action" value="award"');
    expect(plannedPage.body).not.toContain('name="awardWinnerName"');
    expect(plannedPage.body).toContain('登记投标人');
    NO_INLINE(plannedPage.body);
    // 编辑页
    const editPage = await getPage(admin, `/tenders/${id}/edit`);
    expect(editPage.statusCode).toBe(200);
    expect(editPage.body).toContain('编辑招标项目');
    expect(editPage.body).toContain('name="expectedVersion" value="1"');
    NO_INLINE(editPage.body);
    // viewer 编辑页 403；详情只读
    expect((await getPage(viewer, `/tenders/${id}/edit`)).statusCode).toBe(403);
    const ro = await getPage(viewer, `/tenders/${id}`);
    expect(ro.statusCode).toBe(200);
    expect(ro.body).not.toContain('编辑招标项目');
    expect(ro.body).not.toContain(`action="/tenders/${id}/action"`);
    expect(ro.body).not.toContain('登记投标人');
    // SSR 编辑（expectedVersion=1）→ 302；旧版本 409
    const editRes = await postForm(admin, `/tenders/${id}`, `expectedVersion=1&code=${code}&title=${encodeURIComponent('SSR表单招标-改')}&projectId=${proj.id}&method=invited&budget=910000.00&announcementDate=&bidDeadline=2027-03-01&bidOpeningDate=2027-03-05&description=&_idempotencyKey=ssr-tedit-1`);
    expect(editRes.statusCode).toBe(302);
    expect(editRes.location).toBe(`/tenders/${id}`);
    api = await call<{ item: TenderItem }>('GET', `/api/v2/tenders/${id}`, admin);
    expect(api.body.data!.item).toMatchObject({ title: 'SSR表单招标-改', method: 'invited', budget: '910000.00', version: 2 });
    const staleEdit = await postForm(admin, `/tenders/${id}`, `expectedVersion=1&code=${code}&title=x&method=open&budget=0`);
    expect(staleEdit.statusCode).toBe(409);
    // 投标人校验 400
    const badBidder = await postForm(admin, `/tenders/${id}/bidders`, 'supplierName=&quoteAmount=abc');
    expect(badBidder.statusCode).toBe(400);
    expect(badBidder.body).toContain('请检查投标人名称、报价与评分');
    // SSR 登记投标人 ×2
    const b1Res = await postForm(engineer, `/tenders/${id}/bidders`, `supplierName=${encodeURIComponent('甲投标公司')}&quoteAmount=880000.00&contactName=${encodeURIComponent('李经理')}&contactPhone=13800000000&bidStatus=shortlisted&score=88.50&remark=&_idempotencyKey=ssr-b1-${Date.now()}`);
    expect(b1Res.statusCode).toBe(302);
    expect(b1Res.location).toBe(`/tenders/${id}`);
    const b2Res = await postForm(admin, `/tenders/${id}/bidders`, `supplierName=${encodeURIComponent('乙投标公司')}&quoteAmount=890000.00&contactName=&contactPhone=&bidStatus=submitted&score=&remark=&_idempotencyKey=ssr-b2-${Date.now()}`);
    expect(b2Res.statusCode).toBe(302);
    // 重复投标人 409
    const dupB = await postForm(admin, `/tenders/${id}/bidders`, `supplierName=${encodeURIComponent('甲投标公司')}&quoteAmount=1.00&bidStatus=submitted`);
    expect(dupB.statusCode).toBe(409);
    // 详情页含投标人与更新表单
    const detailB = await getPage(admin, `/tenders/${id}`);
    expect(detailB.body).toContain('甲投标公司');
    expect(detailB.body).toContain('乙投标公司');
    const bidders = await call<{ item: TenderItem; bidders: BidderItem[] }>('GET', `/api/v2/tenders/${id}`, admin);
    const b1 = bidders.body.data!.bidders.find((b) => b.supplierName === '甲投标公司')!;
    const b2 = bidders.body.data!.bidders.find((b) => b.supplierName === '乙投标公司')!;
    expect(detailB.body).toContain(`action="/tenders/${id}/bidders/${b1.id}"`);
    // SSR 更新投标人（乐观锁）
    const updB = await postForm(admin, `/tenders/${id}/bidders/${b2.id}`, `expectedVersion=1&supplierName=${encodeURIComponent('乙投标公司')}&quoteAmount=870000.00&contactName=&contactPhone=&bidStatus=shortlisted&score=91.25&remark=${encodeURIComponent('入围')}&_idempotencyKey=ssr-bu-1`);
    expect(updB.statusCode).toBe(302);
    const staleB = await postForm(admin, `/tenders/${id}/bidders/${b2.id}`, `expectedVersion=1&supplierName=${encodeURIComponent('乙投标公司')}&quoteAmount=1.00&bidStatus=submitted`);
    expect(staleB.statusCode).toBe(409);
    const badB = await postForm(admin, `/tenders/${id}/bidders/${b2.id}`, 'expectedVersion=2&supplierName=&quoteAmount=1');
    expect(badB.statusCode).toBe(400);
    // SSR 流程动作：announce → open_bids → evaluate
    let version = 2;
    for (const action of ['announce', 'open_bids', 'evaluate'] as const) {
      const r = await postForm(engineer, `/tenders/${id}/action`, `action=${action}&expectedVersion=${version}&_idempotencyKey=ssr-act-${action}-${Date.now()}`);
      expect(r.statusCode, action).toBe(302);
      expect(r.location).toBe(`/tenders/${id}`);
      version += 1;
    }
    api = await call<{ item: TenderItem }>('GET', `/api/v2/tenders/${id}`, admin);
    expect(api.body.data!.item).toMatchObject({ status: 'evaluating', version: 5 });
    // evaluating 详情：有定标表单（award 不进 actions 按钮，单独表单）
    const evalPage = await getPage(admin, `/tenders/${id}`);
    expect(evalPage.body).toContain('定标');
    expect(evalPage.body).toContain('name="awardWinnerName"');
    expect(evalPage.body).toContain('name="awardAmount"');
    expect(evalPage.body).toContain('确认定标');
    // 定标校验失败（缺中标人）→ 422 错误页
    const badAward = await postForm(admin, `/tenders/${id}/action`, 'action=award&expectedVersion=5&awardWinnerName=&awardAmount=880000.00');
    expect(badAward.statusCode).toBe(422);
    expect(badAward.body).toContain('定标必须填写中标人');
    // SSR 定标 → 302；投标人同步 won/lost
    const awardRes = await postForm(admin, `/tenders/${id}/action`, `action=award&expectedVersion=5&awardWinnerName=${encodeURIComponent('甲投标公司')}&awardAmount=880000.00&awardDate=2027-04-01&resultNote=${encodeURIComponent('综合评分第一')}&_idempotencyKey=ssr-award-1`);
    expect(awardRes.statusCode).toBe(302);
    api = await call<{ item: TenderItem }>('GET', `/api/v2/tenders/${id}`, admin);
    expect(api.body.data!.item).toMatchObject({ status: 'awarded', awardWinnerName: '甲投标公司', awardAmount: '880000.00', awardDate: '2027-04-01', resultNote: '综合评分第一', version: 6 });
    const awardedPage = await getPage(admin, `/tenders/${id}`);
    expect(awardedPage.statusCode).toBe(200);
    expect(awardedPage.body).toContain('招标项目已结束，资料只读。');
    expect(awardedPage.body).not.toContain('编辑招标项目');
    expect(awardedPage.body).not.toContain(`action="/tenders/${id}/action"`);
    expect(awardedPage.body).not.toContain(`action="/tenders/${id}/bidders"`);
    expect(awardedPage.body).not.toContain('确认定标');
    expect(awardedPage.body).toContain('中标');
    expect(awardedPage.body).toContain('未中标');
    // 终态编辑页 422；不存在招标详情 404
    expect((await getPage(admin, `/tenders/${id}/edit`)).statusCode).toBe(422);
    const missingPage = await getPage(admin, '/tenders/TND-00000000000000000000');
    expect(missingPage.statusCode).toBe(404);
    expect(missingPage.body).toContain('招标项目不存在');
    expect((await getPage(admin, '/tenders/NOPE')).statusCode).toBe(404);
  });
});
