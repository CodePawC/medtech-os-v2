import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupInspections,
  uniqueName,
  futureDue,
  pastDue,
  type InspectionsCtx,
  type PlanItemView,
  type TaskItem,
  type RiskItem,
  type RiskLogItem,
} from './inspections-fixture.js';

/**
 * S5-a inspections API 集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 1) 巡检计划：创建/编辑/启停（版本乐观锁 409、停用后不可生成任务 422）、巡检项校验；
 * 2) 巡检任务：创建（计划复制巡检项 / 临时项 / 默认清单）、开始/完成/取消 状态机，必检项不可不适用；
 * 3) 风险待办：登记 → 开始处理 → 登记整改 → 验证 → 关闭；open 可直接整改；超期预警 overdue 与筛选；
 * 4) 幂等：Idempotency-Key 重放返回首次结果且不重复写审计/outbox；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH；
 * 5) 权限：read 四角色；write admin/engineer；verify/close 仅 admin（engineer 403）；匿名 401；
 * 6) 每步同事务写 audit + outbox（风险另写 inspection_risk_logs）。
 */

let c: InspectionsCtx;
let h: InspectionsCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: InspectionsCtx['call'];
let createPlan: InspectionsCtx['createPlan'];
let createTask: InspectionsCtx['createTask'];
let createRisk: InspectionsCtx['createRisk'];
let riskLogs: InspectionsCtx['riskLogs'];

beforeAll(async () => {
  c = await setupInspections();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createPlan = c.createPlan;
  createTask = c.createTask;
  createRisk = c.createRisk;
  riskLogs = c.riskLogs;
});

afterAll(async () => {
  await h.close();
});


describe('inspections API：风险待办（隐患整改闭环 + 超期预警）', () => {
  it('登记（open，流转日志 create）；开始处理 → 登记整改 → admin 验证 → admin 关闭；每步 version+1、日志/审计/outbox 各一条', async () => {
    const title = uniqueName('风险');
    const risk = await createRisk({ title, severity: 'critical', description: '球管温度过高', dueAt: futureDue(48) });
    expect(risk).toMatchObject({
      taskId: null,
      equipmentId: c.equipmentId,
      equipmentName: '巡检夹具 DR 主机',
      title,
      description: '球管温度过高',
      severity: 'critical',
      severityLabel: '紧急',
      status: 'open',
      statusLabel: '待处理',
      assigneeId: c.engineerUserId,
      assigneeName: 'it_engineer',
      overdue: false,
      processingAt: null,
      rectifiedAt: null,
      verifiedAt: null,
      closedAt: null,
      version: 1,
    });
    expect(risk.id).toMatch(/^IR-[a-f0-9]{20}$/);
    expect(risk.dueAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1 AND action = 'inspections.risk_create'`, [risk.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1 AND event_type = 'inspection_risk.created'`, [risk.id])).toBe(1);

    // 开始处理（engineer，1 → 2）
    const started = await call<{ item: RiskItem }>('POST', `/api/v2/inspection-risks/${risk.id}/start`, engineer, { expectedVersion: 1, note: '已联系厂家' });
    expect(started.statusCode, JSON.stringify(started.body)).toBe(200);
    expect(started.body.data!.item).toMatchObject({ status: 'processing', statusLabel: '处理中', processingNote: '已联系厂家', version: 2 });
    expect(started.body.data!.item.processingAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1 AND action = 'inspections.risk_start' AND entity_version = 2`, [risk.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1 AND event_type = 'inspection_risk.started' AND entity_version = 2`, [risk.id])).toBe(1);

    // 登记整改（engineer，2 → 3）
    const rect = await call<{ item: RiskItem }>('POST', `/api/v2/inspection-risks/${risk.id}/rectify`, engineer, { expectedVersion: 2, rectificationNote: '更换散热风扇' });
    expect(rect.statusCode, JSON.stringify(rect.body)).toBe(200);
    expect(rect.body.data!.item).toMatchObject({
      status: 'rectified', statusLabel: '已整改', rectificationNote: '更换散热风扇', rectifiedBy: c.engineerUserId, rectifiedByName: 'it_engineer', verifyNote: '', version: 3,
    });
    expect(rect.body.data!.item.rectifiedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1 AND action = 'inspections.risk_rectify' AND entity_version = 3`, [risk.id])).toBe(1);

    // engineer 无 inspection:verify → verify/close 403
    const engVerify = await call('POST', `/api/v2/inspection-risks/${risk.id}/verify`, engineer, { expectedVersion: 3, note: '通过' });
    expect(engVerify.statusCode).toBe(403);
    expect(engVerify.body.error!.code).toBe(ERROR_CODES.FORBIDDEN);
    expect(engVerify.body.error!.details).toMatchObject({ requiredPermission: 'inspection:verify' });
    const engClose = await call('POST', `/api/v2/inspection-risks/${risk.id}/close`, engineer, { expectedVersion: 3 });
    expect(engClose.statusCode).toBe(403);

    // 未验证不可关闭 → 422
    const early = await call('POST', `/api/v2/inspection-risks/${risk.id}/close`, admin, { expectedVersion: 3 });
    expect(early.statusCode).toBe(422);
    expect(early.body.error!.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);

    // 验证（admin，3 → 4）
    const verified = await call<{ item: RiskItem }>('POST', `/api/v2/inspection-risks/${risk.id}/verify`, admin, { expectedVersion: 3, note: '复查温度正常' });
    expect(verified.statusCode, JSON.stringify(verified.body)).toBe(200);
    expect(verified.body.data!.item).toMatchObject({
      status: 'verified', statusLabel: '已验证', verifyNote: '复查温度正常', verifiedBy: c.adminUserId, verifiedByName: 'it_admin', version: 4,
    });
    expect(verified.body.data!.item.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1 AND action = 'inspections.risk_verify' AND entity_version = 4`, [risk.id])).toBe(1);

    // 关闭（admin，4 → 5）
    const closed = await call<{ item: RiskItem }>('POST', `/api/v2/inspection-risks/${risk.id}/close`, admin, { expectedVersion: 4, note: '闭环归档' });
    expect(closed.statusCode, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body.data!.item).toMatchObject({ status: 'closed', statusLabel: '已关闭', version: 5 });
    expect(closed.body.data!.item.closedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1 AND action = 'inspections.risk_close' AND entity_version = 5`, [risk.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1 AND event_type = 'inspection_risk.closed' AND entity_version = 5`, [risk.id])).toBe(1);

    // 终态只读：再 start/rectify/verify/close → 422
    for (const [suffix, body] of [['start', { expectedVersion: 5 }], ['rectify', { expectedVersion: 5, rectificationNote: 'x' }], ['verify', { expectedVersion: 5 }], ['close', { expectedVersion: 5 }]] as const) {
      const r = await call('POST', `/api/v2/inspection-risks/${risk.id}/${suffix}`, admin, body);
      expect(r.statusCode, suffix).toBe(422);
      expect(r.body.error!.code, suffix).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    }

    // 流转日志：create/start/rectify/verify/close 共 5 条
    const logs = await riskLogs(risk.id, viewer);
    expect(logs.map((l) => [l.riskVersion, l.action, l.fromStatus, l.toStatus, l.operatorName, l.comment])).toEqual([
      [1, 'create', null, 'open', 'it_admin', title],
      [2, 'start', 'open', 'processing', 'it_engineer', '已联系厂家'],
      [3, 'rectify', 'processing', 'rectified', 'it_engineer', '更换散热风扇'],
      [4, 'verify', 'rectified', 'verified', 'it_admin', '复查温度正常'],
      [5, 'close', 'verified', 'closed', 'it_admin', '闭环归档'],
    ]);
    expect(logs[0]).toMatchObject({ riskId: risk.id, actionLabel: '登记风险', fromStatusLabel: '—', toStatusLabel: '待处理' });
    expect(logs[3]).toMatchObject({ actionLabel: '验证通过', fromStatusLabel: '已整改', toStatusLabel: '已验证' });
    expect(await auditCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1`, [risk.id])).toBe(5);
    expect(await outboxCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1`, [risk.id])).toBe(5);
  });

  it('open 可直接登记整改；关联巡检任务；超期预警 overdue 与筛选（overdue=true）；旧版本 409', async () => {
    const task = await createTask({ title: uniqueName('关联任务') });
    const risk = await createRisk({ taskId: task.id, title: uniqueName('直接整改'), severity: 'low' });
    expect(risk.taskId).toBe(task.id);
    expect(risk.severityLabel).toBe('低');

    // open → rectified（engineer）
    const rect = await call<{ item: RiskItem }>('POST', `/api/v2/inspection-risks/${risk.id}/rectify`, engineer, { expectedVersion: 1, rectificationNote: '现场已处理' });
    expect(rect.statusCode, JSON.stringify(rect.body)).toBe(200);
    expect(rect.body.data!.item).toMatchObject({ status: 'rectified', version: 2 });
    const logs = await riskLogs(risk.id);
    expect(logs.map((l) => [l.action, l.fromStatus, l.toStatus])).toEqual([
      ['create', null, 'open'],
      ['rectify', 'open', 'rectified'],
    ]);

    // 旧版本 → 409 VERSION_CONFLICT
    const stale = await call('POST', `/api/v2/inspection-risks/${risk.id}/verify`, admin, { expectedVersion: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error!.code).toBe(ERROR_CODES.VERSION_CONFLICT);

    // 超期：dueAt 在过去且未 verified/closed → overdue=true；筛选 overdue=true 仅返回超期项
    const overdueRisk = await createRisk({ title: uniqueName('超期风险'), dueAt: pastDue(2) });
    const got = await call<{ item: RiskItem }>('GET', `/api/v2/inspection-risks/${overdueRisk.id}`, viewer);
    expect(got.body.data!.item.overdue).toBe(true);
    const overdueList = await call<{ items: RiskItem[] }>('GET', '/api/v2/inspection-risks?overdue=true&pageSize=100', viewer);
    expect(overdueList.statusCode).toBe(200);
    expect(overdueList.body.data!.items.every((r) => r.overdue)).toBe(true);
    expect(overdueList.body.data!.items.map((r) => r.id)).toContain(overdueRisk.id);
    expect(overdueList.body.data!.items.map((r) => r.id)).not.toContain(risk.id);
    // 超期项整改/验证/关闭后不再超期
    const rect2 = await call<{ item: RiskItem }>('POST', `/api/v2/inspection-risks/${overdueRisk.id}/rectify`, engineer, { expectedVersion: 1, rectificationNote: '已处理' });
    expect(rect2.statusCode).toBe(200);
    expect(rect2.body.data!.item.overdue).toBe(true);
    const ver2 = await call<{ item: RiskItem }>('POST', `/api/v2/inspection-risks/${overdueRisk.id}/verify`, admin, { expectedVersion: 2 });
    expect(ver2.statusCode).toBe(200);
    expect(ver2.body.data!.item.overdue).toBe(false);

    // 列表筛选：status/severity/q/equipmentId/assigneeId
    const q = await call<{ items: RiskItem[] }>('GET', `/api/v2/inspection-risks?q=${encodeURIComponent('超期风险')}&severity=high&equipmentId=${c.equipmentId}&assigneeId=${c.engineerUserId}`, viewer);
    expect(q.statusCode).toBe(200);
    expect(q.body.data!.items.map((r) => r.id)).toEqual([overdueRisk.id]);
    const verifiedList = await call<{ items: RiskItem[] }>('GET', `/api/v2/inspection-risks?q=${encodeURIComponent('超期风险')}&status=verified`, viewer);
    expect(verifiedList.body.data!.items.map((r) => r.id)).toEqual([overdueRisk.id]);
  });

  it('风险校验/错误/权限/幂等：404 INSPECTION_RISK_NOT_FOUND、不可指派 422、viewer 403、匿名 401、Idempotency-Key 重放', async () => {
    const nf = await call('GET', '/api/v2/inspection-risks/IR-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error!.code).toBe(ERROR_CODES.INSPECTION_RISK_NOT_FOUND);
    const nfLogs = await call('GET', '/api/v2/inspection-risks/IR-00000000000000000000/logs', admin);
    expect(nfLogs.statusCode).toBe(404);
    expect(nfLogs.body.error!.code).toBe(ERROR_CODES.INSPECTION_RISK_NOT_FOUND);
    const nfStart = await call('POST', '/api/v2/inspection-risks/IR-00000000000000000000/start', admin, { expectedVersion: 1 });
    expect(nfStart.statusCode).toBe(404);

    // 关联不存在的任务 → 422
    const badTask = await call('POST', '/api/v2/inspection-risks', admin, { taskId: 'IT-00000000000000000000', equipmentId: c.equipmentId, title: 'x', assigneeId: c.engineerUserId });
    expect(badTask.statusCode).toBe(422);
    expect(badTask.body.error!.details).toMatchObject({ field: 'taskId' });
    // 不可指派对象 → 422
    const users = await h.pool.query<{ id: string }>(`SELECT id FROM users WHERE username = 'it_viewer'`);
    const badAssignee = await call('POST', '/api/v2/inspection-risks', admin, { equipmentId: c.equipmentId, title: 'x', assigneeId: users.rows[0]!.id });
    expect(badAssignee.statusCode).toBe(422);
    expect(badAssignee.body.error!.details).toMatchObject({ field: 'assigneeId' });
    // 校验失败 400
    expect((await call('POST', '/api/v2/inspection-risks', admin, { equipmentId: c.equipmentId, title: '', assigneeId: c.engineerUserId })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/inspection-risks', admin, { equipmentId: c.equipmentId, title: 'x', assigneeId: c.engineerUserId, severity: 'fatal' })).statusCode).toBe(400);

    // 权限：viewer/auditor 可读不可写不可验证
    const risk = await createRisk();
    for (const ro of [auditor, viewer]) {
      expect((await call('GET', `/api/v2/inspection-risks/${risk.id}`, ro)).statusCode).toBe(200);
      expect((await call('GET', `/api/v2/inspection-risks/${risk.id}/logs`, ro)).statusCode).toBe(200);
      const denied = await call('POST', '/api/v2/inspection-risks', ro, { equipmentId: c.equipmentId, title: 'x', assigneeId: c.engineerUserId });
      expect(denied.statusCode).toBe(403);
      expect(denied.body.error!.details).toMatchObject({ requiredPermission: 'inspection:write' });
      expect((await call('POST', `/api/v2/inspection-risks/${risk.id}/start`, ro, { expectedVersion: 1 })).statusCode).toBe(403);
    }
    expect((await call('GET', '/api/v2/inspection-risks', null)).statusCode).toBe(401);
    expect((await call('POST', '/api/v2/inspection-risks', null, { equipmentId: c.equipmentId, title: 'x', assigneeId: c.engineerUserId })).statusCode).toBe(401);

    // 幂等：同 key 重放返回首次风险，不重复写日志/审计/outbox
    const key = `idem-risk-${Date.now()}`;
    const payload = { equipmentId: c.equipmentId, title: uniqueName('幂等风险'), assigneeId: c.engineerUserId };
    const first = await call<{ item: RiskItem }>('POST', '/api/v2/inspection-risks', engineer, payload, { 'idempotency-key': key });
    expect(first.statusCode).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const rid = first.body.data!.item.id;
    const replay = await call<{ item: RiskItem }>('POST', '/api/v2/inspection-risks', engineer, payload, { 'idempotency-key': key });
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.body.data!.item.id).toBe(rid);
    expect(await riskLogs(rid)).toHaveLength(1);
    expect(await auditCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1`, [rid])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_risk' AND entity_id = $1`, [rid])).toBe(1);
    const mismatch = await call('POST', '/api/v2/inspection-risks', engineer, { ...payload, title: '不同' }, { 'idempotency-key': key });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error!.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
  });
});
