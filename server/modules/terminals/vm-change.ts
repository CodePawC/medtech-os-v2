/**
 * terminals 变动单 SSR 视图模型（纯函数，无 SQL）：列表/新建表单/详情（批准/驳回/取消动作）。
 */
import {
  TERMINAL_CHANGE_STATUSES,
  TERMINAL_CHANGE_STATUS_LABELS,
  TERMINAL_CHANGE_TYPES,
  TERMINAL_CHANGE_TYPE_LABELS,
} from './constants.js';
import type { OptionRow } from './repository-kit.js';
import type { TerminalChangeView } from './schema.js';
import {
  buildPagination,
  dash,
  enumOptions,
  fld,
  hiddenFields,
  rowsOptions,
  terminalsSubnav,
  type DetailActionVm,
  type DetailLinkVm,
  type ListCardVm,
  type ListFilterVm,
  type TerminalsDetailVm,
  type TerminalsFormVm,
  type TerminalsListVm,
  type Tone,
} from './page-model.js';

export function changeTone(status: string): Tone {
  if (status === 'approved') return 'ok';
  if (status === 'pending') return 'warn';
  if (status === 'rejected') return 'danger';
  return 'muted';
}

export function toChangeCard(v: TerminalChangeView): ListCardVm {
  return {
    href: `/terminals/changes/${v.id}`,
    title: `${v.changeTypeLabel} · ${dash(v.deviceName)}`,
    statusTone: changeTone(v.status),
    statusLabel: v.statusLabel,
    badges: [dash(v.deviceAssetCode), v.changeTypeLabel],
    kv: [
      { label: '设备', value: dash(v.deviceName) },
      { label: '变动类型', value: v.changeTypeLabel },
      { label: '目标科室', value: dash(v.toDepartmentName) },
      { label: '目标责任人', value: dash(v.toStaffName) },
      { label: '申请人', value: dash(v.requestedByName) },
    ],
    editHref: null,
  };
}

export function buildChangeListVm(input: {
  readonly rows: TerminalChangeView[];
  readonly total: number;
  readonly filter: { q?: string; changeType?: string; status?: string; deviceId?: string };
  readonly page: number;
  readonly pageSize: number;
  readonly canWrite: boolean;
  readonly principalName: string;
}): TerminalsListVm {
  const filters: ListFilterVm[] = [
    { name: 'q', label: '搜索', type: 'search', value: input.filter.q ?? '', placeholder: '设备编码 / 名称 / 原因', options: [] },
    { name: 'changeType', label: '变动类型', type: 'select', value: input.filter.changeType ?? '', placeholder: '', options: enumOptions(TERMINAL_CHANGE_TYPES, TERMINAL_CHANGE_TYPE_LABELS, input.filter.changeType ?? '', '全部类型') },
    { name: 'status', label: '状态', type: 'select', value: input.filter.status ?? '', placeholder: '', options: enumOptions(TERMINAL_CHANGE_STATUSES, TERMINAL_CHANGE_STATUS_LABELS, input.filter.status ?? '', '全部状态') },
  ];
  return {
    backHref: '/terminals',
    backLabel: '终端台账',
    heading: '变动单',
    lead: `终端设备调拨 / 指派 / 退还 / 送修 / 报废 / 处置申请；共 ${input.total} 条`,
    principalName: input.principalName,
    createHref: input.canWrite ? '/terminals/changes/new' : '',
    createLabel: '发起变动单',
    subnav: terminalsSubnav('changes'),
    extraLinks: [],
    filterAction: '/terminals/changes',
    filters,
    emptyText: '暂无变动单。',
    cards: input.rows.map(toChangeCard),
    pagination: buildPagination('/terminals/changes', { q: input.filter.q, changeType: input.filter.changeType, status: input.filter.status }, input.page, input.pageSize, input.total),
  };
}

export function buildChangeForm(vm: {
  readonly departments: readonly OptionRow[];
  readonly staff: readonly OptionRow[];
  readonly devices: ReadonlyArray<{ id: string; name: string; asset_code: string }>;
  readonly preselectDeviceId?: string;
}, key: string): TerminalsFormVm {
  const selected = vm.preselectDeviceId ?? '';
  return {
    title: '发起变动单',
    lead: '提交后为待审批（pending）；批准时同事务执行设备变更并写入设备履历。',
    action: '/terminals/changes',
    hiddenFields: hiddenFields(null, key),
    fields: [
      fld('deviceId', '终端设备', 'select', selected, {
        required: true,
        options: vm.devices.map((d) => ({ value: d.id, label: `${d.asset_code} · ${d.name}`, selected: d.id === selected })),
      }),
      fld('changeType', '变动类型', 'select', 'transfer', { required: true, options: enumOptions(TERMINAL_CHANGE_TYPES, TERMINAL_CHANGE_TYPE_LABELS, 'transfer') }),
      fld('toDepartmentId', '目标科室', 'select', '', { options: rowsOptions(vm.departments, '', '不指定（仅调拨/退还相关）'), hint: '科室调拨（transfer）必填' }),
      fld('toStaffId', '目标责任人', 'select', '', { options: rowsOptions(vm.staff, '', '不指定（仅指派/退还相关）'), hint: '指派责任人（assign）必填' }),
      fld('reason', '变动原因', 'textarea', '', { required: true, maxLength: 1000 }),
    ],
    submitLabel: '提交变动单',
    cancelHref: '/terminals/changes',
  };
}

export function buildChangeDetailVm(input: {
  readonly change: TerminalChangeView;
  readonly canWrite: boolean;
  readonly key: string;
}): TerminalsDetailVm & { readonly change: TerminalChangeView; readonly backHref: string } {
  const c = input.change;
  const actions: DetailActionVm[] = input.canWrite && c.status === 'pending'
    ? [
        {
          key: 'approve',
          title: '批准变动单',
          description: '批准后同事务执行设备变更（调拨/指派/退还/送修/报废/处置）并写设备履历。',
          action: `/terminals/changes/${c.id}/approve`,
          hiddenFields: hiddenFields(c.version, input.key),
          fields: [fld('comment', '审批意见', 'textarea', '', { maxLength: 1000, placeholder: '可选' })],
          submitLabel: '批准',
          danger: false,
        },
        {
          key: 'reject',
          title: '驳回变动单',
          description: '驳回后变动单置为已驳回（rejected），设备不变更。',
          action: `/terminals/changes/${c.id}/reject`,
          hiddenFields: hiddenFields(c.version, input.key),
          fields: [fld('comment', '驳回原因', 'textarea', '', { maxLength: 1000, placeholder: '可选' })],
          submitLabel: '驳回',
          danger: true,
        },
        {
          key: 'cancel',
          title: '取消变动单',
          description: '取消后变动单置为已取消（cancelled），设备不变更。',
          action: `/terminals/changes/${c.id}/cancel`,
          hiddenFields: hiddenFields(c.version, input.key),
          fields: [fld('comment', '取消说明', 'textarea', '', { maxLength: 1000, placeholder: '可选' })],
          submitLabel: '取消变动单',
          danger: true,
        },
      ]
    : [];
  const links: DetailLinkVm[] = c.deviceId ? [{ href: `/terminals/${c.deviceId}`, label: '查看设备', primary: false }] : [];
  return {
    backHref: '/terminals/changes',
    backLabel: '变动单',
    heading: `${c.changeTypeLabel} · ${dash(c.deviceName)}`,
    statusTone: changeTone(c.status),
    statusLabel: c.statusLabel,
    lead: `设备 ${dash(c.deviceAssetCode)} · 版本 v${c.version}`,
    readOnlyNotice: input.canWrite ? '' : '当前账号为只读权限，不能审批或操作变动单。',
    links,
    subnav: terminalsSubnav('changes'),
    kv: [
      { label: '变动单号', value: c.id },
      { label: '终端设备', value: `${dash(c.deviceAssetCode)} · ${dash(c.deviceName)}` },
      { label: '变动类型', value: c.changeTypeLabel },
      { label: '原科室', value: dash(c.fromDepartmentName) },
      { label: '目标科室', value: dash(c.toDepartmentName) },
      { label: '原责任人', value: dash(c.fromStaffName) },
      { label: '目标责任人', value: dash(c.toStaffName) },
      { label: '变动原因', value: c.reason },
      { label: '状态', value: c.statusLabel },
      { label: '申请人', value: dash(c.requestedByName) },
      { label: '审批人', value: dash(c.decidedByName) },
      { label: '审批时间', value: dash(c.decidedAt) },
      { label: '审批意见', value: dash(c.decisionComment) },
      { label: '创建时间', value: c.createdAt },
    ],
    sections: [],
    actions,
    change: c,
  };
}
