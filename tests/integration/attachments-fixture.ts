import { expect } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, type TestHarness } from './auth-fixture.js';
import { createMemoryStorageAdapter, type MemoryStorageAdapter } from '../../server/adapters/minio/index.js';

/**
 * attachments 集成测试共享夹具（S3-e）：真实 PG app 角色 + buildApp + 内存对象存储注入 + 四角色会话。
 * 每个测试文件独立创建 harness（beforeAll）并在 afterAll 关闭；auth-fixture 负责清理 attachments/审计/outbox/幂等键。
 */

export interface AttachmentItem {
  id: string;
  ownerType: string;
  ownerTypeLabel: string;
  ownerId: string;
  filename: string;
  contentType: string;
  contentTypeLabel: string;
  sizeBytes: number;
  sizeLabel: string;
  sha256: string | null;
  uploadedBy: string;
  uploadedByName: string;
  status: string;
  statusLabel: string;
  version: number;
  downloadUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AttachmentsCtx {
  readonly h: TestHarness;
  readonly storage: MemoryStorageAdapter;
  readonly admin: string;
  readonly auditor: string;
  readonly engineer: string;
  readonly viewer: string;
  close(): Promise<void>;
}

export const ROLE_USERNAMES = {
  admin: 'it_admin',
  auditor: 'it_auditor',
  engineer: 'it_engineer',
  viewer: 'it_viewer',
} as const;

export async function createAttachmentsHarness(): Promise<AttachmentsCtx> {
  const storage = createMemoryStorageAdapter({ bucket: 'medtech-v2-test' });
  const h = await createHarness({ storage });
  const admin = await login(h.app, ROLE_USERNAMES.admin);
  const auditor = await login(h.app, ROLE_USERNAMES.auditor);
  const engineer = await login(h.app, ROLE_USERNAMES.engineer);
  const viewer = await login(h.app, ROLE_USERNAMES.viewer);
  return {
    h,
    storage,
    admin,
    auditor,
    engineer,
    viewer,
    async close() {
      await h.close();
    },
  };
}

/** 构造 multipart/form-data 载荷（单文件 + 可选字段）。 */
export function multipartPayload(
  file: { filename: string; contentType: string; content: Buffer | string },
  fields: Record<string, string> = {},
): { payload: Buffer; contentType: string } {
  const boundary = `----medtech-test-${Math.random().toString(16).slice(2)}`;
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`, 'utf8'));
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
      'utf8',
    ),
  );
  parts.push(Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content, 'utf8'));
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  return { payload: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

/** 以指定会话上传 multipart 附件。 */
export async function uploadMultipart(
  ctx: AttachmentsCtx,
  token: string,
  file: { filename: string; contentType: string; content: Buffer | string },
  fields: Record<string, string> = {},
  extraHeaders: Record<string, string> = {},
): Promise<{ statusCode: number; body: Record<string, unknown>; headers: Record<string, unknown> }> {
  const mp = multipartPayload(file, fields);
  const res = await ctx.h.app.inject({
    method: 'POST',
    url: '/api/v2/attachments',
    headers: { ...authHeaders(token, extraHeaders), 'content-type': mp.contentType },
    payload: mp.payload,
  });
  return { statusCode: res.statusCode, body: res.json() as Record<string, unknown>, headers: res.headers as Record<string, unknown> };
}

/** 以指定会话申请预签名上传（JSON）。 */
export async function presignUpload(
  ctx: AttachmentsCtx,
  token: string,
  body: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
): Promise<{ statusCode: number; body: Record<string, unknown>; headers: Record<string, unknown> }> {
  const res = await ctx.h.app.inject({
    method: 'POST',
    url: '/api/v2/attachments',
    headers: authHeaders(token, extraHeaders),
    payload: body,
  });
  return { statusCode: res.statusCode, body: res.json() as Record<string, unknown>, headers: res.headers as Record<string, unknown> };
}

export { authHeaders, sessionCookie, expect };
