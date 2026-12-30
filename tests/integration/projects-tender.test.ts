/**
 * S5-b projects 集成测试（招标项目 / 投标人登记 / 招标流程 / 幂等 / 权限）：
 * 真实 PG app 角色 + buildApp + 四角色会话。项目台账与重点项目监控见 projects.test.ts。
 * - 招标创建/编辑/列表/详情：关联项目校验、TND- 编号、默认 planned、同事务审计+outbox；投标人登记重复 409；
 * - 招标全链：planned →announce→ announced →open_bids→ opening →evaluate→ evaluating →award→ awarded；定标校验 + 投标人同步 won/lost；终态 422；
 * - fail / cancel 分支；
 * - 幂等：同 Idempotency-Key 重放返回首次结果（Idempotency-Replayed 头，不重复创建/写审计/outbox）；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH；
 * - 权限：project:read/tender:read 四角色；project:write/tender:write 仅 admin+engineer；auditor/viewer 写 403；未登录 401。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupProjects,
  uniq,
  uniqCode,
  type ProjectsCtx,
  type ProjectItem,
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
});

afterAll(async () => {
  await h.close();
});

describe('projects API：招标项目 / 投标人登记 / 招标流程', () => {
  it('招标创建/编辑/列表/详情：关联项目校验、TND- 编号、默认 planned、同事务审计+outbox；投标人登记重复 409', async () => {
    const proj = await createProject({ name: uniq('招标关联项目') });
    const code = uniqCode('T');
    const title = uniq('影像设备公开招标');
    const t = await createTender({ code, title, projectId: proj.id, method: 'open', budget: '900000.00', bidDeadline: '2027-03-01', description: '招标说明' });
    expect(t.id).toMatch(/^TND-[A-Za-z0-9_-]{6,64}$/);
    expect(t).toMatchObject({ code, title, projectId: proj.id, projectName: proj.name, method: 'open', methodLabel: '公开招标', budget: '900000.00', bidDeadline: '2027-03-01', status: 'planned', statusLabel: '招标计划', awardWinnerName: '', awardAmount: null, awardDate: null, bidderCount: 0, createdBy: 'USR-T-ADMIN', createdByName: 'it_admin', version: 1 });
    expect(await auditCount(h.pool, `entity = 'tender' AND entity_id = $1 AND action = 'tenders.create' AND entity_version = 1`, [t.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'tender' AND entity_id = $1 AND event_type = 'tender.created'`, [t.id])).toBe(1);
    // 编号冲突 409；关联项目不存在 422；日期顺序 400
    expect((await call('POST', '/api/v2/tenders', admin, { code, title: '重复编号' })).statusCode).toBe(409);
    const badProj = await call('POST', '/api/v2/tenders', admin, { code: uniqCode('T'), title: '项目不存在', projectId: 'PRJ-00000000000000000000' });
    expect(badProj.statusCode).toBe(422);
    expect(badProj.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect((await call('POST', '/api/v2/tenders', admin, { code: uniqCode('T'), title: '日期倒置', announcementDate: '2027-03-10', bidDeadline: '2027-03-01' })).statusCode).toBe(400);
    // 编辑（乐观锁）
    const upd = await call<{ item: TenderItem }>('PUT', `/api/v2/tenders/${t.id}`, engineer, { expectedVersion: 1, code, title: '修订招标名称', projectId: proj.id, method: 'invited', budget: '950000.00', announcementDate: '2027-02-01', bidDeadline: '2027-03-01', bidOpeningDate: '2027-03-05', description: '修订' });
    expect(upd.statusCode).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ title: '修订招标名称', method: 'invited', methodLabel: '邀请招标', budget: '950000.00', announcementDate: '2027-02-01', bidOpeningDate: '2027-03-05', version: 2, status: 'planned' });
    const stale = await call('PUT', `/api/v2/tenders/${t.id}`, admin, { expectedVersion: 1, code, title: '旧版本' });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // 列表筛选
    const list = await call<{ items: TenderItem[] }>('GET', `/api/v2/tenders?q=${encodeURIComponent(code)}&method=invited&status=planned&projectId=${proj.id}`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([t.id]);
    expect((list.body as unknown as { meta: { total: number } }).meta.total).toBe(1);
    // 投标人登记 + 重复 409 + 详情
    const b1 = await createBidder(t.id, { supplierName: uniq('甲供应商'), quoteAmount: '880000.00', contactName: '李经理', contactPhone: '13800000000', score: '88.50', remark: '资格通过' });
    expect(b1.id).toMatch(/^BD-[A-Za-z0-9_-]{6,64}$/);
    expect(b1).toMatchObject({ tenderId: t.id, supplierName: b1.supplierName, quoteAmount: '880000.00', contactName: '李经理', contactPhone: '13800000000', bidStatus: 'submitted', bidStatusLabel: '已投标', score: '88.50', remark: '资格通过', version: 1 });
    expect(await auditCount(h.pool, `entity = 'tender_bidder' AND entity_id = $1 AND action = 'tenders.bidder.create'`, [b1.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'tender_bidder' AND entity_id = $1 AND event_type = 'tender.bidder.created'`, [b1.id])).toBe(1);
    const dup = await call('POST', `/api/v2/tenders/${t.id}/bidders`, admin, { supplierName: b1.supplierName, quoteAmount: '1.00' });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error?.code).toBe(ERROR_CODES.CONFLICT);
    // 投标人更新（乐观锁 409；重名 409；不存在 404）
    const b2 = await createBidder(t.id, { supplierName: uniq('乙供应商'), quoteAmount: '890000.00', bidStatus: 'shortlisted' });
    const updB = await call<{ item: BidderItem }>('PUT', `/api/v2/tenders/${t.id}/bidders/${b2.id}`, admin, { expectedVersion: 1, supplierName: b2.supplierName, quoteAmount: '870000.00', contactName: '王经理', contactPhone: '', bidStatus: 'shortlisted', score: '91.25', remark: '入围' });
    expect(updB.statusCode).toBe(200);
    expect(updB.body.data!.item).toMatchObject({ quoteAmount: '870000.00', score: '91.25', bidStatus: 'shortlisted', version: 2 });
    expect(await auditCount(h.pool, `entity = 'tender_bidder' AND entity_id = $1 AND action = 'tenders.bidder.update' AND entity_version = 2`, [b2.id])).toBe(1);
    const staleB = await call('PUT', `/api/v2/tenders/${t.id}/bidders/${b2.id}`, admin, { expectedVersion: 1, supplierName: b2.supplierName, quoteAmount: '1.00' });
    expect(staleB.statusCode).toBe(409);
    expect(staleB.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    const renameDup = await call('PUT', `/api/v2/tenders/${t.id}/bidders/${b2.id}`, admin, { expectedVersion: 2, supplierName: b1.supplierName, quoteAmount: '1.00' });
    expect(renameDup.statusCode).toBe(409);
    expect(renameDup.body.error?.code).toBe(ERROR_CODES.CONFLICT);
    const nfB = await call('PUT', `/api/v2/tenders/${t.id}/bidders/BD-00000000000000000000`, admin, { expectedVersion: 1, supplierName: '不存在', quoteAmount: '1.00' });
    expect(nfB.statusCode).toBe(404);
    expect(nfB.body.error?.code).toBe(ERROR_CODES.TENDER_BIDDER_NOT_FOUND);
    // 详情：含投标人与人数
    const detail = await call<{ item: TenderItem; bidders: BidderItem[] }>('GET', `/api/v2/tenders/${t.id}`, auditor);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ id: t.id, bidderCount: 2, version: 2 });
    expect(detail.body.data!.bidders.map((b) => b.id).sort()).toEqual([b1.id, b2.id].sort());
    const nfT = await call('GET', '/api/v2/tenders/TND-00000000000000000000', admin);
    expect(nfT.statusCode).toBe(404);
    expect(nfT.body.error?.code).toBe(ERROR_CODES.TENDER_NOT_FOUND);
  });

  it('招标全链：planned →announce→ announced →open_bids→ opening →evaluate→ evaluating →award→ awarded；定标校验与投标人同步 won/lost；终态 422', async () => {
    const t = await createTender({ title: uniq('全链招标') });
    // 非法动作：planned 不可 award/open_bids
    const bad = await call('POST', `/api/v2/tenders/${t.id}/action`, admin, { action: 'award', expectedVersion: 1, awardWinnerName: '某公司', awardAmount: '1.00' });
    expect(bad.statusCode).toBe(422);
    expect(bad.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    const stale = await call('POST', `/api/v2/tenders/${t.id}/action`, admin, { action: 'announce', expectedVersion: 9 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // announce：公告日期缺省取当日
    const a1 = await call<{ item: TenderItem }>('POST', `/api/v2/tenders/${t.id}/action`, admin, { action: 'announce', expectedVersion: 1 });
    expect(a1.statusCode).toBe(200);
    expect(a1.body.data!.item).toMatchObject({ status: 'announced', statusLabel: '已公告', version: 2 });
    expect(a1.body.data!.item.announcementDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'tender' AND entity_id = $1 AND action = 'tenders.announce' AND entity_version = 2`, [t.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'tender' AND entity_id = $1 AND event_type = 'tender.announced' AND entity_version = 2`, [t.id])).toBe(1);
    // open_bids：开标日期缺省取当日
    const a2 = await call<{ item: TenderItem }>('POST', `/api/v2/tenders/${t.id}/action`, engineer, { action: 'open_bids', expectedVersion: 2 });
    expect(a2.body.data!.item).toMatchObject({ status: 'opening', statusLabel: '开标中', version: 3 });
    expect(a2.body.data!.item.bidOpeningDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // evaluate
    const a3 = await call<{ item: TenderItem }>('POST', `/api/v2/tenders/${t.id}/action`, admin, { action: 'evaluate', expectedVersion: 3 });
    expect(a3.body.data!.item).toMatchObject({ status: 'evaluating', statusLabel: '评标中', version: 4 });
    // 尚无投标人 → 定标 422
    const noBidder = await call('POST', `/api/v2/tenders/${t.id}/action`, admin, { action: 'award', expectedVersion: 4, awardWinnerName: '某公司', awardAmount: '880000.00' });
    expect(noBidder.statusCode).toBe(422);
    expect(noBidder.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    // 登记 3 家投标人（含 1 家资格不符，不应被同步改写）
    const winner = await createBidder(t.id, { supplierName: '甲中标公司', quoteAmount: '880000.00', bidStatus: 'shortlisted' });
    const loser = await createBidder(t.id, { supplierName: '乙陪标公司', quoteAmount: '890000.00', bidStatus: 'submitted' });
    const dq = await createBidder(t.id, { supplierName: '丙资格不符', quoteAmount: '850000.00', bidStatus: 'disqualified' });
    // 定标缺中标人 / 缺中标金额 → 422 VALIDATION_ERROR
    const noWinner = await call('POST', `/api/v2/tenders/${t.id}/action`, admin, { action: 'award', expectedVersion: 4, awardWinnerName: '  ', awardAmount: '880000.00' });
    expect(noWinner.statusCode).toBe(422);
    expect(noWinner.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    const noAmount = await call('POST', `/api/v2/tenders/${t.id}/action`, admin, { action: 'award', expectedVersion: 4, awardWinnerName: '甲中标公司' });
    expect(noAmount.statusCode).toBe(422);
    expect(noAmount.body.error?.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    // award（显式定标日期）
    const a4 = await call<{ item: TenderItem }>('POST', `/api/v2/tenders/${t.id}/action`, admin, { action: 'award', expectedVersion: 4, awardWinnerName: '甲中标公司', awardAmount: '880000.00', awardDate: '2027-04-01', resultNote: '综合评分第一' });
    expect(a4.statusCode).toBe(200);
    expect(a4.body.data!.item).toMatchObject({ status: 'awarded', statusLabel: '已定标', awardWinnerName: '甲中标公司', awardAmount: '880000.00', awardDate: '2027-04-01', resultNote: '综合评分第一', version: 5 });
    expect(await auditCount(h.pool, `entity = 'tender' AND entity_id = $1 AND action = 'tenders.award' AND entity_version = 5`, [t.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'tender' AND entity_id = $1 AND event_type = 'tender.awarded' AND entity_version = 5`, [t.id])).toBe(1);
    // 投标人状态同步：中标 → won；其余未终态 → lost；资格不符保持 disqualified
    const detail = await call<{ item: TenderItem; bidders: BidderItem[] }>('GET', `/api/v2/tenders/${t.id}`, viewer);
    const byId = new Map(detail.body.data!.bidders.map((b) => [b.id, b]));
    expect(byId.get(winner.id)).toMatchObject({ bidStatus: 'won', bidStatusLabel: '中标' });
    expect(byId.get(loser.id)).toMatchObject({ bidStatus: 'lost', bidStatusLabel: '未中标' });
    expect(byId.get(dq.id)).toMatchObject({ bidStatus: 'disqualified', bidStatusLabel: '资格不符' });
    // 终态：动作 422、编辑 422、新增/修改投标人 422
    for (const action of ['announce', 'open_bids', 'evaluate', 'award', 'fail', 'cancel']) {
      const r = await call('POST', `/api/v2/tenders/${t.id}/action`, admin, { action, expectedVersion: 5, awardWinnerName: 'x', awardAmount: '1.00' });
      expect(r.statusCode, action).toBe(422);
      expect(r.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    }
    const editAwarded = await call('PUT', `/api/v2/tenders/${t.id}`, admin, { expectedVersion: 5, code: t.code, title: '定标后编辑' });
    expect(editAwarded.statusCode).toBe(422);
    expect(editAwarded.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    const addBidder = await call('POST', `/api/v2/tenders/${t.id}/bidders`, admin, { supplierName: '丁新公司', quoteAmount: '1.00' });
    expect(addBidder.statusCode).toBe(422);
    const updBidder = await call('PUT', `/api/v2/tenders/${t.id}/bidders/${winner.id}`, admin, { expectedVersion: 1, supplierName: '甲中标公司', quoteAmount: '1.00', bidStatus: 'won' });
    expect(updBidder.statusCode).toBe(422);
    expect(updBidder.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
  });

  it('招标失败/取消分支：announced/opening/evaluating 可 fail → failed；planned 不可 fail；planned/announced 可 cancel → cancelled；流标后可 cancel？终态只读', async () => {
    // planned → cancel
    const t1 = await createTender({ title: uniq('取消招标') });
    const badFail = await call('POST', `/api/v2/tenders/${t1.id}/action`, admin, { action: 'fail', expectedVersion: 1, resultNote: '无' });
    expect(badFail.statusCode).toBe(422);
    const cancel = await call<{ item: TenderItem }>('POST', `/api/v2/tenders/${t1.id}/action`, admin, { action: 'cancel', expectedVersion: 1, resultNote: '需求变更' });
    expect(cancel.statusCode).toBe(200);
    expect(cancel.body.data!.item).toMatchObject({ status: 'cancelled', statusLabel: '已取消', resultNote: '需求变更', version: 2 });
    expect((await call('POST', `/api/v2/tenders/${t1.id}/action`, admin, { action: 'announce', expectedVersion: 2 })).statusCode).toBe(422);
    // planned → announce → fail
    const t2 = await createTender({ title: uniq('流标招标') });
    await call('POST', `/api/v2/tenders/${t2.id}/action`, admin, { action: 'announce', expectedVersion: 1 });
    const fail = await call<{ item: TenderItem }>('POST', `/api/v2/tenders/${t2.id}/action`, admin, { action: 'fail', expectedVersion: 2, resultNote: '有效投标不足三家' });
    expect(fail.statusCode).toBe(200);
    expect(fail.body.data!.item).toMatchObject({ status: 'failed', statusLabel: '流标', resultNote: '有效投标不足三家', version: 3 });
    expect(await outboxCount(h.pool, `entity = 'tender' AND entity_id = $1 AND event_type = 'tender.failed' AND entity_version = 3`, [t2.id])).toBe(1);
    const failAgain = await call('POST', `/api/v2/tenders/${t2.id}/action`, admin, { action: 'cancel', expectedVersion: 3 });
    expect(failAgain.statusCode).toBe(422);
    // opening → fail
    const t3 = await createTender({ title: uniq('开标后流标') });
    await call('POST', `/api/v2/tenders/${t3.id}/action`, admin, { action: 'announce', expectedVersion: 1 });
    await call('POST', `/api/v2/tenders/${t3.id}/action`, admin, { action: 'open_bids', expectedVersion: 2 });
    const fail3 = await call<{ item: TenderItem }>('POST', `/api/v2/tenders/${t3.id}/action`, admin, { action: 'fail', expectedVersion: 3 });
    expect(fail3.body.data!.item).toMatchObject({ status: 'failed', version: 4 });
    // 不存在招标动作 → 404
    const nf = await call('POST', '/api/v2/tenders/TND-00000000000000000000/action', admin, { action: 'announce', expectedVersion: 1 });
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error?.code).toBe(ERROR_CODES.TENDER_NOT_FOUND);
  });
});

describe('projects API：幂等与权限', () => {
  it('幂等：同 Idempotency-Key 重放返回首次结果（Idempotency-Replayed 头，不重复创建/写审计/outbox）；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH', async () => {
    const key = `it-prj-${Date.now()}`;
    const code = uniqCode('ID');
    const payload = { code, name: '幂等项目' };
    const beforeAudit = await auditCount(h.pool, `entity = 'project' AND action = 'projects.create'`, []);
    const beforeOutbox = await outboxCount(h.pool, `entity = 'project' AND event_type = 'project.created'`, []);
    const first = await call<{ item: ProjectItem }>('POST', '/api/v2/projects', admin, payload, { 'idempotency-key': key });
    expect(first.statusCode).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const replay = await call<{ item: ProjectItem }>('POST', '/api/v2/projects', admin, payload, { 'idempotency-key': key });
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.body.data!.item.id).toBe(first.body.data!.item.id);
    expect(await auditCount(h.pool, `entity = 'project' AND action = 'projects.create'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `entity = 'project' AND event_type = 'project.created'`, [])).toBe(beforeOutbox + 1);
    const mismatch = await call('POST', '/api/v2/projects', admin, { code, name: '不同载荷' }, { 'idempotency-key': key });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error?.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
    // 状态动作幂等重放
    const skey = `it-prj-status-${Date.now()}`;
    const p = first.body.data!.item;
    const s1 = await call<{ item: ProjectItem }>('POST', `/api/v2/projects/${p.id}/status`, admin, { action: 'start', expectedVersion: 1 }, { 'idempotency-key': skey });
    expect(s1.statusCode).toBe(200);
    expect(s1.headers['idempotency-replayed']).toBe('false');
    const s2 = await call<{ item: ProjectItem }>('POST', `/api/v2/projects/${p.id}/status`, admin, { action: 'start', expectedVersion: 1 }, { 'idempotency-key': skey });
    expect(s2.statusCode).toBe(200);
    expect(s2.headers['idempotency-replayed']).toBe('true');
    expect(s2.body.data!.item).toMatchObject({ status: 'in_progress', version: 2 });
    // 招标创建幂等
    const tkey = `it-tnd-${Date.now()}`;
    const tpayload = { code: uniqCode('TI'), title: '幂等招标' };
    const t1 = await call<{ item: TenderItem }>('POST', '/api/v2/tenders', admin, tpayload, { 'idempotency-key': tkey });
    expect(t1.statusCode).toBe(200);
    expect(t1.headers['idempotency-replayed']).toBe('false');
    const t2 = await call<{ item: TenderItem }>('POST', '/api/v2/tenders', admin, tpayload, { 'idempotency-key': tkey });
    expect(t2.statusCode).toBe(200);
    expect(t2.headers['idempotency-replayed']).toBe('true');
    expect(t2.body.data!.item.id).toBe(t1.body.data!.item.id);
  });

  it('权限：project:read/tender:read 四角色可读；project:write/tender:write 仅 admin+engineer；auditor/viewer 写 403；未登录 401', async () => {
    const p = await createProject({ name: uniq('权限项目') });
    const t = await createTender({ title: uniq('权限招标') });
    const b = await createBidder(t.id);
    // 读：四角色
    for (const token of [admin, auditor, engineer, viewer]) {
      expect((await call('GET', '/api/v2/projects', token)).statusCode).toBe(200);
      expect((await call('GET', `/api/v2/projects/${p.id}`, token)).statusCode).toBe(200);
      expect((await call('GET', '/api/v2/projects/key-projects', token)).statusCode).toBe(200);
      expect((await call('GET', '/api/v2/tenders', token)).statusCode).toBe(200);
      expect((await call('GET', `/api/v2/tenders/${t.id}`, token)).statusCode).toBe(200);
    }
    // 写：auditor / viewer 403
    for (const token of [auditor, viewer]) {
      const attempts: Array<['POST' | 'PUT', string, unknown]> = [
        ['POST', '/api/v2/projects', { code: uniqCode('X'), name: '无权' }],
        ['PUT', `/api/v2/projects/${p.id}`, { expectedVersion: 1, code: p.code, name: '无权' }],
        ['POST', `/api/v2/projects/${p.id}/status`, { action: 'start', expectedVersion: 1 }],
        ['POST', `/api/v2/projects/${p.id}/milestones`, { title: '无权' }],
        ['POST', `/api/v2/projects/${p.id}/weekly-reports`, { weekStart: '2027-01-04', progress: 10, summary: '无权' }],
        ['POST', '/api/v2/tenders', { code: uniqCode('X'), title: '无权' }],
        ['PUT', `/api/v2/tenders/${t.id}`, { expectedVersion: 1, code: t.code, title: '无权' }],
        ['POST', `/api/v2/tenders/${t.id}/action`, { action: 'announce', expectedVersion: 1 }],
        ['POST', `/api/v2/tenders/${t.id}/bidders`, { supplierName: '无权', quoteAmount: '1.00' }],
        ['PUT', `/api/v2/tenders/${t.id}/bidders/${b.id}`, { expectedVersion: 1, supplierName: '无权', quoteAmount: '1.00' }],
      ];
      for (const [method, url, payload] of attempts) {
        const r = await call(method, url, token, payload);
        expect(r.statusCode, `${method} ${url}`).toBe(403);
        expect(r.body.error?.code).toBe(ERROR_CODES.FORBIDDEN);
      }
    }
    // 未登录 401
    for (const url of ['/api/v2/projects', `/api/v2/projects/${p.id}`, '/api/v2/projects/key-projects', '/api/v2/tenders', `/api/v2/tenders/${t.id}`]) {
      const r = await call('GET', url, null);
      expect(r.statusCode, url).toBe(401);
    }
    expect((await call('POST', '/api/v2/projects', null, { code: 'X1', name: 'x' })).statusCode).toBe(401);
    expect((await call('POST', '/api/v2/tenders', null, { code: 'X1', title: 'x' })).statusCode).toBe(401);
    // engineer 可写（项目 + 招标）
    const engP = await createProject({ name: uniq('工程师项目') }, engineer);
    expect(engP.createdBy).toBe('USR-T-ENG');
    const engT = await createTender({ title: uniq('工程师招标') }, engineer);
    expect(engT.createdBy).toBe('USR-T-ENG');
  });
});
