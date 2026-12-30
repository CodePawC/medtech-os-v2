/**
 * portal 供应商协同页面视图模型（纯函数）：订单/合同/发票/留言/反馈卡片与下拉选项。
 * 依赖 page-model.ts 的选项助手与 view-model.ts 的 toneOf。
 */
import {
  ANNOUNCEMENT_AUDIENCES,
  ANNOUNCEMENT_CATEGORY_LABELS,
  ANNOUNCEMENT_STATUSES,
  ANNOUNCEMENT_STATUS_LABELS,
  CERT_TYPES,
  CERT_TYPE_LABELS,
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_LABELS,
  MESSAGE_CATEGORIES,
  MESSAGE_CATEGORY_LABELS,
  ORDER_ACTIONS,
  ORDER_STATUS_LABELS,
  PORTAL_SECTIONS,
  PORTAL_SECTION_LABELS,
  SUPPLIER_PROFILE_STATUSES,
} from './constants.js';
import type {
  ContractView,
  FeedbackView,
  InvoiceView,
  MessageView,
  OrderView,
  QualificationView,
} from './schema.js';
import { toneOf } from './view-model.js';
import { optionsFrom, type SelectOptionVm } from './page-model.js';

// ---- 供应商协同 ----
export interface OrderCardVm {
  readonly id: string;
  readonly orderNo: string;
  readonly title: string;
  readonly amount: string;
  readonly status: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly expectedDeliveryLabel: string;
  readonly note: string;
  readonly version: number;
  readonly createdAt: string;
  readonly actions: ReadonlyArray<{ readonly action: string; readonly label: string; readonly key: string; readonly className: string }>;
}

const ORDER_ACTION_LABELS: Record<string, string> = { confirm: '确认订单', ship: '标记发货', deliver: '标记送达', cancel: '取消订单' };
const ORDER_ACTION_FROM: Record<string, readonly string[]> = {
  confirm: ['pending'],
  ship: ['confirmed'],
  deliver: ['shipped'],
  cancel: ['pending', 'confirmed'],
};

export function orderActionsFor(status: string, version: number, prefix: string): Array<{ action: string; label: string; key: string; className: string }> {
  const out: Array<{ action: string; label: string; key: string; className: string }> = [];
  for (const a of ORDER_ACTIONS) {
    if ((ORDER_ACTION_FROM[a] ?? []).includes(status)) {
      out.push({ action: a, label: ORDER_ACTION_LABELS[a] ?? a, key: `${prefix}-${a}-v${version}`, className: a === 'cancel' ? 'button button-danger' : 'button' });
    }
  }
  return out;
}

export function toOrderCardVm(o: OrderView, keyPrefix: string): OrderCardVm {
  return {
    id: o.id,
    orderNo: o.orderNo,
    title: o.title,
    amount: o.amount,
    status: o.status,
    statusLabel: o.statusLabel,
    statusTone: toneOf(o.status),
    expectedDeliveryLabel: o.expectedDeliveryAt ?? '—',
    note: o.note,
    version: o.version,
    createdAt: o.createdAt,
    actions: orderActionsFor(o.status, o.version, keyPrefix),
  };
}

export interface ContractCardVm {
  readonly id: string;
  readonly contractNo: string;
  readonly title: string;
  readonly amount: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly note: string;
}

export function toContractCardVm(c: ContractView): ContractCardVm {
  return {
    id: c.id,
    contractNo: c.contractNo,
    title: c.title,
    amount: c.amount,
    startsOn: c.startsOn,
    endsOn: c.endsOn,
    statusLabel: c.statusLabel,
    statusTone: toneOf(c.status),
    note: c.note,
  };
}

export interface ActionLinkVm {
  readonly action: string;
  readonly label: string;
  readonly key: string;
  readonly className: string;
}

export interface InvoiceCardVm {
  readonly id: string;
  readonly invoiceNo: string;
  readonly orderId: string | null;
  readonly amount: string;
  readonly issuedOn: string;
  readonly dueOn: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly note: string;
  readonly version: number;
  readonly actions: ReadonlyArray<ActionLinkVm>;
}

const INVOICE_ACTION_LABELS: Record<string, string> = { verify: '核验通过', pay: '标记已付款', reject: '驳回' };
const INVOICE_ACTION_FROM: Record<string, readonly string[]> = {
  verify: ['submitted'],
  pay: ['verified'],
  reject: ['submitted', 'verified'],
};

export function invoiceActionsFor(status: string, version: number, prefix: string): Array<ActionLinkVm> {
  const out: Array<ActionLinkVm> = [];
  for (const a of ['verify', 'pay', 'reject']) {
    if ((INVOICE_ACTION_FROM[a] ?? []).includes(status)) {
      out.push({ action: a, label: INVOICE_ACTION_LABELS[a] ?? a, key: `${prefix}-${a}-v${version}`, className: a === 'reject' ? 'button button-danger' : 'button' });
    }
  }
  return out;
}

export function toInvoiceCardVm(i: InvoiceView, keyPrefix = 'inv'): InvoiceCardVm {
  return {
    id: i.id,
    invoiceNo: i.invoiceNo,
    orderId: i.orderId,
    amount: i.amount,
    issuedOn: i.issuedOn,
    dueOn: i.dueOn,
    statusLabel: i.statusLabel,
    statusTone: toneOf(i.status),
    note: i.note,
    version: i.version,
    actions: invoiceActionsFor(i.status, i.version, keyPrefix),
  };
}

export interface MessageCardVm {
  readonly id: string;
  readonly categoryLabel: string;
  readonly subject: string;
  readonly body: string;
  readonly senderTypeLabel: string;
  readonly senderName: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly createdAt: string;
  readonly detailHref: string;
  readonly isRoot: boolean;
  readonly canReply: boolean;
  readonly version: number;
  readonly replyAction: string;
  readonly replyKey: string;
}

export function toMessageCardVm(m: MessageView, basePath = '/portal/supplier/messages'): MessageCardVm {
  const rootId = m.parentId ?? m.id;
  return {
    id: m.id,
    categoryLabel: m.categoryLabel,
    subject: m.subject,
    body: m.body,
    senderTypeLabel: m.senderTypeLabel,
    senderName: m.senderName,
    statusLabel: m.statusLabel,
    statusTone: toneOf(m.status),
    createdAt: m.createdAt,
    detailHref: `${basePath}/${rootId}`,
    isRoot: m.parentId === null,
    canReply: m.status !== 'closed',
    version: m.version,
    replyAction: `${basePath}/${rootId}/replies`,
    replyKey: `ssr-${m.id}-reply-v${m.version}`,
  };
}

export interface FeedbackCardVm {
  readonly id: string;
  readonly categoryLabel: string;
  readonly subject: string;
  readonly content: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly handlingNote: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
  readonly actions: ReadonlyArray<{ readonly action: string; readonly label: string; readonly key: string; readonly className: string }>;
}

const FEEDBACK_ACTION_LABELS: Record<string, string> = { process: '开始处理', resolve: '标记已解决', close: '关闭反馈' };
const FEEDBACK_ACTION_FROM: Record<string, readonly string[]> = { process: ['open'], resolve: ['processing'], close: ['resolved'] };

export function toFeedbackCardVm(f: FeedbackView, canHandle: boolean, keyPrefix: string): FeedbackCardVm {
  const actions: Array<{ action: string; label: string; key: string; className: string }> = [];
  if (canHandle) {
    for (const a of ['process', 'resolve', 'close']) {
      if ((FEEDBACK_ACTION_FROM[a] ?? []).includes(f.status)) {
        actions.push({ action: a, label: FEEDBACK_ACTION_LABELS[a] ?? a, key: `${keyPrefix}-${a}-v${f.version}`, className: a === 'close' ? 'button button-danger' : 'button' });
      }
    }
  }
  return {
    id: f.id,
    categoryLabel: f.categoryLabel,
    subject: f.subject,
    content: f.content,
    statusLabel: f.statusLabel,
    statusTone: toneOf(f.status),
    handlingNote: f.handlingNote,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
    version: f.version,
    actions,
  };
}

export function supplierStatusOptions(current: string | undefined): SelectOptionVm[] {
  return optionsFrom(SUPPLIER_PROFILE_STATUSES, { active: '正常', suspended: '已暂停' }, current, '全部状态');
}

export function orderStatusOptions(current: string | undefined): SelectOptionVm[] {
  return optionsFrom(Object.keys(ORDER_STATUS_LABELS), ORDER_STATUS_LABELS as Record<string, string>, current, '全部状态');
}

export function announcementAudienceOptions(current: string | undefined, withAll: boolean): SelectOptionVm[] {
  const labels: Record<string, string> = { public: '公开', supplier: '供应商可见' };
  return optionsFrom(ANNOUNCEMENT_AUDIENCES, labels, current, withAll ? '全部受众' : undefined);
}

export function announcementCategoryOptions(current: string | undefined, withAll: boolean): SelectOptionVm[] {
  return optionsFrom(Object.keys(ANNOUNCEMENT_CATEGORY_LABELS), ANNOUNCEMENT_CATEGORY_LABELS as Record<string, string>, current, withAll ? '全部分类' : undefined);
}

export function announcementStatusOptions(current: string | undefined): SelectOptionVm[] {
  return optionsFrom(ANNOUNCEMENT_STATUSES, ANNOUNCEMENT_STATUS_LABELS as Record<string, string>, current, '全部状态');
}

export function sectionOptions(current: string | undefined): SelectOptionVm[] {
  return optionsFrom(PORTAL_SECTIONS, PORTAL_SECTION_LABELS as Record<string, string>, current);
}

export function certTypeOptions(current: string | undefined): SelectOptionVm[] {
  return optionsFrom(CERT_TYPES, CERT_TYPE_LABELS as Record<string, string>, current);
}

export function feedbackCategoryOptions(current: string | undefined): SelectOptionVm[] {
  return optionsFrom(FEEDBACK_CATEGORIES, FEEDBACK_CATEGORY_LABELS as Record<string, string>, current);
}

export function messageCategoryOptions(current: string | undefined): SelectOptionVm[] {
  return optionsFrom(MESSAGE_CATEGORIES, MESSAGE_CATEGORY_LABELS as Record<string, string>, current);
}
