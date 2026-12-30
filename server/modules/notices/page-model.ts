/**
 * notices SSR 视图模型（纯函数，无 SQL）：列表卡片行、筛选选项、标签、分页链接、表单字段元数据、详情 VM。
 * 模板只做展示循环（for/each），不做状态/权限/格式判断。
 */
import {
  NOTICE_CATEGORIES,
  NOTICE_CATEGORY_LABELS,
  NOTICE_LEVELS,
  NOTICE_LEVEL_LABELS,
  NOTICE_READ_STATES,
  NOTICE_READ_STATE_LABELS,
  NOTICE_STATUSES,
  NOTICE_STATUS_LABELS,
  type NoticeReadState,
} from './constants.js';
import type { NoticeView } from './schema.js';
import { levelTone, statusTone } from './view-model.js';

export interface SelectOptionVm {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface NoticeTabVm {
  readonly key: NoticeReadState;
  readonly label: string;
  readonly href: string;
  readonly active: boolean;
}

export function buildNoticeTabs(active: NoticeReadState, unreadCount: number): NoticeTabVm[] {
  const labelOf = (key: NoticeReadState): string => {
    if (key === 'unread') return `未读（${unreadCount}）`;
    return NOTICE_READ_STATE_LABELS[key];
  };
  return NOTICE_READ_STATES.map((key) => ({
    key,
    label: labelOf(key),
    href: key === 'all' ? '/notices' : `/notices?readState=${key}`,
    active: key === active,
  }));
}

export interface NoticeRowVm {
  readonly id: string;
  readonly title: string;
  readonly categoryLabel: string;
  readonly levelLabel: string;
  readonly levelTone: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly isPinned: boolean;
  readonly isRead: boolean;
  readonly isUnread: boolean;
  readonly publishAtLabel: string;
  readonly expireAtLabel: string;
  readonly createdByName: string;
  readonly version: number;
  readonly detailHref: string;
  readonly editHref: string | null;
}

export function toNoticeRowVm(v: NoticeView, canWrite: boolean): NoticeRowVm {
  return {
    id: v.id,
    title: v.title,
    categoryLabel: v.categoryLabel,
    levelLabel: v.levelLabel,
    levelTone: levelTone(v.level),
    statusLabel: v.statusLabel,
    statusTone: statusTone(v.status),
    isPinned: v.isPinned,
    isRead: v.isRead,
    isUnread: v.status === 'published' && !v.isRead,
    publishAtLabel: v.publishAt ?? '—',
    expireAtLabel: v.expireAt ?? '—',
    createdByName: v.createdByName,
    version: v.version,
    detailHref: `/notices/${v.id}`,
    editHref: canWrite && v.status !== 'archived' ? `/notices/${v.id}/edit` : null,
  };
}

export interface PaginationVm {
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
  readonly total: number;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly prevHref: string;
  readonly nextHref: string;
}

export interface NoticeFilterInput {
  readonly q?: string;
  readonly category?: string;
  readonly level?: string;
  readonly status?: string;
  readonly readState: NoticeReadState;
  readonly pinned?: boolean;
}

export function buildNoticePagination(input: NoticeFilterInput & { page: number; pageSize: number; total: number }): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(input.total / input.pageSize));
  const href = (page: number): string => {
    const p = new URLSearchParams();
    if (input.q) p.set('q', input.q);
    if (input.category) p.set('category', input.category);
    if (input.level) p.set('level', input.level);
    if (input.status) p.set('status', input.status);
    if (input.readState !== 'all') p.set('readState', input.readState);
    if (input.pinned !== undefined) p.set('pinned', String(input.pinned));
    p.set('page', String(page));
    return `/notices?${p.toString()}`;
  };
  return {
    page: input.page,
    pageSize: input.pageSize,
    totalPages,
    total: input.total,
    hasPrev: input.page > 1,
    hasNext: input.page < totalPages,
    prevHref: href(Math.max(1, input.page - 1)),
    nextHref: href(Math.min(totalPages, input.page + 1)),
  };
}

export interface NoticeFilterSelectsVm {
  readonly categoryOptions: SelectOptionVm[];
  readonly levelOptions: SelectOptionVm[];
  readonly statusOptions: SelectOptionVm[];
  readonly pinnedOptions: SelectOptionVm[];
  readonly readStateOptions: SelectOptionVm[];
}

export function buildNoticeFilterSelects(filter: NoticeFilterInput): NoticeFilterSelectsVm {
  const pinnedValue = filter.pinned === undefined ? '' : String(filter.pinned);
  return {
    categoryOptions: [
      { value: '', label: '全部分类', selected: !filter.category },
      ...NOTICE_CATEGORIES.map((c) => ({ value: c, label: NOTICE_CATEGORY_LABELS[c], selected: c === filter.category })),
    ],
    levelOptions: [
      { value: '', label: '全部级别', selected: !filter.level },
      ...NOTICE_LEVELS.map((l) => ({ value: l, label: NOTICE_LEVEL_LABELS[l], selected: l === filter.level })),
    ],
    statusOptions: [
      { value: '', label: '全部状态', selected: !filter.status },
      ...NOTICE_STATUSES.map((s) => ({ value: s, label: NOTICE_STATUS_LABELS[s], selected: s === filter.status })),
    ],
    pinnedOptions: [
      { value: '', label: '全部（置顶/普通）', selected: pinnedValue === '' },
      { value: 'true', label: '仅置顶', selected: pinnedValue === 'true' },
      { value: 'false', label: '仅普通', selected: pinnedValue === 'false' },
    ],
    readStateOptions: NOTICE_READ_STATES.map((r) => ({ value: r, label: NOTICE_READ_STATE_LABELS[r], selected: r === filter.readState })),
  };
}

export interface NoticeFormFieldVm {
  readonly name: string;
  readonly label: string;
  readonly type: 'text' | 'textarea' | 'select' | 'datetime-local';
  readonly value: string;
  readonly required: boolean;
  readonly readOnly: boolean;
  readonly maxLength: number;
  readonly placeholder: string;
  readonly hint: string;
  readonly options: SelectOptionVm[];
}

export interface NoticeFormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly fields: NoticeFormFieldVm[];
  readonly expectedVersion: number | null;
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
}

function fld(
  name: string,
  label: string,
  type: NoticeFormFieldVm['type'],
  value: string,
  opts: Partial<Pick<NoticeFormFieldVm, 'required' | 'readOnly' | 'maxLength' | 'placeholder' | 'hint' | 'options'>> = {},
): NoticeFormFieldVm {
  return {
    name,
    label,
    type,
    value,
    required: opts.required ?? false,
    readOnly: opts.readOnly ?? false,
    maxLength: opts.maxLength ?? 0,
    placeholder: opts.placeholder ?? '',
    hint: opts.hint ?? '',
    options: opts.options ?? [],
  };
}

/** 视图时间（YYYY-MM-DD HH:mm，Asia/Shanghai）→ datetime-local 输入值（YYYY-MM-DDTHH:mm）。 */
function toDateTimeLocal(v: string | null): string {
  return v ? v.replace(' ', 'T') : '';
}

export function buildNoticeForm(mode: 'create' | 'edit', rec: NoticeView | null, idempotencyKey: string): NoticeFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const category = v?.category ?? 'announcement';
  const level = v?.level ?? 'normal';
  const pinned = v?.isPinned ? 'true' : 'false';
  const fields: NoticeFormFieldVm[] = [
    fld('title', '标题', 'text', v?.title ?? '', { required: true, maxLength: 200, placeholder: '如 关于设备巡检安排的通知' }),
    fld('category', '分类', 'select', category, {
      required: true,
      options: NOTICE_CATEGORIES.map((c) => ({ value: c, label: NOTICE_CATEGORY_LABELS[c], selected: c === category })),
    }),
    fld('level', '级别', 'select', level, {
      required: true,
      options: NOTICE_LEVELS.map((l) => ({ value: l, label: NOTICE_LEVEL_LABELS[l], selected: l === level })),
    }),
    fld('isPinned', '置顶', 'select', pinned, {
      options: [
        { value: 'false', label: '否', selected: pinned === 'false' },
        { value: 'true', label: '是', selected: pinned === 'true' },
      ],
    }),
    fld('publishAt', '发布时间', 'datetime-local', toDateTimeLocal(v?.publishAt ?? null), { hint: '可留空（发布时自动取当前时间）；按北京时间解释' }),
    fld('expireAt', '失效时间', 'datetime-local', toDateTimeLocal(v?.expireAt ?? null), { hint: '可留空；不得早于发布时间' }),
    fld('content', '正文', 'textarea', v?.content ?? '', { maxLength: 5000, placeholder: '公告正文内容' }),
  ];
  return {
    mode: edit ? 'edit' : 'create',
    title: edit ? `编辑公告：${v.title}` : '新建公告',
    action: edit ? `/notices/${v.id}` : '/notices',
    fields,
    expectedVersion: edit ? v.version : null,
    idempotencyKey,
    submitLabel: edit ? '保存修改' : '保存草稿',
    cancelHref: edit ? `/notices/${v.id}` : '/notices',
  };
}

export interface NoticeDetailVm {
  readonly notice: NoticeView;
  readonly levelTone: string;
  readonly statusTone: string;
  readonly canWrite: boolean;
  readonly canEdit: boolean;
  readonly canPublish: boolean;
  readonly canArchive: boolean;
  readonly canMarkRead: boolean;
  readonly readLabel: string;
  readonly editHref: string | null;
  readonly backHref: string;
  readonly publishKey: string;
  readonly archiveKey: string;
  readonly readKey: string;
  readonly readOnlyNotice: string | null;
}

export function buildNoticeDetailVm(
  notice: NoticeView,
  canWrite: boolean,
  keys: { publishKey: string; archiveKey: string; readKey: string },
): NoticeDetailVm {
  const archived = notice.status === 'archived';
  return {
    notice,
    levelTone: levelTone(notice.level),
    statusTone: statusTone(notice.status),
    canWrite,
    canEdit: canWrite && !archived,
    canPublish: canWrite && notice.status === 'draft',
    canArchive: canWrite && notice.status === 'published',
    canMarkRead: notice.status === 'published' && !notice.isRead,
    readLabel: notice.isRead ? '已读' : '未读',
    editHref: canWrite && !archived ? `/notices/${notice.id}/edit` : null,
    backHref: '/notices',
    publishKey: keys.publishKey,
    archiveKey: keys.archiveKey,
    readKey: keys.readKey,
    readOnlyNotice: archived ? '公告已归档，内容只读。' : null,
  };
}
