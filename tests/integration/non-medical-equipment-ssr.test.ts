import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, type TestHarness } from './auth-fixture.js';
import {
  authHeaders,
  nextCode,
  setupMasterData,
  type NmeTestContext,
} from './non-medical-equipment-fixture.js';

/**
 * non-medical-equipment SSR 集成测试（真实 PG app 角色 + buildApp + 会话 + Eta 渲染）：
 * 1) 四组列表/新建/详情页 GET：管理员/工程师 200 text/html + Cache-Control no-store + navKey=non-medical-equipment 高亮 +
 *    模块 CSS；viewer 列表可读但无「新增」入口，写页面（/new、/:id/edit）viewer 403；
 * 2) 表单 POST（application/x-www-form-urlencoded + Origin 严格匹配）：新增设备 302 详情、详情页显示履历；
 *    状态变更 POST 302 回详情（同事务履历）；编辑 POST 302；批次新建/完成；变动单新建/批准；盘点新建/开始/明细登记/完成；
 * 3) 校验失败 400 同页回填（含 .form-error），业务非法流转 422 提示页（not-found 模板 + 返回链接）；
 * 4) 非表单提交 415；无 Origin 的 POST 403；匿名 GET 302 /login；不存在资源 404。
 * 注意：所有写请求经全局 CSRF 守卫，必须带 Origin（与注入基址 http://localhost:80 严格匹配）。
 */

let h: TestHarness;
let ctx: NmeTestContext;

beforeAll(async () => {
  h = await createHarness();
  const admin = await login(h.app, 'it_admin');
  const auditor = await login(h.app, 'it_auditor');
  const engineer = await login(h.app, 'it_engineer');
  const viewer = await login(h.app, 'it_viewer');
  ctx = await setupMasterData(h, { admin, auditor, engineer, viewer });
});

afterAll(async () => {
  await h.close();
});

const ORIGIN = 'http://localhost:80';
const BASE = '/non-medical-equipment';

function htmlHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return { cookie: `session=${token}`, accept: 'text/html,application/xhtml+xml', ...extra };
}

function formHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return { cookie: `session=${token}`, origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html', ...extra };
}

function formBody(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString();
}

async function getPage(url: string, token: string) {
  return h.app.inject({ method: 'GET', url, headers: htmlHeaders(token) });
}

async function postForm(url: string, token: string, fields: Record<string, string>, extraHeaders: Record<string, string> = {}) {
  return h.app.inject({ method: 'POST', url, headers: formHeaders(token, extraHeaders), payload: formBody(fields) });
}

function equipmentFields(assetCode: string, overrides: Record<string, string> = {}): Record<string, string> {
  return {
    assetCode,
    name: 'SSR 新增空调',
    categoryId: 'nm_hvac',
    departmentId: ctx.depId,
    supplierId: ctx.supId,
    responsibleStaffId: ctx.staffId,
    model: 'SSR-100',
    serialNo: 'SSR-SN-1',
    manufacturer: 'SSR 厂家',
    status: 'in_stock',
    location: '门诊楼 1F',
    purchaseAmount: '36000.00',
    purchasedAt: '2026-01-01',
    warrantyUntil: '2028-01-01',
    intakeBatchId: '',
    remark: 'SSR 备注',
    comment: '',
    _idempotencyKey: '',
    ...overrides,
  };
}

function extractId(res: { statusCode: number; headers: Record<string, unknown>; body: string }, prefix: RegExp): string {
  expect(res.statusCode, res.body).toBe(302);
  const loc = String(res.headers.location ?? '');
  expect(loc).toMatch(prefix);
  return loc.split('/').pop()!;
}

describe('non-medical-equipment SSR：页面访问控制与渲染', () => {
  it('匿名 GET 列表页面（Accept: text/html）→ 302 /login?next=…；viewer 访问新建页 403', async () => {
    for (const url of [BASE, `${BASE}/intake-batches`, `${BASE}/changes`, `${BASE}/inventories`]) {
      const anon = await h.app.inject({ method: 'GET', url, headers: { accept: 'text/html' } });
      expect(anon.statusCode, url).toBe(302);
      expect(String(anon.headers.location)).toContain('/login');
    }
    for (const url of [`${BASE}/new`, `${BASE}/intake-batches/new`, `${BASE}/changes/new`, `${BASE}/inventories/new`]) {
      const res = await getPage(url, ctx.viewer);
      expect(res.statusCode, url).toBe(403);
    }
  });

  it('工程师四组列表页 200 text/html：标题、导航高亮 non-medical-equipment、模块 CSS、有新增入口；viewer 列表可读但无新增按钮', async () => {
    const pages: Array<[string, string]> = [
      [BASE, '非医设备台账'],
      [`${BASE}/intake-batches`, '非医设备入库批次'],
      [`${BASE}/changes`, '非医设备变动单'],
      [`${BASE}/inventories`, '非医设备盘点'],
    ];
    for (const [url, title] of pages) {
      const res = await getPage(url, ctx.engineer);
      expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toContain(title);
      expect(res.body).toContain('/public/css/non-medical-equipment.css');
      expect(res.body).toContain('href="/non-medical-equipment"');
      expect(res.body).toMatch(/aria-current="page"[^>]*href="\/non-medical-equipment"|href="\/non-medical-equipment"[^>]*aria-current="page"/);
      expect(res.body).toMatch(/class="button"[^>]*href="\/non-medical-equipment[^"]*\/new"/);
      const viewerRes = await getPage(url, ctx.viewer);
      expect(viewerRes.statusCode, `${url} viewer: ${viewerRes.body}`).toBe(200);
      expect(viewerRes.headers['content-type']).toContain('text/html');
      expect(viewerRes.body).not.toContain('/new"');
      expect(viewerRes.body).not.toMatch(/class="button"[^>]*href="\/non-medical-equipment[^"]*\/new"/);
    }
  });

  it('四组新建页 GET 200：表单 action/method、无内联 script/style/on*；viewer 403', async () => {
    const urls: Array<[string, string]> = [
      [`${BASE}/new`, `${BASE}`],
      [`${BASE}/intake-batches/new`, `${BASE}/intake-batches`],
      [`${BASE}/changes/new`, `${BASE}/changes`],
      [`${BASE}/inventories/new`, `${BASE}/inventories`],
    ];
    for (const [url, action] of urls) {
      const res = await getPage(url, ctx.admin);
      expect(res.statusCode, `${url}: ${res.body}`).toBe(200);
      expect(res.body).toContain(`action="${action}"`);
      expect(res.body).toContain('method="post"');
      expect(res.body).not.toMatch(/<script(?![^>]*src=)/i);
      expect(res.body).not.toMatch(/\sstyle="/i);
      expect(res.body).not.toMatch(/\son[a-z]+="/i);
    }
  });

  it('不存在的详情页/编辑页 → 404（HTML 提示 + 返回链接）；非法 ID 404', async () => {
    const urls = [
      `${BASE}/NME-00000000000000000000`,
      `${BASE}/NME-00000000000000000000/edit`,
      `${BASE}/NME-bad`,
      `${BASE}/intake-batches/NEB-00000000000000000000`,
      `${BASE}/changes/NEC-00000000000000000000`,
      `${BASE}/inventories/NEI-00000000000000000000`,
    ];
    for (const url of urls) {
      const res = await getPage(url, ctx.admin);
      expect(res.statusCode, `${url}: ${res.body}`).toBe(404);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.headers['cache-control']).toBe('no-store');
    }
  });
});

describe('non-medical-equipment SSR：设备表单、编辑与状态变更', () => {
  it('POST 新增设备 302 → 详情页含履历 create；编辑页 200；POST 编辑 302；状态变更 302 → 详情新状态与履历；非法流转 422 提示页；viewer 写 403；无 Origin 403；非表单 415', async () => {
    const code = nextCode('NME');
    const created = await postForm(BASE, ctx.engineer, equipmentFields(code));
    const id = extractId(created, /^\/non-medical-equipment\/NME-[A-Za-z0-9]{20}$/);
    const detailUrl = `${BASE}/${id}`;

    const detail = await getPage(detailUrl, ctx.engineer);
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.body).toContain(code);
    expect(detail.body).toContain('SSR 新增空调');
    expect(detail.body).toContain('新增入库');
    expect(detail.body).toContain('版本 v1');
    expect(detail.body).toContain('编辑设备');
    expect(detail.body).toContain('状态变更');
    expect(detail.body).toContain(`action="${detailUrl}/status"`);

    // viewer 详情只读：无编辑/状态变更表单、有只读提示
    const viewerDetail = await getPage(detailUrl, ctx.viewer);
    expect(viewerDetail.statusCode).toBe(200);
    expect(viewerDetail.body).toContain('只读');
    expect(viewerDetail.body).not.toContain(`action="${detailUrl}/status"`);
    expect(viewerDetail.body).not.toContain(`href="${detailUrl}/edit"`);
    expect(viewerDetail.body).toContain('当前账号仅有只读权限');
    expect((await getPage(`${detailUrl}/edit`, ctx.viewer)).statusCode).toBe(403);

    // 编辑页 200 + 表单 action 指向详情
    const editPage = await getPage(`${detailUrl}/edit`, ctx.engineer);
    expect(editPage.statusCode, editPage.body).toBe(200);
    expect(editPage.body).toContain(`action="${detailUrl}"`);
    expect(editPage.body).toContain('name="expectedVersion" value="1"');
    expect(editPage.body).toContain('readonly');

    // POST 编辑（expectedVersion=1）→ 302 详情
    const edited = await postForm(detailUrl, ctx.engineer, {
      ...equipmentFields(code),
      name: 'SSR 编辑后空调',
      location: '门诊楼 2F',
      comment: 'SSR 编辑说明',
      expectedVersion: '1',
    });
    expect(edited.statusCode, edited.body).toBe(302);
    expect(edited.headers.location).toBe(detailUrl);
    const afterEdit = await getPage(detailUrl, ctx.engineer);
    expect(afterEdit.body).toContain('SSR 编辑后空调');
    expect(afterEdit.body).toContain('版本 v2');
    expect(afterEdit.body).toContain('SSR 编辑说明');

    // 状态变更 in_stock → in_use（expectedVersion=2）→ 302 回详情
    const st = await postForm(`${detailUrl}/status`, ctx.engineer, { status: 'in_use', expectedVersion: '2', comment: 'SSR 投入使用', _idempotencyKey: '' });
    expect(st.statusCode, st.body).toBe(302);
    expect(st.headers.location).toBe(detailUrl);
    const afterStatus = await getPage(detailUrl, ctx.engineer);
    expect(afterStatus.body).toContain('在用');
    expect(afterStatus.body).toContain('版本 v3');
    expect(afterStatus.body).toContain('SSR 投入使用');
    expect(afterStatus.body).toContain('设备履历（3）');

    // 非法流转（in_use → 同状态 / 过期版本 → 422 提示页）
    const badStatus = await postForm(`${detailUrl}/status`, ctx.engineer, { status: 'in_use', expectedVersion: '3', comment: '', _idempotencyKey: '' });
    expect(badStatus.statusCode, badStatus.body).toBe(422);
    expect(badStatus.headers['content-type']).toContain('text/html');
    const staleStatus = await postForm(`${detailUrl}/status`, ctx.engineer, { status: 'idle', expectedVersion: '1', comment: '', _idempotencyKey: '' });
    expect(staleStatus.statusCode, staleStatus.body).toBe(409);

    // 表单校验失败 400 同页回填 + .form-error
    const badForm = await postForm(BASE, ctx.engineer, equipmentFields('x'));
    expect(badForm.statusCode, badForm.body).toBe(400);
    expect(badForm.headers['content-type']).toContain('text/html');
    expect(badForm.body).toContain('form-error');
    expect(badForm.body).toContain('新增非医设备');

    // 分类错误 → 422 同页回填业务错误
    const badCat = await postForm(BASE, ctx.engineer, equipmentFields(nextCode('NME'), { categoryId: 'imaging' }));
    expect(badCat.statusCode, badCat.body).toBe(422);
    expect(badCat.body).toContain('form-error');
    expect(badCat.body).toContain('新增非医设备');

    // viewer 写 403；无 Origin 403；非表单 415
    expect((await postForm(BASE, ctx.viewer, equipmentFields(nextCode('NME')))).statusCode).toBe(403);
    const noOrigin = await h.app.inject({ method: 'POST', url: BASE, headers: { cookie: `session=${ctx.engineer}`, 'content-type': 'application/x-www-form-urlencoded' }, payload: formBody(equipmentFields(nextCode('NME'))) });
    expect(noOrigin.statusCode).toBe(403);
    const notForm = await h.app.inject({ method: 'POST', url: BASE, headers: authHeaders(ctx.engineer), payload: equipmentFields(nextCode('NME')) });
    expect(notForm.statusCode).toBe(415);
    expect(notForm.headers['content-type']).toContain('text/plain');
  });

  it('设备列表合计条：按当前筛选口径显示共 N 条与金额合计（全量/分类/状态/搜索/无结果 ¥0.00）；分页与合计互不影响', async () => {
    const tag = nextCode('NME-SUM');
    const mk = async (name: string, categoryId: string, status: string, purchaseAmount: string) => {
      const res = await postForm(BASE, ctx.engineer, equipmentFields(nextCode('NME'), { name: `${tag} ${name}`, categoryId, status, purchaseAmount }));
      expect(res.statusCode, res.body).toBe(302);
    };
    await mk('暖通一', 'nm_hvac', 'in_stock', '10000.10');
    await mk('暖通二', 'nm_hvac', 'in_use', '2000.20');
    await mk('强电一', 'nm_power', 'in_stock', '500.70');

    const all = await getPage(`${BASE}?q=${encodeURIComponent(tag)}`, ctx.viewer);
    expect(all.statusCode, all.body).toBe(200);
    expect(all.body).toContain('共 <strong>3</strong> 条 · 金额合计 <strong>¥12501.00</strong>');

    const hvac = await getPage(`${BASE}?q=${encodeURIComponent(tag)}&categoryId=nm_hvac`, ctx.viewer);
    expect(hvac.statusCode, hvac.body).toBe(200);
    expect(hvac.body).toContain('共 <strong>2</strong> 条 · 金额合计 <strong>¥12000.30</strong>');

    const inStock = await getPage(`${BASE}?q=${encodeURIComponent(tag)}&status=in_stock`, ctx.viewer);
    expect(inStock.statusCode, inStock.body).toBe(200);
    expect(inStock.body).toContain('共 <strong>2</strong> 条 · 金额合计 <strong>¥10500.80</strong>');

    // 分页只影响列表，不影响合计（pageSize=1 时 total 仍为 3，合计仍为全部筛选结果）
    const paged = await getPage(`${BASE}?q=${encodeURIComponent(tag)}&page=1&pageSize=1`, ctx.viewer);
    expect(paged.statusCode, paged.body).toBe(200);
    expect(paged.body).toContain('共 <strong>3</strong> 条 · 金额合计 <strong>¥12501.00</strong>');
    expect((paged.body.match(/class="card nme-card"/g) ?? []).length).toBe(1);

    const none = await getPage(`${BASE}?q=${encodeURIComponent(`${tag}-NO-SUCH`)}`, ctx.viewer);
    expect(none.statusCode, none.body).toBe(200);
    expect(none.body).toContain('共 <strong>0</strong> 条 · 金额合计 <strong>¥0.00</strong>');
    expect(none.body).toContain('暂无符合条件的非医设备记录');
  });

  it('设备列表导出 CSV 链接：可读角色可见并保留当前筛选参数（q/categoryId/departmentId/status），无筛选时无查询串；只读角色不显示新增入口', async () => {
    const tag = nextCode('NME-EXP');
    for (const token of [ctx.admin, ctx.auditor, ctx.engineer, ctx.viewer]) {
      const plain = await getPage(BASE, token);
      expect(plain.statusCode, plain.body).toBe(200);
      expect(plain.body).toContain('href="/api/v2/non-medical-equipment/export"');
      expect(plain.body).toContain('导出 CSV');
    }
    const q = encodeURIComponent(`${tag} 空调`);
    const filtered = await getPage(`${BASE}?q=${q}&categoryId=nm_hvac&departmentId=${ctx.depId}&status=in_stock&page=2`, ctx.viewer);
    expect(filtered.statusCode, filtered.body).toBe(200);
    expect(filtered.body).toContain(
      `href="/api/v2/non-medical-equipment/export?${new URLSearchParams({ q: `${tag} 空调` }).toString()}&amp;categoryId=nm_hvac&amp;departmentId=${ctx.depId}&amp;status=in_stock"`,
    );
    // viewer 只读：有导出链接、无新增按钮
    expect(filtered.body).toContain('导出 CSV');
    expect(filtered.body).not.toContain('href="/non-medical-equipment/new"');
    // 写角色：导出链接与新增按钮同时可见
    const admin = await getPage(`${BASE}?status=in_use`, ctx.admin);
    expect(admin.body).toContain('href="/api/v2/non-medical-equipment/export?status=in_use"');
    expect(admin.body).toContain('href="/non-medical-equipment/new"');
    // 非法筛选被回退默认查询：导出链接不带坏参数
    const bad = await getPage(`${BASE}?categoryId=BAD!&status=nope`, ctx.viewer);
    expect(bad.statusCode).toBe(200);
    expect(bad.body).toContain('href="/api/v2/non-medical-equipment/export"');
  });
});
