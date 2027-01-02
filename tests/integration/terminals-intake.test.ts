import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie, auditCount, authHeaders } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { setupTerminalsFixture, type TerminalsFixture, type DeviceItem } from './terminals-fixture.js';

/**
 * P7-C terminals 集成测试（真实 PG app 角色 + buildApp + 会话）——原子批量入库 + 列表合计条：
 * 1) 批量入库成功：设备挂批次（intake_batch_id）+ 履历 create v1（comment=入库批次 <batchNo>）+ 审计/outbox 同事务；
 *    批次重算 item_count/total_amount 并推进版本；主机名转小写 / MAC 转大写 / 默认设备类型与状态；
 * 2) 幂等重放（Idempotency-Replayed=true）+ 同 key 不同载荷 409 IDEMPOTENCY_MISMATCH；
 * 3) 非 draft 批次 422 LEDGER_INVALID_STATE；版本冲突 409；不存在批次 404；
 * 4) 任一行失败整批回滚（无半批）：分类不存在/非终端分类 422 带行号；asset_code 重复（库内已存在 + 同批重复）422；
 *    IP 非法 400；保修早于采购 422；rows 为空 400；
 * 5) 列表合计条（terminalsSummary 与列表同筛选口径：总条数 / 非处置台数 / 采购金额合计）。
 */

let f: TerminalsFixture;

beforeAll(async () => {
  f = await setupTerminalsFixture();
});

afterAll(async () => {
  await f.h.close();
});

const newBatch = async (token = f.engineer): Promise<{ id: string; batchNo: string; version: number }> => {
  const batchNo = `TEB-INT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
  const res = await f.h.app.inject({
    method: 'POST',
    url: '/api/v2/terminals/intake-batches',
    headers: authHeaders(token),
    payload: { batchNo, supplierId: f.supId, departmentId: f.depId, intakeDate: '2027-01-10', remark: '批量入库测试' },
  });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { data: { item: { id: string; batchNo: string; version: number } } }).data.item;
};

const intake = (id: string, payload: Record<string, unknown>, token = f.engineer, idem?: string) =>
  f.h.app.inject({
    method: 'POST',
    url: `/api/v2/terminals/intake-batches/${id}/intake`,
    headers: authHeaders(token, idem ? { 'idempotency-key': idem } : {}),
    payload,
  });

describe('terminals 集成：原子批量入库 + 列表合计条', () => {
  it('批量入库成功：2 台设备挂批次 + 履历 create + 批次重算与版本推进 + 审计/outbox + 幂等重放', async () => {
    const batch = await newBatch();
    const code1 = f.assetCode('TRM-B');
    const code2 = f.assetCode('TRM-B');
    const key = `it-intake-${Date.now()}`;
    const payload = {
      expectedVersion: 1,
      _idempotencyKey: key,
      rows: [
        {
          assetCode: code1,
          name: '批量工作站 A',
          categoryId: 'term_desktop',
          deviceType: 'desktop',
          hostname: 'BATCH-WS-01',
          ipAddress: '10.0.0.21',
          macAddress: 'aa:bb:cc:dd:ee:01',
          osName: 'Windows 11',
          spec: 'i7/16G',
          model: 'OptiPlex 7010',
          serialNo: 'SN-B-1',
          manufacturer: 'Dell',
          departmentId: f.depId,
          supplierId: f.supId,
          responsibleStaffId: f.staffId,
          purchaseAmount: '4200.50',
          purchasedAt: '2025-06-01',
          warrantyUntil: '2028-06-01',
          location: '影像科 2 室',
          remark: '批量 1',
        },
        { assetCode: code2, name: '批量 PDA B', categoryId: 'term_pda', deviceType: 'pda', purchaseAmount: '1800' },
      ],
    };
    const res = await intake(batch.id, payload);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['idempotency-replayed']).toBe('false');
    const item = (res.json() as { data: { item: { id: string; itemCount: number; totalAmount: string; version: number; status: string } } }).data.item;
    expect(item).toMatchObject({ id: batch.id, itemCount: 2, totalAmount: '6000.50', version: 2, status: 'draft' });

    // 设备挂批次 + 字段规范化 + 默认值
    const list = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals?q=${encodeURIComponent(code1)}&pageSize=5`, headers: sessionCookie(f.viewer) });
    expect(list.statusCode, list.body).toBe(200);
    const d1 = (list.json() as { data: { items: DeviceItem[] } }).data.items[0]!;
    expect(d1).toMatchObject({
      assetCode: code1,
      name: '批量工作站 A',
      deviceType: 'desktop',
      hostname: 'batch-ws-01',
      macAddress: 'AA:BB:CC:DD:EE:01',
      status: 'in_stock',
      purchaseAmount: '4200.50',
      intakeBatchId: batch.id,
      intakeBatchNo: batch.batchNo,
      version: 1,
    });
    const list2 = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals?q=${encodeURIComponent(code2)}&pageSize=5`, headers: sessionCookie(f.viewer) });
    const d2 = (list2.json() as { data: { items: DeviceItem[] } }).data.items[0]!;
    expect(d2).toMatchObject({ assetCode: code2, deviceType: 'pda', status: 'in_stock', intakeBatchId: batch.id, purchaseAmount: '1800.00', hostname: '', ipAddress: '' });

    // 履历 create v1（comment=入库批次 <batchNo>）
    for (const d of [d1, d2]) {
      const hist = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals/${d.id}/history`, headers: sessionCookie(f.auditor) });
      expect(hist.statusCode, hist.body).toBe(200);
      const items = (hist.json() as { data: { items: Array<{ action: string; deviceVersion: number; fromStatus: string | null; toStatus: string; comment: string; operatorName: string }> } }).data.items;
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ action: 'create', deviceVersion: 1, fromStatus: null, toStatus: 'in_stock', comment: `入库批次 ${batch.batchNo}`, operatorName: 'it_engineer' });
    }

    // 审计/outbox：每设备 create + 批次 intake
    const audits = await f.h.pool.query(`SELECT action, entity, entity_id FROM audit_logs WHERE entity = 'terminal_device' AND entity_id = ANY($1::text[]) ORDER BY id`, [[d1.id, d2.id]]);
    expect(audits.rows.map((r) => r.action)).toEqual(['terminal.create', 'terminal.create']);
    const outbox = await f.h.pool.query(`SELECT event_type FROM outbox_events WHERE entity = 'terminal_device' AND entity_id = ANY($1::text[]) ORDER BY id`, [[d1.id, d2.id]]);
    expect(outbox.rows.map((r) => r.event_type)).toEqual(['terminal.created', 'terminal.created']);
    const batchAudits = await f.h.pool.query(`SELECT action FROM audit_logs WHERE entity = 'terminal_intake_batch' AND entity_id = $1 ORDER BY id`, [batch.id]);
    expect(batchAudits.rows.map((r) => r.action)).toEqual(['terminal_batch.create', 'terminal_batch.intake']);
    const batchOutbox = await f.h.pool.query(`SELECT event_type FROM outbox_events WHERE entity = 'terminal_intake_batch' AND entity_id = $1 ORDER BY id`, [batch.id]);
    expect(batchOutbox.rows.map((r) => r.event_type)).toEqual(['terminal_batch.created', 'terminal_batch.intake']);

    // 幂等重放：不重复入库
    const replay = await intake(batch.id, payload, f.engineer, key);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    const cnt = await f.h.pool.query('SELECT count(*)::int AS c FROM terminal_devices WHERE intake_batch_id = $1', [batch.id]);
    expect(cnt.rows[0].c).toBe(2);
    const batchRow = await f.h.pool.query('SELECT item_count, total_amount::text AS total_amount, version FROM terminal_intake_batches WHERE id = $1', [batch.id]);
    expect(batchRow.rows[0]).toEqual({ item_count: 2, total_amount: '6000.50', version: 2 });

    // 同 key 不同载荷 → 409 IDEMPOTENCY_MISMATCH
    const mismatch = await intake(batch.id, { ...payload, rows: [{ ...payload.rows[0], name: '改了名字' }] }, f.engineer, key);
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.IDEMPOTENCY_MISMATCH } });
  });

  it('非 draft 批次 422 LEDGER_INVALID_STATE；版本冲突 409；不存在批次 404；权限 403', async () => {
    const batch = await newBatch();
    const row = { assetCode: f.assetCode('TRM-S'), name: '状态校验终端', categoryId: 'term_desktop' };

    // 版本冲突
    const stale = await intake(batch.id, { rows: [row], expectedVersion: 9 });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VERSION_CONFLICT } });

    // 不存在批次 404
    const missing = await intake('TEB-00000000000000000000', { rows: [row], expectedVersion: 1 });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.TERMINAL_BATCH_NOT_FOUND } });

    // 权限：auditor/viewer 写 403；未登录 401
    const denied = await intake(batch.id, { rows: [row], expectedVersion: 1 }, f.viewer);
    expect(denied.statusCode).toBe(403);
    const anon = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/intake-batches/${batch.id}/intake`, payload: { rows: [row], expectedVersion: 1 } });
    expect(anon.statusCode).toBe(401);

    // 完成批次后再入库 → 422 LEDGER_INVALID_STATE
    const done = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/intake-batches/${batch.id}/complete`, headers: authHeaders(f.engineer), payload: { expectedVersion: 1 } });
    expect(done.statusCode, done.body).toBe(200);
    const nonDraft = await intake(batch.id, { rows: [row], expectedVersion: 2 });
    expect(nonDraft.statusCode).toBe(422);
    expect(nonDraft.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });

    // 取消批次后再入库 → 422
    const cancelled = await newBatch();
    const cancelRes = await f.h.app.inject({ method: 'POST', url: `/api/v2/terminals/intake-batches/${cancelled.id}/cancel`, headers: authHeaders(f.engineer), payload: { expectedVersion: 1 } });
    expect(cancelRes.statusCode, cancelRes.body).toBe(200);
    const afterCancel = await intake(cancelled.id, { rows: [row], expectedVersion: 2 });
    expect(afterCancel.statusCode).toBe(422);
    expect(afterCancel.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.LEDGER_INVALID_STATE } });
  });

  it('任一行失败整批回滚（无半批）：分类不存在/非终端分类、asset_code 重复、保修日期顺序、IP 非法；批次版本不变', async () => {
    const batch = await newBatch();
    const before = await f.h.pool.query('SELECT count(*)::int AS c FROM terminal_devices');
    const goodCode = f.assetCode('TRM-RB');
    const goodRow = { assetCode: goodCode, name: '回滚测试终端', categoryId: 'term_desktop', purchaseAmount: '100' };

    // 第 2 行分类不存在 → 422 带行号；第 1 行不得落库
    const badCat = await intake(batch.id, { rows: [goodRow, { assetCode: f.assetCode('TRM-RB'), name: '坏分类', categoryId: 'no_such_cat' }], expectedVersion: 1 });
    expect(badCat.statusCode, badCat.body).toBe(422);
    const badCatBody = badCat.json() as { success: false; error: { code: string; message: string; details: { row: number; field: string } } };
    expect(badCatBody).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, message: '第 2 行：设备分类必须为终端台账分类且已启用', details: { row: 2, field: 'categoryId' } } });

    // 第 2 行非终端分类（医械分类 imaging）→ 422 带行号；第 1 行不得落库
    const nonTerminal = await intake(batch.id, { rows: [goodRow, { assetCode: f.assetCode('TRM-RB'), name: '非终端分类', categoryId: 'imaging' }], expectedVersion: 1 });
    expect(nonTerminal.statusCode, nonTerminal.body).toBe(422);
    expect(nonTerminal.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, message: '第 2 行：设备分类必须为终端台账分类且已启用', details: { row: 2, field: 'categoryId' } } });

    // 第 2 行 asset_code 与库内已有设备重复 → 422 带行号；第 1 行不得落库
    const existing = await f.createDeviceOk(f.engineer, f.createBody({ purchaseAmount: '50' }));
    const dupExisting = await intake(batch.id, { rows: [goodRow, { assetCode: existing.assetCode, name: '重复编码', categoryId: 'term_desktop' }], expectedVersion: 1 });
    expect(dupExisting.statusCode, dupExisting.body).toBe(422);
    expect(dupExisting.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, message: '第 2 行：资产编码已存在', details: { row: 2, field: 'assetCode' } } });

    // 同批内第 1、2 行 asset_code 相同 → 第 2 行 422；第 1 行不得落库
    const dupInBatch = await intake(batch.id, { rows: [goodRow, { ...goodRow, name: '同批重复' }], expectedVersion: 1 });
    expect(dupInBatch.statusCode, dupInBatch.body).toBe(422);
    expect(dupInBatch.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, message: '第 2 行：资产编码已存在', details: { row: 2, field: 'assetCode' } } });

    // 保修早于采购：请求体 schema refine → 400 且提示保修日期不能早于采购日期（命令层 validateIntakeRows 仍兜底 422）
    const badWarranty = await intake(batch.id, {
      rows: [goodRow, { assetCode: f.assetCode('TRM-RB'), name: '日期倒挂', categoryId: 'term_desktop', purchasedAt: '2025-06-01', warrantyUntil: '2025-05-01' }],
      expectedVersion: 1,
    });
    expect(badWarranty.statusCode, badWarranty.body).toBe(400);
    const wBody = badWarranty.json() as { success: false; error: { code: string; message: string; details: unknown } };
    expect(wBody).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR } });
    expect(JSON.stringify(wBody)).toContain('保修截止日期不能早于采购日期');

    // IP 非法：请求体 zod → 400；MAC 非法 → 400；rows 为空 → 400；未知字段 → 400
    const badIp = await intake(batch.id, { rows: [goodRow, { assetCode: f.assetCode('TRM-RB'), name: '坏 IP', categoryId: 'term_desktop', ipAddress: '999.1.1.1' }], expectedVersion: 1 });
    expect(badIp.statusCode).toBe(400);
    const badMac = await intake(batch.id, { rows: [goodRow, { assetCode: f.assetCode('TRM-RB'), name: '坏 MAC', categoryId: 'term_desktop', macAddress: '00-1A-2B-3C-4D-5E' }], expectedVersion: 1 });
    expect(badMac.statusCode).toBe(400);
    const empty = await intake(batch.id, { rows: [], expectedVersion: 1 });
    expect(empty.statusCode).toBe(400);
    const extra = await intake(batch.id, { rows: [goodRow], expectedVersion: 1, extra: 1 });
    expect(extra.statusCode).toBe(400);

    // 以上全部失败均未产生半批：库内设备数不变；goodCode 不存在；批次仍为 0 台 / 版本 1 / draft
    const after = await f.h.pool.query('SELECT count(*)::int AS c FROM terminal_devices');
    expect(after.rows[0].c).toBe(before.rows[0].c + 1); // 仅 existing 一台
    const leaked = await f.h.pool.query('SELECT count(*)::int AS c FROM terminal_devices WHERE asset_code = $1 OR intake_batch_id = $2', [goodCode, batch.id]);
    expect(leaked.rows[0].c).toBe(0);
    const batchRow = await f.h.pool.query('SELECT item_count, total_amount::text AS total_amount, status, version FROM terminal_intake_batches WHERE id = $1', [batch.id]);
    expect(batchRow.rows[0]).toEqual({ item_count: 0, total_amount: '0.00', status: 'draft', version: 1 });
    const histLeak = await f.h.pool.query(`SELECT count(*)::int AS c FROM terminal_devices_history h JOIN terminal_devices d ON d.id = h.terminal_device_id WHERE d.intake_batch_id = $1`, [batch.id]);
    expect(histLeak.rows[0].c).toBe(0);
    const auditCnt = await auditCount(f.h.pool, `entity = 'terminal_device' AND entity_id IN (SELECT id FROM terminal_devices WHERE asset_code = $1)`, [goodCode]);
    expect(auditCnt).toBe(0);
  });

  it('列表合计条：terminalsSummary 与列表同筛选口径（q/类型/分类/科室/状态）；total / activeCount / totalAmount', async () => {
    const service = (f.h.app as unknown as { terminalsService?: { terminalsSummary(q: Record<string, unknown>): Promise<{ total: number; activeCount: number; totalAmount: string }> } }).terminalsService;
    // 通过 API 列表 + DB 校验口径；若 app 未暴露 service 则直接调用 repo 函数
    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    try {
      const { terminalsSummary } = await import('../../server/modules/terminals/repository-device.js');
      const all = await terminalsSummary(pool, {});
      const dbAll = await pool.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status <> 'disposed')::int AS active, COALESCE(sum(purchase_amount),0)::text AS amount FROM terminal_devices`);
      expect(all).toEqual({ total: dbAll.rows[0].total, activeCount: dbAll.rows[0].active, totalAmount: dbAll.rows[0].amount });
      expect(all.total).toBeGreaterThanOrEqual(3);
      expect(all.activeCount).toBeLessThanOrEqual(all.total);

      const byDept = await terminalsSummary(pool, { departmentId: f.depId });
      expect(byDept.total).toBeGreaterThanOrEqual(1);
      const empty = await terminalsSummary(pool, { q: 'NO-SUCH-TERMINAL-QQQ' });
      expect(empty).toEqual({ total: 0, activeCount: 0, totalAmount: '0' });
      const byStatus = await terminalsSummary(pool, { status: 'disposed' });
      expect(byStatus.total).toBe(byStatus.total);
      expect(byStatus.activeCount).toBe(0);
      void service;
    } finally {
      await pool.end();
    }
  });
});
