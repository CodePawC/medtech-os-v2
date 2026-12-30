/**
 * 对象存储适配器（S3-e 附件模块）：可配置 MinIO（AWS SigV4 预签名 + 原生 fetch 对象读写），
 * 不引入 minio SDK；未配置（endpoint/accessKey/secretKey 任一缺失或占位 change-me）时明确降级：
 * - configured=false；presignPut/presignGet 抛 MINIO_NOT_CONFIGURED（审批模块据此返回 503 SERVICE_UNAVAILABLE）；
 * - putObject/getObject/deleteObject 抛 StorageNotConfiguredError（附件模块转 503 STORAGE_UNAVAILABLE）。
 * 另提供内存适配器 createMemoryStorageAdapter 供集成测试/本地演练注入（不写入生产路径）。
 */
import { createHash, createHmac } from 'node:crypto';

export const STORAGE_NOT_CONFIGURED = 'MINIO_NOT_CONFIGURED';

export class StorageNotConfiguredError extends Error {
  readonly code = STORAGE_NOT_CONFIGURED;
  constructor() {
    super(STORAGE_NOT_CONFIGURED);
    this.name = 'StorageNotConfiguredError';
  }
}

export interface StorageObjectStream {
  readonly body: ReadableStream<Uint8Array> | NodeJS.ReadableStream;
  readonly contentType?: string;
  readonly contentLength?: number;
}

/** 对象存储能力（附件模块只依赖本接口；业务模块经 adapters/minio/index.ts 公开入口导入）。 */
export interface ObjectStorageAdapter {
  readonly configured: boolean;
  readonly bucket?: string;
  presignPut(objectKey: string, expiresSeconds: number): Promise<string>;
  presignGet(objectKey: string, expiresSeconds: number): Promise<string>;
  putObject(objectKey: string, body: Uint8Array, contentType: string): Promise<void>;
  getObject(objectKey: string): Promise<StorageObjectStream>;
  deleteObject(objectKey: string): Promise<void>;
}

export interface MinioConfig {
  readonly endpoint: string;
  readonly port: number;
  readonly useSsl: boolean;
  readonly accessKey: string;
  readonly secretKey: string;
  readonly bucket: string;
  readonly region: string;
  readonly presignExpiresSeconds: number;
}

export interface MinioEnvInput {
  readonly MINIO_ENDPOINT?: string | undefined;
  readonly MINIO_PORT?: number | undefined;
  readonly MINIO_USE_SSL?: boolean | undefined;
  readonly MINIO_ACCESS_KEY?: string | undefined;
  readonly MINIO_SECRET_KEY?: string | undefined;
  readonly MINIO_BUCKET?: string | undefined;
  readonly MINIO_REGION?: string | undefined;
  readonly MINIO_PRESIGN_EXPIRES_SECONDS?: number | undefined;
}

function isPlaceholder(v: string | undefined): boolean {
  if (!v) return true;
  const t = v.trim().toLowerCase();
  return t === '' || t === 'change-me' || t === 'changeme' || t === 'placeholder';
}

/** 从环境变量解析 MinIO 配置；任一关键项缺失/占位则返回 null（未配置，明确降级）。 */
export function resolveMinioConfig(env: MinioEnvInput): MinioConfig | null {
  if (isPlaceholder(env.MINIO_ENDPOINT) || isPlaceholder(env.MINIO_ACCESS_KEY) || isPlaceholder(env.MINIO_SECRET_KEY)) return null;
  const endpoint = (env.MINIO_ENDPOINT as string).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (endpoint === '') return null;
  return {
    endpoint,
    port: env.MINIO_PORT ?? 9000,
    useSsl: env.MINIO_USE_SSL ?? false,
    accessKey: env.MINIO_ACCESS_KEY as string,
    secretKey: env.MINIO_SECRET_KEY as string,
    bucket: env.MINIO_BUCKET?.trim() || 'medtech-v2',
    region: env.MINIO_REGION?.trim() || 'us-east-1',
    presignExpiresSeconds: env.MINIO_PRESIGN_EXPIRES_SECONDS ?? 300,
  };
}

// ---- AWS SigV4（S3 兼容，MinIO 通用）----

function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function rfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeS3KeyPath(key: string): string {
  return key
    .split('/')
    .map((seg) => rfc3986(seg))
    .join('/');
}

function amzDate(now: Date): { amz: string; date: string } {
  const iso = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return { amz: iso, date: iso.slice(0, 8) };
}

function signingKey(secret: string, date: string, region: string, service: string): Buffer {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), service), 'aws4_request');
}

function baseUrl(cfg: MinioConfig): string {
  const scheme = cfg.useSsl ? 'https' : 'http';
  const host = cfg.endpoint.includes(':') || cfg.port === (cfg.useSsl ? 443 : 80) ? cfg.endpoint : `${cfg.endpoint}:${cfg.port}`;
  return `${scheme}://${host}`;
}

function objectUrl(cfg: MinioConfig, key: string): string {
  return `${baseUrl(cfg)}/${rfc3986(cfg.bucket)}/${encodeS3KeyPath(key)}`;
}

/** 生成 S3 SigV4 预签名 URL（method=PUT/GET；expires 秒）。 */
export function presignS3Url(cfg: MinioConfig, method: 'GET' | 'PUT', key: string, expiresSeconds: number, now: Date = new Date()): string {
  const url = new URL(objectUrl(cfg, key));
  const { amz, date } = amzDate(now);
  const scope = `${date}/${cfg.region}/s3/aws4_request`;
  const query: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${cfg.accessKey}/${scope}`],
    ['X-Amz-Date', amz],
    ['X-Amz-Expires', String(expiresSeconds)],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  const canonicalQuery = query
    .map(([k, v]) => [rfc3986(k), rfc3986(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const canonicalHeaders = `host:${url.host}\n`;
  const canonicalRequest = [method, url.pathname, canonicalQuery, canonicalHeaders, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amz, scope, sha256Hex(canonicalRequest)].join('\n');
  const signature = createHmac('sha256', signingKey(cfg.secretKey, date, cfg.region, 's3')).update(stringToSign, 'utf8').digest('hex');
  return `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/** 生成 S3 SigV4 请求头（put/get/delete 对象用）。 */
export function signS3Headers(
  cfg: MinioConfig,
  method: 'PUT' | 'GET' | 'DELETE',
  key: string,
  payloadHash: string,
  extraHeaders: Record<string, string> = {},
  now: Date = new Date(),
): Record<string, string> {
  const url = new URL(objectUrl(cfg, key));
  const { amz, date } = amzDate(now);
  const scope = `${date}/${cfg.region}/s3/aws4_request`;
  const headers: Record<string, string> = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amz,
    ...extraHeaders,
  };
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v.trim();
  const signedNames = Object.keys(lower).sort();
  const canonicalHeaders = signedNames.map((k) => `${k}:${lower[k]}\n`).join('');
  const signedHeaders = signedNames.join(';');
  const canonicalRequest = [method, url.pathname, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amz, scope, sha256Hex(canonicalRequest)].join('\n');
  const signature = createHmac('sha256', signingKey(cfg.secretKey, date, cfg.region, 's3')).update(stringToSign, 'utf8').digest('hex');
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === 'host') continue;
    out[k] = v;
  }
  out.Authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return out;
}

export class MinioHttpStorageAdapter implements ObjectStorageAdapter {
  readonly configured: boolean;
  readonly bucket?: string;
  private readonly cfg: MinioConfig | null;
  private readonly now: () => Date;

  constructor(cfg: MinioConfig | null, now: () => Date = () => new Date()) {
    this.cfg = cfg;
    this.configured = cfg !== null;
    this.bucket = cfg?.bucket;
    this.now = now;
  }

  private require(): MinioConfig {
    if (!this.cfg) throw new StorageNotConfiguredError();
    return this.cfg;
  }

  async presignPut(objectKey: string, expiresSeconds: number): Promise<string> {
    return presignS3Url(this.require(), 'PUT', objectKey, expiresSeconds, this.now());
  }

  async presignGet(objectKey: string, expiresSeconds: number): Promise<string> {
    return presignS3Url(this.require(), 'GET', objectKey, expiresSeconds, this.now());
  }

  async putObject(objectKey: string, body: Uint8Array, contentType: string): Promise<void> {
    const cfg = this.require();
    const payloadHash = sha256Hex(body);
    const headers = signS3Headers(cfg, 'PUT', objectKey, payloadHash, { 'content-type': contentType, 'content-length': String(body.byteLength) }, this.now());
    const res = await fetch(objectUrl(cfg, objectKey), { method: 'PUT', headers, body: body as unknown as RequestInit['body'] });
    if (!res.ok) throw new Error(`STORAGE_PUT_FAILED:${res.status}`);
  }

  async getObject(objectKey: string): Promise<StorageObjectStream> {
    const cfg = this.require();
    const headers = signS3Headers(cfg, 'GET', objectKey, 'UNSIGNED-PAYLOAD', {}, this.now());
    const res = await fetch(objectUrl(cfg, objectKey), { method: 'GET', headers });
    if (!res.ok || !res.body) throw new Error(`STORAGE_GET_FAILED:${res.status}`);
    const len = res.headers.get('content-length');
    return {
      body: res.body,
      contentType: res.headers.get('content-type') ?? undefined,
      contentLength: len ? Number(len) : undefined,
    };
  }

  async deleteObject(objectKey: string): Promise<void> {
    const cfg = this.require();
    const headers = signS3Headers(cfg, 'DELETE', objectKey, 'UNSIGNED-PAYLOAD', {}, this.now());
    const res = await fetch(objectUrl(cfg, objectKey), { method: 'DELETE', headers });
    if (!res.ok && res.status !== 404) throw new Error(`STORAGE_DELETE_FAILED:${res.status}`);
  }
}

/** 进程内对象存储（仅测试/本地演练用；不持久化，不用于生产）。 */
export interface MemoryStorageAdapter extends ObjectStorageAdapter {
  readonly objects: Map<string, { body: Uint8Array; contentType: string }>;
}

export function createMemoryStorageAdapter(opts: { bucket?: string; presignBase?: string } = {}): MemoryStorageAdapter {
  const objects = new Map<string, { body: Uint8Array; contentType: string }>();
  const base = (opts.presignBase ?? 'http://storage.local').replace(/\/+$/, '');
  const bucket = opts.bucket ?? 'medtech-v2-memory';
  return {
    configured: true,
    bucket,
    objects,
    async presignPut(objectKey, expiresSeconds) {
      return `${base}/${bucket}/${encodeS3KeyPath(objectKey)}?X-Amz-Expires=${expiresSeconds}&X-Amz-Method=PUT`;
    },
    async presignGet(objectKey, expiresSeconds) {
      return `${base}/${bucket}/${encodeS3KeyPath(objectKey)}?X-Amz-Expires=${expiresSeconds}&X-Amz-Method=GET`;
    },
    async putObject(objectKey, body, contentType) {
      objects.set(objectKey, { body: new Uint8Array(body), contentType });
    },
    async getObject(objectKey) {
      const obj = objects.get(objectKey);
      if (!obj) throw new Error('STORAGE_GET_FAILED:404');
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(obj.body);
          controller.close();
        },
      });
      return { body: stream, contentType: obj.contentType, contentLength: obj.body.byteLength };
    },
    async deleteObject(objectKey) {
      objects.delete(objectKey);
    },
  };
}

export interface MinioAdapter extends ObjectStorageAdapter {
  readonly configured: boolean;
  presignPut(objectKey: string, expiresSeconds: number): Promise<string>;
  presignGet(objectKey: string, expiresSeconds: number): Promise<string>;
}

let current: MinioAdapter = new MinioHttpStorageAdapter(null);

/** 当前进程使用的存储适配器（默认未配置：所有对象操作明确报错/503）。 */
export function getStorageAdapter(): MinioAdapter {
  return current;
}

/** 按 AppEnv 的 MINIO_* 配置重新装配全局适配器；返回是否已配置。 */
export function configureStorageFromEnv(env: MinioEnvInput): MinioAdapter {
  current = new MinioHttpStorageAdapter(resolveMinioConfig(env));
  return current;
}

/** 测试/嵌入场景替换全局适配器（传 null 恢复未配置）。 */
export function setStorageAdapter(adapter: MinioAdapter | null): void {
  current = adapter ?? new MinioHttpStorageAdapter(null);
}

/** 兼容旧导出：动态读取当前适配器（configured 为 getter，presign 委托当前实现）。 */
export const minioAdapter: MinioAdapter = {
  get configured() {
    return current.configured;
  },
  get bucket() {
    return current.bucket;
  },
  presignPut(objectKey, expiresSeconds) {
    return current.presignPut(objectKey, expiresSeconds);
  },
  presignGet(objectKey, expiresSeconds) {
    return current.presignGet(objectKey, expiresSeconds);
  },
  putObject(objectKey, body, contentType) {
    return current.putObject(objectKey, body, contentType);
  },
  getObject(objectKey) {
    return current.getObject(objectKey);
  },
  deleteObject(objectKey) {
    return current.deleteObject(objectKey);
  },
};
