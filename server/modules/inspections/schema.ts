/**
 * inspections 契约聚合导出（实现按域拆分在 schema-base / schema-views / schema-api / schema-ssr，满足单文件 ≤400 行门禁）。
 * 巡检任务状态机：pending（待执行）→ in_progress（执行中）→ completed（已完成）；pending/in_progress 可取消（cancelled）。
 * 风险待办状态机：open（待处理）→ processing（处理中）→ rectified（已整改）→ verified（已验证）→ closed（已关闭）；
 *   open/processing 可直接登记整改（rectified）。
 */
export * from './schema-base.js';
export * from './schema-views.js';
export * from './schema-api.js';
export * from './schema-ssr.js';
