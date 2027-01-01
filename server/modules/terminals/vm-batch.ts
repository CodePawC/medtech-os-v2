/**
 * terminals 验收入库批次 SSR 视图模型（纯函数，无 SQL）：列表/新建表单/详情。
 */
import { TERMINAL_BATCH_STATUSES, TERMINAL_BATCH_STATUS_LABELS } from './constants.js';
import type { OptionRow } from './repository-kit.js';
import type { TerminalBatchView } from './schema.js';
import {
  buildPagination,
  dash,
  enumOptions,
  fld,
  hiddenFields,
  rowsOptions,
  terminalsSubnav,
  type DetailActionVm,
  type DetailSectionVm,
  type ListCardVm,
  type ListFilterVm,
  type TerminalsDetailVm,
  type TerminalsFormVm,
  type TerminalsListVm,
  type Tone,
} from './page-model.js';

export function batchTone(status: string): Tone {
  if (status === 'completed') return 'ok';
  if (status === 'draft') return 'warn';
  return 'muted';
}

export function toBatchCard(v: TerminalBatchView): ListCardVm {
  return {
    href: `/terminals/intake-batches/${v.id}`,
    title: v.batchNo,
    statusTone: batchTone(v.status),
    statusLabel: v.statusLabel,
    badges: [`入库日期 ${v.intakeDate}`],
    kv: [
      { label: '供应商', value: dash(v.supplierName) },
      { label: '收货科室', value: dash(v.departmentName) },
      { label: '设备数量', value: String(v.itemCount) },
      { label: '金额合计', value: v.totalAmount },
      { label: '创建人', value: dash(v.createdByName) },
    ],
    editHref: null,
  };
}

export function buildBatchListVm(input: {
  readonly rows: TerminalBatchView[];
  readonly total: number;
  readonly filter: { q?: string; status?: string };
  readonly page: number;
  readonly pageSize: number;
  readonly canWrite: boolean;
  readonly principalName: string;
}): TerminalsListVm {
  const filters: ListFilterVm[] = [
    { name: 'q', label: '搜索', type: 'search', value: input.filter.q ?? '', placeholder: '批次号 / 备注', options: [] },
    { name: 'status', label: '状态', type: 'select', value: input.filter.status ?? '', placeholder: '', options: enumOptions(TERMINAL_BATCH_STATUSES, TERMINAL_BATCH_STATUS_LABELS, input.filter.status ?? '', '全部状态') },
  ];
  return {
    backHref: '/terminals',
    backLabel: '终端台账',
    heading: '验收入库批次',
    lead: `终端设备批量验收入库；共 ${input.total} 条`,
    principalName: input.principalName,
    createHref: input.canWrite ? '/terminals/intake-batches/new' : '',
    createLabel: '新建入库批次',
    subnav: terminalsSubnav('batches'),
    extraLinks: [],
    filterAction: '/terminals/intake-batches',
    filters,
    emptyText: '暂无入库批次。',
    cards: input.rows.map(toBatchCard),
    pagination: buildPagination('/terminals/intake-batches', { q: input.filter.q, status: input.filter.status }, input.page, input.pageSize, input.total),
  };
}

export function buildBatchForm(opts: { departments: readonly OptionRow[]; suppliers: readonly OptionRow[] }, key: string): TerminalsFormVm {
  return {
    title: '新建验收入库批次',
    lead: '创建草稿批次后可挂接终端设备（设备表单中选择入库批次）；完成后重算数量与金额；已挂设备的批次不可取消。',
    action: '/terminals/intake-batches',
    hiddenFields: hiddenFields(null, key),
    fields: [
      fld('batchNo', '批次号', 'text', '', { required: true, maxLength: 64, placeholder: '如 TEB-2027-001', hint: '全院唯一（1–64 字符）' }),
      fld('intakeDate', '入库日期', 'date', '', { required: true }),
      fld('supplierId', '供应商', 'select', '', { options: rowsOptions(opts.suppliers, '', '未指定供应商') }),
      fld('departmentId', '收货科室', 'select', '', { options: rowsOptions(opts.departments, '', '未指定科室') }),
      fld('remark', '备注', 'textarea', '', { maxLength: 2000 }),
    ],
    submitLabel: '创建批次',
    cancelHref: '/terminals/intake-batches',
  };
}

export function buildBatchDetailVm(input: {
  readonly batch: TerminalBatchView;
  readonly devices: Array<{ id: string; assetCode: string; name: string; statusLabel: string; deviceTypeLabel: string }>;
  readonly canWrite: boolean;
  readonly key: string;
}): TerminalsDetailVm & { readonly batch: TerminalBatchView; readonly editHref: string | null; readonly backHref: string } {
  const b = input.batch;
  const sections: DetailSectionVm[] = [
    {
      title: `关联设备（${input.devices.length}）`,
      columns: ['资产编码', '设备名称', '类型', '状态'],
      rows: input.devices.map((d) => ({ cells: [d.assetCode, d.name, d.deviceTypeLabel, d.statusLabel] })),
      emptyText: '暂无关联设备。',
    },
  ];
  const actions: DetailActionVm[] = input.canWrite && b.status === 'draft'
    ? [
        {
          key: 'complete',
          title: '完成批次',
          description: '重算关联设备数量与金额合计后置为已完成（completed）；完成后不能再挂接设备。',
          action: `/terminals/intake-batches/${b.id}/complete`,
          hiddenFields: hiddenFields(b.version, input.key),
          fields: [],
          submitLabel: '完成批次',
          danger: false,
        },
        {
          key: 'cancel',
          title: '取消批次',
          description: '仅草稿且未挂接设备时可取消（cancelled）。',
          action: `/terminals/intake-batches/${b.id}/cancel`,
          hiddenFields: hiddenFields(b.version, input.key),
          fields: [],
          submitLabel: '取消批次',
          danger: true,
        },
      ]
    : [];
  return {
    backHref: '/terminals/intake-batches',
    backLabel: '验收入库批次',
    heading: b.batchNo,
    statusTone: batchTone(b.status),
    statusLabel: b.statusLabel,
    lead: `入库日期 ${b.intakeDate} · 设备 ${b.itemCount} 台 · 版本 v${b.version}`,
    readOnlyNotice: input.canWrite ? '' : '当前账号为只读权限，不能创建或操作批次。',
    links: [],
    subnav: terminalsSubnav('batches'),
    kv: [
      { label: '批次号', value: b.batchNo },
      { label: '入库日期', value: b.intakeDate },
      { label: '供应商', value: dash(b.supplierName) },
      { label: '收货科室', value: dash(b.departmentName) },
      { label: '设备数量', value: String(b.itemCount) },
      { label: '金额合计', value: b.totalAmount },
      { label: '状态', value: b.statusLabel },
      { label: '创建人', value: dash(b.createdByName) },
      { label: '备注', value: dash(b.remark) },
      { label: '更新时间', value: b.updatedAt },
    ],
    sections,
    actions,
    batch: b,
    editHref: null,
  };
}
