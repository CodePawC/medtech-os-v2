/**
 * terminals 设备子域 SSR 视图模型（纯函数，无 SQL）：设备列表/表单/详情构建。
 * 公共类型与工具（VM 接口、tone、fld/hiddenFields/pagination/subnav）定义在 page-model-base.ts，本文件转出以便子域 vm-*.ts 统一从 page-model.ts 导入。
 */
import {
  TERMINAL_DEVICE_TYPES,
  TERMINAL_DEVICE_TYPE_LABELS,
  TERMINAL_STATUSES,
  TERMINAL_STATUS_LABELS,
} from './constants.js';
import type { TerminalHistoryItemView, TerminalDeviceView } from './schema.js';
import { formatMoney } from './view-model.js';
import {
  buildPagination,
  dash,
  deviceStatusTone,
  enumOptions,
  type FormFieldVm,
  fld,
  hiddenFields,
  rowsOptions,
  terminalsSubnav,
  type ListCardVm,
  type ListFilterVm,
  type TerminalOptionsInput,
  type TerminalsDetailVm,
  type TerminalsFormVm,
  type TerminalsListVm,
  type TerminalsSummaryVm,
} from './page-model-base.js';

export * from './page-model-base.js';

export function listCardFromRow(v: TerminalDeviceView): ListCardVm {
  return {
    href: `/terminals/${v.id}`,
    title: v.name,
    statusTone: deviceStatusTone(v.status),
    statusLabel: v.statusLabel,
    badges: [`资产编码 ${v.assetCode}`, v.deviceTypeLabel],
    kv: [
      { label: '设备分类', value: v.categoryName },
      { label: '使用科室', value: dash(v.departmentName) },
      { label: '责任人', value: dash(v.responsibleStaffName) },
      { label: 'IP 地址', value: dash(v.ipAddress) },
      { label: '存放位置', value: dash(v.location) },
    ],
    editHref: `/terminals/${v.id}/edit`,
  };
}

export function buildListSummary(summary: { readonly total: number; readonly activeCount: number; readonly totalAmount: string }): TerminalsSummaryVm {
  const amountLabel = formatMoney(summary.totalAmount) || '¥0.00';
  return {
    total: summary.total,
    activeCount: summary.activeCount,
    totalAmountLabel: amountLabel,
    text: `共 ${summary.total} 条 · 采购金额合计 ${amountLabel}`,
  };
}

export function buildDeviceListVm(input: {
  readonly rows: TerminalDeviceView[];
  readonly total: number;
  readonly filter: { q?: string; deviceType?: string; categoryId?: string; departmentId?: string; status?: string };
  readonly page: number;
  readonly pageSize: number;
  readonly opts: TerminalOptionsInput;
  readonly canWrite: boolean;
  readonly principalName: string;
  readonly summary?: { readonly total: number; readonly activeCount: number; readonly totalAmount: string };
}): TerminalsListVm {
  const filters: ListFilterVm[] = [
    { name: 'q', label: '搜索', type: 'search', value: input.filter.q ?? '', placeholder: '资产编码 / 名称 / 主机名 / IP / MAC / 型号 / 序列号', options: [] },
    { name: 'deviceType', label: '类型', type: 'select', value: input.filter.deviceType ?? '', placeholder: '', options: enumOptions(TERMINAL_DEVICE_TYPES, TERMINAL_DEVICE_TYPE_LABELS, input.filter.deviceType ?? '', '全部类型') },
    { name: 'categoryId', label: '分类', type: 'select', value: input.filter.categoryId ?? '', placeholder: '', options: rowsOptions(input.opts.categories, input.filter.categoryId ?? '', '全部分类') },
    { name: 'departmentId', label: '科室', type: 'select', value: input.filter.departmentId ?? '', placeholder: '', options: rowsOptions(input.opts.departments, input.filter.departmentId ?? '', '全部科室') },
    { name: 'status', label: '状态', type: 'select', value: input.filter.status ?? '', placeholder: '', options: enumOptions(TERMINAL_STATUSES, TERMINAL_STATUS_LABELS, input.filter.status ?? '', '全部状态') },
  ];
  const exportParams = new URLSearchParams();
  for (const [k, v] of Object.entries(input.filter)) {
    if (v !== undefined && v !== '') exportParams.set(k, v);
  }
  const exportQs = exportParams.toString();
  return {
    backHref: '/',
    backLabel: '工作台',
    heading: '终端台账',
    lead: `电脑 / 笔记本 / 打印机 / PDA / 网络设备等终端设备；共 ${input.total} 条`,
    principalName: input.principalName,
    createHref: input.canWrite ? '/terminals/new' : '',
    createLabel: '新增终端设备',
    subnav: terminalsSubnav('devices'),
    extraLinks: [{ href: `/api/v2/terminals/export${exportQs ? `?${exportQs}` : ''}`, label: '导出 CSV' }],
    filterAction: '/terminals',
    filters,
    emptyText: '暂无符合条件的终端设备。',
    cards: input.rows.map(listCardFromRow),
    pagination: buildPagination('/terminals', { q: input.filter.q, deviceType: input.filter.deviceType, categoryId: input.filter.categoryId, departmentId: input.filter.departmentId, status: input.filter.status }, input.page, input.pageSize, input.total),
    ...(input.summary ? { summary: buildListSummary(input.summary) } : {}),
  };
}

export function buildDeviceForm(mode: 'create' | 'edit', rec: TerminalDeviceView | null, opts: TerminalOptionsInput, key: string): TerminalsFormVm {
  const v = rec;
  const edit = mode === 'edit' && v !== null;
  const categoryId = v?.categoryId ?? '';
  const departmentId = v?.departmentId ?? '';
  const supplierId = v?.supplierId ?? '';
  const staffId = v?.responsibleStaffId ?? '';
  const deviceType = v?.deviceType ?? 'other';
  const status = v?.status ?? 'in_stock';
  const batchId = v?.intakeBatchId ?? '';
  const fields: FormFieldVm[] = [
    fld('assetCode', '资产编码', 'text', v?.assetCode ?? '', { required: true, readOnly: edit, maxLength: 64, placeholder: '如 TRM-PC-001', hint: edit ? '创建后不可修改' : '全院唯一；2–64 位字母/数字/_.-' }),
    fld('name', '设备名称', 'text', v?.name ?? '', { required: true, maxLength: 120 }),
    fld('categoryId', '设备分类', 'select', categoryId, { required: true, options: rowsOptions(opts.categories, categoryId, '请选择分类') }),
    fld('deviceType', '设备类型', 'select', deviceType, { required: true, options: enumOptions(TERMINAL_DEVICE_TYPES, TERMINAL_DEVICE_TYPE_LABELS, deviceType) }),
    fld('status', '设备状态', 'select', status, { required: true, options: enumOptions(TERMINAL_STATUSES, TERMINAL_STATUS_LABELS, status) }),
    fld('departmentId', '使用科室', 'select', departmentId, { options: rowsOptions(opts.departments, departmentId, '未指定科室') }),
    fld('responsibleStaffId', '责任人', 'select', staffId, { options: rowsOptions(opts.staff, staffId, '未指定责任人') }),
    fld('supplierId', '供应商', 'select', supplierId, { options: rowsOptions(opts.suppliers, supplierId, '未指定供应商') }),
    fld('intakeBatchId', '入库批次', 'select', batchId, { options: rowsOptions(opts.draftBatches, batchId, '不关联批次'), hint: '仅草稿状态的批次可挂接设备' }),
    fld('hostname', '主机名', 'text', v?.hostname ?? '', { maxLength: 120, hint: '统一转小写保存' }),
    fld('ipAddress', 'IP 地址', 'text', v?.ipAddress ?? '', { maxLength: 45, placeholder: '如 192.168.1.10', hint: 'IPv4，可留空' }),
    fld('macAddress', 'MAC 地址', 'text', v?.macAddress ?? '', { maxLength: 17, placeholder: '如 00:1A:2B:3C:4D:5E', hint: '6 组冒号分隔十六进制，统一存大写，可留空' }),
    fld('osName', '操作系统', 'text', v?.osName ?? '', { maxLength: 120 }),
    fld('spec', '配置 / 规格', 'text', v?.spec ?? '', { maxLength: 500 }),
    fld('model', '规格型号', 'text', v?.model ?? '', { maxLength: 120 }),
    fld('serialNo', '序列号', 'text', v?.serialNo ?? '', { maxLength: 120 }),
    fld('manufacturer', '生产厂家', 'text', v?.manufacturer ?? '', { maxLength: 200 }),
    fld('location', '存放位置', 'text', v?.location ?? '', { maxLength: 200 }),
    fld('purchaseAmount', '采购金额（元）', 'text', v?.purchaseAmount ?? '', { maxLength: 15, placeholder: '如 5200.00', hint: '最多两位小数，可留空' }),
    fld('purchasedAt', '采购日期', 'date', v?.purchasedAt ?? '', { hint: '可留空' }),
    fld('warrantyUntil', '保修截止', 'date', v?.warrantyUntil ?? '', { hint: '不早于采购日期，可留空' }),
    fld('remark', '备注', 'textarea', v?.remark ?? '', { maxLength: 2000 }),
  ];
  if (edit) fields.push(fld('comment', '变更说明', 'textarea', '', { maxLength: 2000, hint: '可选；状态变更时记录到履历' }));
  return {
    title: edit ? `编辑终端设备：${v.name}` : '新增终端设备',
    lead: '保存经命令处理器（行锁 + 版本 + 幂等 + 审计/outbox 同事务；每次变更写入设备履历）。',
    action: edit ? `/terminals/${v.id}` : '/terminals',
    hiddenFields: hiddenFields(edit ? v.version : null, key),
    fields,
    submitLabel: edit ? '保存修改' : '新增终端设备',
    cancelHref: edit ? `/terminals/${v.id}` : '/terminals',
  };
}

export function buildDeviceDetailVm(input: {
  readonly device: TerminalDeviceView;
  readonly history: readonly TerminalHistoryItemView[];
  readonly canWrite: boolean;
  readonly amountLabel: string;
  readonly key: string;
}): TerminalsDetailVm & { readonly history: readonly TerminalHistoryItemView[]; readonly device: TerminalDeviceView; readonly editHref: string | null; readonly backHref: string } {
  const d = input.device;
  const detail: TerminalsDetailVm = {
    backHref: '/terminals',
    backLabel: '终端台账',
    heading: d.name,
    statusTone: deviceStatusTone(d.status),
    statusLabel: d.statusLabel,
    lead: `资产编码 ${d.assetCode} · ${d.deviceTypeLabel} · 版本 v${d.version}`,
    readOnlyNotice: input.canWrite ? '' : '当前账号为只读权限，不能编辑或变更设备状态。',
    links: [
      ...(d.intakeBatchId ? [{ href: `/terminals/intake-batches/${d.intakeBatchId}`, label: '查看入库批次', primary: false }] : []),
      { href: `/terminals/changes/new?deviceId=${d.id}`, label: '发起变动单', primary: false },
      { href: '/terminals/inventories', label: '盘点入口', primary: false },
    ],
    subnav: terminalsSubnav('devices'),
    kv: [
      { label: '资产编码', value: d.assetCode },
      { label: '设备名称', value: d.name },
      { label: '设备类型', value: d.deviceTypeLabel },
      { label: '设备分类', value: d.categoryName },
      { label: '使用科室', value: dash(d.departmentName) },
      { label: '责任人', value: dash(d.responsibleStaffName) },
      { label: '供应商', value: dash(d.supplierName) },
      { label: '设备状态', value: d.statusLabel },
      { label: '存放位置', value: dash(d.location) },
      { label: '主机名', value: dash(d.hostname) },
      { label: 'IP 地址', value: dash(d.ipAddress) },
      { label: 'MAC 地址', value: dash(d.macAddress) },
      { label: '操作系统', value: dash(d.osName) },
      { label: '配置 / 规格', value: dash(d.spec) },
      { label: '规格型号', value: dash(d.model) },
      { label: '序列号', value: dash(d.serialNo) },
      { label: '生产厂家', value: dash(d.manufacturer) },
      { label: '采购金额', value: dash(input.amountLabel) },
      { label: '采购日期', value: dash(d.purchasedAt) },
      { label: '保修截止', value: dash(d.warrantyUntil) },
      { label: '入库批次', value: dash(d.intakeBatchNo) },
      { label: '备注', value: dash(d.remark) },
      { label: '更新时间', value: d.updatedAt },
    ],
    sections: [
      {
        title: `设备履历（${input.history.length}）`,
        columns: ['时间', '动作', '状态流转', '版本', '操作人', '说明'],
        rows: input.history.map((h) => ({
          cells: [
            h.decidedAt,
            h.actionLabel,
            `${h.fromStatusLabel ? `${h.fromStatusLabel} → ` : ''}${h.toStatusLabel}`,
            `v${h.deviceVersion}`,
            h.operatorName,
            dash(h.comment),
          ],
        })),
        emptyText: '暂无履历记录。',
      },
    ],
    actions: input.canWrite
      ? [
          {
            key: 'status',
            title: '状态变更',
            description: '仅修改设备状态并记录到履历（status_change）；其他信息请在编辑页修改。',
            action: `/terminals/${d.id}/status`,
            hiddenFields: hiddenFields(d.version, input.key),
            fields: [
              fld('status', '新状态', 'select', d.status, { required: true, options: enumOptions(TERMINAL_STATUSES, TERMINAL_STATUS_LABELS, d.status) }),
              fld('comment', '变更说明', 'textarea', '', { maxLength: 2000, placeholder: '可选', hint: '记录到设备履历' }),
            ],
            submitLabel: '提交状态变更',
            danger: false,
          },
        ]
      : [],
  };
  return {
    ...detail,
    history: input.history,
    device: d,
    editHref: input.canWrite ? `/terminals/${d.id}/edit` : null,
    backHref: '/terminals',
  };
}
