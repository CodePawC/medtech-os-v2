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


describe('inspections API：巡检计划', () => {
  it('创建计划（version=1 active；审计/outbox 同事务）；详情/列表可见；编辑替换巡检项；启停', async () => {
    const name = uniqueName('计划');
    const beforeAudit = await auditCount(h.pool, `entity = 'inspection_plan' AND action = 'inspections.plan_create'`, []);
    const beforeOutbox = await outboxCount(h.pool, `entity = 'inspection_plan' AND event_type = 'inspection_plan.created'`, []);
    const plan = await createPlan({ name, frequency: 'weekly', description: '每周巡检', items: [{ label: ' 外观 ', requiredItem: true }, { label: '电源' }] });
    expect(plan).toMatchObject({
      name,
      equipmentId: c.equipmentId,
      equipmentName: '巡检夹具 DR 主机',
      frequency: 'weekly',
      frequencyLabel: '每周',
      description: '每周巡检',
      status: 'active',
      statusLabel: '启用',
      version: 1,
    });
    expect(plan.id).toMatch(/^IP-[a-f0-9]{20}$/);
    expect(plan.items).toEqual([
      { seq: 1, label: '外观', requiredItem: true },
      { seq: 2, label: '电源', requiredItem: true },
    ]);
    expect(plan.createdAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'inspection_plan' AND entity_id = $1 AND action = 'inspections.plan_create' AND entity_version = 1`, [plan.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_plan' AND entity_id = $1 AND event_type = 'inspection_plan.created' AND entity_version = 1`, [plan.id])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'inspection_plan' AND action = 'inspections.plan_create'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `entity = 'inspection_plan' AND event_type = 'inspection_plan.created'`, [])).toBe(beforeOutbox + 1);

    const detail = await call<{ item: PlanItemView }>('GET', `/api/v2/inspections/plans/${plan.id}`, viewer);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ id: plan.id, name, version: 1, items: plan.items });

    const list = await call<{ items: PlanItemView[] }>('GET', `/api/v2/inspections/plans?q=${encodeURIComponent(name)}&status=active&frequency=weekly`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([plan.id]);
    const empty = await call<{ items: PlanItemView[] }>('GET', `/api/v2/inspections/plans?q=${encodeURIComponent(name)}&status=inactive`, viewer);
    expect(empty.body.data!.items).toEqual([]);

    // 编辑（expectedVersion=1 → 2）：替换巡检项，换设备
    const upd = await call<{ item: PlanItemView }>('PUT', `/api/v2/inspections/plans/${plan.id}`, engineer, {
      expectedVersion: 1,
      name: `${name}-改`,
      equipmentId: c.equipment2Id,
      frequency: 'daily',
      description: '改为每日',
      items: [{ label: '新巡检项一', requiredItem: true }, { label: '新巡检项二', requiredItem: false }, { label: '新巡检项三' }],
    });
    expect(upd.statusCode, JSON.stringify(upd.body)).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ name: `${name}-改`, equipmentId: c.equipment2Id, frequency: 'daily', description: '改为每日', status: 'active', version: 2 });
    expect(upd.body.data!.item.items.map((i) => [i.seq, i.label, i.requiredItem])).toEqual([
      [1, '新巡检项一', true],
      [2, '新巡检项二', false],
      [3, '新巡检项三', true],
    ]);
    expect(await auditCount(h.pool, `entity = 'inspection_plan' AND entity_id = $1 AND action = 'inspections.plan_update' AND entity_version = 2`, [plan.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_plan' AND entity_id = $1 AND event_type = 'inspection_plan.updated' AND entity_version = 2`, [plan.id])).toBe(1);

    // 旧版本 → 409 VERSION_CONFLICT
    const stale = await call('PUT', `/api/v2/inspections/plans/${plan.id}`, engineer, { expectedVersion: 1, name: '旧', equipmentId: c.equipmentId, items: [{ label: 'x' }] });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error!.code).toBe(ERROR_CODES.VERSION_CONFLICT);

    // 停用 → inactive (version 3)；再次停用幂等更新 version 4？——状态字段允许直接设置
    const off = await call<{ item: PlanItemView }>('POST', `/api/v2/inspections/plans/${plan.id}/status`, engineer, { expectedVersion: 2, status: 'inactive' });
    expect(off.statusCode, JSON.stringify(off.body)).toBe(200);
    expect(off.body.data!.item).toMatchObject({ status: 'inactive', statusLabel: '停用', version: 3 });
    expect(await auditCount(h.pool, `entity = 'inspection_plan' AND entity_id = $1 AND action = 'inspections.plan_status' AND entity_version = 3`, [plan.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_plan' AND entity_id = $1 AND event_type = 'inspection_plan.status_changed' AND entity_version = 3`, [plan.id])).toBe(1);
    // 停用计划不可生成任务 → 422
    const badTask = await call('POST', '/api/v2/inspections/tasks', engineer, { planId: plan.id, equipmentId: c.equipmentId, assigneeId: c.engineerUserId, title: '停用计划任务', dueAt: futureDue() });
    expect(badTask.statusCode).toBe(422);
    expect(badTask.body.error!.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    // 重新启用
    const on = await call<{ item: PlanItemView }>('POST', `/api/v2/inspections/plans/${plan.id}/status`, admin, { expectedVersion: 3, status: 'active' });
    expect(on.statusCode).toBe(200);
    expect(on.body.data!.item).toMatchObject({ status: 'active', version: 4 });
  });

  it('计划校验/错误：400、404 INSPECTION_PLAN_NOT_FOUND、FK 不存在 422、旧版本 409、未知字段 400', async () => {
    const bad = await call('POST', '/api/v2/inspections/plans', admin, { name: 'x', equipmentId: c.equipmentId, items: [] });
    expect(bad.statusCode).toBe(400);
    const extra = await call('POST', '/api/v2/inspections/plans', admin, { name: 'x', equipmentId: c.equipmentId, items: [{ label: 'a' }], extra: 1 });
    expect(extra.statusCode).toBe(400);
    const nf = await call('GET', '/api/v2/inspections/plans/IP-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error!.code).toBe(ERROR_CODES.INSPECTION_PLAN_NOT_FOUND);
    const nfPut = await call('PUT', '/api/v2/inspections/plans/IP-00000000000000000000', admin, { expectedVersion: 1, name: 'x', equipmentId: c.equipmentId, items: [{ label: 'a' }] });
    expect(nfPut.statusCode).toBe(404);
    expect(nfPut.body.error!.code).toBe(ERROR_CODES.INSPECTION_PLAN_NOT_FOUND);
    const badFk = await call('POST', '/api/v2/inspections/plans', admin, { name: 'x', equipmentId: 'EQ-NOT-EXIST-000001', items: [{ label: 'a' }] });
    expect(badFk.statusCode).toBe(422);
    expect(badFk.body.error!.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect(badFk.body.error!.details).toMatchObject({ field: 'equipmentId' });
    const badId = await call('GET', '/api/v2/inspections/plans/IP-bad', admin);
    expect(badId.statusCode).toBe(400);
  });

  it('幂等：Idempotency-Key 重放返回首次计划（replayed=true），不重复写审计/outbox；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH', async () => {
    const key = `idem-plan-${Date.now()}`;
    const payload = { name: uniqueName('幂等计划'), equipmentId: c.equipmentId, items: [{ label: '项' }] };
    const first = await call<{ item: PlanItemView }>('POST', '/api/v2/inspections/plans', admin, payload, { 'idempotency-key': key });
    expect(first.statusCode, JSON.stringify(first.body)).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const id = first.body.data!.item.id;
    const replay = await call<{ item: PlanItemView }>('POST', '/api/v2/inspections/plans', admin, payload, { 'idempotency-key': key });
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.body.data!.item.id).toBe(id);
    expect(await auditCount(h.pool, `entity = 'inspection_plan' AND entity_id = $1 AND action = 'inspections.plan_create'`, [id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_plan' AND entity_id = $1`, [id])).toBe(1);
    const mismatch = await call('POST', '/api/v2/inspections/plans', admin, { ...payload, name: '不同载荷' }, { 'idempotency-key': key });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error!.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
  });
});

describe('inspections API：巡检任务', () => {
  it('关联启用计划创建任务：复制计划设备与巡检项；开始 → 完成（提交全部结果，必检项不可 na）；审计/outbox 每步一条', async () => {
    const plan = await createPlan({ items: [{ label: '外观检查', requiredItem: true }, { label: '线缆检查', requiredItem: false }] });
    const task = await createTask({ planId: plan.id, equipmentId: c.equipment2Id, title: uniqueName('计划任务') });
    expect(task).toMatchObject({
      planId: plan.id,
      planName: plan.name,
      equipmentId: plan.equipmentId,
      equipmentName: '巡检夹具 DR 主机',
      assigneeId: c.engineerUserId,
      assigneeName: 'it_engineer',
      status: 'pending',
      statusLabel: '待执行',
      startedAt: null,
      completedAt: null,
      cancelledAt: null,
      cancelReason: '',
      summary: '',
      version: 1,
    });
    expect(task.id).toMatch(/^IT-[a-f0-9]{20}$/);
    expect(task.items.map((i) => [i.seq, i.label, i.requiredItem, i.result, i.resultLabel, i.note])).toEqual([
      [1, '外观检查', true, '', '未检查', ''],
      [2, '线缆检查', false, '', '未检查', ''],
    ]);
    expect(await auditCount(h.pool, `entity = 'inspection_task' AND entity_id = $1 AND action = 'inspections.task_create'`, [task.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_task' AND entity_id = $1 AND event_type = 'inspection_task.created'`, [task.id])).toBe(1);

    // 开始（engineer；expectedVersion=1 → 2）
    const started = await call<{ item: TaskItem }>('POST', `/api/v2/inspections/tasks/${task.id}/start`, engineer, { expectedVersion: 1 });
    expect(started.statusCode, JSON.stringify(started.body)).toBe(200);
    expect(started.body.data!.item).toMatchObject({ status: 'in_progress', statusLabel: '执行中', version: 2 });
    expect(started.body.data!.item.startedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'inspection_task' AND entity_id = $1 AND action = 'inspections.task_start' AND entity_version = 2`, [task.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_task' AND entity_id = $1 AND event_type = 'inspection_task.started' AND entity_version = 2`, [task.id])).toBe(1);

    // 必检项标 na → 422 VALIDATION_ERROR
    const na = await call('POST', `/api/v2/inspections/tasks/${task.id}/complete`, engineer, { expectedVersion: 2, summary: 'x', items: [{ seq: 1, result: 'na' }, { seq: 2, result: 'ok' }] });
    expect(na.statusCode).toBe(422);
    expect(na.body.error!.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    // 缺少巡检项 → 422
    const missing = await call('POST', `/api/v2/inspections/tasks/${task.id}/complete`, engineer, { expectedVersion: 2, items: [{ seq: 1, result: 'ok' }] });
    expect(missing.statusCode).toBe(422);
    // 不存在的 seq → 422
    const extraSeq = await call('POST', `/api/v2/inspections/tasks/${task.id}/complete`, engineer, { expectedVersion: 2, items: [{ seq: 1, result: 'ok' }, { seq: 2, result: 'ok' }, { seq: 9, result: 'ok' }] });
    expect(extraSeq.statusCode).toBe(422);
    // 旧版本 → 409
    const stale = await call('POST', `/api/v2/inspections/tasks/${task.id}/complete`, engineer, { expectedVersion: 1, items: [{ seq: 1, result: 'ok' }, { seq: 2, result: 'ok' }] });
    expect(stale.statusCode).toBe(409);

    // 完成（engineer；2 → 3）
    const done = await call<{ item: TaskItem }>('POST', `/api/v2/inspections/tasks/${task.id}/complete`, engineer, {
      expectedVersion: 2,
      summary: ' 全部完成 ',
      items: [{ seq: 1, result: 'ok', note: '外观完好' }, { seq: 2, result: 'abnormal', note: '线缆破损' }],
    });
    expect(done.statusCode, JSON.stringify(done.body)).toBe(200);
    expect(done.body.data!.item).toMatchObject({ status: 'completed', statusLabel: '已完成', summary: '全部完成', version: 3 });
    expect(done.body.data!.item.completedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(done.body.data!.item.items).toEqual([
      { seq: 1, label: '外观检查', requiredItem: true, result: 'ok', resultLabel: '正常', note: '外观完好' },
      { seq: 2, label: '线缆检查', requiredItem: false, result: 'abnormal', resultLabel: '异常', note: '线缆破损' },
    ]);
    expect(await auditCount(h.pool, `entity = 'inspection_task' AND entity_id = $1 AND action = 'inspections.task_complete' AND entity_version = 3`, [task.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_task' AND entity_id = $1 AND event_type = 'inspection_task.completed' AND entity_version = 3`, [task.id])).toBe(1);

    // 终态后再开始/完成/取消 → 422 STATE_INVALID_TRANSITION
    for (const [suffix, body] of [['start', { expectedVersion: 3 }], ['complete', { expectedVersion: 3, items: [{ seq: 1, result: 'ok' }, { seq: 2, result: 'ok' }] }], ['cancel', { expectedVersion: 3, cancelReason: '太晚' }]] as const) {
      const r = await call('POST', `/api/v2/inspections/tasks/${task.id}/${suffix}`, admin, body);
      expect(r.statusCode, suffix).toBe(422);
      expect(r.body.error!.code, suffix).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    }
  });

  it('临时任务：不关联计划时用显式 items 或默认 4 项清单；取消（pending → cancelled）后只读', async () => {
    const tmp = await createTask({ items: [{ label: '临时检查项' }] });
    expect(tmp.planId).toBeNull();
    expect(tmp.planName).toBe('');
    expect(tmp.items.map((i) => i.label)).toEqual(['临时检查项']);

    const def = await createTask({ items: undefined });
    expect(def.planId).toBeNull();
    expect(def.items).toHaveLength(4);
    expect(def.items[0]!.label).toBeTruthy();

    // 取消（engineer，pending → cancelled）
    const cancelled = await call<{ item: TaskItem }>('POST', `/api/v2/inspections/tasks/${def.id}/cancel`, engineer, { expectedVersion: 1, cancelReason: '计划调整' });
    expect(cancelled.statusCode, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.data!.item).toMatchObject({ status: 'cancelled', statusLabel: '已取消', cancelReason: '计划调整', version: 2 });
    expect(cancelled.body.data!.item.cancelledAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'inspection_task' AND entity_id = $1 AND action = 'inspections.task_cancel' AND entity_version = 2`, [def.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'inspection_task' AND entity_id = $1 AND event_type = 'inspection_task.cancelled'`, [def.id])).toBe(1);
    const again = await call('POST', `/api/v2/inspections/tasks/${def.id}/start`, engineer, { expectedVersion: 2 });
    expect(again.statusCode).toBe(422);

    // in_progress 也可取消
    const t2 = await createTask();
    const st = await c.startTask(t2.id, 1, engineer);
    expect(st.item.status).toBe('in_progress');
    const c2 = await call<{ item: TaskItem }>('POST', `/api/v2/inspections/tasks/${t2.id}/cancel`, engineer, { expectedVersion: 2, cancelReason: '设备已停用' });
    expect(c2.statusCode).toBe(200);
    expect(c2.body.data!.item).toMatchObject({ status: 'cancelled', version: 3 });
  });

  it('任务校验/错误/权限：非法日期 400、404 INSPECTION_TASK_NOT_FOUND、不可指派对象 422、auditor/viewer 403、匿名 401、列表筛选', async () => {
    const bad = await call('POST', '/api/v2/inspections/tasks', admin, { equipmentId: c.equipmentId, assigneeId: c.engineerUserId, title: 'x', dueAt: 'not-a-date' });
    expect(bad.statusCode).toBe(400);
    const nf = await call('GET', '/api/v2/inspections/tasks/IT-00000000000000000000', admin);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error!.code).toBe(ERROR_CODES.INSPECTION_TASK_NOT_FOUND);
    const nfStart = await call('POST', '/api/v2/inspections/tasks/IT-00000000000000000000/start', admin, { expectedVersion: 1 });
    expect(nfStart.statusCode).toBe(404);
    expect(nfStart.body.error!.code).toBe(ERROR_CODES.INSPECTION_TASK_NOT_FOUND);
    // 不可指派对象（auditor 不是 admin/engineer）→ 422
    const users = await h.pool.query<{ id: string }>(`SELECT id FROM users WHERE username = 'it_auditor'`);
    const badAssignee = await call('POST', '/api/v2/inspections/tasks', admin, { equipmentId: c.equipmentId, assigneeId: users.rows[0]!.id, title: 'x', dueAt: futureDue() });
    expect(badAssignee.statusCode).toBe(422);
    expect(badAssignee.body.error!.details).toMatchObject({ field: 'assigneeId' });

    // 权限：viewer/auditor 可读不可写；engineer 可写；匿名 401
    const title = uniqueName('权限任务');
    const created = await createTask({ title });
    for (const ro of [auditor, viewer]) {
      expect((await call('GET', `/api/v2/inspections/tasks/${created.id}`, ro)).statusCode).toBe(200);
      const denied = await call('POST', '/api/v2/inspections/tasks', ro, { equipmentId: c.equipmentId, assigneeId: c.engineerUserId, title: 'x', dueAt: futureDue() });
      expect(denied.statusCode).toBe(403);
      expect(denied.body.error!.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(denied.body.error!.details).toMatchObject({ requiredPermission: 'inspection:write' });
      expect((await call('POST', `/api/v2/inspections/tasks/${created.id}/start`, ro, { expectedVersion: 1 })).statusCode).toBe(403);
    }
    expect((await call('GET', '/api/v2/inspections/tasks', null)).statusCode).toBe(401);
    expect((await call('POST', '/api/v2/inspections/tasks', null, { equipmentId: c.equipmentId, assigneeId: c.engineerUserId, title: 'x', dueAt: futureDue() })).statusCode).toBe(401);

    // 列表筛选：q/status/assigneeId/equipmentId/planId + 分页
    const list = await call<{ items: TaskItem[] }>('GET', `/api/v2/inspections/tasks?q=${encodeURIComponent(title)}&status=pending&assigneeId=${c.engineerUserId}&equipmentId=${c.equipmentId}`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([created.id]);
    const none = await call<{ items: TaskItem[] }>('GET', `/api/v2/inspections/tasks?q=${encodeURIComponent(title)}&status=completed`, viewer);
    expect(none.body.data!.items).toEqual([]);
    const page = await call<{ items: TaskItem[] }>('GET', '/api/v2/inspections/tasks?page=1&pageSize=1', viewer);
    expect(page.statusCode).toBe(200);
    expect(page.body.data!.items.length).toBeLessThanOrEqual(1);
  });
});

