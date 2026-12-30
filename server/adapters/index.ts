/** adapters 公开入口：业务模块只能经此调用外部能力（不装 livekit/minio SDK；MinIO 走原生 fetch + SigV4）。 */
import { minioAdapter } from './minio/index.js';

export interface AdapterHealth {
  readonly name: string;
  readonly configured: boolean;
}

/** 外部适配器状态：MinIO 按环境配置（MINIO_*）实时判定；其余适配器暂未接入。 */
export function adapterStatus(): readonly AdapterHealth[] {
  return [
    { name: 'livekit', configured: false },
    { name: 'minio', configured: minioAdapter.configured },
    { name: 'notification', configured: false },
    { name: 'pda-api', configured: false },
  ];
}

export { minioAdapter, configureStorageFromEnv, getStorageAdapter, setStorageAdapter, createMemoryStorageAdapter, resolveMinioConfig } from './minio/index.js';
export type { MinioAdapter, ObjectStorageAdapter, MinioConfig, MemoryStorageAdapter } from './minio/index.js';
