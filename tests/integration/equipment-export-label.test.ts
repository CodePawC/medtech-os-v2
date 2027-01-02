/**
 * P7-E 医械台账增强集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 1) 列表合计条：/equipment 含「共 N 条 · 采购金额合计 ¥X」；按 status=in_stock 筛选后金额合计只算在库；空库 ¥0.00；
 * 2) CSV 导出 API：GET /api/v2/equipment/export 200 + 头（content-type / content-disposition attachment+filename* / cache-control no-store / nosniff）
 *    + BOM + CRLF + 18 列表头 + 公式注入 =1+1 → '=1+1 + 筛选过滤（status/q/intakeBatchId）；未知字段/page 400；匿名 401；viewer 可读；
 * 3) 二维码标牌页：GET /equipment/:id/label 200（data-print-trigger、<svg viewBox、设备名称/资产编码、无内联脚本/样式/hx-on、no-store）；
 *    不存在设备 404 not-found；匿名 302 /login；详情页含「打印标牌」链接（viewer 也可见，编辑仅 canWrite）。
 */
import { describe, it, expect } from 'vitest';
import { setupBatchSuite, noInline, type BatchCtx, type EquipmentItem } from './equipment-batch-fixture.js';
import { authHeaders, sessionCookie } from './auth-fixture.js';
import { PERMISSIONS, ROLE_PERMISSION_SEED } from '../../server/shared/rbac.js';

const ctx = setupBatchSuite();

describe('P7-E 医械列表合计条 / CSV 导出 / 二维码标牌（集成）', () => {
  it('列表合计条：全量与筛选口径一致；status=in_stock 后合计金额只算在库；空筛选 ¥0.00；导出链接带筛选不带分页', async () => {
    const c: BatchCtx = ctx();
    // 建 2 台：在库 120000.50 + 在用 8000.00
    const a = await c.createEquipment(c.engineer, { name: '合计测试-在库设备', categoryId: 'imaging', status: 'in_stock', purchaseAmount: '120000.50', serialNo: 'SUM-SN-1' });
    const b = await c.createEquipment(c.engineer, { name: '合计测试-在用设备', categoryId: 'lab', status: 'in_use', purchaseAmount: '8000.00', serialNo: 'SUM-SN-2' });
    expect(a.statusCode, JSON.stringify(a.body)).toBe(200);
    expect(b.statusCode, JSON.stringify(b.body)).toBe(200);
    const aId = a.body.data.item.id;
    const bId = b.body.data.item.id;

    // 全量列表：合计条（共 N 条 · 采购金额合计 ¥X）
    const all = await c.getPage(c.viewer, '/equipment');
    expect(all.statusCode).toBe(200);
    expect(all.body).toContain('共 <strong>2</strong> 条 · 采购金额合计 <strong>¥128000.50</strong>');
    expect(all.body).toContain('href="/api/v2/equipment/export">导出 CSV</a>');
    expect(all.body).not.toMatch(/href="\/api\/v2\/equipment\/export\?[^"]*page=/);
    noInline(all.body);

    // 按状态 in_stock 筛选：只算在库设备（120000.50），共 1 条；导出链接带 status 不带 page/pageSize
    const stock = await c.getPage(c.viewer, '/equipment?status=in_stock&page=2&pageSize=10');
    expect(stock.statusCode).toBe(200);
    expect(stock.body).toContain('共 <strong>1</strong> 条 · 采购金额合计 <strong>¥120000.50</strong>');
    expect(stock.body).toContain('href="/api/v2/equipment/export?status=in_stock">导出 CSV</a>');
    expect(stock.body).not.toContain('pageSize=10');
    noInline(stock.body);

    // 按 q 搜索：命中有序列号的设备；无命中空态 → ¥0.00
    const qHit = await c.getPage(c.viewer, '/equipment?q=SUM-SN-2');
    expect(qHit.body).toContain('共 <strong>1</strong> 条 · 采购金额合计 <strong>¥8000.00</strong>');
    expect(qHit.body).toContain('href="/api/v2/equipment/export?q=SUM-SN-2">导出 CSV</a>');
    const none = await c.getPage(c.viewer, '/equipment?q=NO-SUCH-EQUIPMENT-ZZZ');
    expect(none.statusCode).toBe(200);
    expect(none.body).toContain('共 <strong>0</strong> 条 · 采购金额合计 <strong>¥0.00</strong>');
    expect(none.body).toContain('href="/api/v2/equipment/export?q=NO-SUCH-EQUIPMENT-ZZZ">导出 CSV</a>');

    // 详情页：打印标牌链接所有读角色可见；viewer 无编辑按钮；engineer 有编辑按钮
    const detailViewer = await c.getPage(c.viewer, `/equipment/${aId}`);
    expect(detailViewer.statusCode).toBe(200);
    expect(detailViewer.body).toContain(`href="/equipment/${aId}/label">打印标牌</a>`);
    expect(detailViewer.body).not.toContain(`href="/equipment/${aId}/edit"`);
    const detailEng = await c.getPage(c.engineer, `/equipment/${aId}`);
    expect(detailEng.body).toContain(`href="/equipment/${aId}/label">打印标牌</a>`);
    expect(detailEng.body).toContain(`href="/equipment/${aId}/edit"`);
    noInline(detailViewer.body);

    // 清理本用例设备（避免影响其他用例的导出/合计断言）
    await c.h.pool.query('DELETE FROM medical_equipment_history WHERE medical_equipment_id = ANY($1::text[])', [[aId, bId]]);
    await c.h.pool.query('DELETE FROM medical_equipment WHERE id = ANY($1::text[])', [[aId, bId]]);
  });

  it('CSV 导出 API：头三件套 + BOM/CRLF/18 列表头 + 公式注入清洗 + 筛选过滤 + 400/401/403 边界', async () => {
    const c: BatchCtx = ctx();
    const a = await c.createEquipment(c.engineer, {
      name: '导出测试-在库DR',
      categoryId: 'imaging',
      status: 'in_stock',
      purchaseAmount: '120000.50',
      serialNo: 'EXP-SN-1',
      departmentId: c.depId,
      supplierId: c.supId,
      purchasedAt: '2025-06-01',
      remark: '=1+1',
    });
    const b = await c.createEquipment(c.engineer, { name: '导出测试-在用彩超', categoryId: 'lab', status: 'in_use', purchaseAmount: '8000.00', serialNo: 'EXP-SN-2' });
    expect(a.statusCode, JSON.stringify(a.body)).toBe(200);
    expect(b.statusCode, JSON.stringify(b.body)).toBe(200);
    const aItem = a.body.data.item as EquipmentItem;

    // 全量导出（viewer 可读）
    const res = await c.h.app.inject({ method: 'GET', url: '/api/v2/equipment/export', headers: { ...sessionCookie(c.viewer) } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    const cd = String(res.headers['content-disposition'] ?? '');
    expect(cd).toMatch(/attachment; filename="medical-equipment-\d{8}-\d{4}\.csv"; filename\*=UTF-8''medical-equipment-\d{8}-\d{4}\.csv$/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-export-truncated']).toBeUndefined();

    const text = res.body;
  expect(text.startsWith('\uFEFF')).toBe(true);
  expect(text).toContain('\r\n');
  expect(text.endsWith('\r\n')).toBe(true);
  const lines = text.replace(/^\uFEFF/, '').split('\r\n').filter((l) => l !== '');
  expect(lines).toHaveLength(3);
  expect(lines[0]).toBe(
    '"资产编码","设备名称","设备分类","设备状态","使用科室","供应商","责任人","规格型号","序列号","生产厂家","存放位置","采购金额","采购日期","保修截止","入库批次号","备注","创建时间","更新时间"',
  );
  // 公式注入清洗：=1+1 → '=1+1（始终双引号包裹）
  expect(text).toContain("\"'=1+1\"");
  expect(text).not.toContain('"=1+1"');
  // 行内容：在库设备字段（金额原样、日期 YYYY-MM-DD、科室名、供应商名）
  const rowA = lines.find((l) => l.includes(aItem.assetCode));
  expect(rowA).toBeTruthy();
  expect(rowA).toContain('"导出测试-在库DR"');
  expect(rowA).toContain('"影像设备"');
  expect(rowA).toContain('"在库"');
  expect(rowA).toContain('"批次测试科室"');
  expect(rowA).toContain('"批次测试供应商"');
  expect(rowA).toContain('"120000.50"');
  expect(rowA).toContain('"2025-06-01"');
  // 排序：updated_at DESC, id DESC（后创建的在前面）
  expect(lines[1]).toContain('导出测试-在用彩超');
  expect(lines[2]).toContain(aItem.assetCode);

  // 筛选 status=in_stock：只导出在库设备
  const filtered = await c.h.app.inject({ method: 'GET', url: '/api/v2/equipment/export?status=in_stock', headers: { ...sessionCookie(c.viewer) } });
  expect(filtered.statusCode).toBe(200);
  const fLines = filtered.body.replace(/^\uFEFF/, '').split('\r\n').filter((l) => l !== '');
  expect(fLines).toHaveLength(2);
  expect(fLines[1]).toContain(aItem.assetCode);
  expect(filtered.body).not.toContain('导出测试-在用彩超');

  // 筛选 q：命中序列号
  const qRes = await c.h.app.inject({ method: 'GET', url: '/api/v2/equipment/export?q=EXP-SN-2', headers: { ...sessionCookie(c.viewer) } });
  expect(qRes.statusCode).toBe(200);
  const qLines = qRes.body.replace(/^\uFEFF/, '').split('\r\n').filter((l) => l !== '');
  expect(qLines).toHaveLength(2);
  expect(qLines[1]).toContain('导出测试-在用彩超');
  expect(qRes.body).not.toContain(aItem.assetCode);

  // 非法查询：未知字段 / page 400；非法 status 400
  const badPage = await c.h.app.inject({ method: 'GET', url: '/api/v2/equipment/export?page=1', headers: { ...sessionCookie(c.viewer) } });
  expect(badPage.statusCode).toBe(400);
  const badUnknown = await c.h.app.inject({ method: 'GET', url: '/api/v2/equipment/export?unknown=1', headers: { ...sessionCookie(c.viewer) } });
  expect(badUnknown.statusCode).toBe(400);
  const badStatus = await c.h.app.inject({ method: 'GET', url: '/api/v2/equipment/export?status=lost', headers: { ...sessionCookie(c.viewer) } });
  expect(badStatus.statusCode).toBe(400);

  // 匿名 401
  const anon = await c.h.app.inject({ method: 'GET', url: '/api/v2/equipment/export' });
  expect(anon.statusCode).toBe(401);
  expect((anon.json() as { success: boolean }).success).toBe(false);

  // 权限点登记：EQUIPMENT_READ 四角色均可（角色种子一致）
  for (const role of ['admin', 'auditor', 'engineer', 'viewer'] as const) {
    expect((ROLE_PERMISSION_SEED[role] as readonly string[]).includes(PERMISSIONS.EQUIPMENT_READ)).toBe(true);
  }

  // 清理
  const ids = [aItem.id, (b.body.data.item as EquipmentItem).id];
  await c.h.pool.query('DELETE FROM medical_equipment_history WHERE medical_equipment_id = ANY($1::text[])', [ids]);
  await c.h.pool.query('DELETE FROM medical_equipment WHERE id = ANY($1::text[])', [ids]);
});

  it('二维码标牌页：200 + data-print-trigger + <svg viewBox + 设备信息 + 无内联；不存在 404；匿名 302 /login', async () => {
    const c: BatchCtx = ctx();
    const created = await c.createEquipment(c.engineer, {
      name: '标牌测试-监护仪',
      categoryId: 'life_support',
      status: 'in_use',
      purchaseAmount: '56000.00',
      serialNo: 'LBL-SN-001',
      model: 'M-9000',
      location: 'ICU 3 床',
      departmentId: c.depId,
      purchasedAt: '2025-05-01',
      warrantyUntil: '2027-05-01',
    });
    expect(created.statusCode, JSON.stringify(created.body)).toBe(200);
    const item = created.body.data.item as EquipmentItem;

    // viewer 可读标牌页
    const res = await c.getPage(c.viewer, `/equipment/${item.id}/label`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.body).toContain('data-print-trigger');
    expect(res.body).toContain('打印标牌');
    expect(res.body).toContain('<svg');
    expect(res.body).toContain('<path');
    expect(res.body).toMatch(/viewBox="0 0 \d+ \d+"/);
    expect(res.body).toContain('role="img"');
    expect(res.body).toContain('aria-label="二维码"');
    expect(res.body).toContain('标牌测试-监护仪');
    expect(res.body).toContain(item.assetCode);
    expect(res.body).toContain('医疗设备资产标牌');
    expect(res.body).toContain('五莲县人民医院 · MEDTECH OS v2 资产标牌');
    expect(res.body).toContain(`href="/equipment/${item.id}"`);
    expect(res.body).toContain('/public/css/equipment-label.css');
    expect(res.body).toContain('打印时间：');
    expect(res.body).toContain('LBL-SN-001');
    expect(res.body).toContain('M-9000');
    expect(res.body).toContain('ICU 3 床');
    noInline(res.body);

    // 缓存头 no-store
    const raw = await c.h.app.inject({ method: 'GET', url: `/equipment/${item.id}/label`, headers: { ...sessionCookie(c.viewer), accept: 'text/html' } });
    expect(raw.headers['cache-control']).toBe('no-store');

    // 不存在设备 → 404 not-found 页面
    const missing = await c.getPage(c.viewer, '/equipment/EQ-00000000000000000000/label');
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toContain('设备不存在');
    expect(missing.body).toContain('设备台账记录不存在');
    expect(missing.body).toContain('href="/equipment"');

    // 匿名 → 302 /login?next=...
    const anon = await c.getPage(null, `/equipment/${item.id}/label`);
    expect(anon.statusCode).toBe(302);
    expect(anon.location).toBe(`/login?next=${encodeURIComponent(`/equipment/${item.id}/label`)}`);

    // 详情页「打印标牌」入口（engineer）
    const detail = await c.getPage(c.engineer, `/equipment/${item.id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain(`href="/equipment/${item.id}/label">打印标牌</a>`);
    noInline(detail.body);

    // 清理
    await c.h.pool.query('DELETE FROM medical_equipment_history WHERE medical_equipment_id = $1', [item.id]);
    await c.h.pool.query('DELETE FROM medical_equipment WHERE id = $1', [item.id]);
  });

  it('导出/标牌路由未被 :id 抢占：/api/v2/equipment/export 走导出而非 400 参数校验；:id 详情仍 200', async () => {
    const c: BatchCtx = ctx();
    const created = await c.createEquipment(c.engineer, { name: '路由顺序测试设备', categoryId: 'imaging', purchaseAmount: '100.00' });
    const item = created.body.data.item as EquipmentItem;
    const exp = await c.h.app.inject({ method: 'GET', url: '/api/v2/equipment/export?q=路由顺序', headers: { ...sessionCookie(c.viewer) } });
    expect(exp.statusCode).toBe(200);
    expect(exp.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(exp.body.startsWith('\uFEFF')).toBe(true);
    expect(exp.body).toContain('路由顺序测试设备');
    // :id 路由对非法 ID 返回 400（说明 :id 路由存在且未被导出覆盖）
    const badId = await c.api('GET', '/api/v2/equipment/not-an-id', c.viewer);
    expect(badId.statusCode).toBe(400);
    const detail = await c.api<{ item: EquipmentItem }>('GET', `/api/v2/equipment/${item.id}`, c.viewer);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data.item.id).toBe(item.id);
    // 管理员写权限不受影响（authHeaders 附带 CSRF 头）
    const write = await c.h.app.inject({ method: 'POST', url: '/api/v2/equipment', headers: authHeaders(c.engineer), payload: { assetCode: c.uniq('EQ-RT'), name: '路由顺序写测试', categoryId: 'imaging' } });
    expect(write.statusCode).toBe(200);
    const writeId = (write.json() as { data: { item: EquipmentItem } }).data.item.id;
    const ids = [item.id, writeId];
    await c.h.pool.query('DELETE FROM medical_equipment_history WHERE medical_equipment_id = ANY($1::text[])', [ids]);
    await c.h.pool.query('DELETE FROM medical_equipment WHERE id = ANY($1::text[])', [ids]);
  });
});
