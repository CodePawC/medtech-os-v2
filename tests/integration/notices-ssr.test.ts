import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie } from './auth-fixture.js';
import { setupNotices, uniqueTitle, type NoticesCtx, type NoticeItem } from './notices-fixture.js';

/**
 * S3-d notices SSR 页面与表单集成测试（真实 PG + buildApp + Eta 模板）：
 * /notices 列表（筛选/分页/未读徽标/置顶）、/notices/new、/notices/:id、/notices/:id/edit、表单 POST（CSRF Origin、415、400 回显）、
 * 发布/归档/标记已读表单；写操作经 runCommand 同事务写审计/outbox；首页工作台通知公告入口。
 */

let c: NoticesCtx;
let h: NoticesCtx['h'];
let admin: string;
let engineer: string;
let viewer: string;
let call: NoticesCtx['call'];
let createNotice: NoticesCtx['createNotice'];
let publishNotice: NoticesCtx['publishNotice'];
let formHeaders: NoticesCtx['formHeaders'];
let postForm: NoticesCtx['postForm'];
let getPage: NoticesCtx['getPage'];

beforeAll(async () => {
  c = await setupNotices();
  h = c.h;
  admin = c.admin;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createNotice = c.createNotice;
  publishNotice = c.publishNotice;
  formHeaders = c.formHeaders;
  postForm = c.postForm;
  getPage = c.getPage;
});

afterAll(async () => {
  await h.close();
});

describe('notices SSR 页面与表单（Eta + CSRF Origin + 重定向 + 错误回显）', () => {
  it('GET /notices：列表页渲染（标题/筛选/标签/分页/未读徽标）；未登录 302 /login?next=…；无内联脚本/样式', async () => {
    const pub = await createNotice({ title: uniqueTitle('SSR列表公告'), isPinned: true });
    await publishNotice(pub.id, 1);
    const res = await getPage(admin, '/notices');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h1 id="notices-title">通知公告</h1>');
    expect(res.body).toContain('新建公告');
    expect(res.body).toContain('href="/notices/new"');
    expect(res.body).toContain('未读（');
    expect(res.body).toContain(pub.title);
    expect(res.body).toContain('/public/css/notices.css');
    expect(res.body).toContain('href="/notices"');
    expect(res.body).toContain('<span>通知公告</span>');
    expect(res.body).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(res.body).not.toMatch(/\son[a-z]+\s*=\s*["']/i);
    expect(res.body).not.toMatch(/\shx-on[a-z:-]*\s*=/i);
    expect(res.body).not.toMatch(/\sstyle\s*=\s*["']/i);
    // 未登录 SSR 页面导航 → 302 /login?next=
    const anon = await getPage(null, '/notices');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login?next=%2Fnotices');
    // 非 admin 无新建入口
    const viewerRes = await getPage(viewer, '/notices');
    expect(viewerRes.statusCode).toBe(200);
    expect(viewerRes.body).not.toContain('href="/notices/new"');
    expect(viewerRes.body).toContain('通知公告');
  });

  it('SSR 新建表单：GET /notices/new（admin 200 / 非 admin 403）；POST /notices 表单保存草稿 → 302 详情；CSRF 缺失 403；非表单 415；校验失败 400 回显', async () => {
    const page = await getPage(admin, '/notices/new');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('新建公告');
    expect(page.body).toContain('name="title"');
    expect(page.body).toContain('name="_idempotencyKey"');
    expect(page.body).not.toMatch(/\sstyle\s*=\s*["']/i);
    expect((await getPage(engineer, '/notices/new')).statusCode).toBe(403);
    // 缺少 Origin / X-Requested-With → CSRF 403
    const noCsrf = await h.app.inject({
      method: 'POST',
      url: '/notices',
      headers: { cookie: sessionCookie(admin).cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'title=csrf%E7%BC%BA%E5%A4%B1&category=announcement&level=normal&isPinned=false',
    });
    expect(noCsrf.statusCode).toBe(403);
    // 非表单 Content-Type → 415
    const notForm = await h.app.inject({ method: 'POST', url: '/notices', headers: { ...formHeaders(admin), 'content-type': 'application/json' }, payload: { title: 'x' } });
    expect(notForm.statusCode).toBe(415);
    // 校验失败 → 400 回显
    const invalid = await postForm(admin, '/notices', 'title=&category=announcement&level=normal&isPinned=false&content=');
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain('请检查必填项与格式');
    // 成功创建 → 302 /notices/:id
    const title = uniqueTitle('SSR表单公告');
    const ok = await postForm(admin, '/notices', `title=${encodeURIComponent(title)}&category=policy&level=important&content=${encodeURIComponent('SSR 正文\n第二行')}&isPinned=true&publishAt=2026-02-01T09%3A00&expireAt=2026-03-01T09%3A00&_idempotencyKey=ssr-it-${Date.now()}`);
    expect(ok.statusCode).toBe(302);
    const loc = ok.location ?? '';
    expect(loc).toMatch(/^\/notices\/NT-[A-Za-z0-9_-]+$/);
    const id = loc.slice('/notices/'.length);
    const detail = await call<{ item: NoticeItem }>('GET', `/api/v2/notices/${id}`, admin);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ title, category: 'policy', level: 'important', isPinned: true, status: 'draft', version: 1, content: 'SSR 正文\n第二行' });
  });

  it('SSR 详情/编辑/发布/归档/标记已读表单：按权限与状态渲染入口；POST 动作经 runCommand；已归档编辑 422；非 admin 403', async () => {
    const title = uniqueTitle('SSR详情公告');
    const createRes = await postForm(admin, '/notices', `title=${encodeURIComponent(title)}&category=announcement&level=normal&content=${encodeURIComponent('详情正文')}&isPinned=false&_idempotencyKey=ssr-it-d-${Date.now()}`);
    expect(createRes.statusCode).toBe(302);
    const id = (createRes.location ?? '').slice('/notices/'.length);
    // admin 详情（草稿）：可编辑/发布，不可归档/标记已读
    const draftPage = await getPage(admin, `/notices/${id}`);
    expect(draftPage.statusCode).toBe(200);
    expect(draftPage.body).toContain(title);
    expect(draftPage.body).toContain('编辑公告');
    expect(draftPage.body).toContain(`action="/notices/${id}/publish"`);
    expect(draftPage.body).not.toContain(`action="/notices/${id}/archive"`);
    expect(draftPage.body).not.toContain(`action="/notices/${id}/read"`);
    // 编辑页
    const editPage = await getPage(admin, `/notices/${id}/edit`);
    expect(editPage.statusCode).toBe(200);
    expect(editPage.body).toContain('编辑公告');
    expect(editPage.body).toContain('name="expectedVersion" value="1"');
    // 非 admin 访问编辑页 403；草稿详情对非 admin 404
    expect((await getPage(viewer, `/notices/${id}/edit`)).statusCode).toBe(403);
    expect((await getPage(viewer, `/notices/${id}`)).statusCode).toBe(404);
    // SSR 发布（表单）
    const pubRes = await postForm(admin, `/notices/${id}/publish`, 'expectedVersion=1&_idempotencyKey=ssr-pub-1');
    expect(pubRes.statusCode).toBe(302);
    expect(pubRes.location).toBe(`/notices/${id}`);
    const pubApi = await call<{ item: NoticeItem }>('GET', `/api/v2/notices/${id}`, admin);
    expect(pubApi.body.data!.item).toMatchObject({ status: 'published', version: 2 });
    // viewer 详情（已发布）：可标记已读，无编辑/发布/归档
    const viewerPage = await getPage(viewer, `/notices/${id}`);
    expect(viewerPage.statusCode).toBe(200);
    expect(viewerPage.body).toContain('标记已读');
    expect(viewerPage.body).toContain(`action="/notices/${id}/read"`);
    expect(viewerPage.body).not.toContain('编辑公告');
    expect(viewerPage.body).not.toContain(`action="/notices/${id}/archive"`);
    // viewer 标记已读（表单）
    const readRes = await postForm(viewer, `/notices/${id}/read`, '_idempotencyKey=ssr-read-1');
    expect(readRes.statusCode).toBe(302);
    expect(readRes.location).toBe(`/notices/${id}`);
    const afterRead = await call<{ item: NoticeItem }>('GET', `/api/v2/notices/${id}`, viewer);
    expect(afterRead.body.data!.item).toMatchObject({ isRead: true });
    const viewerPage2 = await getPage(viewer, `/notices/${id}`);
    expect(viewerPage2.body).toContain('已读');
    expect(viewerPage2.body).not.toContain(`action="/notices/${id}/read"`);
    // viewer POST 发布/归档/编辑 403
    expect((await postForm(viewer, `/notices/${id}/archive`, 'expectedVersion=2')).statusCode).toBe(403);
    expect((await postForm(viewer, `/notices/${id}/publish`, 'expectedVersion=2')).statusCode).toBe(403);
    // admin SSR 编辑（expectedVersion=2）
    const editRes = await postForm(admin, `/notices/${id}`, `expectedVersion=2&title=${encodeURIComponent(`${title}-改`)}&category=announcement&level=urgent&content=${encodeURIComponent('改后正文')}&isPinned=false&_idempotencyKey=ssr-edit-1`);
    expect(editRes.statusCode).toBe(302);
    expect(editRes.location).toBe(`/notices/${id}`);
    const afterEdit = await call<{ item: NoticeItem }>('GET', `/api/v2/notices/${id}`, admin);
    expect(afterEdit.body.data!.item).toMatchObject({ title: `${title}-改`, level: 'urgent', version: 3 });
    // 旧版本 SSR 编辑 → 409 渲染错误页
    const staleEdit = await postForm(admin, `/notices/${id}`, `expectedVersion=2&title=${encodeURIComponent('旧版本')}&category=announcement&level=normal&content=&isPinned=false`);
    expect(staleEdit.statusCode).toBe(409);
    // SSR 归档
    const archRes = await postForm(admin, `/notices/${id}/archive`, 'expectedVersion=3&_idempotencyKey=ssr-arch-1');
    expect(archRes.statusCode).toBe(302);
    const afterArch = await call<{ item: NoticeItem }>('GET', `/api/v2/notices/${id}`, admin);
    expect(afterArch.body.data!.item).toMatchObject({ status: 'archived', version: 4 });
    // 已归档：编辑页 422；详情页只读提示
    expect((await getPage(admin, `/notices/${id}/edit`)).statusCode).toBe(422);
    const archPage = await getPage(admin, `/notices/${id}`);
    expect(archPage.statusCode).toBe(200);
    expect(archPage.body).toContain('公告已归档，内容只读');
    expect(archPage.body).not.toContain('编辑公告');
    // 不存在的公告详情 → 404 页面；非法 ID 详情 → 404 页面（service 查询不到）
    const missingPage = await getPage(admin, '/notices/NT-00000000000000000000');
    expect(missingPage.statusCode).toBe(404);
    expect(missingPage.body).toContain('公告不存在');
    expect((await getPage(admin, '/notices/NOPE')).statusCode).toBe(404);
  });

  it('SSR 列表筛选/分页：?readState=unread&category=…&pinned=true&page=1 渲染与 API 一致；非法参数 400', async () => {
    const res = await getPage(admin, '/notices?readState=unread&category=safety&pinned=true&page=1&pageSize=5');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('未读（');
    expect(res.body).toContain('<input type="hidden" name="readState" value="unread">');
    expect(res.body).toMatch(/<option value="safety" selected>/);
    expect(res.body).toMatch(/<option value="true" selected>/);
    // 非法查询参数（fastify schema 校验）→ 400，不 500
    const lenient = await getPage(admin, '/notices?readState=bogus&page=0&pageSize=999');
    expect(lenient.statusCode).toBe(400);
  });

  it('首页工作台：已登录显示通知公告入口与未读数；匿名 302 到 /login（不显示）；基础导航按权限条件展示通知公告', async () => {
    const home = await getPage(admin, '/');
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain('通知公告');
    expect(home.body).toContain('href="/notices"');
    expect(home.body).toContain('<span>通知公告</span>');
    const anon = await getPage(null, '/');
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe('/login');
    expect(anon.body).not.toContain('href="/notices"');
    expect(anon.body).not.toContain('<span>通知公告</span>');
  });
});
