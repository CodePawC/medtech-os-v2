/**
 * lifecycle 契约聚合导出（schema-base / schema-views / schema-api / schema-ssr，单文件 ≤400 行）。
 * 状态机：
 * - 维保计划 active ↔ inactive；维保记录 completed → cancelled。
 * - 强检 planned → certified/overdue/suspended；certified → overdue/suspended；overdue → certified/suspended；suspended → planned。
 * - 报废 draft → pending → approved/rejected；approved → disposed。
 * - 借用 pending → approved/cancelled；approved → loaned/cancelled；loaned/overdue → returned。
 * - 备件库存 in/out/adjust 流水（库存不足 422 LIFECYCLE_STOCK_INSUFFICIENT）。
 */
export * from './schema-base.js';
export * from './schema-views.js';
export * from './schema-api.js';
export * from './schema-ssr.js';
