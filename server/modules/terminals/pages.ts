/** terminals SSR 页面聚合：设备 7 + 批次 7 + 变动单 7 + 盘点 8 = 29 条（均声明 config.permission）。 */
import type { AppInstance } from '../../shared/types.js';
import type { TerminalsService } from './service.js';
import { registerTerminalDevicePages } from './pages-device.js';
import { registerTerminalBatchPages } from './pages-batch.js';
import { registerTerminalChangePages } from './pages-change.js';
import { registerTerminalInventoryPages } from './pages-inventory.js';

export interface TerminalsPagesDeps {
  readonly terminalsService: TerminalsService;
}

export async function registerTerminalsPages(app: AppInstance, deps: TerminalsPagesDeps): Promise<void> {
  await registerTerminalDevicePages(app, deps);
  await registerTerminalBatchPages(app, deps);
  await registerTerminalChangePages(app, deps);
  await registerTerminalInventoryPages(app, deps);
}
