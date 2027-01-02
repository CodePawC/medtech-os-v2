/**
 * fixed-assets SSR 详情页视图模型（纯函数，无 SQL）：资产卡片详情（履历时间线/折旧明细/计提表单/关联变更）、
 * 变更申请详情（批准/驳回/撤销动作 + 审批意见表单）、盘点单详情（开始/明细盘点/完成/取消）、
 * 导入批次详情（处理/取消 + 统计 + 行列表）、对账单详情（计算/关闭/取消）。
 * 所有可执行动作与只读提示按状态与权限预计算；模板只做展示循环。
 */
import type {
  AssetView,
  ChangeView,
  DepreciationView,
  HistoryView,
  ImportBatchView,
  ImportRowView,
  InventoryItemView,
  InventoryView,
  ReconciliationView,
} from './schema-views.js';
import {
  assetStatusTone,
  changeStatusTone,
  importBatchStatusTone,
  importModeLabel,
  inventoryStatusTone,
  reconciliationStatusTone,
} from './view-model.js';
import { moneyLabel, type StatusActionVm } from './page-model.js';
import {
  toChangeRowVm,
  toDepreciationRowVm,
  toHistoryRowVm,
  toImportRowVm,
  toInventoryItemRowVm,
  type ChangeRowVm,
  type DepreciationRowVm,
  type HistoryRowVm,
  type ImportRowVm,
  type InventoryItemRowVm,
} from './page-model-lists.js';
import type { FixedAssetsFormVm } from './page-model-forms.js';

// ---- 资产卡片详情 ----

export interface AssetDetailVm {
  readonly asset: AssetView;
  readonly statusTone: string;
  readonly originalLabel: string;
  readonly accumulatedLabel: string;
  readonly netLabel: string;
  readonly equipmentLabel: string;
  readonly canWrite: boolean;
  readonly canEdit: boolean;
  readonly canAccrue: boolean;
  readonly editHref: string | null;
  readonly backHref: string;
  readonly historyHref: string;
  readonly changesHref: string;
  readonly readOnlyNotice: string | null;
  readonly history: HistoryRowVm[];
  readonly entries: DepreciationRowVm[];
  readonly changes: ChangeRowVm[];
  readonly statusActions: StatusActionVm[];
  readonly addChangeHref: string | null;
  readonly canAddChange: boolean;
  readonly depreciateForm: FixedAssetsFormVm;
}

export function buildAssetDetailVm(
  asset: AssetView,
  history: HistoryView[],
  entries: DepreciationView[],
  changes: ChangeView[],
  canWrite: boolean,
  depreciateForm: FixedAssetsFormVm,
  statusActions: StatusActionVm[],
): AssetDetailVm {
  const disposed = asset.status === 'disposed';
  const equipmentLabel = asset.equipmentName
    ? `${asset.equipmentId ?? ''} · ${asset.equipmentName}`
    : asset.equipmentId
      ? asset.equipmentId
      : '—';
  return {
    asset,
    statusTone: assetStatusTone(asset.status),
    originalLabel: moneyLabel(asset.originalValue),
    accumulatedLabel: moneyLabel(asset.accumulatedDepreciation),
    netLabel: moneyLabel(asset.netBookValue),
    equipmentLabel,
    canWrite,
    canEdit: canWrite && !disposed,
    canAccrue: canWrite && !disposed,
    editHref: canWrite && !disposed ? `/fixed-assets/${asset.id}/edit` : null,
    backHref: '/fixed-assets',
    historyHref: `/api/v2/fixed-assets/${asset.id}/history`,
    changesHref: `/fixed-assets/changes?assetId=${asset.id}`,
    readOnlyNotice: disposed ? '资产已处置，卡片与折旧记录只读。' : null,
    history: history.map(toHistoryRowVm),
    entries: entries.map(toDepreciationRowVm),
    changes: changes.map(toChangeRowVm),
    statusActions,
    addChangeHref: canWrite && !disposed ? `/fixed-assets/changes/new?assetId=${asset.id}` : null,
    canAddChange: canWrite && !disposed,
    depreciateForm,
  };
}

// ---- 变更申请详情 ----

export interface ChangeDetailVm {
  readonly change: ChangeView;
  readonly statusTone: string;
  readonly amountLabel: string;
  readonly assetLabel: string;
  readonly assetHref: string;
  readonly targetLabel: string;
  readonly targetHref: string | null;
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly decidedLabel: string;
  readonly canWrite: boolean;
  readonly canDecide: boolean;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly actions: StatusActionVm[];
  readonly decisionForm: FixedAssetsFormVm | null;
}

export function buildChangeDetailVm(
  change: ChangeView,
  canWrite: boolean,
  keys: { approve: string; reject: string; cancel: string; comment: string },
  decisionForm: FixedAssetsFormVm,
): ChangeDetailVm {
  const pending = change.status === 'pending';
  const canDecide = canWrite && pending;
  const decidedLabel = change.decidedBy ? `${change.decidedByName ?? change.decidedBy} · ${change.decidedAt}` : '尚未审批';
  const actions: StatusActionVm[] = canDecide
    ? [
        { action: 'approve', label: '批准', href: `/fixed-assets/changes/${change.id}/approve`, key: keys.approve, primary: true },
        { action: 'reject', label: '驳回', href: `/fixed-assets/changes/${change.id}/reject`, key: keys.reject, primary: false },
        { action: 'cancel', label: '撤销', href: `/fixed-assets/changes/${change.id}/cancel`, key: keys.cancel, primary: false },
      ]
    : [];
  return {
    change,
    statusTone: changeStatusTone(change.status),
    amountLabel: moneyLabel(change.amount),
    assetLabel: `${change.assetCardNo ?? change.assetId} · ${change.assetName ?? ''}`,
    assetHref: `/fixed-assets/${change.assetId}`,
    targetLabel: change.targetAssetId ? `${change.targetCardNo ?? change.targetAssetId} · ${change.targetName ?? ''}` : '—',
    targetHref: change.targetAssetId ? `/fixed-assets/${change.targetAssetId}` : null,
    fromLabel: `${change.fromDepartment || '—'} · ${change.fromPerson || '—'}`,
    toLabel: `${change.toDepartment || '—'} · ${change.toPerson || '—'}`,
    decidedLabel,
    canWrite,
    canDecide,
    backHref: '/fixed-assets/changes',
    readOnlyNotice: pending ? null : `变更申请已${change.statusLabel}，不可再审批或撤销。`,
    actions,
    decisionForm: canDecide ? decisionForm : null,
  };
}

// ---- 盘点单详情 ----

export interface InventoryDetailVm {
  readonly inventory: InventoryView;
  readonly statusTone: string;
  readonly canWrite: boolean;
  readonly canCheckItems: boolean;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly actions: StatusActionVm[];
  readonly items: InventoryItemRowVm[];
  readonly itemForm: FixedAssetsFormVm | null;
}

export function buildInventoryDetailVm(
  inventory: InventoryView,
  rawItems: InventoryItemView[],
  canWrite: boolean,
  keys: { start: string; complete: string; cancel: string },
  itemForm: FixedAssetsFormVm,
): InventoryDetailVm {
  const draft = inventory.status === 'draft';
  const inProgress = inventory.status === 'in_progress';
  const actions: StatusActionVm[] = [];
  if (canWrite && draft) {
    actions.push({ action: 'start', label: '开始盘点', href: `/fixed-assets/inventories/${inventory.id}/start`, key: keys.start, primary: true });
    actions.push({ action: 'cancel', label: '取消盘点', href: `/fixed-assets/inventories/${inventory.id}/cancel`, key: keys.cancel, primary: false });
  }
  if (canWrite && inProgress) {
    actions.push({ action: 'complete', label: '完成盘点', href: `/fixed-assets/inventories/${inventory.id}/complete`, key: keys.complete, primary: true });
    actions.push({ action: 'cancel', label: '取消盘点', href: `/fixed-assets/inventories/${inventory.id}/cancel`, key: keys.cancel, primary: false });
  }
  let readOnlyNotice: string | null = null;
  if (inventory.status === 'completed') readOnlyNotice = '盘点单已完成，明细只读。';
  if (inventory.status === 'cancelled') readOnlyNotice = '盘点单已取消，明细只读。';
  return {
    inventory,
    statusTone: inventoryStatusTone(inventory.status),
    canWrite,
    canCheckItems: canWrite && inProgress,
    backHref: '/fixed-assets/inventories',
    readOnlyNotice,
    actions,
    items: rawItems.map((it) => toInventoryItemRowVm(it, inventory.id)),
    itemForm: canWrite && inProgress ? itemForm : null,
  };
}

// ---- 导入批次详情 ----

export interface ImportBatchDetailVm {
  readonly batch: ImportBatchView;
  readonly importModeLabel: string;
  readonly statusTone: string;
  readonly canWrite: boolean;
  readonly backHref: string;
  readonly readOnlyNotice: string | null;
  readonly actions: StatusActionVm[];
  readonly rows: ImportRowVm[];
}

export function buildImportBatchDetailVm(
  batch: ImportBatchView,
  rawRows: ImportRowView[],
  canWrite: boolean,
  keys: { process: string; cancel: string },
): ImportBatchDetailVm {
  const processable = batch.status === 'draft' || batch.status === 'processing';
  const actions: StatusActionVm[] = [];
  if (canWrite && processable) {
    actions.push({ action: 'process', label: '执行匹配处理', href: `/fixed-assets/import-batches/${batch.id}/process`, key: keys.process, primary: true });
    actions.push({ action: 'cancel', label: '取消批次', href: `/fixed-assets/import-batches/${batch.id}/cancel`, key: keys.cancel, primary: false });
  }
  let readOnlyNotice: string | null = null;
  if (batch.status === 'completed') readOnlyNotice = '导入批次已完成处理，结果只读。';
  if (batch.status === 'cancelled') readOnlyNotice = '导入批次已取消，结果只读。';
  return {
    batch,
    importModeLabel: importModeLabel(batch.importMode),
    statusTone: importBatchStatusTone(batch.status),
    canWrite,
    backHref: '/fixed-assets/import-batches',
    readOnlyNotice,
    actions,
    rows: rawRows.map(toImportRowVm),
  };
}

// ---- 对账单详情 ----

export interface ReconciliationDetailVm {
  readonly rec: ReconciliationView;
  readonly statusTone: string;
  readonly ledgerLabel: string;
  readonly financeLabel: string;
  readonly differenceLabel: string;
  readonly canWrite: boolean;
  readonly backHref: string;
  readonly exportHref: string;
  readonly readOnlyNotice: string | null;
  readonly actions: StatusActionVm[];
}

export function buildReconciliationDetailVm(
  rec: ReconciliationView,
  canWrite: boolean,
  keys: { compute: string; close: string; cancel: string },
): ReconciliationDetailVm {
  const computable = rec.status === 'draft' || rec.status === 'in_progress';
  const closeable = rec.status === 'balanced' || rec.status === 'unbalanced';
  const actions: StatusActionVm[] = [];
  if (canWrite && computable) {
    actions.push({ action: 'compute', label: '执行对账计算', href: `/fixed-assets/reconciliations/${rec.id}/compute`, key: keys.compute, primary: true });
  }
  if (canWrite && closeable) {
    actions.push({ action: 'close', label: '关闭对账单', href: `/fixed-assets/reconciliations/${rec.id}/close`, key: keys.close, primary: true });
  }
  if (canWrite && rec.status !== 'closed' && rec.status !== 'cancelled') {
    actions.push({ action: 'cancel', label: '取消对账单', href: `/fixed-assets/reconciliations/${rec.id}/cancel`, key: keys.cancel, primary: false });
  }
  let readOnlyNotice: string | null = null;
  if (rec.status === 'closed') readOnlyNotice = '对账单已关闭，结果只读。';
  if (rec.status === 'cancelled') readOnlyNotice = '对账单已取消，结果只读。';
  return {
    rec,
    statusTone: reconciliationStatusTone(rec.status),
    ledgerLabel: `${rec.ledgerCount} 张 · ${moneyLabel(rec.ledgerTotal)}`,
    financeLabel: `${rec.financeCount} 张 · ${moneyLabel(rec.financeTotal)}`,
    differenceLabel: moneyLabel(rec.difference),
    canWrite,
    backHref: '/fixed-assets/reconciliations',
    exportHref: `/api/v2/fixed-assets/reconciliations/${rec.id}/export`,
    readOnlyNotice,
    actions,
  };
}
