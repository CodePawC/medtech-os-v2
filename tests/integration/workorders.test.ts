import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { setupWorkorders, uniqueTitle, type WorkordersCtx, type WorkorderItem, type WorkorderHistoryItem } from './workorders-fixture.js';

/**
 * S3-b workorders 集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 1) 报修 → 派工 → 接单 → 到场 → 完工 → 临床验收 → 关闭 主链路：每步同事务写 workorder_history + audit + outbox；
 * 2) 编辑（仅待派工；expectedVersion 乐观锁；409 VERSION_CONFLICT / 422 STATE_INVALID_TRANSITION）；
 * 3) 取消（待派工/已派工/已接单/已到场可取消；完成后不可取消；取消后只读）；
 * 4) 幂等：Idempotency-Key 重放返回首次结果（不重复写历史/审计/outbox）；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH；
 * 5) 权限：workorder:read 四角色；workorder:write admin/engineer（auditor/viewer 403）；workorder:dispatch 仅 admin/engineer（auditor/viewer 403）；未登录 401；
 * 6) 校验/错误：400、404 WORKORDER_NOT_FOUND、422 非法流转/设备 FK 不存在/派工对象不可派工/取消原因空；
 * 7) 列表筛选 q/status/priority/equipmentId/assignedTo + 分页 meta.total。
 */

let c: WorkordersCtx;
let h: WorkordersCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: WorkordersCtx['call'];
let createWorkorder: WorkordersCtx['createWorkorder'];
let advance: WorkordersCtx['advance'];
let history: WorkordersCtx['history'];

beforeAll(async () => {
  c = await setupWorkorders();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createWorkorder = c.createWorkorder;
  advance = c.advance;
  history = c.history;
});

afterAll(async () => {
  await h.close();
});

describe('workorders API：主链路与取消/编辑', () => {
  it('报修创建（version=1，pending_dispatch，同事务历史+审计+outbox）；列表/详情/历史可见', async () => {
    const title = uniqueTitle('主链路工单');
    const beforeAudit = await auditCount(h.pool, `entity = 'workorder' AND action = 'workorders.create'`, []);
    const beforeOutbox = await outboxCount(h.pool, `entity = 'workorder' AND event_type = 'workorder.created'`, []);
    const created = await createWorkorder({ title, description: '球管无法曝光\n需现场排查', priority: 'high', department: '影像科', contactPhone: '13800000000' });
    expect(created).toMatchObject({
      equipmentId: c.equipmentId,
      equipmentName: '工单夹具 DR 主机',
      reporterId: 'USR-T-ADMIN',
      reporterName: 'it_admin',
      department: '影像科',
      contactPhone: '13800000000',
      title,
      description: '球管无法曝光\n需现场排查',
      priority: 'high',
      priorityLabel: '高',
      status: 'pending_dispatch',
      statusLabel: '待派工',
      assignedTo: null,
      assignedToName: '',
      dispatchNote: '',
      dispatchedAt: null,
      acceptedAt: null,
      arrivedAt: null,
      completedAt: null,
      completionNote: '',
      clinicallyAcceptedAt: null,
      clinicalNote: '',
      closedAt: null,
      cancelledAt: null,
      cancelReason: '',
      version: 1,
    });
    expect(created.id).toMatch(/^WO-[a-f0-9]{20}$/);
    expect(created.createdAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND action = 'workorders.create' AND entity_version = 1`, [created.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND event_type = 'workorder.created' AND entity_version = 1`, [created.id])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'workorder' AND action = 'workorders.create'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `entity = 'workorder' AND event_type = 'workorder.created'`, [])).toBe(beforeOutbox + 1);
    const detail = await call<{ item: WorkorderItem }>('GET', `/api/v2/workorders/${created.id}`, viewer);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ id: created.id, status: 'pending_dispatch', version: 1 });
    const hist = await history(created.id, viewer);
    expect(hist).toHaveLength(1);
    expect(hist[0]).toMatchObject({
      workorderId: created.id,
      workorderVersion: 1,
      action: 'create',
      actionLabel: '报修',
      fromStatus: null,
      fromStatusLabel: '—',
      toStatus: 'pending_dispatch',
      toStatusLabel: '待派工',
      operatorId: 'USR-T-ADMIN',
      operatorName: 'it_admin',
      comment: title,
    });
    const list = await call<{ items: WorkorderItem[] }>('GET', `/api/v2/workorders?q=${encodeURIComponent(title)}`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([created.id]);
  });

  it('完整流转链：派工（admin）→ 接单/到场/完工/临床验收/关闭（engineer）；每步 version+1 且历史/审计/outbox 各一条', async () => {
    const w = await createWorkorder({ title: uniqueTitle('全链路工单') });
    const d = await call<{ item: WorkorderItem }>('POST', `/api/v2/workorders/${w.id}/dispatch`, admin, { expectedVersion: 1, assignedTo: c.engineerUserId, dispatchNote: '请 2 小时内到场' });
    expect(d.statusCode, JSON.stringify(d.body)).toBe(200);
    expect(d.body.data!.item).toMatchObject({ status: 'dispatched', statusLabel: '已派工', assignedTo: c.engineerUserId, assignedToName: 'it_engineer', dispatchNote: '请 2 小时内到场', version: 2 });
    expect(d.body.data!.item.dispatchedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND action = 'workorders.dispatch' AND entity_version = 2`, [w.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND event_type = 'workorder.dispatched' AND entity_version = 2`, [w.id])).toBe(1);

    const a = await call<{ item: WorkorderItem }>('POST', `/api/v2/workorders/${w.id}/accept`, engineer, { expectedVersion: 2 });
    expect(a.statusCode, JSON.stringify(a.body)).toBe(200);
    expect(a.body.data!.item).toMatchObject({ status: 'accepted', statusLabel: '已接单', version: 3 });
    expect(a.body.data!.item.acceptedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    const r = await call<{ item: WorkorderItem }>('POST', `/api/v2/workorders/${w.id}/arrive`, engineer, { expectedVersion: 3 });
    expect(r.statusCode, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data!.item).toMatchObject({ status: 'arrived', statusLabel: '已到场', version: 4 });
    const cp = await call<{ item: WorkorderItem }>('POST', `/api/v2/workorders/${w.id}/complete`, engineer, { expectedVersion: 4, completionNote: '更换球管并校准' });
    expect(cp.statusCode, JSON.stringify(cp.body)).toBe(200);
    expect(cp.body.data!.item).toMatchObject({ status: 'completed', statusLabel: '已完工', completionNote: '更换球管并校准', version: 5 });
    const cl = await call<{ item: WorkorderItem }>('POST', `/api/v2/workorders/${w.id}/clinical-accept`, engineer, { expectedVersion: 5, clinicalNote: '曝光正常，临床验收通过' });
    expect(cl.statusCode, JSON.stringify(cl.body)).toBe(200);
    expect(cl.body.data!.item).toMatchObject({ status: 'clinically_accepted', statusLabel: '临床已验收', clinicalNote: '曝光正常，临床验收通过', version: 6 });
    const closed = await call<{ item: WorkorderItem }>('POST', `/api/v2/workorders/${w.id}/close`, admin, { expectedVersion: 6 });
    expect(closed.statusCode, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body.data!.item).toMatchObject({ status: 'closed', statusLabel: '已关闭', version: 7 });
    expect(closed.body.data!.item.closedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    const hist = await history(w.id);
    expect(hist.map((x) => [x.workorderVersion, x.action, x.fromStatus, x.toStatus])).toEqual([
      [1, 'create', null, 'pending_dispatch'],
      [2, 'dispatch', 'pending_dispatch', 'dispatched'],
      [3, 'accept', 'dispatched', 'accepted'],
      [4, 'arrive', 'accepted', 'arrived'],
      [5, 'complete', 'arrived', 'completed'],
      [6, 'clinical_accept', 'completed', 'clinically_accepted'],
      [7, 'close', 'clinically_accepted', 'closed'],
    ]);
    expect(hist[4]).toMatchObject({ actionLabel: '完工', comment: '更换球管并校准', operatorName: 'it_engineer' });
    expect(hist[6]).toMatchObject({ actionLabel: '关闭', operatorName: 'it_admin' });

    const audits = await h.pool.query<{ action: string }>(`SELECT action FROM audit_logs WHERE entity = 'workorder' AND entity_id = $1 ORDER BY entity_version ASC`, [w.id]);
    expect(audits.rows.map((x) => x.action)).toEqual(['workorders.create', 'workorders.dispatch', 'workorders.accept', 'workorders.arrive', 'workorders.complete', 'workorders.clinical_accept', 'workorders.close']);
    const outs = await h.pool.query<{ event_type: string }>(`SELECT event_type FROM outbox_events WHERE entity = 'workorder' AND entity_id = $1 ORDER BY entity_version ASC`, [w.id]);
    expect(outs.rows.map((x) => x.event_type)).toEqual(['workorder.created', 'workorder.dispatched', 'workorder.accepted', 'workorder.arrived', 'workorder.completed', 'workorder.clinically_accepted', 'workorder.closed']);

    for (const [suffix, payload] of [
      ['dispatch', { expectedVersion: 7, assignedTo: c.engineerUserId }],
      ['accept', { expectedVersion: 7 }],
      ['arrive', { expectedVersion: 7 }],
      ['complete', { expectedVersion: 7 }],
      ['clinical-accept', { expectedVersion: 7 }],
      ['close', { expectedVersion: 7 }],
      ['cancel', { expectedVersion: 7, cancelReason: '晚了' }],
    ] as const) {
      const res = await call('POST', `/api/v2/workorders/${w.id}/${suffix}`, admin, payload);
      expect(res.statusCode, suffix).toBe(422);
      expect(res.body.error?.code, suffix).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    }
    const editClosed = await call('PUT', `/api/v2/workorders/${w.id}`, admin, { expectedVersion: 7, equipmentId: c.equipmentId, title: '改标题', description: '改描述' });
    expect(editClosed.statusCode).toBe(422);
    expect(editClosed.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
  });

  it('非法流转：跳过阶段 422 STATE_INVALID_TRANSITION；过期版本 409 VERSION_CONFLICT（先判版本再判状态）', async () => {
    const w = await createWorkorder({ title: uniqueTitle('非法流转') });
    for (const [suffix, payload] of [
      ['accept', { expectedVersion: 1 }],
      ['arrive', { expectedVersion: 1 }],
      ['complete', { expectedVersion: 1 }],
      ['clinical-accept', { expectedVersion: 1 }],
      ['close', { expectedVersion: 1 }],
    ] as const) {
      const res = await call('POST', `/api/v2/workorders/${w.id}/${suffix}`, admin, payload);
      expect(res.statusCode, suffix).toBe(422);
      expect(res.body.error?.code, suffix).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    }
    const stale = await call('POST', `/api/v2/workorders/${w.id}/dispatch`, admin, { expectedVersion: 99, assignedTo: c.engineerUserId });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    const ok = await call('POST', `/api/v2/workorders/${w.id}/dispatch`, admin, { expectedVersion: 1, assignedTo: c.engineerUserId });
    expect(ok.statusCode).toBe(200);
    const stale2 = await call('POST', `/api/v2/workorders/${w.id}/dispatch`, admin, { expectedVersion: 1, assignedTo: c.engineerUserId });
    expect(stale2.statusCode).toBe(409);
    const again = await call('POST', `/api/v2/workorders/${w.id}/dispatch`, admin, { expectedVersion: 2, assignedTo: c.engineerUserId });
    expect(again.statusCode).toBe(422);
    const skip = await call('POST', `/api/v2/workorders/${w.id}/complete`, admin, { expectedVersion: 2 });
    expect(skip.statusCode).toBe(422);
    const edit = await call('PUT', `/api/v2/workorders/${w.id}`, admin, { expectedVersion: 2, equipmentId: c.equipmentId, title: '派工后改', description: 'x' });
    expect(edit.statusCode).toBe(422);
    expect(edit.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
  });

  it('编辑（仅待派工）：字段更新 + 历史 update + 审计/outbox；旧版本 409；不存在的工单 404', async () => {
    const w = await createWorkorder({ title: uniqueTitle('编辑前'), priority: 'low' });
    const upd = await call<{ item: WorkorderItem }>('PUT', `/api/v2/workorders/${w.id}`, engineer, {
      expectedVersion: 1, equipmentId: c.equipment2Id, title: '编辑后标题', description: '更新后的描述', department: '放射科', contactPhone: '13900000000', priority: 'urgent',
    });
    expect(upd.statusCode, JSON.stringify(upd.body)).toBe(200);
    expect(upd.body.data!.item).toMatchObject({
      id: w.id, equipmentId: c.equipment2Id, equipmentName: '工单夹具 CT 主机', title: '编辑后标题', description: '更新后的描述',
      department: '放射科', contactPhone: '13900000000', priority: 'urgent', priorityLabel: '紧急', status: 'pending_dispatch', version: 2, reporterId: 'USR-T-ADMIN',
    });
    expect(await auditCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND action = 'workorders.update' AND entity_version = 2`, [w.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND event_type = 'workorder.updated' AND entity_version = 2`, [w.id])).toBe(1);
    const hist = await history(w.id);
    expect(hist.map((x) => [x.workorderVersion, x.action, x.fromStatus, x.toStatus])).toEqual([
      [1, 'create', null, 'pending_dispatch'],
      [2, 'update', 'pending_dispatch', 'pending_dispatch'],
    ]);
    const stale = await call('PUT', `/api/v2/workorders/${w.id}`, admin, { expectedVersion: 1, equipmentId: c.equipmentId, title: '过期', description: 'x' });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    const missing = await call('PUT', '/api/v2/workorders/WO-00000000000000000000', admin, { expectedVersion: 1, equipmentId: c.equipmentId, title: 'x', description: 'y' });
    expect(missing.statusCode).toBe(404);
    expect(missing.body.error?.code).toBe(ERROR_CODES.WORKORDER_NOT_FOUND);
  });

  it('取消：待派工/已派工/已接单/已到场均可取消；已完成不可取消；取消后只读', async () => {
    for (const stage of ['pending_dispatch', 'dispatched', 'accepted', 'arrived'] as const) {
      const w = await createWorkorder({ title: uniqueTitle(`取消-${stage}`) });
      const adv = await advance(w.id, stage, 1);
      const res = await call<{ item: WorkorderItem }>('POST', `/api/v2/workorders/${w.id}/cancel`, engineer, { expectedVersion: adv.version, cancelReason: '报修信息有误，撤销' });
      expect(res.statusCode, `${stage}: ${JSON.stringify(res.body)}`).toBe(200);
      expect(res.body.data!.item).toMatchObject({ status: 'cancelled', statusLabel: '已取消', cancelReason: '报修信息有误，撤销', version: adv.version + 1 });
      expect(res.body.data!.item.cancelledAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      const hist = await history(w.id);
      const last = hist[hist.length - 1]!;
      expect(last).toMatchObject({ action: 'cancel', actionLabel: '取消', fromStatus: stage, toStatus: 'cancelled', comment: '报修信息有误，撤销' });
      expect(await outboxCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND event_type = 'workorder.cancelled'`, [w.id])).toBe(1);
      const again = await call('POST', `/api/v2/workorders/${w.id}/cancel`, engineer, { expectedVersion: adv.version + 1, cancelReason: '再取消' });
      expect(again.statusCode).toBe(422);
      expect(again.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
      const edit = await call('PUT', `/api/v2/workorders/${w.id}`, engineer, { expectedVersion: adv.version + 1, equipmentId: c.equipmentId, title: '取消后编辑', description: 'x' });
      expect(edit.statusCode).toBe(422);
    }
    for (const stage of ['completed', 'clinically_accepted', 'closed'] as const) {
      const w = await createWorkorder({ title: uniqueTitle(`不可取消-${stage}`) });
      const adv = await advance(w.id, stage, 1);
      const res = await call('POST', `/api/v2/workorders/${w.id}/cancel`, admin, { expectedVersion: adv.version, cancelReason: '尝试取消' });
      expect(res.statusCode, stage).toBe(422);
      expect(res.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    }
  });
});

describe('workorders API：幂等 / 权限 / 校验与错误码 / 列表筛选分页', () => {
  it('幂等：同 Idempotency-Key 重放返回首次结果；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH；流转命令幂等重放', async () => {
    const idem = `it-wo-create-${Date.now()}`;
    const title = uniqueTitle('幂等工单');
    const payload = { equipmentId: c.equipmentId, title, description: '幂等测试描述' };
    const first = await call<{ item: WorkorderItem }>('POST', '/api/v2/workorders', admin, payload, { 'idempotency-key': idem });
    expect(first.statusCode).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const id = first.body.data!.item.id;
    expect(await auditCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND action = 'workorders.create'`, [id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND event_type = 'workorder.created'`, [id])).toBe(1);
    expect((await history(id)).length).toBe(1);
    const second = await call<{ item: WorkorderItem }>('POST', '/api/v2/workorders', admin, payload, { 'idempotency-key': idem });
    expect(second.statusCode).toBe(200);
    expect(second.headers['idempotency-replayed']).toBe('true');
    expect(second.body.data!.item.id).toBe(id);
    expect(await auditCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND action = 'workorders.create'`, [id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND event_type = 'workorder.created'`, [id])).toBe(1);
    expect((await history(id)).length).toBe(1);
    const mismatch = await call('POST', '/api/v2/workorders', admin, { ...payload, title: `${title}-不同` }, { 'idempotency-key': idem });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error?.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
    const dIdem = `it-wo-dispatch-${Date.now()}`;
    const d1 = await call<{ item: WorkorderItem }>('POST', `/api/v2/workorders/${id}/dispatch`, admin, { expectedVersion: 1, assignedTo: c.engineerUserId, dispatchNote: '幂等派工' }, { 'idempotency-key': dIdem });
    expect(d1.statusCode, JSON.stringify(d1.body)).toBe(200);
    expect(d1.headers['idempotency-replayed']).toBe('false');
    const d2 = await call<{ item: WorkorderItem }>('POST', `/api/v2/workorders/${id}/dispatch`, admin, { expectedVersion: 1, assignedTo: c.engineerUserId, dispatchNote: '幂等派工' }, { 'idempotency-key': dIdem });
    expect(d2.statusCode).toBe(200);
    expect(d2.headers['idempotency-replayed']).toBe('true');
    expect(d2.body.data!.item.version).toBe(2);
    expect(await auditCount(h.pool, `entity = 'workorder' AND entity_id = $1 AND action = 'workorders.dispatch'`, [id])).toBe(1);
    expect((await history(id)).length).toBe(2);
  });

  it('权限：workorder:read 四角色；write admin/engineer；dispatch 仅 admin/engineer；auditor/viewer 403；未登录 401', async () => {
    const w = await createWorkorder({ title: uniqueTitle('权限工单') });
    for (const token of [admin, auditor, engineer, viewer]) {
      expect((await call('GET', '/api/v2/workorders', token)).statusCode).toBe(200);
      expect((await call('GET', `/api/v2/workorders/${w.id}`, token)).statusCode).toBe(200);
      expect((await call('GET', `/api/v2/workorders/${w.id}/history`, token)).statusCode).toBe(200);
    }
    expect((await call('GET', '/api/v2/workorders', null)).statusCode).toBe(401);
    expect((await call('GET', `/api/v2/workorders/${w.id}`, null)).statusCode).toBe(401);
    expect((await call('GET', `/api/v2/workorders/${w.id}/history`, null)).statusCode).toBe(401);
    expect((await call('POST', '/api/v2/workorders', null, { equipmentId: c.equipmentId, title: 'x', description: 'y' })).statusCode).toBe(401);
    for (const token of [auditor, viewer]) {
      expect((await call('POST', '/api/v2/workorders', token, { equipmentId: c.equipmentId, title: '无权限', description: '无权限' })).statusCode).toBe(403);
      expect((await call('PUT', `/api/v2/workorders/${w.id}`, token, { expectedVersion: 1, equipmentId: c.equipmentId, title: '无权限', description: 'x' })).statusCode).toBe(403);
      expect((await call('POST', `/api/v2/workorders/${w.id}/cancel`, token, { expectedVersion: 1, cancelReason: '无权限' })).statusCode).toBe(403);
      expect((await call('POST', `/api/v2/workorders/${w.id}/dispatch`, token, { expectedVersion: 1, assignedTo: c.engineerUserId })).statusCode).toBe(403);
    }
    const engDispatch = await call<{ item: WorkorderItem }>('POST', `/api/v2/workorders/${w.id}/dispatch`, engineer, { expectedVersion: 1, assignedTo: c.engineerUserId });
    expect(engDispatch.statusCode, JSON.stringify(engDispatch.body)).toBe(200);
    for (const token of [auditor, viewer]) {
      expect((await call('POST', `/api/v2/workorders/${w.id}/accept`, token, { expectedVersion: 2 })).statusCode).toBe(403);
    }
  });

  it('校验与错误码：400（非法 body/参数）、404 WORKORDER_NOT_FOUND、422（设备 FK 不存在/派工对象不可派工）', async () => {
    expect((await call('POST', '/api/v2/workorders', admin, { equipmentId: c.equipmentId, title: '', description: 'x' })).statusCode).toBe(400);
    expect((await call('GET', '/api/v2/workorders?pageSize=999', admin)).statusCode).toBe(400);
    expect((await call('GET', '/api/v2/workorders/NOT-A-WO-ID', admin)).statusCode).toBe(400);
    const notFoundId = 'WO-00000000000000000000';
    for (const [method, url, payload] of [
      ['GET', `/api/v2/workorders/${notFoundId}`, undefined],
      ['GET', `/api/v2/workorders/${notFoundId}/history`, undefined],
      ['PUT', `/api/v2/workorders/${notFoundId}`, { expectedVersion: 1, equipmentId: c.equipmentId, title: 'x', description: 'y' }],
      ['POST', `/api/v2/workorders/${notFoundId}/dispatch`, { expectedVersion: 1, assignedTo: c.engineerUserId }],
      ['POST', `/api/v2/workorders/${notFoundId}/accept`, { expectedVersion: 1 }],
      ['POST', `/api/v2/workorders/${notFoundId}/cancel`, { expectedVersion: 1, cancelReason: 'x' }],
    ] as const) {
      const res = await call(method, url, admin, payload);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.body.error?.code, `${method} ${url}`).toBe(ERROR_CODES.WORKORDER_NOT_FOUND);
    }
    const fk = await call('POST', '/api/v2/workorders', admin, { equipmentId: 'EQ-00000000000000000000', title: '设备不存在', description: 'x' });
    expect(fk.statusCode).toBe(422);
    expect(fk.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    const w = await createWorkorder({ title: uniqueTitle('校验工单') });
    const badAssignee = await call('POST', `/api/v2/workorders/${w.id}/dispatch`, admin, { expectedVersion: 1, assignedTo: 'USR-T-VIEW' });
    expect(badAssignee.statusCode).toBe(422);
    expect(badAssignee.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    const ghostAssignee = await call('POST', `/api/v2/workorders/${w.id}/dispatch`, admin, { expectedVersion: 1, assignedTo: 'USR-NOT-EXIST' });
    expect(ghostAssignee.statusCode).toBe(422);
    expect(ghostAssignee.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect((await call('POST', `/api/v2/workorders/${w.id}/accept`, admin, {})).statusCode).toBe(400);
    expect((await call('POST', `/api/v2/workorders/${w.id}/cancel`, admin, { expectedVersion: 1 })).statusCode).toBe(400);
  });

  it('列表筛选（q/status/priority/equipmentId/assignedTo）+ 分页 meta.total/page/pageSize', async () => {
    const tag = uniqueTitle('筛选标记');
    const a = await createWorkorder({ title: `${tag}-甲`, priority: 'urgent' });
    const b = await createWorkorder({ title: `${tag}-乙`, priority: 'low', equipmentId: c.equipment2Id });
    const bAdv = await advance(b.id, 'dispatched', 1);
    expect(bAdv.item.assignedTo).toBe(c.engineerUserId);
    const q = `q=${encodeURIComponent(tag)}`;
    const byQ = await call<{ items: WorkorderItem[] }>('GET', `/api/v2/workorders?${q}`, viewer);
    expect(byQ.statusCode).toBe(200);
    expect(byQ.body.data!.items.map((i) => i.id).sort()).toEqual([a.id, b.id].sort());
    expect((await call<{ items: WorkorderItem[] }>('GET', `/api/v2/workorders?${q}&status=dispatched`, viewer)).body.data!.items.map((i) => i.id)).toEqual([b.id]);
    expect((await call<{ items: WorkorderItem[] }>('GET', `/api/v2/workorders?${q}&priority=urgent`, viewer)).body.data!.items.map((i) => i.id)).toEqual([a.id]);
    expect((await call<{ items: WorkorderItem[] }>('GET', `/api/v2/workorders?${q}&equipmentId=${c.equipment2Id}`, viewer)).body.data!.items.map((i) => i.id)).toEqual([b.id]);
    expect((await call<{ items: WorkorderItem[] }>('GET', `/api/v2/workorders?${q}&assignedTo=${c.engineerUserId}`, viewer)).body.data!.items.map((i) => i.id)).toEqual([b.id]);
    const p1 = await call<{ items: WorkorderItem[] }>('GET', `/api/v2/workorders?${q}&page=1&pageSize=1`, viewer);
    expect(p1.statusCode).toBe(200);
    expect(p1.body.data!.items).toHaveLength(1);
    expect((p1.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 1, total: 2 });
    const p2 = await call<{ items: WorkorderItem[] }>('GET', `/api/v2/workorders?${q}&page=2&pageSize=1`, viewer);
    expect(p2.body.data!.items).toHaveLength(1);
    expect(p2.body.data!.items[0]!.id).not.toBe(p1.body.data!.items[0]!.id);
    const pct = await call<{ items: WorkorderItem[] }>('GET', '/api/v2/workorders?q=%25%25%25%25', viewer);
    expect(pct.statusCode).toBe(200);
    expect(pct.body.data!.items).toHaveLength(0);
  });
});

export type { WorkorderHistoryItem };
