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

export interface BatchIntakeFormVm {
  readonly action: string;
  readonly expectedVersion: number;
  readonly idempotencyKey: string;
  readonly rowsText: string;
  readonly rowsTextLabel: string;
  readonly hint: string;
  readonly placeholder: string;
  readonly submitLabel: string;
  readonly columnHint: string;
}

/** 详情页批量入库表单（仅可写且草稿批次展示；key 由 SSR 每次渲染生成）。 */
export function buildBatchIntakeForm(batch: TerminalBatchView, canWrite: boolean, keySeed: string): BatchIntakeFormVm | null {
  if (!canWrite || batch.status !== 'draft') return null;
  return {
    action: `/terminals/intake-batches/${batch.id}/intake`,
    expectedVersion: batch.version,
    idempotencyKey: `${keySeed}-intake`,
    rowsText: '',
    rowsTextLabel: '设备清单（每行一台设备，逗号分隔）',
    hint: '必填列：资产编码, 设备名称, 设备分类编码；可选列依次：设备类型, 主机名, IP 地址, MAC 地址, 操作系统, 规格, 型号, 序列号, 生产厂家, 采购金额, 采购日期, 保修截止日期, 存放位置, 备注',
    placeholder: 'TRM-PC-101, 影像科工作站, term_desktop, 台式机, ws-101, 192.168.1.10, 00:1A:2B:3C:4D:5E, Windows 11, i7/16G, OptiPlex 7010, SN-101, Dell, 5200.00, 2025-06-01, 2028-06-01, 影像科 1 室, 首次入库',
    submitLabel: '批量入库',
    columnHint: '列顺序（17 列）：资产编码, 设备名称, 设备分类编码, 设备类型, 主机名, IP 地址, MAC 地址, 操作系统, 规格, 型号, 序列号, 生产厂家, 采购金额, 采购日期, 保修截止日期, 存放位置, 备注；设备类型支持 desktop/laptop/printer/pda/network/other 或 台式机/笔记本/打印机/PDA/网络设备/其他（一行失败整批回滚，不产生部分数据）',
  };
}

/** 批量入库文本域回填（仅错误回显；不信任为业务值）。 */
export function patchIntakeRowsText(form: BatchIntakeFormVm | null, rawValue: unknown): BatchIntakeFormVm | null {
  if (!form || typeof rawValue !== 'string') return form;
  return { ...form, rowsText: rawValue };
}

export function buildBatchDetailVm(input: {
  readonly batch: TerminalBatchView;
  readonly devices: Array<{ id: string; assetCode: string; name: string; statusLabel: string; deviceTypeLabel: string }>;
  readonly canWrite: boolean;
  readonly key: string;
}): TerminalsDetailVm & {
  readonly batch: TerminalBatchView;
  readonly editHref: string | null;
  readonly backHref: string;
  readonly intakeForm: BatchIntakeFormVm | null;
} {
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
    intakeForm: buildBatchIntakeForm(b, input.canWrite, input.key),
    editHref: null,
  };
}
