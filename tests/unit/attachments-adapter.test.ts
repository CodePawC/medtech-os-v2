/**
 * 对象存储适配器单元测试（S3-e）：MinIO 配置解析/未配置降级、SigV4 预签名与请求签名、内存适配器、
 * 全局适配器切换（configureStorageFromEnv / setStorageAdapter / minioAdapter 动态委托）。不访问网络。
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  MinioHttpStorageAdapter,
  STORAGE_NOT_CONFIGURED,
  StorageNotConfiguredError,
  configureStorageFromEnv,
  createMemoryStorageAdapter,
  getStorageAdapter,
  minioAdapter,
  presignS3Url,
  resolveMinioConfig,
  setStorageAdapter,
  signS3Headers,
  type MinioConfig,
} from '../../server/adapters/minio/index.js';
import { adapterStatus } from '../../server/adapters/index.js';

const cfg: MinioConfig = {
  endpoint: 'minio.local',
  port: 9000,
  useSsl: false,
  accessKey: 'test-access',
  secretKey: 'test-secret',
  bucket: 'medtech-v2',
  region: 'us-east-1',
  presignExpiresSeconds: 300,
};

afterEach(() => {
  setStorageAdapter(null);
  vi.unstubAllGlobals();
});

describe('MinIO 配置解析与未配置降级', () => {
  it('resolveMinioConfig：任一关键项缺失/占位 change-me 视为未配置（null）', () => {
    expect(resolveMinioConfig({})).toBeNull();
    expect(resolveMinioConfig({ MINIO_ENDPOINT: 'localhost', MINIO_ACCESS_KEY: 'k' })).toBeNull();
    expect(resolveMinioConfig({ MINIO_ENDPOINT: 'localhost', MINIO_ACCESS_KEY: 'k', MINIO_SECRET_KEY: 'change-me' })).toBeNull();
    expect(resolveMinioConfig({ MINIO_ENDPOINT: 'change-me', MINIO_ACCESS_KEY: 'k', MINIO_SECRET_KEY: 's' })).toBeNull();
    expect(resolveMinioConfig({ MINIO_ENDPOINT: '  ', MINIO_ACCESS_KEY: 'k', MINIO_SECRET_KEY: 's' })).toBeNull();
    expect(resolveMinioConfig({ MINIO_ENDPOINT: 'localhost', MINIO_ACCESS_KEY: 'placeholder', MINIO_SECRET_KEY: 's' })).toBeNull();
  });

  it('resolveMinioConfig：配置齐全时解析默认值并剥离协议/尾斜杠', () => {
    const c = resolveMinioConfig({ MINIO_ENDPOINT: 'http://minio.local:9000/', MINIO_ACCESS_KEY: 'k', MINIO_SECRET_KEY: 's' });
    expect(c).toMatchObject({
      endpoint: 'minio.local:9000',
      port: 9000,
      useSsl: false,
      accessKey: 'k',
      secretKey: 's',
      bucket: 'medtech-v2',
      region: 'us-east-1',
      presignExpiresSeconds: 300,
    });
  });

  it('未配置适配器：configured=false；presign/put/get/delete 抛 MINIO_NOT_CONFIGURED（不访问网络）', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const a = new MinioHttpStorageAdapter(null);
    expect(a.configured).toBe(false);
    expect(a.bucket).toBeUndefined();
    for (const op of [
      () => a.presignPut('k', 60, { contentType: 'image/png', contentLength: 3 }),
      () => a.presignGet('k', 60),
      () => a.putObject('k', new Uint8Array([1]), 'image/png'),
      () => a.getObject('k'),
      () => a.deleteObject('k'),
    ]) {
      await expect(op()).rejects.toBeInstanceOf(StorageNotConfiguredError);
      await expect(op()).rejects.toMatchObject({ code: STORAGE_NOT_CONFIGURED, message: STORAGE_NOT_CONFIGURED });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('全局适配器：默认未配置；configureStorageFromEnv 按 env 装配；setStorageAdapter(null) 恢复未配置；adapterStatus 反映 configured', () => {
    expect(getStorageAdapter().configured).toBe(false);
    expect(minioAdapter.configured).toBe(false);
    expect(adapterStatus().find((x) => x.name === 'minio')?.configured).toBe(false);

    configureStorageFromEnv({ MINIO_ENDPOINT: 'localhost', MINIO_ACCESS_KEY: 'change-me', MINIO_SECRET_KEY: 'change-me' });
    expect(getStorageAdapter().configured).toBe(false);

    configureStorageFromEnv({ MINIO_ENDPOINT: 'localhost', MINIO_ACCESS_KEY: 'k', MINIO_SECRET_KEY: 's', MINIO_BUCKET: 'b1', MINIO_PORT: 9001 });
    expect(getStorageAdapter().configured).toBe(true);
    expect(minioAdapter.configured).toBe(true);
    expect(minioAdapter.bucket).toBe('b1');
    expect(adapterStatus().find((x) => x.name === 'minio')?.configured).toBe(true);

    setStorageAdapter(null);
    expect(getStorageAdapter().configured).toBe(false);
    expect(minioAdapter.configured).toBe(false);
  });
});

describe('SigV4 预签名与请求签名（不访问网络）', () => {
  const now = new Date('2026-12-30T00:00:00.000Z');

  it('presignS3Url：PUT 将 content-type/content-length 纳入 SignedHeaders 与签名；GET 带 response-content-disposition 并只签 host；路径按段编码，host 含端口', () => {
    const put = presignS3Url(cfg, 'PUT', 'attachments/ATT-abc/报告 1.png', 300, now, { contentType: 'image/png', contentLength: 2048 });
    const url = new URL(put);
    expect(url.origin).toBe('http://minio.local:9000');
    expect(url.pathname).toBe('/medtech-v2/attachments/ATT-abc/%E6%8A%A5%E5%91%8A%201.png');
    expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(url.searchParams.get('X-Amz-Credential')).toBe('test-access/20261230/us-east-1/s3/aws4_request');
    expect(url.searchParams.get('X-Amz-Date')).toBe('20261230T000000Z');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/);
    expect(url.searchParams.get('response-content-disposition')).toBeNull();
    // content-type/content-length 被签入：任一变化签名必变
    const putOtherType = presignS3Url(cfg, 'PUT', 'attachments/ATT-abc/报告 1.png', 300, now, { contentType: 'application/pdf', contentLength: 2048 });
    const putOtherLen = presignS3Url(cfg, 'PUT', 'attachments/ATT-abc/报告 1.png', 300, now, { contentType: 'image/png', contentLength: 2049 });
    expect(new URL(putOtherType).searchParams.get('X-Amz-Signature')).not.toBe(url.searchParams.get('X-Amz-Signature'));
    expect(new URL(putOtherLen).searchParams.get('X-Amz-Signature')).not.toBe(url.searchParams.get('X-Amz-Signature'));
    // 缺少 contentType/contentLength → 拒绝生成（不签无约束 PUT）
    expect(() => presignS3Url(cfg, 'PUT', 'a/b.png', 60, now)).toThrow('PRESIGN_PUT_REQUIRES_CONTENT_TYPE_AND_LENGTH');
    expect(() => presignS3Url(cfg, 'PUT', 'a/b.png', 60, now, { contentType: 'image/png' })).toThrow('PRESIGN_PUT_REQUIRES_CONTENT_TYPE_AND_LENGTH');
    expect(() => presignS3Url(cfg, 'PUT', 'a/b.png', 60, now, { contentType: 'image/png', contentLength: 1.5 })).toThrow('PRESIGN_PUT_REQUIRES_CONTENT_TYPE_AND_LENGTH');

    const get = presignS3Url(cfg, 'GET', 'attachments/ATT-abc/a.png', 60, now);
    const getUrl = new URL(get);
    expect(get).toContain('X-Amz-Expires=60');
    expect(getUrl.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(getUrl.searchParams.get('response-content-disposition')).toBe('attachment');
    expect(getUrl.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/);
    expect(get).not.toBe(put);
    // GET 带 RFC 5987 filename*：response-content-disposition 参与签名（改值签名必变）
    const disposition = `attachment; filename="report.pdf"; filename*=UTF-8''${encodeURIComponent('验收 报告.pdf')}`;
    const getNamed = presignS3Url(cfg, 'GET', 'attachments/ATT-abc/a.png', 60, now, { contentDisposition: disposition });
    expect(new URL(getNamed).searchParams.get('response-content-disposition')).toBe(disposition);
    expect(new URL(getNamed).searchParams.get('X-Amz-Signature')).not.toBe(getUrl.searchParams.get('X-Amz-Signature'));
    expect(new URL(presignS3Url(cfg, 'GET', 'attachments/ATT-abc/a.png', 60, now, { contentDisposition: 'attachment; filename="x.pdf"' })).searchParams.get('X-Amz-Signature')).not.toBe(
      new URL(getNamed).searchParams.get('X-Amz-Signature'),
    );
  });

  it('presignS3Url：SSL 与 443 端口省略端口；不同密钥/区域签名不同', () => {
    const ssl = presignS3Url({ ...cfg, useSsl: true, port: 443 }, 'GET', 'a/b.png', 60, now);
    expect(new URL(ssl).origin).toBe('https://minio.local');
    const a = presignS3Url(cfg, 'GET', 'a/b.png', 60, now);
    const b = presignS3Url({ ...cfg, secretKey: 'other-secret' }, 'GET', 'a/b.png', 60, now);
    const c = presignS3Url({ ...cfg, region: 'eu-west-1' }, 'GET', 'a/b.png', 60, now);
    expect(new URL(a).searchParams.get('X-Amz-Signature')).not.toBe(new URL(b).searchParams.get('X-Amz-Signature'));
    expect(new URL(a).searchParams.get('X-Amz-Signature')).not.toBe(new URL(c).searchParams.get('X-Amz-Signature'));
  });

  it('MinioHttpStorageAdapter.presignPut/presignGet 透传签名参数（PUT 带 content-type/content-length；GET 带 response-content-disposition）', async () => {
    const a = new MinioHttpStorageAdapter(cfg, () => now);
    const putUrl = new URL(await a.presignPut('attachments/ATT-abc/a.png', 120, { contentType: 'image/png', contentLength: 321 }));
    expect(putUrl.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    expect(putUrl.searchParams.get('X-Amz-Expires')).toBe('120');
    // 与直接调用 presignS3Url 的结果一致（适配器只透传 now 与参数）
    expect(putUrl.searchParams.get('X-Amz-Signature')).toBe(
      new URL(presignS3Url(cfg, 'PUT', 'attachments/ATT-abc/a.png', 120, now, { contentType: 'image/png', contentLength: 321 })).searchParams.get('X-Amz-Signature'),
    );
    const getUrl = new URL(await a.presignGet('attachments/ATT-abc/a.png', 120, { contentDisposition: 'attachment; filename="a.png"' }));
    expect(getUrl.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(getUrl.searchParams.get('response-content-disposition')).toBe('attachment; filename="a.png"');
    const getDefault = new URL(await a.presignGet('attachments/ATT-abc/a.png', 120));
    expect(getDefault.searchParams.get('response-content-disposition')).toBe('attachment');
  });

  it('signS3Headers：返回 x-amz-date/content-sha256/Authorization 且不包含 host 头', () => {
    const h = signS3Headers(cfg, 'PUT', 'attachments/ATT-abc/a.png', 'a'.repeat(64), { 'content-type': 'image/png' }, now);
    expect(h['x-amz-date']).toBe('20261230T000000Z');
    expect(h['x-amz-content-sha256']).toBe('a'.repeat(64));
    expect(h['content-type']).toBe('image/png');
    expect(h.host).toBeUndefined();
    expect(h.Authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=test-access\/20261230\/us-east-1\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/);
  });
});

describe('MinioHttpStorageAdapter（fetch 模拟）与内存适配器', () => {
  it('putObject 发送签名 PUT；非 2xx 抛 STORAGE_PUT_FAILED:<status>', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const a = new MinioHttpStorageAdapter(cfg, () => new Date('2026-12-30T00:00:00.000Z'));
    await a.putObject('attachments/ATT-abc/a.png', new Uint8Array([1, 2, 3]), 'image/png');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://minio.local:9000/medtech-v2/attachments/ATT-abc/a.png');
    expect(init.method).toBe('PUT');
    expect((init.headers as Record<string, string>).Authorization).toContain('AWS4-HMAC-SHA256');

    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })));
    await expect(a.putObject('k', new Uint8Array([1]), 'image/png')).rejects.toThrow('STORAGE_PUT_FAILED:403');
  });

  it('getObject 返回流与长度；404 抛 STORAGE_GET_FAILED:404；deleteObject 容忍 404', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'image/png', 'content-length': '4' } })));
    const a = new MinioHttpStorageAdapter(cfg);
    const obj = await a.getObject('attachments/ATT-abc/a.png');
    expect(obj.contentLength).toBe(4);
    expect(obj.contentType).toBe('image/png');
    expect(obj.body).toBeInstanceOf(ReadableStream);

    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
    await expect(a.getObject('missing')).rejects.toThrow('STORAGE_GET_FAILED:404');
    await expect(a.deleteObject('missing')).resolves.toBeUndefined();

    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 500 })));
    await expect(a.deleteObject('x')).rejects.toThrow('STORAGE_DELETE_FAILED:500');
  });

  it('内存适配器：put/get/presign/delete 闭环；缺失对象抛 STORAGE_GET_FAILED:404', async () => {
    const m = createMemoryStorageAdapter({ bucket: 'test-bucket', presignBase: 'http://storage.local/' });
    expect(m.configured).toBe(true);
    expect(m.bucket).toBe('test-bucket');
    await m.putObject('attachments/ATT-abc/a.png', new Uint8Array([9, 8, 7]), 'image/png');
    expect(m.objects.get('attachments/ATT-abc/a.png')?.contentType).toBe('image/png');
    const obj = await m.getObject('attachments/ATT-abc/a.png');
    expect(obj.contentLength).toBe(3);
    const reader = (obj.body as ReadableStream<Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    expect(Buffer.concat(chunks)).toEqual(Buffer.from([9, 8, 7]));
    // PUT 预签名把 content-length/content-type 带入 query（签名头约束在内存适配器以参数体现）；GET 带 response-content-disposition
    const memPut = await m.presignPut('k/a.png', 120, { contentType: 'image/png', contentLength: 3 });
    expect(memPut).toBe('http://storage.local/test-bucket/k/a.png?X-Amz-Expires=120&X-Amz-Method=PUT&content-length=3&content-type=image%2Fpng');
    expect(await m.presignGet('k/a.png', 120)).toBe(
      'http://storage.local/test-bucket/k/a.png?X-Amz-Expires=120&X-Amz-Method=GET&response-content-disposition=attachment',
    );
    const memGet = await m.presignGet('k/a.png', 120, { contentDisposition: 'attachment; filename="a.png"' });
    expect(new URL(memGet).searchParams.get('response-content-disposition')).toBe('attachment; filename="a.png"');
    await m.deleteObject('attachments/ATT-abc/a.png');
    await expect(m.getObject('attachments/ATT-abc/a.png')).rejects.toThrow('STORAGE_GET_FAILED:404');
  });
});
