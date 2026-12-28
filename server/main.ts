import { start } from './server.js';

start().catch((err: unknown) => {
  console.error('fatal: failed to start medtech-os-v2:', (err as Error).message);
  process.exit(1);
});
