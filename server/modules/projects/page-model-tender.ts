/**
 * projects SSR 视图模型（招标部分，纯函数，无 SQL）：招标列表行/筛选/分页、招标表单、投标人行/表单、招标详情 VM
 * （流程动作与定标表单按状态与权限预计算）。模板只做展示循环（for/each），不做状态/权限/格式判断。
 */
import {
  BID_STATUSES,
  BID_STATUS_LABELS,
  TENDER_METHODS,
  TENDER_METHOD_LABELS,
  TENDER_STATUSES,
  TENDER_STATUS_LABELS,
} from './constants.js';
import type { BidderView, TenderView } from './schema-tender.js';
import { bidStatusTone, tenderStatusTone } from './view-model.js';
import type { FormFieldVm, PaginationVm, SelectOptionVm } from './page-model.js';

function moneyLabel(v: string): string {
  return `¥${v}`;
}

function fld(
  name: string,
  label: string,
  type: FormFieldVm['type'],
  value: string,
  opts: Partial<Pick<FormFieldVm, 'required' | 'maxLength' | 'placeholder' | 'hint' | 'options'>> = {},
): FormFieldVm {
  return {
    name,
    label,
    type,
    value,
    required: opts.required ?? false,
    maxLength: opts.maxLength ?? 0,
    placeholder: opts.placeholder ?? '',
    hint: opts.hint ?? '',
    options: opts.options ?? [],
  };
}

function selectOptions(values: readonly string[], labels: Record<string, string>, current: string): SelectOptionVm[] {
  return values.map((v) => ({ value: v, label: labels[v] ?? v, selected: v === current }));
}

export interface TenderRowVm {
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly projectName: string;
  readonly methodLabel: string;
  readonly budgetLabel: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly deadlineLabel: string;
  readonly bidderCountLabel: string;
  readonly awardLabel: string;
  readonly hasAward: boolean;
  readonly detailHref: string;
  readonly editHref: string | null;
}

export function toTenderRowVm(v: TenderView, canWrite: boolean): TenderRowVm {
  const terminal = v.status === 'awarded' || v.status === 'failed' || v.status === 'cancelled';
  return {
    id: v.id,
    code: v.code,
    title: v.title,
    projectName: v.projectName ?? '未关联项目',
    methodLabel: v.methodLabel,
    budgetLabel: moneyLabel(v.budget),
    statusLabel: v.statusLabel,
    statusTone: tenderStatusTone(v.status),
    deadlineLabel: v.bidDeadline ?? '—',
    bidderCountLabel: `${v.bidderCount} 家`,
    awardLabel: v.awardWinnerName ? `${v.awardWinnerName} · ¥${v.awardAmount ?? '0'}` : '—',
    hasAward: v.status === 'awarded',
    detailHref: `/tenders/${v.id}`,
    editHref: canWrite && !terminal ? `/tenders/${v.id}/edit` : null,
  };
}

export interface TenderFilterInput {
  readonly q?: string;
  readonly method?: string;
  readonly status?: string;
  readonly projectId?: string;
}

export interface TenderFilterSelectsVm {
  readonly methodOptions: SelectOptionVm[];
  readonly statusOptions: SelectOptionVm[];
}

export function buildTenderFilterSelects(filter: TenderFilterInput): TenderFilterSelectsVm {
  return {
    methodOptions: [
      { value: '', label: '全部方式', selected: !filter.method },
      ...TENDER_METHODS.map((m) => ({ value: m, label: TENDER_METHOD_LABELS[m], selected: m === filter.method })),
    ],
    statusOptions: [
      { value: '', label: '全部状态', selected: !filter.status },
      ...TENDER_STATUSES.map((s) => ({ value: s, label: TENDER_STATUS_LABELS[s], selected: s === filter.status })),
    ],
  };
}

export function buildTenderPagination(input: TenderFilterInput & { page: number; pageSize: number; total: number }): PaginationVm {
  const totalPages = Math.max(1, Math.ceil(input.total / input.pageSize));
  const href = (page: number): string => {
    const p = new URLSearchParams();
    if (input.q) p.set('q', input.q);
    if (input.method) p.set('method', input.method);
    if (input.status) p.set('status', input.status);
    if (input.projectId) p.set('projectId', input.projectId);
    p.set('page', String(page));
    return `/tenders?${p.toString()}`;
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

export interface TenderFormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly expectedVersion: number | null;
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
}

export function buildTenderForm(
  mode: 'create' | 'edit',
  rec: TenderView | null,
  idempotencyKey: string,
  projectOptions: readonly { value: string; label: string }[] = [],
): TenderFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const method = v?.method ?? 'open';
  const projectId = v?.projectId ?? '';
  const projOptions: SelectOptionVm[] = [
    { value: '', label: '不关联项目', selected: projectId === '' },
    ...projectOptions.map((o) => ({ value: o.value, label: o.label, selected: o.value === projectId })),
  ];
  const fields: FormFieldVm[] = [
    fld('code', '招标编号', 'text', v?.code ?? '', { required: true, maxLength: 32, placeholder: '如 TND-2026-001' }),
    fld('title', '招标名称', 'text', v?.title ?? '', { required: true, maxLength: 200, placeholder: '如 影像设备采购公开招标' }),
    fld('projectId', '关联项目', 'select', projectId, { options: projOptions, hint: '可选：从项目台账选择' }),
    fld('method', '招标方式', 'select', method, { required: true, options: selectOptions(TENDER_METHODS, TENDER_METHOD_LABELS, method) }),
    fld('budget', '预算/控制价（元）', 'text', v?.budget ?? '0', { required: true, maxLength: 15, placeholder: '0.00' }),
    fld('announcementDate', '公告日期', 'date', v?.announcementDate ?? '', { hint: '可留空；发布公告动作缺省取当日' }),
    fld('bidDeadline', '投标截止日', 'date', v?.bidDeadline ?? '', { hint: '不得早于公告日期' }),
    fld('bidOpeningDate', '开标日期', 'date', v?.bidOpeningDate ?? '', { hint: '不得早于投标截止日' }),
    fld('description', '招标说明', 'textarea', v?.description ?? '', { maxLength: 2000, placeholder: '招标范围、资格要求等' }),
  ];
  return {
    mode: edit ? 'edit' : 'create',
    title: edit ? `编辑招标项目：${v.title}` : '新建招标项目',
    action: edit ? `/tenders/${v.id}` : '/tenders',
    fields,
    expectedVersion: edit ? v.version : null,
    idempotencyKey,
    submitLabel: edit ? '保存修改' : '创建招标项目',
    cancelHref: edit ? `/tenders/${v.id}` : '/tenders',
  };
}

export interface BidderRowVm extends BidderView {
  readonly bidStatusTone: string;
  readonly quoteLabel: string;
  readonly scoreLabel: string;
  readonly editKey: string;
  readonly statusOptions: SelectOptionVm[];
}

export function toBidderRowVm(b: BidderView, keys: { editKey: string }): BidderRowVm {
  return {
    ...b,
    bidStatusTone: bidStatusTone(b.bidStatus),
    quoteLabel: moneyLabel(b.quoteAmount),
    scoreLabel: b.score ?? '—',
    editKey: keys.editKey,
    statusOptions: selectOptions(BID_STATUSES, BID_STATUS_LABELS, b.bidStatus),
  };
}

export interface BidderFormVm {
  readonly mode: 'create' | 'edit';
  readonly title: string;
  readonly action: string;
  readonly fields: FormFieldVm[];
  readonly expectedVersion: number | null;
  readonly idempotencyKey: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
}

export function buildBidderForm(idempotencyKey: string, tenderId: string): BidderFormVm {
  const fields: FormFieldVm[] = [
    fld('supplierName', '投标人名称', 'text', '', { required: true, maxLength: 200, placeholder: '供应商/投标单位全称' }),
    fld('quoteAmount', '投标报价（元）', 'text', '', { required: true, maxLength: 15, placeholder: '0.00' }),
    fld('contactName', '联系人', 'text', '', { maxLength: 100, placeholder: '联系人姓名' }),
    fld('contactPhone', '联系电话', 'text', '', { maxLength: 40, placeholder: '电话/手机' }),
    fld('bidStatus', '投标状态', 'select', 'submitted', { required: true, options: selectOptions(BID_STATUSES, BID_STATUS_LABELS, 'submitted') }),
    fld('score', '综合评分', 'text', '', { maxLength: 6, placeholder: '0–100（可选）', hint: '最多 2 位小数' }),
    fld('remark', '备注', 'textarea', '', { maxLength: 1000, placeholder: '资格、报价或评审说明' }),
  ];
  return {
    mode: 'create',
    title: '登记投标人',
    action: `/tenders/${tenderId}/bidders`,
    fields,
    expectedVersion: null,
    idempotencyKey,
    submitLabel: '登记投标人',
    cancelHref: `/tenders/${tenderId}`,
  };
}

export interface TenderActionFormVm {
  readonly action: string;
  readonly label: string;
  readonly key: string;
  readonly needsAward: boolean;
  readonly primary: boolean;
}

export interface TenderDetailVm {
  readonly tender: TenderView;
  readonly statusTone: string;
  readonly budgetLabel: string;
  readonly awardAmountLabel: string;
  readonly canWrite: boolean;
  readonly canEdit: boolean;
  readonly editHref: string | null;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly bidders: BidderRowVm[];
  readonly bidderForm: BidderFormVm;
  readonly canAddBidder: boolean;
  readonly actions: TenderActionFormVm[];
  readonly awardAction: TenderActionFormVm | null;
  readonly awardKey: string;
  readonly today: string;
  readonly projectsHref: string;
}

export function buildTenderDetailVm(
  tender: TenderView,
  bidders: BidderView[],
  canWrite: boolean,
  keys: {
    actionKeys: Record<string, string>;
    bidderEditKeys: Record<string, string>;
    bidderCreateKey: string;
    today: string;
  },
): TenderDetailVm {
  const terminal = tender.status === 'awarded' || tender.status === 'failed' || tender.status === 'cancelled';
  const allowed: { action: string; label: string; needsAward: boolean; primary: boolean }[] = [];
  if (canWrite) {
    if (tender.status === 'planned') allowed.push({ action: 'announce', label: '发布招标公告', needsAward: false, primary: true });
    if (tender.status === 'announced') allowed.push({ action: 'open_bids', label: '开标', needsAward: false, primary: true });
    if (tender.status === 'opening') allowed.push({ action: 'evaluate', label: '进入评标', needsAward: false, primary: true });
    if (tender.status === 'evaluating') allowed.push({ action: 'award', label: '定标', needsAward: true, primary: true });
    if (tender.status === 'announced' || tender.status === 'opening' || tender.status === 'evaluating') {
      allowed.push({ action: 'fail', label: '流标', needsAward: false, primary: false });
    }
    if (!terminal) allowed.push({ action: 'cancel', label: '取消招标', needsAward: false, primary: false });
  }
  const mapped: TenderActionFormVm[] = allowed.map((a) => ({ ...a, key: keys.actionKeys[a.action] ?? '' }));
  const award = mapped.find((a) => a.needsAward) ?? null;
  return {
    tender,
    statusTone: tenderStatusTone(tender.status),
    budgetLabel: moneyLabel(tender.budget),
    awardAmountLabel: tender.awardAmount !== null ? moneyLabel(tender.awardAmount) : '—',
    canWrite,
    canEdit: canWrite && !terminal,
    editHref: canWrite && !terminal ? `/tenders/${tender.id}/edit` : null,
    backHref: '/tenders',
    readOnlyNotice: terminal ? '招标项目已结束，资料只读。' : null,
    bidders: bidders.map((b) => toBidderRowVm(b, { editKey: keys.bidderEditKeys[b.id] ?? '' })),
    bidderForm: buildBidderForm(keys.bidderCreateKey, tender.id),
    canAddBidder: canWrite && !terminal,
    actions: mapped.filter((a) => !a.needsAward),
    awardAction: award,
    awardKey: award?.key ?? '',
    today: keys.today,
    projectsHref: '/projects',
  };
}
