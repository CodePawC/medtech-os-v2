import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { setupNotices, uniqueTitle, type NoticesCtx, type NoticeItem } from './notices-fixture.js';

/**
 * S3-d notices 集成测试（真实 PG app 角色 + buildApp + 会话）：
 * 1) 创建草稿 → 发布 → 列表/详情 → 标记已读 → 未读数变化 → 归档；状态机与乐观锁（409 VERSION_CONFLICT / 422 STATE_INVALID_TRANSITION）；
 * 2) 幂等：Idempotency-Key 重放返回首次结果（不重复写审计/outbox）；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH；
 * 3) 已读幂等：重复已读不改写 read_at，首次已读才写审计/outbox；
 * 4) 权限：notice:read 四角色（含标记已读），notice:write 仅 admin；未登录 401；草稿仅 admin 可见（列表/详情/未读数）；
 * 5) 校验：400 / 404 NOTICE_NOT_FOUND / 422（失效时间早于发布时间、已归档只读）。
 * SSR 页面/表单覆盖见 notices-ssr.test.ts。
 */

let c: NoticesCtx;
let h: NoticesCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: NoticesCtx['call'];
let createNotice: NoticesCtx['createNotice'];
let publishNotice: NoticesCtx['publishNotice'];
let archiveNotice: NoticesCtx['archiveNotice'];

beforeAll(async () => {
  c = await setupNotices();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createNotice = c.createNotice;
  publishNotice = c.publishNotice;
  archiveNotice = c.archiveNotice;
});

afterAll(async () => {
  await h.close();
});

describe('notices API：创建 → 发布 → 已读 → 未读数 → 归档 主链路', () => {
  it('创建草稿（version=1，draft，同事务审计+outbox）；列表/详情可见；未读数不含草稿', async () => {
    const title = uniqueTitle('主链路公告');
    const beforeAudit = await auditCount(h.pool, `entity = 'notice' AND action = 'notices.create'`, []);
    const beforeOutbox = await outboxCount(h.pool, `entity = 'notice' AND event_type = 'notice.created'`, []);
    const created = await createNotice({ title, category: 'policy', level: 'important', content: '正文第一行\n正文第二行', isPinned: true, publishAt: '2026-02-01T09:00', expireAt: '2026-03-01T09:00' });
    expect(created).toMatchObject({
      title,
      category: 'policy',
      categoryLabel: '制度',
      level: 'important',
      levelLabel: '重要',
      content: '正文第一行\n正文第二行',
      isPinned: true,
      status: 'draft',
      statusLabel: '草稿',
      createdBy: 'USR-T-ADMIN',
      createdByName: 'it_admin',
      version: 1,
      isRead: false,
      readAt: null,
    });
    expect(created.id).toMatch(/^NT-[A-Za-z0-9_-]{6,64}$/);
    expect(created.publishAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(created.expireAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    // 同事务审计 + outbox
    expect(await auditCount(h.pool, `entity = 'notice' AND entity_id = $1 AND action = 'notices.create' AND entity_version = 1`, [created.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'notice' AND entity_id = $1 AND event_type = 'notice.created' AND entity_version = 1`, [created.id])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'notice' AND action = 'notices.create'`, [])).toBe(beforeAudit + 1);
    expect(await outboxCount(h.pool, `entity = 'notice' AND event_type = 'notice.created'`, [])).toBe(beforeOutbox + 1);
    // 草稿：admin 列表/详情可见；未读数不含草稿
    const detail = await call<{ item: NoticeItem }>('GET', `/api/v2/notices/${created.id}`, admin);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item).toMatchObject({ id: created.id, status: 'draft', version: 1 });
    const list = await call<{ items: NoticeItem[] }>('GET', `/api/v2/notices?q=${encodeURIComponent(title)}`, admin);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([created.id]);
    const unread = await call<{ unreadCount: number }>('GET', '/api/v2/notices/unread-count', admin);
    expect(unread.statusCode).toBe(200);
    // 用新用户（auditor）验证未读数：草稿不计入
    const unreadAud = await call<{ unreadCount: number }>('GET', '/api/v2/notices/unread-count', auditor);
    expect(unreadAud.statusCode).toBe(200);
    expect(unreadAud.body.data!.unreadCount).toBe(0);
  });

  it('非 admin 角色：列表/详情看不到草稿，未读数不含草稿，读草稿 404；未登录 401', async () => {
    const draft = await createNotice({ title: uniqueTitle('草稿可见性') });
    for (const token of [auditor, engineer, viewer]) {
      const list = await call<{ items: NoticeItem[] }>('GET', `/api/v2/notices?q=${encodeURIComponent(draft.title)}`, token);
      expect(list.statusCode).toBe(200);
      expect(list.body.data!.items.map((i) => i.id)).not.toContain(draft.id);
      const detail = await call('GET', `/api/v2/notices/${draft.id}`, token);
      expect(detail.statusCode).toBe(404);
      expect(detail.body.error?.code).toBe(ERROR_CODES.NOTICE_NOT_FOUND);
      const read = await call('POST', `/api/v2/notices/${draft.id}/read`, token, {});
      expect(read.statusCode).toBe(404);
      const unread = await call<{ unreadCount: number }>('GET', '/api/v2/notices/unread-count', token);
      expect(unread.body.data!.unreadCount).toBe(0);
    }
    const anonList = await call('GET', '/api/v2/notices', null);
    expect(anonList.statusCode).toBe(401);
    const anonRead = await call('POST', `/api/v2/notices/${draft.id}/read`, null, {});
    expect(anonRead.statusCode).toBe(401);
    const anonUnread = await call('GET', '/api/v2/notices/unread-count', null);
    expect(anonUnread.statusCode).toBe(401);
    // admin 对草稿标记已读 → 422（状态机非法转换）
    const adminReadDraft = await call('POST', `/api/v2/notices/${draft.id}/read`, admin, {});
    expect(adminReadDraft.statusCode).toBe(422);
    expect(adminReadDraft.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
  });

  it('发布：仅 draft → published（version+1；publish_at 为空时写入当前时间；同事务审计/outbox）；重复发布 422；归档 → archived；归档后编辑/发布/归档 422', async () => {
    const draft = await createNotice({ title: uniqueTitle('发布链路') });
    expect(draft.publishAt).toBeNull();
    const engUnreadBefore = (await call<{ unreadCount: number }>('GET', '/api/v2/notices/unread-count', engineer)).body.data!.unreadCount;
    const before = await auditCount(h.pool, `entity = 'notice' AND action = 'notices.publish'`, []);
    const pub = await publishNotice(draft.id, 1);
    expect(pub.statusCode).toBe(200);
    const published = pub.body.data!.item;
    expect(published).toMatchObject({ id: draft.id, status: 'published', statusLabel: '已发布', version: 2 });
    expect(published.publishAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(await auditCount(h.pool, `entity = 'notice' AND entity_id = $1 AND action = 'notices.publish' AND entity_version = 2`, [draft.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'notice' AND entity_id = $1 AND event_type = 'notice.published' AND entity_version = 2`, [draft.id])).toBe(1);
    expect(await auditCount(h.pool, `entity = 'notice' AND action = 'notices.publish'`, [])).toBe(before + 1);
    // 重复发布：状态机拒绝 422
    const again = await publishNotice(draft.id, 2);
    expect(again.statusCode).toBe(422);
    expect(again.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    // 旧版本发布 → 409 VERSION_CONFLICT
    const stale = await publishNotice(draft.id, 1);
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // 发布后：所有角色可见；engineer 未读数 +1；标记已读后未读数回落，readAt 写入
    const listEng = await call<{ items: NoticeItem[] }>('GET', `/api/v2/notices?q=${encodeURIComponent(draft.title)}`, engineer);
    expect(listEng.body.data!.items.map((i) => i.id)).toEqual([draft.id]);
    expect(listEng.body.data!.items[0]).toMatchObject({ status: 'published', isRead: false });
    const engUnreadAfterPublish = (await call<{ unreadCount: number }>('GET', '/api/v2/notices/unread-count', engineer)).body.data!.unreadCount;
    expect(engUnreadAfterPublish).toBe(engUnreadBefore + 1);
    const read = await call<{ item: NoticeItem }>('POST', `/api/v2/notices/${draft.id}/read`, engineer, {});
    expect(read.statusCode).toBe(200);
    expect(read.body.data!.item).toMatchObject({ id: draft.id, isRead: true });
    expect(read.body.data!.item.readAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    const engUnreadAfterRead = (await call<{ unreadCount: number }>('GET', '/api/v2/notices/unread-count', engineer)).body.data!.unreadCount;
    expect(engUnreadAfterRead).toBe(engUnreadBefore);
    // 归档：published → archived
    const arch = await archiveNotice(draft.id, 2);
    expect(arch.statusCode).toBe(200);
    expect(arch.body.data!.item).toMatchObject({ id: draft.id, status: 'archived', statusLabel: '已归档', version: 3 });
    expect(await auditCount(h.pool, `entity = 'notice' AND entity_id = $1 AND action = 'notices.archive' AND entity_version = 3`, [draft.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'notice' AND entity_id = $1 AND event_type = 'notice.archived' AND entity_version = 3`, [draft.id])).toBe(1);
    // 归档后：编辑 422；发布 422；再次归档 422；标记已读 422；未读数不含归档公告（engineer 从未读本条）
    const edit = await call('PUT', `/api/v2/notices/${draft.id}`, admin, { expectedVersion: 3, title: '归档后编辑' });
    expect(edit.statusCode).toBe(422);
    expect(edit.body.error?.code).toBe(ERROR_CODES.STATE_INVALID_TRANSITION);
    const pubArch = await publishNotice(draft.id, 3);
    expect(pubArch.statusCode).toBe(422);
    const archAgain = await archiveNotice(draft.id, 3);
    expect(archAgain.statusCode).toBe(422);
    const readArch = await call('POST', `/api/v2/notices/${draft.id}/read`, auditor, {});
    expect(readArch.statusCode).toBe(422);
    const engUnreadNow = (await call<{ unreadCount: number }>('GET', '/api/v2/notices/unread-count', engineer)).body.data!.unreadCount;
    expect(engUnreadNow).toBe(engUnreadBefore);
    // 归档详情仍可见（只读）
    const detail = await call<{ item: NoticeItem }>('GET', `/api/v2/notices/${draft.id}`, viewer);
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data!.item.status).toBe('archived');
  });

  it('编辑：draft/published 可编辑（expectedVersion 乐观锁）；旧版本 409；已归档 422；编辑不改变状态与发布人', async () => {
    const draft = await createNotice({ title: uniqueTitle('编辑前'), level: 'normal' });
    const upd = await call<{ item: NoticeItem }>('PUT', `/api/v2/notices/${draft.id}`, admin, {
      expectedVersion: 1,
      title: '编辑后标题',
      category: 'maintenance',
      level: 'urgent',
      content: '更新后的正文',
      isPinned: true,
      publishAt: '2026-04-01T08:00',
      expireAt: '2026-05-01T08:00',
    });
    expect(upd.statusCode).toBe(200);
    expect(upd.body.data!.item).toMatchObject({ id: draft.id, title: '编辑后标题', category: 'maintenance', level: 'urgent', content: '更新后的正文', isPinned: true, status: 'draft', version: 2, createdBy: 'USR-T-ADMIN' });
    expect(await auditCount(h.pool, `entity = 'notice' AND entity_id = $1 AND action = 'notices.update' AND entity_version = 2`, [draft.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'notice' AND entity_id = $1 AND event_type = 'notice.updated' AND entity_version = 2`, [draft.id])).toBe(1);
    // 旧版本 → 409
    const stale = await call('PUT', `/api/v2/notices/${draft.id}`, admin, { expectedVersion: 1, title: '过期版本' });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // 发布后仍可编辑（published → 编辑 version+1）
    const pub = await publishNotice(draft.id, 2);
    expect(pub.statusCode).toBe(200);
    const editPub = await call<{ item: NoticeItem }>('PUT', `/api/v2/notices/${draft.id}`, admin, { expectedVersion: 3, title: '发布后修订' });
    expect(editPub.statusCode).toBe(200);
    expect(editPub.body.data!.item).toMatchObject({ title: '发布后修订', status: 'published', version: 4 });
  });

  it('幂等：同 Idempotency-Key 重放返回首次结果（不重复创建/写审计/outbox）；同 key 不同载荷 409 IDEMPOTENCY_MISMATCH', async () => {
    const idem = `it-notice-create-${Date.now()}`;
    const title = uniqueTitle('幂等公告');
    const first = await call<{ item: NoticeItem }>('POST', '/api/v2/notices', admin, { title }, { 'idempotency-key': idem });
    expect(first.statusCode).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const id = first.body.data!.item.id;
    const auditAfterFirst = await auditCount(h.pool, `entity = 'notice' AND entity_id = $1 AND action = 'notices.create'`, [id]);
    const outboxAfterFirst = await outboxCount(h.pool, `entity = 'notice' AND entity_id = $1 AND event_type = 'notice.created'`, [id]);
    expect(auditAfterFirst).toBe(1);
    expect(outboxAfterFirst).toBe(1);
    const second = await call<{ item: NoticeItem }>('POST', '/api/v2/notices', admin, { title }, { 'idempotency-key': idem });
    expect(second.statusCode).toBe(200);
    expect(second.headers['idempotency-replayed']).toBe('true');
    expect(second.body.data!.item.id).toBe(id);
    expect(second.body.data!.item.title).toBe(title);
    expect(await auditCount(h.pool, `entity = 'notice' AND entity_id = $1 AND action = 'notices.create'`, [id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'notice' AND entity_id = $1 AND event_type = 'notice.created'`, [id])).toBe(1);
    const mismatch = await call('POST', '/api/v2/notices', admin, { title: `${title}-不同` }, { 'idempotency-key': idem });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error?.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
    // 发布命令幂等重放
    const pubIdem = `it-notice-publish-${Date.now()}`;
    const pub1 = await publishNotice(id, 1, admin, pubIdem);
    expect(pub1.statusCode).toBe(200);
    expect(pub1.headers['idempotency-replayed']).toBe('false');
    const pub2 = await publishNotice(id, 1, admin, pubIdem);
    expect(pub2.statusCode).toBe(200);
    expect(pub2.headers['idempotency-replayed']).toBe('true');
    expect(pub2.body.data!.item.version).toBe(2);
    expect(await auditCount(h.pool, `entity = 'notice' AND entity_id = $1 AND action = 'notices.publish'`, [id])).toBe(1);
  });

  it('已读幂等：重复已读不改写 read_at，首次已读才写审计/outbox；幂等键重放同样幂等', async () => {
    const draft = await createNotice({ title: uniqueTitle('已读幂等') });
    await publishNotice(draft.id, 1);
    const first = await call<{ item: NoticeItem }>('POST', `/api/v2/notices/${draft.id}/read`, viewer, {});
    expect(first.statusCode).toBe(200);
    expect(first.body.data!.item.isRead).toBe(true);
    const readAt = first.body.data!.item.readAt;
    expect(readAt).toBeTruthy();
    expect(await auditCount(h.pool, `entity = 'notice' AND entity_id = $1 AND action = 'notices.read'`, [draft.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'notice' AND entity_id = $1 AND event_type = 'notice.read'`, [draft.id])).toBe(1);
    const dbFirst = await h.pool.query<{ read_at: Date }>(`SELECT read_at FROM notice_reads WHERE notice_id = $1 AND user_id = $2`, [draft.id, 'USR-T-VIEW']);
    expect(dbFirst.rows[0]?.read_at).toBeTruthy();
    const wait = await new Promise((r) => setTimeout(r, 1100));
    expect(wait).toBeUndefined();
    const second = await call<{ item: NoticeItem }>('POST', `/api/v2/notices/${draft.id}/read`, viewer, {});
    expect(second.statusCode).toBe(200);
    expect(second.body.data!.item.isRead).toBe(true);
    expect(second.body.data!.item.readAt).toBe(readAt);
    const dbSecond = await h.pool.query<{ read_at: Date }>(`SELECT read_at FROM notice_reads WHERE notice_id = $1 AND user_id = $2`, [draft.id, 'USR-T-VIEW']);
    expect(dbSecond.rows[0]?.read_at?.getTime()).toBe(dbFirst.rows[0]?.read_at?.getTime());
    // 重复已读不新增审计/outbox
    expect(await auditCount(h.pool, `entity = 'notice' AND entity_id = $1 AND action = 'notices.read'`, [draft.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'notice' AND entity_id = $1 AND event_type = 'notice.read'`, [draft.id])).toBe(1);
    // 另一用户（auditor）首次已读独立记录
    const other = await call<{ item: NoticeItem }>('POST', `/api/v2/notices/${draft.id}/read`, auditor, {});
    expect(other.statusCode).toBe(200);
    expect(other.body.data!.item.isRead).toBe(true);
    expect(await auditCount(h.pool, `entity = 'notice' AND entity_id = $1 AND action = 'notices.read'`, [draft.id])).toBe(2);
    // viewer 已读列表/未读列表/全部列表
    const readList = await call<{ items: NoticeItem[] }>('GET', `/api/v2/notices?readState=read&q=${encodeURIComponent(draft.title)}`, viewer);
    expect(readList.body.data!.items.map((i) => i.id)).toEqual([draft.id]);
    const unreadList = await call<{ items: NoticeItem[] }>('GET', `/api/v2/notices?readState=unread&q=${encodeURIComponent(draft.title)}`, viewer);
    expect(unreadList.body.data!.items.map((i) => i.id)).toEqual([]);
    const allList = await call<{ items: NoticeItem[] }>('GET', `/api/v2/notices?q=${encodeURIComponent(draft.title)}`, viewer);
    expect(allList.body.data!.items[0]).toMatchObject({ id: draft.id, isRead: true });
    // 已归档/已过期公告即使从未已读也不出现在未读 tab
    const toArchive = await createNotice({ title: uniqueTitle('归档后未读tab') });
    await publishNotice(toArchive.id, 1);
    const archUnreadBefore = await call<{ items: NoticeItem[] }>('GET', `/api/v2/notices?readState=unread&q=${encodeURIComponent(toArchive.title)}`, engineer);
    expect(archUnreadBefore.body.data!.items.map((i) => i.id)).toEqual([toArchive.id]);
    await archiveNotice(toArchive.id, 2);
    const archUnreadAfter = await call<{ items: NoticeItem[] }>('GET', `/api/v2/notices?readState=unread&q=${encodeURIComponent(toArchive.title)}`, engineer);
    expect(archUnreadAfter.body.data!.items).toEqual([]);
    const archAll = await call<{ items: NoticeItem[] }>('GET', `/api/v2/notices?q=${encodeURIComponent(toArchive.title)}`, engineer);
    expect(archAll.body.data!.items.map((i) => i.id)).toEqual([toArchive.id]);
    // 幂等键重放（read 命令）：首次已读写审计/outbox；同 key 重放返回首次结果、不重复写
    const idem = `it-notice-read-${Date.now()}`;
    const firstReadEng = await call<{ item: NoticeItem }>('POST', `/api/v2/notices/${draft.id}/read`, engineer, {}, { 'idempotency-key': idem });
    expect(firstReadEng.statusCode).toBe(200);
    expect(firstReadEng.body.data!.item.isRead).toBe(true);
    expect(firstReadEng.headers['idempotency-replayed']).toBe('false');
    expect(await auditCount(h.pool, `entity = 'notice' AND entity_id = $1 AND action = 'notices.read'`, [draft.id])).toBe(3);
    expect(await outboxCount(h.pool, `entity = 'notice' AND entity_id = $1 AND event_type = 'notice.read'`, [draft.id])).toBe(3);
    const replay = await call<{ item: NoticeItem }>('POST', `/api/v2/notices/${draft.id}/read`, engineer, {}, { 'idempotency-key': idem });
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.body.data!.item.isRead).toBe(true);
    expect(await auditCount(h.pool, `entity = 'notice' AND entity_id = $1 AND action = 'notices.read'`, [draft.id])).toBe(3);
    expect(await outboxCount(h.pool, `entity = 'notice' AND entity_id = $1 AND event_type = 'notice.read'`, [draft.id])).toBe(3);
  });

  it('未读数：仅统计已发布、未过期、未读；过期公告不计入（直接造库内过期公告验证）', async () => {
    const fresh = await createNotice({ title: uniqueTitle('未读统计') });
    await publishNotice(fresh.id, 1);
    const before = (await call<{ unreadCount: number }>('GET', '/api/v2/notices/unread-count', auditor)).body.data!.unreadCount;
    expect(before).toBeGreaterThanOrEqual(1);
    // 直接造一条已发布且已过期的公告（app 角色 DML 可写）
    const expiredId = `NT-EXPIRED${Date.now().toString(36).toUpperCase()}`;
    await h.pool.query(
      `INSERT INTO notices (id, title, category, level, content, status, publish_at, expire_at, created_by, version)
       VALUES ($1, $2, 'announcement', 'normal', '过期公告', 'published', now() - interval '2 day', now() - interval '1 day', 'USR-T-ADMIN', 1)`,
      [expiredId, uniqueTitle('已过期')],
    );
    const after = (await call<{ unreadCount: number }>('GET', '/api/v2/notices/unread-count', auditor)).body.data!.unreadCount;
    expect(after).toBe(before);
    // 标记已读后未读数 -1
    await call('POST', `/api/v2/notices/${fresh.id}/read`, auditor, {});
    const afterRead = (await call<{ unreadCount: number }>('GET', '/api/v2/notices/unread-count', auditor)).body.data!.unreadCount;
    expect(afterRead).toBe(before - 1);
  });

  it('列表筛选/分页/置顶排序：category/level/status/pinned/q + page/pageSize meta', async () => {
    const tag = `筛选-${Date.now().toString(36)}`;
    const a = await createNotice({ title: `${tag}-A`, category: 'safety', level: 'urgent', isPinned: true });
    const b = await createNotice({ title: `${tag}-B`, category: 'safety', level: 'normal', isPinned: false });
    await publishNotice(a.id, 1);
    await publishNotice(b.id, 1);
    const all = await call<{ items: NoticeItem[] }>('GET', `/api/v2/notices?q=${encodeURIComponent(tag)}&category=safety&level=urgent&status=published&pinned=true`, admin);
    expect(all.statusCode).toBe(200);
    expect(all.body.data!.items.map((i) => i.id)).toEqual([a.id]);
    const meta = (all.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta;
    expect(meta).toMatchObject({ page: 1, pageSize: 20, total: 1 });
    const paged = await call<{ items: NoticeItem[] }>('GET', `/api/v2/notices?q=${encodeURIComponent(tag)}&page=1&pageSize=1`, admin);
    expect(paged.body.data!.items).toHaveLength(1);
    // 置顶优先（a 置顶排在前面）
    expect(paged.body.data!.items[0]?.id).toBe(a.id);
    const page2 = await call<{ items: NoticeItem[] }>('GET', `/api/v2/notices?q=${encodeURIComponent(tag)}&page=2&pageSize=1`, admin);
    expect(page2.body.data!.items.map((i) => i.id)).toEqual([b.id]);
    const pmeta = (page2.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta;
    expect(pmeta).toMatchObject({ page: 2, pageSize: 1, total: 2 });
    // 非 admin 列表不含草稿（status=draft 过滤返回空）
    const draftFilter = await call<{ items: NoticeItem[] }>('GET', '/api/v2/notices?status=draft', viewer);
    expect(draftFilter.body.data!.items).toEqual([]);
    // 非法查询参数 400
    const bad = await call('GET', '/api/v2/notices?pageSize=101', admin);
    expect(bad.statusCode).toBe(400);
  });

  it('校验与错误：400（缺标题/非法分类/未知字段/时间非法）、404 NOTICE_NOT_FOUND、422（失效早于发布）', async () => {
    const badTitle = await call('POST', '/api/v2/notices', admin, { title: '' });
    expect(badTitle.statusCode).toBe(400);
    const badExtra = await call('POST', '/api/v2/notices', admin, { title: 'x', extra: 1 });
    expect(badExtra.statusCode).toBe(400);
    const badCat = await call('POST', '/api/v2/notices', admin, { title: 'x', category: 'nope' });
    expect(badCat.statusCode).toBe(400);
    const badTime = await call('POST', '/api/v2/notices', admin, { title: 'x', publishAt: '2026-13-99T99:99' });
    expect(badTime.statusCode).toBe(400);
    const badRange = await call('POST', '/api/v2/notices', admin, { title: 'x', publishAt: '2026-05-01T09:00', expireAt: '2026-04-01T09:00' });
    expect(badRange.statusCode).toBe(400);
    const missing = 'NT-00000000000000000000';
    for (const [method, url, payload] of [
      ['GET', `/api/v2/notices/${missing}`, undefined],
      ['PUT', `/api/v2/notices/${missing}`, { expectedVersion: 1, title: 'x' }],
      ['POST', `/api/v2/notices/${missing}/publish`, { expectedVersion: 1 }],
      ['POST', `/api/v2/notices/${missing}/archive`, { expectedVersion: 1 }],
      ['POST', `/api/v2/notices/${missing}/read`, {}],
    ] as const) {
      const res = await call(method, url, admin, payload);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.body.error?.code, `${method} ${url}`).toBe(ERROR_CODES.NOTICE_NOT_FOUND);
    }
    const badId = await call('GET', '/api/v2/notices/APR-00000000000000000000', admin);
    expect(badId.statusCode).toBe(400);
  });
});

describe('notices 权限矩阵：四角色边界', () => {
  it('notice:read 四角色可读可标记已读；notice:write 仅 admin（create/update/publish/archive 403）', async () => {
    const pub = await createNotice({ title: uniqueTitle('权限矩阵') });
    await publishNotice(pub.id, 1);
    for (const token of [admin, auditor, engineer, viewer]) {
      const list = await call('GET', '/api/v2/notices', token);
      expect(list.statusCode).toBe(200);
      const unread = await call('GET', '/api/v2/notices/unread-count', token);
      expect(unread.statusCode).toBe(200);
      const detail = await call('GET', `/api/v2/notices/${pub.id}`, token);
      expect(detail.statusCode).toBe(200);
      const read = await call('POST', `/api/v2/notices/${pub.id}/read`, token, {});
      expect(read.statusCode).toBe(200);
    }
    for (const token of [auditor, engineer, viewer]) {
      const create = await call('POST', '/api/v2/notices', token, { title: '越权创建' });
      expect(create.statusCode).toBe(403);
      expect(create.body.error?.code).toBe(ERROR_CODES.FORBIDDEN);
      const update = await call('PUT', `/api/v2/notices/${pub.id}`, token, { expectedVersion: 2, title: '越权编辑' });
      expect(update.statusCode).toBe(403);
      const publish = await publishNotice(pub.id, 2, token);
      expect(publish.statusCode).toBe(403);
      const archive = await archiveNotice(pub.id, 2, token);
      expect(archive.statusCode).toBe(403);
    }
    // admin 可写
    const draft = await createNotice({ title: uniqueTitle('管理员可写') });
    expect(draft.status).toBe('draft');
  });
});
