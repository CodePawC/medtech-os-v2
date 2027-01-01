import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';

/**
 * S3-a master-data 集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 1) 五类基础档案列表/创建/更新（停用 = isActive=false，不物理删除）；分页 meta.total；
 * 2) 编码唯一（409 CONFLICT）、zod .strict() 校验（400）、外键不存在（422）、404；
 * 3) 乐观锁 expectedVersion 冲突 409 VERSION_CONFLICT（含字典复合主键自定义锁）；
 * 4) 幂等键重放返回首次结果（replayed=true，不重复写审计/outbox）；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH；
 * 5) 写操作同事务写 audit_logs + outbox_events；
 * 6) 权限：auditor/viewer/engineer 只读（master:read），master:write 仅 admin（403 FORBIDDEN）；未登录 401。
 */

let h: TestHarness;
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;

beforeAll(async () => {
  h = await createHarness();
  admin = await login(h.app, 'it_admin');
  auditor = await login(h.app, 'it_auditor');
  engineer = await login(h.app, 'it_engineer');
  viewer = await login(h.app, 'it_viewer');
});

afterAll(async () => {
  await h.close();
});

let seq = 0;
function uniq(prefix: string): string {
  seq += 1;
  return `${prefix}${Date.now().toString(36)}${seq}`.toUpperCase().slice(0, 30);
}

async function createDepartment(body: Record<string, unknown> = {}, idem?: string) {
  return h.app.inject({
    method: 'POST',
    url: '/api/v2/master-data/departments',
    headers: authHeaders(admin, idem ? { 'idempotency-key': idem } : {}),
    payload: { code: uniq('DEP'), name: '测试科室', ...body },
  });
}

describe('master-data 集成：五类基础档案 CRUD + 校验 + 唯一约束 + 乐观锁 + 幂等 + 审计/outbox', () => {
  it('科室：创建 → 列表分页 meta.total → 更新 → 停用（isActive=false 保留行）→ 唯一编码 409 → 乐观锁 409 → 404', async () => {
    const code = uniq('D');
    const created = await createDepartment({ code, name: '影像科', contactName: '张三', contactPhone: '13800138000' });
    expect(created.statusCode, created.body).toBe(200);
    expect(created.headers['idempotency-replayed']).toBe('false');
    const dep = (created.json() as { data: { item: { id: string; code: string; name: string; version: number; isActive: boolean } } }).data.item;
    expect(dep.id).toMatch(/^DEP-[A-Za-z0-9]{20}$/);
    expect(dep).toMatchObject({ code, name: '影像科', version: 1, isActive: true });

    // 列表 + meta.total + q 搜索
    const list = await h.app.inject({ method: 'GET', url: `/api/v2/master-data/departments?q=${encodeURIComponent(code)}&page=1&pageSize=10`, headers: sessionCookie(viewer) });
    expect(list.statusCode).toBe(200);
    const listBody = list.json() as { data: { items: Array<{ id: string }> }; meta: { page: number; pageSize: number; total: number } };
    expect(listBody.meta).toEqual({ page: 1, pageSize: 10, total: 1 });
    expect(listBody.data.items[0]?.id).toBe(dep.id);

    // 唯一编码 409 CONFLICT
    const dup = await createDepartment({ code, name: '重复科室' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.CONFLICT } });

    // 更新（expectedVersion=1 → 2）
    const upd = await h.app.inject({
      method: 'PUT',
      url: `/api/v2/master-data/departments/${dep.id}`,
      headers: authHeaders(admin),
      payload: { expectedVersion: 1, name: '医学影像科', contactName: '李四', sortOrder: 5, isActive: true },
    });
    expect(upd.statusCode, upd.body).toBe(200);
    const updated = (upd.json() as { data: { item: { name: string; version: number; contactName: string; sortOrder: number } } }).data.item;
    expect(updated).toMatchObject({ name: '医学影像科', version: 2, contactName: '李四', sortOrder: 5 });

    // 过期版本 409 VERSION_CONFLICT
    const stale = await h.app.inject({
      method: 'PUT',
      url: `/api/v2/master-data/departments/${dep.id}`,
      headers: authHeaders(admin),
      payload: { expectedVersion: 1, name: '旧版本更新' },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });

    // 停用（isActive=false）不物理删除
    const deact = await h.app.inject({
      method: 'PUT',
      url: `/api/v2/master-data/departments/${dep.id}`,
      headers: authHeaders(admin),
      payload: { expectedVersion: 2, name: '医学影像科', isActive: false },
    });
    expect(deact.statusCode, deact.body).toBe(200);
    expect((deact.json() as { data: { item: { isActive: boolean; version: number } } }).data.item).toMatchObject({ isActive: false, version: 3 });
    const row = await h.pool.query('SELECT is_active, version FROM departments WHERE id = $1', [dep.id]);
    expect(row.rows[0]).toEqual({ is_active: false, version: 3 });

    // 审计/outbox 同事务：create + update + update 共 3 条
    const audits = await h.pool.query(`SELECT action, entity, entity_version FROM audit_logs WHERE entity = 'department' AND entity_id = $1 ORDER BY id`, [dep.id]);
    expect(audits.rows.map((r) => r.action)).toEqual(['master.department.create', 'master.department.update', 'master.department.update']);
    expect(audits.rows.map((r) => r.entity_version)).toEqual([1, 2, 3]);
    const outbox = await h.pool.query(`SELECT event_type, entity_version FROM outbox_events WHERE entity = 'department' AND entity_id = $1 ORDER BY id`, [dep.id]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual(['master.department.created', 'master.department.updated', 'master.department.updated']);

    // 不存在 404 / 非法 ID 400
    const missing = await h.app.inject({ method: 'PUT', url: '/api/v2/master-data/departments/DEP-00000000000000000000', headers: authHeaders(admin), payload: { expectedVersion: 1, name: 'x' } });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.MASTER_RECORD_NOT_FOUND } });
    const badId = await h.app.inject({ method: 'PUT', url: '/api/v2/master-data/departments/not-an-id', headers: authHeaders(admin), payload: { expectedVersion: 1, name: 'x' } });
    expect(badId.statusCode).toBe(400);
  });

  it('人员：创建（departmentId 外键）/ 不存在科室 422 / 工号唯一 409 / 更新 / 列表按 departmentId 筛选', async () => {
    const dep = (await createDepartment({ name: '人员测试科室' })).json() as { data: { item: { id: string } } };
    const depId = dep.data.item.id;
    const employeeNo = uniq('E');
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/v2/master-data/staff',
      headers: authHeaders(admin),
      payload: { employeeNo, name: '李四', departmentId: depId, title: '技师', phone: '13900139000', email: 'lisi@example.com' },
    });
    expect(created.statusCode, created.body).toBe(200);
    const st = (created.json() as { data: { item: { id: string; departmentId: string; departmentName: string; version: number } } }).data.item;
    expect(st.id).toMatch(/^STF-/);
    expect(st).toMatchObject({ departmentId: depId, departmentName: '人员测试科室', version: 1 });

    // 工号唯一
    const dup = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/staff', headers: authHeaders(admin), payload: { employeeNo, name: '重复' } });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.CONFLICT } });

    // 外键不存在 → 422 VALIDATION_ERROR
    const badFk = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/staff', headers: authHeaders(admin), payload: { employeeNo: uniq('E'), name: '无科室', departmentId: 'DEP-00000000000000000000' } });
    expect(badFk.statusCode).toBe(422);
    expect(badFk.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR } });

    // 更新：清空科室（departmentId=null）
    const upd = await h.app.inject({
      method: 'PUT',
      url: `/api/v2/master-data/staff/${st.id}`,
      headers: authHeaders(admin),
      payload: { expectedVersion: 1, name: '李四改', departmentId: null, title: '主管技师', isActive: true },
    });
    expect(upd.statusCode, upd.body).toBe(200);
    expect((upd.json() as { data: { item: { name: string; departmentId: string | null; version: number } } }).data.item).toMatchObject({ name: '李四改', departmentId: null, version: 2 });

    // 列表按 departmentId 筛选（更新后已不在该科室）
    const filtered = await h.app.inject({ method: 'GET', url: `/api/v2/master-data/staff?departmentId=${depId}`, headers: sessionCookie(auditor) });
    expect(filtered.statusCode).toBe(200);
    expect((filtered.json() as { meta: { total: number } }).meta.total).toBe(0);
  });

  it('供应商：创建 → 更新 → 编码唯一 409 → 未知字段 400（.strict()）', async () => {
    const code = uniq('S');
    const created = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/suppliers', headers: authHeaders(admin), payload: { code, name: '某医疗设备公司', contactName: '王五', email: 's@example.com' } });
    expect(created.statusCode, created.body).toBe(200);
    const sup = (created.json() as { data: { item: { id: string; code: string } } }).data.item;
    expect(sup.id).toMatch(/^SUP-/);
    const dup = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/suppliers', headers: authHeaders(admin), payload: { code, name: '重复供应商' } });
    expect(dup.statusCode).toBe(409);
    const upd = await h.app.inject({ method: 'PUT', url: `/api/v2/master-data/suppliers/${sup.id}`, headers: authHeaders(admin), payload: { expectedVersion: 1, name: '某医疗设备公司（新）', address: '上海', isActive: true } });
    expect(upd.statusCode, upd.body).toBe(200);
    expect((upd.json() as { data: { item: { name: string; version: number } } }).data.item).toMatchObject({ name: '某医疗设备公司（新）', version: 2 });
    const extra = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/suppliers', headers: authHeaders(admin), payload: { code: uniq('S'), name: 'x', unknownField: true } });
    expect(extra.statusCode).toBe(400);
    const badEmail = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/suppliers', headers: authHeaders(admin), payload: { code: uniq('S'), name: 'x', email: 'bad' } });
    expect(badEmail.statusCode).toBe(400);
  });

  it('字典：种子 5 条可见；新增 (category, code) → 重复 409 → 更新（复合主键自定义乐观锁）→ 过期版本 409 → 停用', async () => {
    const seedList = await h.app.inject({ method: 'GET', url: '/api/v2/master-data/dictionaries?category=device_category&pageSize=100', headers: sessionCookie(viewer) });
    expect(seedList.statusCode).toBe(200);
    const seedBody = seedList.json() as { data: { items: Array<{ code: string; version: number }> }; meta: { total: number } };
    expect(seedBody.meta.total).toBe(5);
    expect(seedBody.data.items.map((d) => d.code).sort()).toEqual(['imaging', 'lab', 'life_support', 'other', 'treatment']);
    expect(seedBody.data.items.every((d) => d.version === 1)).toBe(true);

    const category = `test_cat_${seq}`;
    const created = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/dictionaries', headers: authHeaders(admin), payload: { category, code: 'alpha', label: '测试项 A', sortOrder: 2 } });
    expect(created.statusCode, created.body).toBe(200);
    const item = (created.json() as { data: { item: { category: string; code: string; label: string; version: number } } }).data.item;
    expect(item).toMatchObject({ category, code: 'alpha', label: '测试项 A', version: 1 });

    const dup = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/dictionaries', headers: authHeaders(admin), payload: { category, code: 'alpha', label: '重复' } });
    expect(dup.statusCode).toBe(409);

    const upd = await h.app.inject({ method: 'PUT', url: `/api/v2/master-data/dictionaries/${category}/alpha`, headers: authHeaders(admin), payload: { expectedVersion: 1, label: '测试项 A（改）', sortOrder: 3, isActive: true } });
    expect(upd.statusCode, upd.body).toBe(200);
    expect((upd.json() as { data: { item: { label: string; version: number } } }).data.item).toMatchObject({ label: '测试项 A（改）', version: 2 });

    const stale = await h.app.inject({ method: 'PUT', url: `/api/v2/master-data/dictionaries/${category}/alpha`, headers: authHeaders(admin), payload: { expectedVersion: 1, label: '过期', isActive: true } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });

    const deact = await h.app.inject({ method: 'PUT', url: `/api/v2/master-data/dictionaries/${category}/alpha`, headers: authHeaders(admin), payload: { expectedVersion: 2, label: '测试项 A（改）', isActive: false } });
    expect(deact.statusCode, deact.body).toBe(200);
    expect((deact.json() as { data: { item: { isActive: boolean; version: number } } }).data.item).toMatchObject({ isActive: false, version: 3 });

    const missing = await h.app.inject({ method: 'PUT', url: `/api/v2/master-data/dictionaries/${category}/nope`, headers: authHeaders(admin), payload: { expectedVersion: 1, label: 'x', isActive: true } });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.MASTER_RECORD_NOT_FOUND } });

    const audits = await h.pool.query(`SELECT action FROM audit_logs WHERE entity = 'dictionary' AND entity_id = $1 ORDER BY id`, [`${category}:alpha`]);
    expect(audits.rows.map((r) => r.action)).toEqual(['master.dictionary.create', 'master.dictionary.update', 'master.dictionary.update']);
  });

  it('资产分类：种子 17 条（医械 5 + 非医 6 + 终端 6）；新增（id 即 code，ledgerType 默认 medical）→ 重复 409 → 更新 → 停用；按 ledgerType 筛选', async () => {
    const seed = await h.app.inject({ method: 'GET', url: '/api/v2/master-data/asset-categories?pageSize=100', headers: sessionCookie(engineer) });
    expect(seed.statusCode).toBe(200);
    const seedBody = seed.json() as { data: { items: Array<{ id: string; ledgerType: string }> }; meta: { total: number } };
    expect(seedBody.meta.total).toBe(17);
    expect(seedBody.data.items.filter((c) => c.ledgerType === 'medical').map((c) => c.id).sort()).toEqual(['imaging', 'lab', 'life_support', 'other', 'treatment']);
    expect(seedBody.data.items.filter((c) => c.ledgerType === 'non_medical')).toHaveLength(6);
    expect(seedBody.data.items.filter((c) => c.ledgerType === 'terminal')).toHaveLength(6);

    const nmOnly = await h.app.inject({ method: 'GET', url: '/api/v2/master-data/asset-categories?ledgerType=non_medical&pageSize=100', headers: sessionCookie(engineer) });
    expect(nmOnly.statusCode).toBe(200);
    const nmBody = nmOnly.json() as { data: { items: Array<{ id: string; ledgerType: string }> }; meta: { total: number } };
    expect(nmBody.meta.total).toBe(6);
    expect(nmBody.data.items.every((c) => c.ledgerType === 'non_medical')).toBe(true);

    const id = `cat_${Date.now().toString(36)}`;
    const created = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/asset-categories', headers: authHeaders(admin), payload: { id, name: '超声设备', description: '超声类', sortOrder: 10 } });
    expect(created.statusCode, created.body).toBe(200);
    expect((created.json() as { data: { item: { id: string; name: string; version: number; ledgerType: string } } }).data.item).toMatchObject({ id, name: '超声设备', version: 1, ledgerType: 'medical' });

    const dup = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/asset-categories', headers: authHeaders(admin), payload: { id, name: '重复分类' } });
    expect(dup.statusCode).toBe(409);

    const upd = await h.app.inject({ method: 'PUT', url: `/api/v2/master-data/asset-categories/${id}`, headers: authHeaders(admin), payload: { expectedVersion: 1, name: '超声诊断设备', isActive: false } });
    expect(upd.statusCode, upd.body).toBe(200);
    expect((upd.json() as { data: { item: { name: string; isActive: boolean; version: number; ledgerType: string } } }).data.item).toMatchObject({ name: '超声诊断设备', isActive: false, version: 2, ledgerType: 'medical' });

    const bad = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/asset-categories', headers: authHeaders(admin), payload: { id: 'Bad-Id', name: '非法' } });
    expect(bad.statusCode).toBe(400);
    const badType = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/asset-categories', headers: authHeaders(admin), payload: { id: `cat_${Date.now().toString(36)}x`, name: '非法类型', ledgerType: 'fixed_asset' } });
    expect(badType.statusCode).toBe(400);
  });

  it('幂等重放：同 Idempotency-Key 返回首次结果（replayed=true）且不重复写审计/outbox；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH', async () => {
    const key = `it-md-idem-${Date.now()}`;
    const code = uniq('ID');
    const first = await createDepartment({ code, name: '幂等科室' }, key);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const firstItem = (first.json() as { data: { item: { id: string } } }).data.item;

    const countSql = `SELECT (SELECT count(*)::int FROM audit_logs WHERE entity_id = $1) AS g, (SELECT count(*)::int FROM outbox_events WHERE entity_id = $1) AS o`;
    expect((await h.pool.query(countSql, [firstItem.id])).rows[0]).toEqual({ g: 1, o: 1 });

    const second = await createDepartment({ code, name: '幂等科室' }, key);
    expect(second.statusCode).toBe(200);
    expect(second.headers['idempotency-replayed']).toBe('true');
    expect((second.json() as { data: { item: { id: string } } }).data.item.id).toBe(firstItem.id);
    expect((await h.pool.query(countSql, [firstItem.id])).rows[0]).toEqual({ g: 1, o: 1 });

    const mismatch = await createDepartment({ code, name: '不同名称' }, key);
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.IDEMPOTENCY_MISMATCH } });
  });

  it('权限：master:write 仅 admin；auditor/engineer/viewer 可读但写 403 FORBIDDEN；未登录 401', async () => {
    const anon = await h.app.inject({ method: 'GET', url: '/api/v2/master-data/departments' });
    expect(anon.statusCode).toBe(401);
    expect(anon.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });

    for (const token of [auditor, engineer, viewer]) {
      const list = await h.app.inject({ method: 'GET', url: '/api/v2/master-data/departments', headers: sessionCookie(token) });
      expect(list.statusCode).toBe(200);
      const write = await h.app.inject({ method: 'POST', url: '/api/v2/master-data/departments', headers: authHeaders(token), payload: { code: uniq('X'), name: '越权科室' } });
      expect(write.statusCode).toBe(403);
      expect(write.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'master:write' } } });
    }
    const viewerPut = await h.app.inject({ method: 'PUT', url: '/api/v2/master-data/dictionaries/device_category/imaging', headers: authHeaders(viewer), payload: { expectedVersion: 1, label: 'x', isActive: true } });
    expect(viewerPut.statusCode).toBe(403);
  });
});
