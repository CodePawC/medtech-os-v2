/**
 * terminals 盘点单 SSR 视图模型（纯函数，无 SQL）：列表/新建表单/详情（开始/明细登记/完成/取消动作）。
 */
import {
  TERMINAL_INVENTORY_RESULTS,
  TERMINAL_INVENTORY_RESULT_LABELS,
  TERMINAL_INVENTORY_STATUSES,
  TERMINAL_INVENTORY_STATUS_LABELS,
} from './constants.js';
import type { OptionRow } from './repository-kit.js';
import type { TerminalInventoryItemView, TerminalInventoryView } from './schema.js';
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

export function inventoryTone(status: string): Tone {
  if (status === 'completed') return 'ok';
  if (status === 'in_progress' || status === 'draft') return 'warn';
  return 'muted';
}

export function inventoryResultTone(result: string): Tone {
  if (result === 'matched') return 'ok';
  if (result === 'missing') return 'danger';
  if (result === 'mismatch' || result === 'surplus') return 'warn';
  return 'muted';
}

export function toInventoryCard(v: TerminalInventoryView): ListCardVm {
  return {
    href: `/terminals/inventories/${v.id}`,
    title: v.title,
    statusTone: inventoryTone(v.status),
    statusLabel: v.statusLabel,
    badges: [`盘点 ${v.itemChecked}/${v.itemTotal}`],
    kv: [
      { label: '盘点科室', value: dash(v.departmentName) },
      { label: '账实相符', value: String(v.itemMatched) },
      { label: '位置不符', value: String(v.itemMismatch) },
      { label: '盘亏', value: String(v.itemMissing) },
      { label: '发起人', value: dash(v.startedByName) },
    ],
    editHref: null,
  };
}

export function buildInventoryListVm(input: {
  readonly rows: TerminalInventoryView[];
  readonly total: number;
  readonly filter: { q?: string; status?: string; departmentId?: string };
  readonly page: number;
  readonly pageSize: number;
  readonly departments: readonly OptionRow[];
  readonly canWrite: boolean;
  readonly principalName: string;
}): TerminalsListVm {
  const filters: ListFilterVm[] = [
    { name: 'q', label: '搜索', type: 'search', value: input.filter.q ?? '', placeholder: '盘点标题 / 备注', options: [] },
    { name: 'status', label: '状态', type: 'select', value: input.filter.status ?? '', placeholder: '', options: enumOptions(TERMINAL_INVENTORY_STATUSES, TERMINAL_INVENTORY_STATUS_LABELS, input.filter.status ?? '', '全部状态') },
    { name: 'departmentId', label: '科室', type: 'select', value: input.filter.departmentId ?? '', placeholder: '', options: rowsOptions(input.departments, input.filter.departmentId ?? '', '全部科室') },
  ];
  return {
    backHref: '/terminals',
    backLabel: '终端台账',
    heading: '盘点单',
    lead: `终端设备账实盘点；共 ${input.total} 条`,
    principalName: input.principalName,
    createHref: input.canWrite ? '/terminals/inventories/new' : '',
    createLabel: '新建盘点单',
    subnav: terminalsSubnav('inventories'),
    extraLinks: [],
    filterAction: '/terminals/inventories',
    filters,
    emptyText: '暂无盘点单。',
    cards: input.rows.map(toInventoryCard),
    pagination: buildPagination('/terminals/inventories', { q: input.filter.q, status: input.filter.status, departmentId: input.filter.departmentId }, input.page, input.pageSize, input.total),
  };
}

export function buildInventoryForm(opts: { departments: readonly OptionRow[] }, key: string): TerminalsFormVm {
  return {
    title: '新建盘点单',
    lead: '盘点科室留空表示盘点全部未处置/未报废设备；开始盘点时生成明细（已有明细跳过）。',
    action: '/terminals/inventories',
    hiddenFields: hiddenFields(null, key),
    fields: [
      fld('title', '盘点标题', 'text', '', { required: true, maxLength: 200, placeholder: '如 2027Q1 终端盘点' }),
      fld('departmentId', '盘点科室', 'select', '', { options: rowsOptions(opts.departments, '', '全部科室（全部未处置设备）'), hint: '留空=全部未处置设备' }),
      fld('remark', '备注', 'textarea', '', { maxLength: 1000 }),
    ],
    submitLabel: '创建盘点单',
    cancelHref: '/terminals/inventories',
  };
}

export type InventoryItemVm = TerminalInventoryItemView & {
  readonly resultTone: Tone;
  readonly updateAction: string;
  readonly canEdit: boolean;
  readonly resultOptions: Array<{ value: string; label: string; selected: boolean }>;
};

export type InventoryDetailVm = TerminalsDetailVm & {
  readonly inventory: TerminalInventoryView;
  readonly items: InventoryItemVm[];
  readonly itemsEmptyText: string;
  readonly itemsTitle: string;
  readonly backHref: string;
};

export function buildInventoryDetailVm(input: {
  readonly inventory: TerminalInventoryView;
  readonly items: readonly TerminalInventoryItemView[];
  readonly canWrite: boolean;
  readonly key: string;
}): InventoryDetailVm {
  const inv = input.inventory;
  const inProgress = inv.status === 'in_progress';
  const sections: DetailSectionVm[] = [
    {
      title: `盘点明细（已盘 ${inv.itemChecked} / 共 ${inv.itemTotal} · 相符 ${inv.itemMatched} · 不符 ${inv.itemMismatch} · 盘亏 ${inv.itemMissing} · 盘盈 ${inv.itemSurplus}）`,
      columns: ['资产编码', '设备名称', '类型', '期望科室', '实际位置', '结果', '登记人', '备注'],
      rows: input.items.map((it) => ({
        cells: [
          dash(it.deviceAssetCode),
          dash(it.deviceName),
          dash(it.deviceTypeLabel),
          dash(it.expectedDepartmentName),
          dash(it.actualLocation),
          it.resultLabel,
          dash(it.checkedByName),
          dash(it.remark),
        ],
      })),
      emptyText: inv.status === 'draft' ? '尚未开始盘点（开始盘点后生成明细）。' : '暂无盘点明细。',
    },
  ];
  const actions: DetailActionVm[] = [];
  if (input.canWrite && inv.status === 'draft') {
    actions.push({
      key: 'start',
      title: '开始盘点',
      description: '生成盘点明细（未处置设备；已有明细跳过），状态置为盘点中（in_progress）。',
      action: `/terminals/inventories/${inv.id}/start`,
      hiddenFields: hiddenFields(inv.version, input.key),
      fields: [],
      submitLabel: '开始盘点',
      danger: false,
    });
  }
  if (input.canWrite && inProgress) {
    actions.push({
      key: 'complete',
      title: '完成盘点',
      description: '完成盘点（completed）并记录完成人与完成时间；完成后不可再登记明细。',
      action: `/terminals/inventories/${inv.id}/complete`,
      hiddenFields: hiddenFields(inv.version, input.key),
      fields: [],
      submitLabel: '完成盘点',
      danger: false,
    });
  }
  if (input.canWrite && (inv.status === 'draft' || inProgress)) {
    actions.push({
      key: 'cancel',
      title: '取消盘点单',
      description: '草稿或盘点中的盘点单可取消（cancelled）。',
      action: `/terminals/inventories/${inv.id}/cancel`,
      hiddenFields: hiddenFields(inv.version, input.key),
      fields: [],
      submitLabel: '取消盘点单',
      danger: true,
    });
  }
  const items: InventoryItemVm[] = input.items.map((it) => ({
    ...it,
    resultTone: inventoryResultTone(it.result),
    canEdit: input.canWrite && inProgress,
    updateAction: `/terminals/inventories/${inv.id}/items/${it.id}`,
    resultOptions: enumOptions(TERMINAL_INVENTORY_RESULTS, TERMINAL_INVENTORY_RESULT_LABELS, it.result),
  }));
  return {
    backHref: '/terminals/inventories',
    backLabel: '盘点单',
    heading: inv.title,
    statusTone: inventoryTone(inv.status),
    statusLabel: inv.statusLabel,
    lead: `盘点科室：${dash(inv.departmentName)} · 已盘 ${inv.itemChecked}/${inv.itemTotal} · 版本 v${inv.version}`,
    readOnlyNotice: input.canWrite ? '' : '当前账号为只读权限，不能开始/登记/完成盘点。',
    links: [],
    subnav: terminalsSubnav('inventories'),
    kv: [
      { label: '盘点标题', value: inv.title },
      { label: '盘点科室', value: dash(inv.departmentName) },
      { label: '状态', value: inv.statusLabel },
      { label: '发起人', value: dash(inv.startedByName) },
      { label: '完成人', value: dash(inv.completedByName) },
      { label: '完成时间', value: dash(inv.completedAt) },
      { label: '备注', value: dash(inv.remark) },
      { label: '更新时间', value: inv.updatedAt },
    ],
    sections,
    actions,
    inventory: inv,
    items,
    itemsEmptyText: inv.status === 'draft' ? '尚未开始盘点（开始盘点后生成明细）。' : '暂无盘点明细。',
    itemsTitle: `盘点明细（已盘 ${inv.itemChecked} / 共 ${inv.itemTotal} · 相符 ${inv.itemMatched} · 不符 ${inv.itemMismatch} · 盘亏 ${inv.itemMissing} · 盘盈 ${inv.itemSurplus}）`,
  };
}
