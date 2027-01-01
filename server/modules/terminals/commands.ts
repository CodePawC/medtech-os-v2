/** terminals 命令聚合导出：设备台账 / 验收入库批次 / 变动单 / 盘点单（各自 runCommand 事务）。 */
export { TerminalDeviceCommands } from './commands-device.js';
export { TerminalBatchCommands } from './commands-batch.js';
export { TerminalChangeCommands, CHANGE_STATUS_VALUES } from './commands-change.js';
export { TerminalInventoryCommands } from './commands-inventory.js';
