/**
 * fixed-assets SSR 页面服务入口：继承导入/对账 → 盘点/变更 → 卡片链，导出统一页面服务类与常用 VM 类型。
 */
import { FixedAssetsLedgerPages } from './page-service-imports-recs.js';

export class FixedAssetsPageService extends FixedAssetsLedgerPages {}

export type {
  AssetRowVm,
  ChangeRowVm,
  DepreciationRowVm,
  HistoryRowVm,
  ImportBatchRowVm,
  ImportRowVm,
  InventoryItemRowVm,
  InventoryRowVm,
  ReconciliationRowVm,
} from './page-model-lists.js';
export type { FixedAssetsFormVm, OptionPair } from './page-model-forms.js';
export type { LinkTabVm, PaginationVm, SelectOptionVm, StatusActionVm } from './page-model.js';
export type { FixedAssetsTabKey } from './page-model.js';
