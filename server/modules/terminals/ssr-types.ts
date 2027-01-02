/**
 * terminals SSR 服务方法契约（仅类型，避免 service.ts ↔ service-ssr.ts 类型循环）：
 * - TerminalsServiceSsr：混入 TerminalsService.prototype 的全部 SSR 方法签名；
 * - SsrHost：service-ssr.ts 实现里 `this` 的静态类型（db() + API 读方法）。
 */
import type pg from 'pg';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import type { OptionRow } from './repository-kit.js';
import type {
  CreateTerminalBatchBody,
  CreateTerminalBody,
  CreateTerminalChangeBody,
  CreateTerminalInventoryBody,
  ListTerminalBatchesQuery,
  ListTerminalChangesQuery,
  ListTerminalInventoriesQuery,
  ListTerminalsQuery,
  TerminalBatchForm,
  TerminalBatchIntakeForm,
  TerminalIntakeBatchBody,
  TerminalBatchListPageQuery,
  TerminalBatchView,
  TerminalChangeForm,
  TerminalChangeListPageQuery,
  TerminalChangeView,
  TerminalDeviceForm,
  TerminalDeviceView,
  TerminalInventoryDetailView,
  TerminalInventoryForm,
  TerminalInventoryListPageQuery,
  TerminalInventoryView,
  TerminalsListPageQuery,
  UpdateTerminalBody,
} from './schema.js';
import type { RequestCtx, TerminalsListResult, TerminalsWriteOutcome } from './types.js';
export type { RequestCtx };

export interface TerminalOptionsInput {
  readonly categories: readonly OptionRow[];
  readonly departments: readonly OptionRow[];
  readonly suppliers: readonly OptionRow[];
  readonly staff: readonly OptionRow[];
  readonly draftBatches: readonly OptionRow[];
  readonly devices: ReadonlyArray<{ id: string; name: string; asset_code: string }>;
}

export interface TerminalsServiceSsr {
  options(): Promise<TerminalOptionsInput>;
  optionsLight(): Promise<Pick<TerminalOptionsInput, 'departments' | 'suppliers' | 'staff'>>;
  deviceListPage(principal: RequestPrincipal, query: TerminalsListPageQuery): Promise<Record<string, unknown>>;
  deviceNewPage(principal: RequestPrincipal): Promise<Record<string, unknown>>;
  deviceEditPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>>;
  deviceDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>>;
  saveDeviceForm(principal: RequestPrincipal, form: TerminalDeviceForm, opts: { id?: string; expectedVersion?: number }, ctx?: RequestCtx): Promise<TerminalsWriteOutcome<TerminalDeviceView>>;
  batchListPage(principal: RequestPrincipal, query: TerminalBatchListPageQuery): Promise<Record<string, unknown>>;
  batchNewPage(principal: RequestPrincipal): Promise<Record<string, unknown>>;
  batchDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>>;
  saveBatchForm(principal: RequestPrincipal, form: TerminalBatchForm, ctx?: RequestCtx): Promise<TerminalsWriteOutcome<TerminalBatchView>>;
  batchIntakeForm(principal: RequestPrincipal, id: string, form: TerminalBatchIntakeForm, ctx?: RequestCtx): Promise<TerminalsWriteOutcome<TerminalBatchView>>;
  changeListPage(principal: RequestPrincipal, query: TerminalChangeListPageQuery): Promise<Record<string, unknown>>;
  changeNewPage(principal: RequestPrincipal, preselectDeviceId?: string): Promise<Record<string, unknown>>;
  changeDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>>;
  saveChangeForm(principal: RequestPrincipal, form: TerminalChangeForm, ctx?: RequestCtx): Promise<TerminalsWriteOutcome<TerminalChangeView>>;
  inventoryListPage(principal: RequestPrincipal, query: TerminalInventoryListPageQuery): Promise<Record<string, unknown>>;
  inventoryNewPage(principal: RequestPrincipal): Promise<Record<string, unknown>>;
  inventoryDetailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>>;
  saveInventoryForm(principal: RequestPrincipal, form: TerminalInventoryForm, ctx?: RequestCtx): Promise<TerminalsWriteOutcome<TerminalInventoryView>>;
}

export interface SsrHost {
  db(): pg.Pool;
  list(query: ListTerminalsQuery): Promise<TerminalsListResult<TerminalDeviceView>>;
  terminalsSummary(query: Omit<ListTerminalsQuery, 'page' | 'pageSize'>): Promise<import('./repository-device.js').TerminalSummary>;
  listBatches(query: ListTerminalBatchesQuery): Promise<TerminalsListResult<TerminalBatchView>>;
  listChanges(query: ListTerminalChangesQuery): Promise<TerminalsListResult<TerminalChangeView>>;
  listInventories(query: ListTerminalInventoriesQuery): Promise<TerminalsListResult<TerminalInventoryView>>;
  create(principal: RequestPrincipal, body: CreateTerminalBody, ctx?: RequestCtx): Promise<TerminalsWriteOutcome<TerminalDeviceView>>;
  update(principal: RequestPrincipal, id: string, body: UpdateTerminalBody, ctx?: RequestCtx): Promise<TerminalsWriteOutcome<TerminalDeviceView>>;
  createBatch(principal: RequestPrincipal, body: CreateTerminalBatchBody, ctx?: RequestCtx): Promise<TerminalsWriteOutcome<TerminalBatchView>>;
  intakeBatch(principal: RequestPrincipal, id: string, body: TerminalIntakeBatchBody, ctx?: RequestCtx): Promise<TerminalsWriteOutcome<TerminalBatchView>>;
  createChange(principal: RequestPrincipal, body: CreateTerminalChangeBody, ctx?: RequestCtx): Promise<TerminalsWriteOutcome<TerminalChangeView>>;
  getInventoryDetail(id: string): Promise<TerminalInventoryDetailView>;
  createInventory(principal: RequestPrincipal, body: CreateTerminalInventoryBody, ctx?: RequestCtx): Promise<TerminalsWriteOutcome<TerminalInventoryView>>;
  options(): Promise<TerminalOptionsInput>;
  optionsLight(): Promise<Pick<TerminalOptionsInput, 'departments' | 'suppliers' | 'staff'>>;
}
