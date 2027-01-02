/** terminals API 路由聚合：设备 7 + 批次 6 + 变动单 6 + 盘点 7 = 26 条（均声明 config.permission + zod schema）。 */
import type { AppServer } from '../../shared/types.js';
import type { TerminalsService } from './service.js';
import { registerTerminalDeviceRoutes } from './routes-device.js';
import { registerTerminalBatchRoutes } from './routes-batch.js';
import { registerTerminalChangeRoutes } from './routes-change.js';
import { registerTerminalInventoryRoutes } from './routes-inventory.js';

export interface TerminalsRoutesDeps {
  readonly terminalsService: TerminalsService;
}

export async function registerTerminalsRoutes(app: AppServer, deps: TerminalsRoutesDeps): Promise<void> {
  await registerTerminalDeviceRoutes(app, deps);
  await registerTerminalBatchRoutes(app, deps);
  await registerTerminalChangeRoutes(app, deps);
  await registerTerminalInventoryRoutes(app, deps);
}
