/**
 * portal 模块共享常量：公开门户内容分区 / 公告受众与分类状态 / 供应商协同档案 / 资质 / 订单 / 合同 / 发票 / 留言 / 反馈 的枚举与中文文案。
 * 错误码登记在 shared/errors.ts（PORTAL_NOT_FOUND / PORTAL_SUPPLIER_UNBOUND / PORTAL_DUPLICATE）。
 */
import { ERROR_CODES } from '../../shared/errors.js';

export const PORTAL_ERROR_CODES = {
  PORTAL_NOT_FOUND: ERROR_CODES.PORTAL_NOT_FOUND,
  PORTAL_SUPPLIER_UNBOUND: ERROR_CODES.PORTAL_SUPPLIER_UNBOUND,
  PORTAL_DUPLICATE: ERROR_CODES.PORTAL_DUPLICATE,
  PORTAL_SUPPLIER_SUSPENDED: ERROR_CODES.PORTAL_SUPPLIER_SUSPENDED,
} as const;

export const PORTAL_SECTIONS = ['hospital_intro', 'equipment_intro', 'service_guide'] as const;
export type PortalSection = (typeof PORTAL_SECTIONS)[number];
export const PORTAL_SECTION_LABELS: Record<PortalSection, string> = {
  hospital_intro: '医院简介',
  equipment_intro: '设备科简介',
  service_guide: '服务指南',
};

export const ANNOUNCEMENT_AUDIENCES = ['public', 'supplier'] as const;
export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];
export const ANNOUNCEMENT_AUDIENCE_LABELS: Record<AnnouncementAudience, string> = {
  public: '公开',
  supplier: '供应商可见',
};

export const ANNOUNCEMENT_CATEGORIES = ['announcement', 'policy', 'procurement', 'service', 'other'] as const;
export type AnnouncementCategory = (typeof ANNOUNCEMENT_CATEGORIES)[number];
export const ANNOUNCEMENT_CATEGORY_LABELS: Record<AnnouncementCategory, string> = {
  announcement: '通知',
  policy: '制度',
  procurement: '采购',
  service: '服务',
  other: '其他',
};

export const ANNOUNCEMENT_STATUSES = ['draft', 'published', 'archived'] as const;
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];
export const ANNOUNCEMENT_STATUS_LABELS: Record<AnnouncementStatus, string> = {
  draft: '草稿',
  published: '已发布',
  archived: '已归档',
};

export const SUPPLIER_PROFILE_STATUSES = ['active', 'suspended'] as const;
export const SUPPLIER_PROFILE_STATUS_LABELS: Record<string, string> = { active: '正常', suspended: '已暂停' };

export const CERT_TYPES = ['business_license', 'medical_device_license', 'iso13485', 'authorization_letter', 'other'] as const;
export type CertType = (typeof CERT_TYPES)[number];
export const CERT_TYPE_LABELS: Record<CertType, string> = {
  business_license: '营业执照',
  medical_device_license: '医疗器械经营许可证',
  iso13485: 'ISO13485 认证',
  authorization_letter: '授权书',
  other: '其他',
};

export const QUALIFICATION_STATUSES = ['active', 'revoked'] as const;
export const QUALIFICATION_STATUS_LABELS: Record<string, string> = { active: '有效', revoked: '已撤销' };
/** 资质到期提醒阈值（天）：≤ 该天数视为即将到期。 */
export const QUALIFICATION_REMIND_DAYS = 30;

export const ORDER_STATUSES = ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: '待确认',
  confirmed: '已确认',
  shipped: '已发货',
  delivered: '已送达',
  cancelled: '已取消',
};
export const ORDER_ACTIONS = ['confirm', 'ship', 'deliver', 'cancel'] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];

export const CONTRACT_STATUSES = ['draft', 'active', 'terminated'] as const;
export const CONTRACT_STATUS_LABELS: Record<string, string> = { draft: '草稿', active: '生效中', terminated: '已终止' };

export const INVOICE_STATUSES = ['submitted', 'verified', 'paid', 'rejected'] as const;
export const INVOICE_STATUS_LABELS: Record<string, string> = {
  submitted: '已提交',
  verified: '已核验',
  paid: '已付款',
  rejected: '已驳回',
};

export const MESSAGE_CATEGORIES = ['general', 'order', 'contract', 'invoice', 'qualification', 'feedback'] as const;
export type MessageCategory = (typeof MESSAGE_CATEGORIES)[number];
export const MESSAGE_CATEGORY_LABELS: Record<MessageCategory, string> = {
  general: '综合',
  order: '订单',
  contract: '合同',
  invoice: '发票',
  qualification: '资质',
  feedback: '反馈',
};
export const MESSAGE_SENDER_LABELS: Record<string, string> = { supplier: '供应商', staff: '院内员工' };
export const MESSAGE_STATUSES = ['open', 'replied', 'closed'] as const;
export const MESSAGE_STATUS_LABELS: Record<string, string> = { open: '待处理', replied: '已回复', closed: '已关闭' };

export const FEEDBACK_CATEGORIES = ['service', 'quality', 'process', 'other'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  service: '服务',
  quality: '质量',
  process: '流程',
  other: '其他',
};
export const FEEDBACK_STATUSES = ['open', 'processing', 'resolved', 'closed'] as const;
export const FEEDBACK_STATUS_LABELS: Record<string, string> = {
  open: '待处理',
  processing: '处理中',
  resolved: '已解决',
  closed: '已关闭',
};
export const FEEDBACK_ACTIONS = ['process', 'resolve', 'close'] as const;
export type FeedbackAction = (typeof FEEDBACK_ACTIONS)[number];

/** 门户命令名（参与幂等指纹 key 哈希前缀；清理测试数据按 portal.% 前缀）。 */
export const PORTAL_COMMANDS = {
  CONTENT_CREATE: 'portal.contents.create',
  CONTENT_UPDATE: 'portal.contents.update',
  CONTENT_PUBLISH: 'portal.contents.publish',
  ANNOUNCEMENT_CREATE: 'portal.announcements.create',
  ANNOUNCEMENT_UPDATE: 'portal.announcements.update',
  ANNOUNCEMENT_PUBLISH: 'portal.announcements.publish',
  ANNOUNCEMENT_ARCHIVE: 'portal.announcements.archive',
  CONTACT_CREATE: 'portal.contacts.create',
  SUPPLIER_CREATE: 'portal.suppliers.create',
  SUPPLIER_BIND_ACCOUNT: 'portal.suppliers.bind-account',
  ORDER_CREATE: 'portal.orders.create',
  ORDER_TRANSITION: 'portal.orders.transition',
  CONTRACT_CREATE: 'portal.contracts.create',
  INVOICE_SUBMIT: 'portal.invoices.submit',
  INVOICE_TRANSITION: 'portal.invoices.transition',
  QUALIFICATION_CREATE: 'portal.qualifications.create',
  MESSAGE_POST: 'portal.messages.post',
  MESSAGE_REPLY: 'portal.messages.reply',
  FEEDBACK_SUBMIT: 'portal.feedback.submit',
  FEEDBACK_HANDLE: 'portal.feedback.handle',
} as const;

/** 审计/outbox/SSE 实体名（统一 portal_ 前缀，便于清理与检索）。 */
export const PORTAL_ENTITIES = {
  CONTENT: 'portal_content',
  ANNOUNCEMENT: 'portal_announcement',
  CONTACT: 'portal_contact',
  SUPPLIER_PROFILE: 'portal_supplier_profile',
  SUPPLIER_ACCOUNT: 'portal_supplier_account',
  QUALIFICATION: 'portal_qualification',
  ORDER: 'portal_order',
  CONTRACT: 'portal_contract',
  INVOICE: 'portal_invoice',
  MESSAGE: 'portal_message',
  FEEDBACK: 'portal_feedback',
} as const;

export const PORTAL_ID_PREFIX = {
  CONTENT: 'PUC-',
  ANNOUNCEMENT: 'PAN-',
  CONTACT: 'PCH-',
  SUPPLIER_PROFILE: 'PSP-',
  SUPPLIER_ACCOUNT: 'PSA-',
  QUALIFICATION: 'PSQ-',
  ORDER: 'POR-',
  CONTRACT: 'PCN-',
  INVOICE: 'PIN-',
  MESSAGE: 'PMS-',
  FEEDBACK: 'PFB-',
} as const;
