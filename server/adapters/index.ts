/** adapters 公开入口：业务模块只能经此调用外部能力（不装 livekit/minio SDK；MinIO 走原生 fetch + SigV4，LiveKit 走原生 fetch + HS256 JWT）。 */
import { minioAdapter } from './minio/index.js';
import { livekitAdapter, configureLiveKitFromEnv, getLiveKitAdapter, setLiveKitAdapter, resolveLiveKitConfig } from './livekit/index.js';

export interface AdapterHealth {
  readonly name: string;
  readonly configured: boolean;
}

/** 外部适配器状态：MinIO 按环境配置（MINIO_*）实时判定；LiveKit 按 LIVEKIT_* 实时判定（未配置则议价降级仅信令）。 */
export function adapterStatus(): readonly AdapterHealth[] {
  return [
    { name: 'livekit', configured: livekitAdapter.configured },
    { name: 'minio', configured: minioAdapter.configured },
    { name: 'notification', configured: false },
    { name: 'pda-api', configured: false },
  ];
}

export { minioAdapter, configureStorageFromEnv, getStorageAdapter, setStorageAdapter, createMemoryStorageAdapter, resolveMinioConfig } from './minio/index.js';
export type { MinioAdapter, ObjectStorageAdapter, MinioConfig, MemoryStorageAdapter } from './minio/index.js';
export { livekitAdapter, configureLiveKitFromEnv, getLiveKitAdapter, setLiveKitAdapter, resolveLiveKitConfig, LiveKitHttpAdapter, UnconfiguredLiveKitAdapter, LiveKitNotConfiguredError, RecordingUnavailableError, buildAccessToken, signJwtHs256, verifyJwtHs256, verifyLiveKitWebhook } from './livekit/index.js';
export type { LiveKitAdapter, LiveKitConfig, LiveKitTokenRequest, LiveKitParticipantInfo } from './livekit/index.js';
