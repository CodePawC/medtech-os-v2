/**
 * notices 纯函数单元测试：zod 契约（.strict() / 校验规则 / 时间归一化）与 view-model / page-model 派生数据。
 * 不访问 DB / 网络。
 */
import { describe, it, expect } from 'vitest';
import {
  createNoticeBodySchema,
  emptyQuerySchema,
  listNoticesQuerySchema,
  normalizeDateTime,
  noticeActionFormSchema,
  noticeFormSchema,
  noticeIdParamSchema,
  noticeListPageQuerySchema,
  noticeReadFormSchema,
  noticeViewSchema,
  publishNoticeBodySchema,
  updateNoticeBodySchema,
} from '../../server/modules/notices/schema.js';
import {
  NOTICE_CATEGORIES,
  NOTICE_CATEGORY_LABELS,
  NOTICE_COMMANDS,
  NOTICE_LEVELS,
  NOTICE_LEVEL_LABELS,
  NOTICE_STATUSES,
  NOTICE_STATUS_LABELS,
  NOTICE_READ_STATES,
  NOTICE_READ_STATE_LABELS,
} from '../../server/modules/notices/constants.js';
import {
  categoryLabel,
  formatDateTime,
  levelLabel,
  levelTone,
  statusLabel,
  statusTone,
  toNoticeView,
} from '../../server/modules/notices/view-model.js';
import {
  buildNoticeDetailVm,
  buildNoticeFilterSelects,
  buildNoticeForm,
  buildNoticePagination,
  buildNoticeTabs,
  toNoticeRowVm,
} from '../../server/modules/notices/page-model.js';
import type { NoticeRow } from '../../server/modules/notices/repository.js';
import type { NoticeView } from '../../server/modules/notices/schema.js';

const CREATED = new Date('2026-01-02T03:04:05Z'); // Asia/Shanghai 2026-01-02 11:04
const PUBLISHED = new Date('2026-01-03T01:30:00Z'); // Asia/Shanghai 2026-01-03 09:30

function row(overrides: Partial<NoticeRow> = {}): NoticeRow {
  return {
    id: 'NT-ABCDEF123456',
    title: '关于设备巡检安排的通知',
    category: 'announcement',
    level: 'normal',
    content: '第一行\n第二行',
    is_pinned: false,
    status: 'published',
    publish_at: PUBLISHED,
    expire_at: null,
    created_by: 'USR-T-ADMIN',
    created_by_name: '系统管理员',
    version: 2,
    is_read: false,
    read_at: null,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

function view(overrides: Partial<NoticeView> = {}): NoticeView {
  return { ...toNoticeView(row()), ...overrides };
}

describe('notices 常量：分类/级别/状态/已读状态中文标签完整', () => {
  it('每个枚举值都有非空中文标签', () => {
    for (const c of NOTICE_CATEGORIES) expect(NOTICE_CATEGORY_LABELS[c]).toBeTruthy();
    for (const l of NOTICE_LEVELS) expect(NOTICE_LEVEL_LABELS[l]).toBeTruthy();
    for (const s of NOTICE_STATUSES) expect(NOTICE_STATUS_LABELS[s]).toBeTruthy();
    for (const r of NOTICE_READ_STATES) expect(NOTICE_READ_STATE_LABELS[r]).toBeTruthy();
    expect(NOTICE_COMMANDS).toEqual({
      CREATE: 'notices.create',
      UPDATE: 'notices.update',
      PUBLISH: 'notices.publish',
      ARCHIVE: 'notices.archive',
      READ: 'notices.read',
    });
  });
});

describe('notices schema：查询/参数/请求体校验', () => {
  it('listNoticesQuerySchema：默认 readState=all/page=1/pageSize=20；枚举与范围校验；未知字段拒绝', () => {
    expect(listNoticesQuerySchema.parse({})).toEqual({ readState: 'all', page: 1, pageSize: 20 });
    expect(listNoticesQuerySchema.parse({ readState: 'unread', pinned: 'true', page: '2', pageSize: '10', q: ' 巡检 ' })).toMatchObject({
      readState: 'unread',
      pinned: 'true',
      page: 2,
      pageSize: 10,
      q: '巡检',
    });
    expect(listNoticesQuerySchema.safeParse({ readState: 'nope' }).success).toBe(false);
    expect(listNoticesQuerySchema.safeParse({ category: 'unknown' }).success).toBe(false);
    expect(listNoticesQuerySchema.safeParse({ level: 'fatal' }).success).toBe(false);
    expect(listNoticesQuerySchema.safeParse({ status: 'deleted' }).success).toBe(false);
    expect(listNoticesQuerySchema.safeParse({ pinned: 'yes' }).success).toBe(false);
    expect(listNoticesQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(listNoticesQuerySchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(listNoticesQuerySchema.safeParse({ q: 'x'.repeat(101) }).success).toBe(false);
    expect(listNoticesQuerySchema.safeParse({ extra: '1' }).success).toBe(false);
    expect(emptyQuerySchema.safeParse({}).success).toBe(true);
    expect(emptyQuerySchema.safeParse({ a: '1' }).success).toBe(false);
  });

  it('noticeIdParamSchema：仅接受 NT- 前缀 + 6–64 位字母数字下划线连字符', () => {
    expect(noticeIdParamSchema.parse({ id: 'NT-ABCDEF123456' })).toEqual({ id: 'NT-ABCDEF123456' });
    expect(noticeIdParamSchema.safeParse({ id: 'NT-12345' }).success).toBe(false);
    expect(noticeIdParamSchema.safeParse({ id: 'APR-00000000000000000000' }).success).toBe(false);
    expect(noticeIdParamSchema.safeParse({ id: 'NT-ABCDEF123456', extra: '1' }).success).toBe(false);
    expect(noticeIdParamSchema.safeParse({ id: 'NT-BAD$ID123456' }).success).toBe(false);
  });

  it('normalizeDateTime：无时区按 +08:00 解释；带 Z/偏移量原样保留；带秒补齐', () => {
    expect(normalizeDateTime('2026-01-03T09:30')).toBe('2026-01-03T09:30:00+08:00');
    expect(normalizeDateTime('2026-01-03T09:30:15')).toBe('2026-01-03T09:30:15+08:00');
    expect(normalizeDateTime('2026-01-03T01:30:00Z')).toBe('2026-01-03T01:30:00Z');
    expect(normalizeDateTime('2026-01-03T09:30:00+08:00')).toBe('2026-01-03T09:30:00+08:00');
  });

  it('createNoticeBodySchema：默认值 + 时间归一化 + 未知字段拒绝 + expireAt 不得早于 publishAt', () => {
    const parsed = createNoticeBodySchema.parse({ title: '  标题  ' });
    expect(parsed).toMatchObject({ title: '标题', category: 'announcement', level: 'normal', content: '', isPinned: false, publishAt: null, expireAt: null });
    const withDates = createNoticeBodySchema.parse({ title: '标题', publishAt: '2026-01-03T09:30', expireAt: '2026-01-04T09:30' });
    expect(withDates.publishAt).toBe('2026-01-03T09:30:00+08:00');
    expect(withDates.expireAt).toBe('2026-01-04T09:30:00+08:00');
    expect(createNoticeBodySchema.parse({ title: '标题', publishAt: '', expireAt: null }).publishAt).toBeNull();
    expect(createNoticeBodySchema.safeParse({ title: '' }).success).toBe(false);
    expect(createNoticeBodySchema.safeParse({ title: 'x'.repeat(201) }).success).toBe(false);
    expect(createNoticeBodySchema.safeParse({ title: '标题', content: 'x'.repeat(5001) }).success).toBe(false);
    expect(createNoticeBodySchema.safeParse({ title: '标题', category: 'bad' }).success).toBe(false);
    expect(createNoticeBodySchema.safeParse({ title: '标题', level: 'bad' }).success).toBe(false);
    expect(createNoticeBodySchema.safeParse({ title: '标题', publishAt: 'not-a-date' }).success).toBe(false);
    expect(createNoticeBodySchema.safeParse({ title: '标题', extra: true }).success).toBe(false);
    const bad = createNoticeBodySchema.safeParse({ title: '标题', publishAt: '2026-01-04T09:30', expireAt: '2026-01-03T09:30' });
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.path).toEqual(['expireAt']);
  });

  it('updateNoticeBodySchema：必须带 expectedVersion（coerce 正整数）', () => {
    expect(updateNoticeBodySchema.safeParse({ title: '标题' }).success).toBe(false);
    expect(updateNoticeBodySchema.safeParse({ title: '标题', expectedVersion: 0 }).success).toBe(false);
    const parsed = updateNoticeBodySchema.parse({ title: '标题', expectedVersion: '3' });
    expect(parsed.expectedVersion).toBe(3);
    expect(updateNoticeBodySchema.safeParse({ title: '标题', expectedVersion: 1, extra: 'x' }).success).toBe(false);
  });

  it('publish/archive 请求体：expectedVersion 必须为数字正整数（不 coerce 字符串）', () => {
    expect(publishNoticeBodySchema.parse({ expectedVersion: 2 })).toEqual({ expectedVersion: 2 });
    expect(publishNoticeBodySchema.safeParse({ expectedVersion: '2' }).success).toBe(false);
    expect(publishNoticeBodySchema.safeParse({ expectedVersion: 0 }).success).toBe(false);
    expect(publishNoticeBodySchema.safeParse({ expectedVersion: 2, extra: 1 }).success).toBe(false);
    expect(publishNoticeBodySchema.safeParse({}).success).toBe(false);
    expect(publishNoticeBodySchema.parse({ expectedVersion: 2 })).toEqual({ expectedVersion: 2 });
    expect(updateNoticeBodySchema.safeParse({ title: 't', expectedVersion: 1 }).success).toBe(true);
  });

  it('noticeViewSchema：视图字段完整', () => {
    const parsed = noticeViewSchema.parse(view());
    expect(Object.keys(parsed).sort()).toEqual(
      ['category', 'categoryLabel', 'content', 'createdAt', 'createdBy', 'createdByName', 'expireAt', 'id', 'isPinned', 'isRead', 'level', 'levelLabel', 'publishAt', 'readAt', 'status', 'statusLabel', 'title', 'updatedAt', 'version'].sort(),
    );
  });
});

describe('notices schema：SSR 表单/页面查询', () => {
  it('noticeListPageQuerySchema：空串被丢弃后使用默认值；非法枚举拒绝', () => {
    expect(noticeListPageQuerySchema.parse({ q: '', category: '', level: '', status: '', readState: '', pinned: '', page: '', pageSize: '' })).toEqual({
      readState: 'all',
      page: 1,
      pageSize: 20,
    });
    expect(noticeListPageQuerySchema.parse({ readState: 'read', category: 'policy', pinned: 'false', page: '2' })).toMatchObject({
      readState: 'read',
      category: 'policy',
      pinned: 'false',
      page: 2,
    });
    expect(noticeListPageQuerySchema.safeParse({ readState: 'bogus' }).success).toBe(false);
    expect(noticeListPageQuerySchema.safeParse({ extra: 'x' }).success).toBe(false);
  });

  it('noticeFormSchema：isPinned 布尔预处理（true/on/1）+ expectedVersion/_idempotencyKey 可选 + 失效时间校验', () => {
    const base = { title: '公告', category: 'policy', level: 'important', content: '正文', publishAt: '', expireAt: '' };
    expect(noticeFormSchema.parse({ ...base, isPinned: 'true' })).toMatchObject({ isPinned: true, publishAt: null, expireAt: null });
    expect(noticeFormSchema.parse({ ...base, isPinned: 'on' }).isPinned).toBe(true);
    expect(noticeFormSchema.parse({ ...base, isPinned: 'false' }).isPinned).toBe(false);
    expect(noticeFormSchema.parse({ ...base, isPinned: '' }).isPinned).toBe(false);
    const edit = noticeFormSchema.parse({ ...base, isPinned: 'false', expectedVersion: '4', _idempotencyKey: 'k-1' });
    expect(edit.expectedVersion).toBe(4);
    expect(edit._idempotencyKey).toBe('k-1');
    expect(noticeFormSchema.safeParse({ ...base, isPinned: 'false', publishAt: '2026-01-04T09:30', expireAt: '2026-01-03T09:30' }).success).toBe(false);
    expect(noticeFormSchema.safeParse({ ...base, isPinned: 'false', extra: 'x' }).success).toBe(false);
    expect(noticeFormSchema.parse({ ...base }).isPinned).toBe(false);
    expect(noticeFormSchema.safeParse({ ...base, isPinned: 'false', title: '' }).success).toBe(false);
  });

  it('noticeActionFormSchema / noticeReadFormSchema', () => {
    expect(noticeActionFormSchema.parse({ expectedVersion: '2', _idempotencyKey: 'k' })).toEqual({ expectedVersion: 2, _idempotencyKey: 'k' });
    expect(noticeActionFormSchema.safeParse({ expectedVersion: 0 }).success).toBe(false);
    expect(noticeActionFormSchema.safeParse({}).success).toBe(false);
    expect(noticeActionFormSchema.safeParse({ expectedVersion: 1, extra: 'x' }).success).toBe(false);
    expect(noticeReadFormSchema.parse({})).toEqual({});
    expect(noticeReadFormSchema.parse({ _idempotencyKey: 'k' })).toEqual({ _idempotencyKey: 'k' });
    expect(noticeReadFormSchema.safeParse({ extra: 'x' }).success).toBe(false);
  });
});

describe('notices view-model：时间格式/标签/色调/行 → 视图', () => {
  it('formatDateTime：Asia/Shanghai 固定 +08:00；空值/非法值返回空串', () => {
    expect(formatDateTime(CREATED)).toBe('2026-01-02 11:04');
    expect(formatDateTime('2026-01-02T03:04:05Z')).toBe('2026-01-02 11:04');
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime(undefined)).toBe('');
    expect(formatDateTime('not-a-date')).toBe('');
  });

  it('标签/色调：未知值回退原值；urgent→danger、important→warn、normal→muted；published→ok、draft→warn、archived→muted', () => {
    expect(categoryLabel('announcement')).toBe('通知');
    expect(categoryLabel('other')).toBe('其他');
    expect(categoryLabel('weird')).toBe('weird');
    expect(levelLabel('urgent')).toBe('紧急');
    expect(levelLabel('weird')).toBe('weird');
    expect(statusLabel('archived')).toBe('已归档');
    expect(statusLabel('weird')).toBe('weird');
    expect(levelTone('urgent')).toBe('danger');
    expect(levelTone('important')).toBe('warn');
    expect(levelTone('normal')).toBe('muted');
    expect(levelTone('weird')).toBe('muted');
    expect(statusTone('published')).toBe('ok');
    expect(statusTone('draft')).toBe('warn');
    expect(statusTone('archived')).toBe('muted');
    expect(statusTone('weird')).toBe('muted');
  });

  it('toNoticeView：行 → 视图（标签/时间格式化/已读布尔/发布人显示名回退）', () => {
    const v = toNoticeView(row({ is_read: true, read_at: PUBLISHED }));
    expect(v).toMatchObject({
      id: 'NT-ABCDEF123456',
      title: '关于设备巡检安排的通知',
      category: 'announcement',
      categoryLabel: '通知',
      level: 'normal',
      levelLabel: '普通',
      isPinned: false,
      status: 'published',
      statusLabel: '已发布',
      publishAt: '2026-01-03 09:30',
      expireAt: null,
      createdBy: 'USR-T-ADMIN',
      createdByName: '系统管理员',
      version: 2,
      isRead: true,
      readAt: '2026-01-03 09:30',
      createdAt: '2026-01-02 11:04',
      updatedAt: '2026-01-02 11:04',
    });
    expect(toNoticeView(row({ created_by_name: undefined })).createdByName).toBe('USR-T-ADMIN');
    expect(toNoticeView(row({ is_read: undefined })).isRead).toBe(false);
    expect(toNoticeView(row({ publish_at: null, expire_at: PUBLISHED })).publishAt).toBeNull();
    expect(toNoticeView(row({ publish_at: null, expire_at: PUBLISHED })).expireAt).toBe('2026-01-03 09:30');
  });
});

describe('notices page-model：标签/筛选/分页/行/表单/详情 VM', () => {
  it('buildNoticeTabs：未读标签带数量；active 标记；链接切换 readState', () => {
    const tabs = buildNoticeTabs('unread', 3);
    expect(tabs.map((t) => t.key)).toEqual(['all', 'unread', 'read']);
    expect(tabs.find((t) => t.key === 'unread')).toMatchObject({ label: '未读（3）', href: '/notices?readState=unread', active: true });
    expect(tabs.find((t) => t.key === 'all')).toMatchObject({ label: '全部', href: '/notices', active: false });
    expect(tabs.find((t) => t.key === 'read')).toMatchObject({ href: '/notices?readState=read', active: false });
  });

  it('buildNoticeFilterSelects：选中项与筛选值一致；空值为“全部”', () => {
    const s = buildNoticeFilterSelects({ category: 'policy', level: 'urgent', status: 'draft', readState: 'unread', pinned: true });
    expect(s.categoryOptions.find((o) => o.selected)?.value).toBe('policy');
    expect(s.levelOptions.find((o) => o.selected)?.value).toBe('urgent');
    expect(s.statusOptions.find((o) => o.selected)?.value).toBe('draft');
    expect(s.pinnedOptions.find((o) => o.selected)?.value).toBe('true');
    expect(s.readStateOptions.find((o) => o.selected)?.value).toBe('unread');
    const empty = buildNoticeFilterSelects({ readState: 'all' });
    expect(empty.categoryOptions[0]).toMatchObject({ value: '', selected: true });
    expect(empty.pinnedOptions[0]).toMatchObject({ value: '', selected: true });
  });

  it('buildNoticePagination：总页数/上下页链接保留筛选参数', () => {
    const p = buildNoticePagination({ q: '巡检', category: 'policy', level: 'normal', status: 'published', readState: 'unread', pinned: false, page: 2, pageSize: 10, total: 25 });
    expect(p).toMatchObject({ page: 2, pageSize: 10, totalPages: 3, total: 25, hasPrev: true, hasNext: true });
    expect(p.prevHref).toContain('q=%E5%B7%A1%E6%A3%80');
    expect(p.prevHref).toContain('readState=unread');
    expect(p.prevHref).toContain('pinned=false');
    expect(p.prevHref).toContain('page=1');
    expect(p.nextHref).toContain('page=3');
    const single = buildNoticePagination({ readState: 'all', page: 1, pageSize: 20, total: 0 });
    expect(single).toMatchObject({ totalPages: 1, hasPrev: false, hasNext: false });
  });

  it('toNoticeRowVm：置顶/未读标记、编辑入口按 canWrite 与状态预计算', () => {
    const pubUnread = toNoticeRowVm(view({ isPinned: true, isRead: false }), true);
    expect(pubUnread).toMatchObject({
      levelTone: 'muted',
      statusTone: 'ok',
      isPinned: true,
      isUnread: true,
      detailHref: '/notices/NT-ABCDEF123456',
      editHref: '/notices/NT-ABCDEF123456/edit',
      publishAtLabel: '2026-01-03 09:30',
      expireAtLabel: '—',
    });
    const draftReadOnly = toNoticeRowVm(view({ status: 'draft', isRead: true }), false);
    expect(draftReadOnly).toMatchObject({ isUnread: false, editHref: null, statusTone: 'warn' });
    const archived = toNoticeRowVm(view({ status: 'archived' }), true);
    expect(archived.editHref).toBeNull();
    expect(archived.statusTone).toBe('muted');
  });

  it('buildNoticeForm：新建默认值；编辑回填 datetime-local 值、expectedVersion 与 action', () => {
    const create = buildNoticeForm('create', null, 'key-1');
    expect(create).toMatchObject({ mode: 'create', title: '新建公告', action: '/notices', expectedVersion: null, idempotencyKey: 'key-1', submitLabel: '保存草稿', cancelHref: '/notices' });
    const fields = Object.fromEntries(create.fields.map((f) => [f.name, f]));
    expect(Object.keys(fields)).toEqual(['title', 'category', 'level', 'isPinned', 'publishAt', 'expireAt', 'content']);
    expect(fields.title).toMatchObject({ type: 'text', value: '', required: true, maxLength: 200 });
    expect(fields.content).toMatchObject({ type: 'textarea', value: '', maxLength: 5000 });
    expect(fields.isPinned?.options.find((o) => o.selected)?.value).toBe('false');
    expect(fields.category?.options.find((o) => o.selected)?.value).toBe('announcement');
    expect(fields.level?.options.find((o) => o.selected)?.value).toBe('normal');
    const edit = buildNoticeForm('edit', view({ isPinned: true }), 'key-2');
    const ef = Object.fromEntries(edit.fields.map((f) => [f.name, f]));
    expect(edit).toMatchObject({ mode: 'edit', action: '/notices/NT-ABCDEF123456', expectedVersion: 2, cancelHref: '/notices/NT-ABCDEF123456' });
    expect(ef.publishAt?.value).toBe('2026-01-03T09:30');
    expect(ef.isPinned?.options.find((o) => o.selected)?.value).toBe('true');
    expect(ef.title?.value).toBe('关于设备巡检安排的通知');
  });

  it('buildNoticeDetailVm：按权限与状态预计算可执行动作', () => {
    const keys = { publishKey: 'pk', archiveKey: 'ak', readKey: 'rk' };
    const draft = buildNoticeDetailVm(view({ status: 'draft', isRead: false }), true, keys);
    expect(draft).toMatchObject({ canWrite: true, canEdit: true, canPublish: true, canArchive: false, canMarkRead: false, readOnlyNotice: null });
    const pub = buildNoticeDetailVm(view({ status: 'published', isRead: false }), false, keys);
    expect(pub).toMatchObject({ canWrite: false, canEdit: false, canPublish: false, canArchive: false, canMarkRead: true, editHref: null, readLabel: '未读' });
    const pubAdmin = buildNoticeDetailVm(view({ status: 'published', isRead: true }), true, keys);
    expect(pubAdmin).toMatchObject({ canEdit: true, canPublish: false, canArchive: true, canMarkRead: false, readLabel: '已读', editHref: '/notices/NT-ABCDEF123456/edit' });
    const arch = buildNoticeDetailVm(view({ status: 'archived' }), true, keys);
    expect(arch).toMatchObject({ canEdit: false, canPublish: false, canArchive: false, canMarkRead: false, editHref: null });
    expect(arch.readOnlyNotice).toContain('已归档');
    expect(arch).toMatchObject({ publishKey: 'pk', archiveKey: 'ak', readKey: 'rk' });
  });
});
