/**
 * portal SSR 表单字段与表单 VM（纯函数，无 SQL）：内容页/公告/联系渠道/供应商协同/供应商自助。
 * 字段元数据与 notices 表单模式一致（扁平字符串），模板只做展示循环。
 */
import type {
  AnnouncementView,
  PublicContentView,
  SupplierProfileView,
} from './schema.js';
import {
  announcementAudienceOptions,
  announcementCategoryOptions,
  certTypeOptions,
  feedbackCategoryOptions,
  messageCategoryOptions,
  sectionOptions,
} from './page-model-supplier.js';
import { optionsFrom, type SelectOptionVm } from './page-model.js';

export type FormFieldType = 'text' | 'textarea' | 'select' | 'number' | 'datetime-local' | 'date' | 'email' | 'tel' | 'hidden';

export interface FormFieldVm {
  readonly name: string;
  readonly label: string;
  readonly type: FormFieldType;
  readonly value: string;
  readonly required: boolean;
  readonly readOnly: boolean;
  readonly maxLength: number;
  readonly placeholder: string;
  readonly hint: string;
  readonly options: SelectOptionVm[];
}

export function fld(
  name: string,
  label: string,
  type: FormFieldType,
  value: string,
  opts: Partial<Pick<FormFieldVm, 'required' | 'readOnly' | 'maxLength' | 'placeholder' | 'hint' | 'options'>> = {},
): FormFieldVm {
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
export function toDateTimeLocal(v: string | null | undefined): string {
  return v ? v.replace(' ', 'T') : '';
}

/** 把已提交的扁平表单值回填到表单字段（仅用于错误回显；不信任为业务值）。 */
export function applyRawValues<T extends { readonly fields: ReadonlyArray<FormFieldVm> }>(form: T, body: unknown): T {
  const raw: Record<string, string> = {};
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (typeof v === 'string') raw[k] = v;
    }
  }
  const fields = form.fields.map((f) => {
    if (raw[f.name] === undefined || f.readOnly) return f;
    const next = { ...f, value: raw[f.name] as string };
    if (f.type === 'select' && f.options.length > 0) {
      return { ...next, options: f.options.map((o) => ({ ...o, selected: o.value === next.value })) };
    }
    return next;
  });
  return { ...form, fields };
}

export interface FormVm {
  readonly title: string;
  readonly action: string;
  readonly submitLabel: string;
  readonly cancelHref: string;
  readonly idempotencyKey: string;
  readonly expectedVersion: number | null;
  readonly fields: ReadonlyArray<FormFieldVm>;
}

// ---- 内容页表单 ----
export function buildContentForm(mode: 'create' | 'edit', rec: PublicContentView | null, idempotencyKey: string, opts: { section?: string; slug?: string } = {}): FormVm {
  const edit = mode === 'edit' && rec !== null;
  const section = rec ? rec.section : (opts.section ?? 'service_guide');
  const fields: FormFieldVm[] = [
    fld('slug', 'URL 标识（slug）', 'text', rec?.slug ?? opts.slug ?? '', { required: true, maxLength: 64, placeholder: '如 service-guide-repair', hint: '小写字母、数字、连字符（2–64 位）；发布后用于公开门户链接' }),
    fld('section', '所属分区', 'select', section, { required: true, options: sectionOptions(section) }),
    fld('title', '标题', 'text', rec?.title ?? '', { required: true, maxLength: 200, placeholder: '如 医疗设备报修服务指南' }),
    fld('summary', '摘要', 'text', rec?.summary ?? '', { maxLength: 500, placeholder: '列表页展示的简要说明' }),
    fld('sortOrder', '排序号', 'number', '0', { hint: '数字越小越靠前（0–9999）' }),
    fld('body', '正文', 'textarea', rec?.body ?? '', { maxLength: 10000, placeholder: '内容正文（纯文本，按原样换行展示）' }),
  ];
  return {
    title: edit ? `编辑门户内容：${rec.title}` : '新建门户内容',
    action: edit ? `/portal/contents/${rec.id}` : '/portal/contents',
    submitLabel: edit ? '保存修改' : '保存草稿',
    cancelHref: '/portal',
    idempotencyKey,
    expectedVersion: edit ? rec.version : null,
    fields,
  };
}

// ---- 公告表单 ----
export function buildAnnouncementForm(mode: 'create' | 'edit', rec: AnnouncementView | null, idempotencyKey: string): FormVm {
  const edit = mode === 'edit' && rec !== null;
  const audience = rec?.audience ?? 'public';
  const category = rec?.category ?? 'announcement';
  const pinned = rec?.isPinned ? 'true' : 'false';
  const fields: FormFieldVm[] = [
    fld('audience', '受众', 'select', audience, { required: true, options: announcementAudienceOptions(audience, false) }),
    fld('category', '分类', 'select', category, { required: true, options: announcementCategoryOptions(category, false) }),
    fld('title', '标题', 'text', rec?.title ?? '', { required: true, maxLength: 200, placeholder: '如 关于供应商协同对账的通知' }),
    fld('summary', '摘要', 'text', rec?.summary ?? '', { maxLength: 500, placeholder: '列表页展示的简要说明' }),
    fld('isPinned', '置顶', 'select', pinned, {
      options: [
        { value: 'false', label: '否', selected: pinned === 'false' },
        { value: 'true', label: '是', selected: pinned === 'true' },
      ],
    }),
    fld('publishAt', '发布时间', 'datetime-local', toDateTimeLocal(rec?.publishAt ?? null), { hint: '可留空；按北京时间解释' }),
    fld('expireAt', '失效时间', 'datetime-local', toDateTimeLocal(rec?.expireAt ?? null), { hint: '可留空；不得早于发布时间' }),
    fld('body', '正文', 'textarea', rec?.body ?? '', { maxLength: 10000, placeholder: '公告正文' }),
  ];
  return {
    title: edit ? `编辑门户公告：${rec.title}` : '新建门户公告',
    action: edit ? `/portal/announcements/${rec.id}` : '/portal/announcements',
    submitLabel: edit ? '保存修改' : '保存草稿',
    cancelHref: '/portal/announcements',
    idempotencyKey,
    expectedVersion: edit ? rec.version : null,
    fields,
  };
}

// ---- 联系渠道表单 ----
export function buildContactForm(idempotencyKey: string): FormVm {
  const fields: FormFieldVm[] = [
    fld('name', '渠道名称', 'text', '', { required: true, maxLength: 100, placeholder: '如 设备科服务窗口' }),
    fld('department', '所属科室', 'text', '', { maxLength: 100, placeholder: '如 医学装备科' }),
    fld('phone', '联系电话', 'tel', '', { maxLength: 40, placeholder: '办公电话（公开信息）' }),
    fld('email', '电子邮箱', 'email', '', { maxLength: 120, placeholder: '办公邮箱（公开信息）' }),
    fld('serviceHours', '服务时间', 'text', '', { maxLength: 120, placeholder: '如 工作日 08:00–17:00' }),
    fld('sortOrder', '排序号', 'number', '0', { hint: '数字越小越靠前（0–9999）' }),
  ];
  return {
    title: '新建联系渠道',
    action: '/portal/contacts',
    submitLabel: '保存联系渠道',
    cancelHref: '/portal/contacts',
    idempotencyKey,
    expectedVersion: null,
    fields,
  };
}

// ---- 供应商协同档案表单（院内管理） ----
export function buildSupplierForm(idempotencyKey: string): FormVm {
  const fields: FormFieldVm[] = [
    fld('supplierCode', '主数据供应商编码', 'text', '', { required: true, maxLength: 32, placeholder: '如 SUP001', hint: '对应基础档案中已启用的供应商编码（一对一建立协同档案）' }),
    fld('displayName', '协同展示名称', 'text', '', { required: true, maxLength: 200, placeholder: '对供应商展示的名称' }),
    fld('contactName', '联系人', 'text', '', { maxLength: 100 }),
    fld('contactPhone', '联系电话', 'tel', '', { maxLength: 40 }),
    fld('contactEmail', '联系邮箱', 'email', '', { maxLength: 120 }),
    fld('businessScope', '经营范围', 'text', '', { maxLength: 1000 }),
    fld('serviceRegion', '服务区域', 'text', '', { maxLength: 200 }),
  ];
  return {
    title: '新建供应商协同档案',
    action: '/portal/suppliers',
    submitLabel: '创建协同档案',
    cancelHref: '/portal/suppliers',
    idempotencyKey,
    expectedVersion: null,
    fields,
  };
}

export function buildBindAccountForm(profile: SupplierProfileView, idempotencyKey: string): FormVm {
  const fields: FormFieldVm[] = [
    fld('username', '待绑定登录账号', 'text', '', { required: true, maxLength: 64, placeholder: '系统用户登录名', hint: `绑定到 ${profile.displayName}（${profile.supplierCode}）；一个账号仅能绑定一个供应商；账号需具备 portal:supplier 权限（工程师角色）` }),
    fld('title', '岗位/职务', 'text', '', { maxLength: 100, placeholder: '如 商务经理' }),
  ];
  return {
    title: '绑定供应商协同账号',
    action: `/portal/suppliers/${profile.id}/accounts`,
    submitLabel: '绑定账号',
    cancelHref: `/portal/suppliers/${profile.id}`,
    idempotencyKey,
    expectedVersion: null,
    fields,
  };
}

export function buildAdminQualificationForm(profile: SupplierProfileView, idempotencyKey: string): FormVm {
  const fields: FormFieldVm[] = [
    fld('certType', '证书类型', 'select', 'business_license', { required: true, options: certTypeOptions('business_license') }),
    fld('certNo', '证书编号', 'text', '', { required: true, maxLength: 120 }),
    fld('issuedOn', '发证日期', 'date', '', { required: true }),
    fld('expiresAt', '到期日期', 'date', '', { required: true, hint: '到期前 30 天进入提醒；到期日不得早于发证日' }),
    fld('remark', '备注', 'text', '', { maxLength: 500 }),
  ];
  return {
    title: `登记资质 · ${profile.displayName}`,
    action: `/portal/suppliers/${profile.id}/qualifications`,
    submitLabel: '登记资质',
    cancelHref: `/portal/suppliers/${profile.id}`,
    idempotencyKey,
    expectedVersion: null,
    fields,
  };
}

export function buildAdminOrderForm(profile: SupplierProfileView, idempotencyKey: string): FormVm {
  const fields: FormFieldVm[] = [
    fld('orderNo', '订单号', 'text', '', { required: true, maxLength: 64, placeholder: '如 PO-2026-001' }),
    fld('title', '订单标题', 'text', '', { required: true, maxLength: 200 }),
    fld('amount', '金额（元）', 'text', '', { required: true, maxLength: 16, placeholder: '如 12800.00', hint: '最多两位小数（NUMERIC(14,2)）' }),
    fld('expectedDeliveryAt', '预计交付日期', 'date', ''),
    fld('note', '备注', 'text', '', { maxLength: 1000 }),
  ];
  return {
    title: `新建订单 · ${profile.displayName}`,
    action: `/portal/suppliers/${profile.id}/orders`,
    submitLabel: '创建订单',
    cancelHref: `/portal/suppliers/${profile.id}`,
    idempotencyKey,
    expectedVersion: null,
    fields,
  };
}

export function buildAdminContractForm(profile: SupplierProfileView, idempotencyKey: string): FormVm {
  const fields: FormFieldVm[] = [
    fld('contractNo', '合同编号', 'text', '', { required: true, maxLength: 64, placeholder: '如 HT-2026-001' }),
    fld('title', '合同标题', 'text', '', { required: true, maxLength: 200 }),
    fld('amount', '合同金额（元）', 'text', '', { required: true, maxLength: 16, placeholder: '如 56000.00' }),
    fld('startsOn', '开始日期', 'date', '', { required: true }),
    fld('endsOn', '结束日期', 'date', '', { required: true, hint: '结束日不得早于开始日' }),
    fld('note', '备注', 'text', '', { maxLength: 1000 }),
  ];
  return {
    title: `新建合同 · ${profile.displayName}`,
    action: `/portal/suppliers/${profile.id}/contracts`,
    submitLabel: '创建合同',
    cancelHref: `/portal/suppliers/${profile.id}`,
    idempotencyKey,
    expectedVersion: null,
    fields,
  };
}

export function buildAdminInvoiceForm(profile: SupplierProfileView, idempotencyKey: string, orderOptions: SelectOptionVm[]): FormVm {
  const fields: FormFieldVm[] = [
    fld('orderId', '关联订单', 'select', '', { options: [{ value: '', label: '不关联订单', selected: true }, ...orderOptions] }),
    fld('invoiceNo', '发票号', 'text', '', { required: true, maxLength: 64, placeholder: '如 FP-2026-001' }),
    fld('amount', '发票金额（元）', 'text', '', { required: true, maxLength: 16, placeholder: '如 12800.00' }),
    fld('issuedOn', '开票日期', 'date', '', { required: true }),
    fld('dueOn', '到期日期', 'date', '', { required: true, hint: '到期日不得早于开票日' }),
    fld('note', '备注', 'text', '', { maxLength: 1000 }),
  ];
  return {
    title: `代提交发票 · ${profile.displayName}`,
    action: `/portal/suppliers/${profile.id}/invoices`,
    submitLabel: '提交发票',
    cancelHref: `/portal/suppliers/${profile.id}`,
    idempotencyKey,
    expectedVersion: null,
    fields,
  };
}

export function buildAdminMessageForm(profile: SupplierProfileView, idempotencyKey: string): FormVm {
  const fields: FormFieldVm[] = [
    fld('category', '分类', 'select', 'general', { required: true, options: messageCategoryOptions('general') }),
    fld('subject', '主题', 'text', '', { required: true, maxLength: 200 }),
    fld('body', '内容', 'textarea', '', { required: true, maxLength: 5000 }),
  ];
  return {
    title: `院内留言 · ${profile.displayName}`,
    action: `/portal/suppliers/${profile.id}/messages`,
    submitLabel: '发送留言',
    cancelHref: `/portal/suppliers/${profile.id}`,
    idempotencyKey,
    expectedVersion: null,
    fields,
  };
}

export function buildReplyForm(action: string, cancelHref: string, idempotencyKey: string, label = '回复内容'): FormVm {
  const fields: FormFieldVm[] = [fld('body', label, 'textarea', '', { required: true, maxLength: 5000 })];
  return { title: '回复', action, submitLabel: '提交回复', cancelHref, idempotencyKey, expectedVersion: null, fields };
}

export function buildOrderTransitionForm(actionUrl: string, cancelHref: string, idempotencyKey: string, actions: ReadonlyArray<{ action: string; label: string }>, expectedVersion: number): FormVm {
  const fields: FormFieldVm[] = [
    fld('action', '流转动作', 'select', actions[0]?.action ?? 'confirm', {
      required: true,
      options: actions.map((a) => ({ value: a.action, label: a.label, selected: a.action === (actions[0]?.action ?? '') })),
    }),
    fld('expectedVersion', '当前版本', 'hidden', String(expectedVersion), { required: true }),
  ];
  return { title: '订单状态流转', action: actionUrl, submitLabel: '确认流转', cancelHref, idempotencyKey, expectedVersion, fields };
}

export function buildInvoiceTransitionForm(actionUrl: string, cancelHref: string, idempotencyKey: string, currentStatus: string, expectedVersion: number): FormVm {
  const allowed: string[] = [];
  if (currentStatus === 'submitted') allowed.push('verify', 'reject');
  if (currentStatus === 'verified') allowed.push('pay', 'reject');
  const labels: Record<string, string> = { verify: '核验通过', pay: '标记已付款', reject: '驳回' };
  const fields: FormFieldVm[] = [
    fld('action', '流转动作', 'select', allowed[0] ?? 'verify', {
      required: true,
      options: allowed.map((a) => ({ value: a, label: labels[a] ?? a, selected: a === allowed[0] })),
    }),
    fld('expectedVersion', '当前版本', 'hidden', String(expectedVersion), { required: true }),
  ];
  return { title: '发票状态流转', action: actionUrl, submitLabel: '确认流转', cancelHref, idempotencyKey, expectedVersion, fields };
}

export function buildFeedbackActionForm(actionUrl: string, cancelHref: string, idempotencyKey: string, actions: ReadonlyArray<{ action: string; label: string }>, expectedVersion: number): FormVm {
  const fields: FormFieldVm[] = [
    fld('action', '处理动作', 'select', actions[0]?.action ?? 'process', {
      required: true,
      options: actions.map((a) => ({ value: a.action, label: a.label, selected: a.action === (actions[0]?.action ?? '') })),
    }),
    fld('handlingNote', '处理说明', 'textarea', '', { maxLength: 2000 }),
    fld('expectedVersion', '当前版本', 'hidden', String(expectedVersion), { required: true }),
  ];
  return { title: '处理反馈', action: actionUrl, submitLabel: '提交处理', cancelHref, idempotencyKey, expectedVersion, fields };
}

// ---- 供应商自助表单 ----
export function buildSupplierQualificationForm(idempotencyKey: string): FormVm {
  const fields: FormFieldVm[] = [
    fld('certType', '证书类型', 'select', 'business_license', { required: true, options: certTypeOptions('business_license') }),
    fld('certNo', '证书编号', 'text', '', { required: true, maxLength: 120 }),
    fld('issuedOn', '发证日期', 'date', '', { required: true }),
    fld('expiresAt', '到期日期', 'date', '', { required: true, hint: '到期前 30 天在门户工作台提醒；到期日不得早于发证日' }),
    fld('remark', '备注', 'text', '', { maxLength: 500 }),
  ];
  return { title: '登记本企业资质', action: '/portal/supplier/qualifications', submitLabel: '登记资质', cancelHref: '/portal/supplier/profile', idempotencyKey, expectedVersion: null, fields };
}

export function buildSupplierMessageForm(idempotencyKey: string): FormVm {
  const fields: FormFieldVm[] = [
    fld('category', '分类', 'select', 'general', { required: true, options: messageCategoryOptions('general') }),
    fld('subject', '主题', 'text', '', { required: true, maxLength: 200, placeholder: '如 订单交付时间咨询' }),
    fld('body', '内容', 'textarea', '', { required: true, maxLength: 5000 }),
  ];
  return { title: '发起留言', action: '/portal/supplier/messages', submitLabel: '提交留言', cancelHref: '/portal/supplier/messages', idempotencyKey, expectedVersion: null, fields };
}

export function buildSupplierFeedbackForm(idempotencyKey: string): FormVm {
  const fields: FormFieldVm[] = [
    fld('category', '分类', 'select', 'other', { required: true, options: feedbackCategoryOptions('other') }),
    fld('subject', '主题', 'text', '', { required: true, maxLength: 200 }),
    fld('content', '内容', 'textarea', '', { required: true, maxLength: 5000 }),
  ];
  return { title: '提交反馈', action: '/portal/supplier/feedback', submitLabel: '提交反馈', cancelHref: '/portal/supplier/messages', idempotencyKey, expectedVersion: null, fields };
}

export function buildSupplierInvoiceForm(idempotencyKey: string, orderOptions: SelectOptionVm[]): FormVm {
  const fields: FormFieldVm[] = [
    fld('orderId', '关联订单', 'select', '', { options: [{ value: '', label: '不关联订单', selected: true }, ...orderOptions] }),
    fld('invoiceNo', '发票号', 'text', '', { required: true, maxLength: 64, placeholder: '如 FP-2026-001' }),
    fld('amount', '发票金额（元）', 'text', '', { required: true, maxLength: 16, placeholder: '如 12800.00' }),
    fld('issuedOn', '开票日期', 'date', '', { required: true }),
    fld('dueOn', '到期日期', 'date', '', { required: true, hint: '到期日不得早于开票日' }),
    fld('note', '备注', 'text', '', { maxLength: 1000 }),
  ];
  return { title: '提交发票', action: '/portal/supplier/invoices', submitLabel: '提交发票', cancelHref: '/portal/supplier/contracts', idempotencyKey, expectedVersion: null, fields };
}

export function buildSupplierReplyForm(rootId: string, idempotencyKey: string): FormVm {
  const fields: FormFieldVm[] = [fld('body', '回复内容', 'textarea', '', { required: true, maxLength: 5000 })];
  return { title: '回复留言', action: `/portal/supplier/messages/${rootId}/replies`, submitLabel: '提交回复', cancelHref: `/portal/supplier/messages/${rootId}`, idempotencyKey, expectedVersion: null, fields };
}

export function buildSupplierOrderTransitionForm(orderId: string, actions: ReadonlyArray<{ action: string; label: string }>, expectedVersion: number, idempotencyKey: string): FormVm {
  return buildOrderTransitionForm(`/portal/supplier/orders/${orderId}/transition`, '/portal/supplier/orders', idempotencyKey, actions, expectedVersion);
}

// 供页面 VM 复用的选项构造
export function invoiceStatusOptions(current: string | undefined): SelectOptionVm[] {
  const labels: Record<string, string> = { submitted: '已提交', verified: '已核验', paid: '已付款', rejected: '已驳回' };
  return optionsFrom(Object.keys(labels), labels, current, '全部状态');
}
