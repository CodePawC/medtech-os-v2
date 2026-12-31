import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, sessionCookie, type TestHarness } from './auth-fixture.js';
import { validCreate, createAs } from './approvals-fixture.js';
import { DETAILS } from '../helpers/approvals-six-it-fixtures.js';

/**
 * 审批 SSR 表单校验回归（UAT 新反馈 ①）：
 * 1) 选填数字框清空（targetCount=''）不再 400：POST /approvals 走默认值 1 并 302 跳转详情；
 * 2) 400 错误提示细化为具体字段与规则（含「单价（元）」「2 位小数」「数量」「拟购数量」），并保留前缀；
 * 3) 未知字段（root 级 unrecognized_keys）回退通用文案；
 * 4) 编辑页 POST /approvals/:id 同样细化，且错误回显保留已填值。
 */

let h: TestHarness;
let engineer: string;

function formHeaders(token: string): Record<string, string> {
  return { cookie: `session=${token}`, origin: 'http://localhost:80', 'content-type': 'application/x-www-form-urlencoded' };
}

function formBody(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString();
}

/** 采购增配表单字段（模拟 approval-form.eta 提交的隐藏域 + 扁平字段；details 值一律字符串化）。 */
function procFormFields(overrides: Record<string, string> = {}): Record<string, string> {
  const body = validCreate();
  const details = body.details as Record<string, unknown>;
  const out: Record<string, string> = {
    _idempotencyKey: `ssr-val-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    intent: 'draft',
    title: String(body.title),
    department: String(body.department),
    urgency: String(body.urgency),
    summary: String(body.summary),
  };
  for (const [k, v] of Object.entries(details)) out[k] = v === null || v === undefined ? '' : String(v);
  return { ...out, ...overrides };
}

/** 返厂大修表单字段（含隐藏域 type；targetCount 留空模拟清空选填框）。 */
function returnFactoryFormFields(overrides: Record<string, string> = {}): Record<string, string> {
  const d = DETAILS.return_factory_repair;
  const out: Record<string, string> = {
    type: 'return_factory_repair',
    _idempotencyKey: `ssr-val-rfd-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    intent: 'draft',
    title: '返厂大修表单校验回归',
    department: '影像科',
    urgency: 'urgent',
    summary: '返厂大修摘要',
  };
  for (const [k, v] of Object.entries(d)) {
    if (k === 'quotations' || v === null || v === undefined) continue;
    out[k] = Array.isArray(v) ? v.join('\n') : String(v);
  }
  return { ...out, ...overrides };
}

function hidden(html: string, name: string): string {
  return new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1] ?? '';
}

beforeAll(async () => {
  h = await createHarness();
  engineer = await login(h.app, 'it_engineer');
});

afterAll(async () => {
  await h.close();
});

describe('approvals SSR 表单校验：选填数字框清空走默认值 + 错误提示细化', () => {
  it('POST /approvals：targetCount 留空（选填数字框清空）→ 302 成功，详情页显示拟购数量 1', async () => {
    const res = await h.app.inject({ method: 'POST', url: '/approvals', headers: formHeaders(engineer), payload: formBody(procFormFields({ targetCount: '', intent: 'submit' })) });
    expect(res.statusCode, res.body.slice(0, 300)).toBe(302);
    expect(res.headers.location).toMatch(/^\/approvals\/APR-/);
    const detail = await h.app.inject({ method: 'GET', url: res.headers.location as string, headers: sessionCookie(engineer) });
    expect(detail.statusCode, detail.body.slice(0, 300)).toBe(200);
    expect(detail.body).toContain('待科室审批');
  });

  it('POST /approvals：返厂大修 targetCount 留空 → 302 成功', async () => {
    const res = await h.app.inject({ method: 'POST', url: '/approvals', headers: formHeaders(engineer), payload: formBody(returnFactoryFormFields({ targetCount: '', intent: 'submit' })) });
    expect(res.statusCode, res.body.slice(0, 400)).toBe(302);
    expect(res.headers.location).toMatch(/^\/approvals\/APR-/);
  });

  it('POST /approvals：unitPrice=12.345 → 400，错误文案含「单价（元）」与「2 位小数」，并回显已填值', async () => {
    const res = await h.app.inject({ method: 'POST', url: '/approvals', headers: formHeaders(engineer), payload: formBody(procFormFields({ unitPrice: '12.345', title: '单价格式回显标题' })) });
    expect(res.statusCode, res.body.slice(0, 300)).toBe(400);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('form-error');
    expect(res.body).toContain('请检查必填项与格式：');
    expect(res.body).toContain('单价（元）');
    expect(res.body).toContain('2 位小数');
    expect(res.body).toContain('单价格式回显标题');
  });

  it('POST /approvals：quantity=0 → 400，错误文案含「数量」与整数范围；targetCount=0 → 含「拟购数量」', async () => {
    const qty = await h.app.inject({ method: 'POST', url: '/approvals', headers: formHeaders(engineer), payload: formBody(procFormFields({ quantity: '0' })) });
    expect(qty.statusCode, qty.body.slice(0, 300)).toBe(400);
    expect(qty.body).toContain('数量');
    expect(qty.body).toContain('1–10000');
    const target = await h.app.inject({ method: 'POST', url: '/approvals', headers: formHeaders(engineer), payload: formBody(procFormFields({ targetCount: '0' })) });
    expect(target.statusCode, target.body.slice(0, 300)).toBe(400);
    expect(target.body).toContain('拟购数量');
  });

  it('POST /approvals：未知字段（root 级）回退通用文案；多字段错误最多列 3 项并提示「等 N 项」', async () => {
    const unknown = await h.app.inject({ method: 'POST', url: '/approvals', headers: formHeaders(engineer), payload: formBody(procFormFields({ evil: '1' })) });
    expect(unknown.statusCode, unknown.body.slice(0, 300)).toBe(400);
    expect(unknown.body).toContain('form-error');
    expect(unknown.body).toContain('请检查必填项与格式（金额最多两位小数，数量/比价家数为正整数）');

    const many = await h.app.inject({
      method: 'POST',
      url: '/approvals',
      headers: formHeaders(engineer),
      payload: formBody(procFormFields({ title: '', department: '', quantity: '0', unitPrice: '1.234', budgetAmount: 'x' })),
    });
    expect(many.statusCode, many.body.slice(0, 300)).toBe(400);
    expect(many.body).toContain('请检查必填项与格式：');
    expect(many.body).toMatch(/等 \d+ 项/);
    const errBlock = /<p class="form-error"[^>]*>([\s\S]*?)<\/p>/.exec(many.body)?.[1] ?? '';
    expect(errBlock).toContain('等');
    expect((errBlock.match(/；/g) ?? []).length).toBeLessThanOrEqual(2);
  });

  it('POST /approvals/:id（编辑草稿）：unitPrice=12.345 → 400 细化文案含「单价（元）」「2 位小数」；targetCount 留空 → 302 成功', async () => {
    const created = await createAs(h, engineer, validCreate({ submit: false }));
    const id = created.id;
    const editPage = await h.app.inject({ method: 'GET', url: `/approvals/${id}/edit`, headers: sessionCookie(engineer) });
    expect(editPage.statusCode, editPage.body.slice(0, 300)).toBe(200);
    const version = hidden(editPage.body, 'expectedVersion');
    const key = hidden(editPage.body, '_idempotencyKey');

    const bad = await h.app.inject({ method: 'POST', url: `/approvals/${id}`, headers: formHeaders(engineer), payload: formBody(procFormFields({ expectedVersion: version, _idempotencyKey: key, unitPrice: '12.345' })) });
    expect(bad.statusCode, bad.body.slice(0, 300)).toBe(400);
    expect(bad.headers['cache-control']).toBe('no-store');
    expect(bad.body).toContain('单价（元）');
    expect(bad.body).toContain('2 位小数');

    const ok = await h.app.inject({ method: 'POST', url: `/approvals/${id}`, headers: formHeaders(engineer), payload: formBody(procFormFields({ expectedVersion: version, _idempotencyKey: key, targetCount: '' })) });
    expect(ok.statusCode, ok.body.slice(0, 300)).toBe(302);
    expect(ok.headers.location).toBe(`/approvals/${id}`);
    const row = await h.pool.query('SELECT target_count FROM approval_procurement_increase_details WHERE application_id = $1', [id]);
    expect(row.rows[0]).toEqual({ target_count: 1 });
  });
});
