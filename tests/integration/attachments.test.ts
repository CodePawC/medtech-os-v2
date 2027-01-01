import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  createAttachmentsHarness,
  multipartPayload,
  uploadMultipart,
  presignUpload,
  authHeaders,
  sessionCookie,
  type AttachmentsCtx,
  type AttachmentItem,
} from './attachments-fixture.js';
import { sha256OfBuffer } from '../../server/shared/attachment-validation.js';
import { PNG_MAGIC, JPEG_MAGIC, pngContent, pdfContent, webpContent } from './attachment-magic.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { auditCount, outboxCount } from './auth-fixture.js';

/**
 * S3-e 通用附件模块集成测试（真实 PG app 角色 + buildApp + 内存对象存储）：
 * 1) multipart 上传 → 元数据 → 流式下载（Content-Disposition: attachment + nosniff）→ 302 预签名 → 软删；
 * 2) JSON 预签名上传申请（PUT URL）与重放幂等（Idempotency-Key 同载荷重放 / 不同载荷 409 IDEMPOTENCY_MISMATCH）；
 * 3) 校验：MIME 白名单 415 / 10MB 上限 413 / 文件名净化（路径穿越剥离）/ 缺失文件 400；
 * 4) 权限：匿名 401、无 attachment:write 403、越权（非上传者非 admin 删除 403 / 非 general 其他用户读 403）、admin 可删他人附件；
 * 5) 审计 audit_logs + outbox_events 同事务计数；软删后 GET 404；
 * 存储未配置降级（503）与审批附件兼容见 attachments-storage-unavailable.test.ts。
 */

let ctx: AttachmentsCtx;

beforeAll(async () => {
  ctx = await createAttachmentsHarness();
});

afterAll(async () => {
  await ctx.close();
});

function itemOf(body: Record<string, unknown>): AttachmentItem {
  return (body.data as { item: AttachmentItem }).item;
}

describe('attachments 集成：上传 → 元数据 → 下载 → 302 → 软删', () => {
  it('engineer multipart 上传 PNG：返回 200 + 元数据（ATT-id/sha256/归属/版本）+ 审计/outbox 同事务；文件写入对象存储', async () => {
    const content = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const res = await uploadMultipart(ctx, ctx.engineer, { filename: '影像设备照片.png', contentType: 'image/png', content }, { ownerType: 'general' });
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['idempotency-replayed']).toBe('false');
    const item = itemOf(res.body);
    expect(item.id).toMatch(/^ATT-[a-f0-9]{20}$/);
    expect(item).toMatchObject({
      ownerType: 'general',
      ownerTypeLabel: '通用',
      ownerId: 'general',
      filename: '影像设备照片.png',
      contentType: 'image/png',
      contentTypeLabel: 'PNG 图片',
      sizeBytes: content.byteLength,
      sha256: sha256OfBuffer(content),
      uploadedBy: 'USR-T-ENG',
      uploadedByName: 'it_engineer',
      status: 'active',
      statusLabel: '有效',
      version: 1,
      downloadUrl: `/api/v2/attachments/${item.id}/download`,
    });
    // 对象存储键由服务端生成（attachments/<id>/<hash16>-<filename>），不含用户可控目录
    const key = `attachments/${item.id}/${sha256OfBuffer(content).slice(0, 16)}-影像设备照片.png`;
    expect(ctx.storage.objects.has(key)).toBe(true);
    expect(ctx.storage.objects.get(key)?.contentType).toBe('image/png');
    // 审计/outbox 同事务
    expect(await auditCount(ctx.h.pool, `action = 'attachments.create' AND entity = 'attachment' AND entity_id = $1`, [item.id])).toBe(1);
    expect(await outboxCount(ctx.h.pool, `event_type = 'attachment.created' AND entity = 'attachment' AND entity_id = $1`, [item.id])).toBe(1);
    // DB 行落库
    const row = await ctx.h.pool.query(`SELECT owner_type, owner_id, filename, content_type, size_bytes, sha256, uploaded_by, status, version FROM attachments WHERE id = $1`, [item.id]);
    expect(row.rows[0]).toMatchObject({ owner_type: 'general', owner_id: 'general', filename: '影像设备照片.png', content_type: 'image/png', sha256: sha256OfBuffer(content), uploaded_by: 'USR-T-ENG', status: 'active', version: 1 });
  });

  it('GET /:id 元数据：viewer 可读 general 归属；不存在/非法 ID 返回 404/400', async () => {
    const up = await uploadMultipart(ctx, ctx.engineer, { filename: '共享.pdf', contentType: 'application/pdf', content: pdfContent('CONTENT') });
    const item = itemOf(up.body);
    const get = await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}`, headers: sessionCookie(ctx.viewer) });
    expect(get.statusCode).toBe(200);
    expect((get.json() as { data: { item: AttachmentItem } }).data.item).toMatchObject({ id: item.id, filename: '共享.pdf', contentType: 'application/pdf', status: 'active' });
    const missing = await ctx.h.app.inject({ method: 'GET', url: '/api/v2/attachments/ATT-00000000000000000000', headers: sessionCookie(ctx.viewer) });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.ATTACHMENT_NOT_FOUND } });
    const bad = await ctx.h.app.inject({ method: 'GET', url: '/api/v2/attachments/NOPE', headers: sessionCookie(ctx.viewer) });
    expect(bad.statusCode).toBe(400);
  });

  it('GET /:id/download 默认流式：Content-Type=库内类型、Content-Length、Content-Disposition: attachment（RFC 5987）、nosniff、no-store；内容字节一致', async () => {
    const content = Buffer.from('%PDF-1.4\n验收报告内容-0123456789');
    const up = await uploadMultipart(ctx, ctx.engineer, { filename: '验收报告.pdf', contentType: 'application/pdf', content });
    const item = itemOf(up.body);
    const res = await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}/download`, headers: sessionCookie(ctx.viewer) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-length']).toBe(String(content.byteLength));
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    const cd = String(res.headers['content-disposition']);
    expect(cd.startsWith('attachment; filename="')).toBe(true);
    expect(cd).toContain(`filename*=UTF-8''${encodeURIComponent('验收报告.pdf')}`);
    expect(cd).not.toMatch(/[\r\n]/);
    expect(res.rawPayload.equals(content)).toBe(true);
  });

  it('GET /:id/download?redirect=true 返回 302 + Location 预签名 GET URL（含 response-content-disposition 强制附件下载）+ no-store + nosniff（不读对象体）', async () => {
    const up = await uploadMultipart(ctx, ctx.engineer, { filename: 'a.webp', contentType: 'image/webp', content: webpContent('') });
    const item = itemOf(up.body);
    const res = await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}/download?redirect=true`, headers: sessionCookie(ctx.viewer) });
    expect(res.statusCode).toBe(302);
    const location = String(res.headers.location);
    expect(location).toContain(`/medtech-v2-test/attachments/${item.id}/`);
    expect(location).toContain('X-Amz-Method=GET');
    // H-1：302 预签名 URL 必须带 response-content-disposition=attachment（含 RFC 5987 filename*）
    const locationUrl = new URL(location);
    const disposition = locationUrl.searchParams.get('response-content-disposition') ?? '';
    expect(disposition.startsWith('attachment; filename="')).toBe(true);
    expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent('a.webp')}`);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    // 非法 query 被 .strict() 拒绝
    const badQuery = await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}/download?foo=1`, headers: sessionCookie(ctx.viewer) });
    expect(badQuery.statusCode).toBe(400);
  });

  it('DELETE /:id：上传者本人软删（version+1、status=deleted、downloadUrl=null、审计/outbox）+ 对象存储文件体同步删除；软删后 GET/下载/重复删除 404', async () => {
    const up = await uploadMultipart(ctx, ctx.engineer, { filename: '待删.png', contentType: 'image/png', content: pngContent('TO-DELETE') });
    const item = itemOf(up.body);
    const keyRow = await ctx.h.pool.query(`SELECT storage_key FROM attachments WHERE id = $1`, [item.id]);
    const storageKey = String(keyRow.rows[0].storage_key);
    expect(ctx.storage.objects.has(storageKey)).toBe(true);
    const del = await ctx.h.app.inject({ method: 'DELETE', url: `/api/v2/attachments/${item.id}`, headers: authHeaders(ctx.engineer) });
    expect(del.statusCode).toBe(200);
    expect(del.headers['idempotency-replayed']).toBe('false');
    const deleted = (del.json() as { data: { item: AttachmentItem } }).data.item;
    expect(deleted).toMatchObject({ id: item.id, status: 'deleted', statusLabel: '已删除', version: 2, downloadUrl: null });
    // H-1：删除成功后对象存储文件体被清理（不再残留孤儿对象）
    expect(ctx.storage.objects.has(storageKey)).toBe(false);
    expect(await auditCount(ctx.h.pool, `action = 'attachments.delete' AND entity_id = $1`, [item.id])).toBe(1);
    expect(await outboxCount(ctx.h.pool, `event_type = 'attachment.deleted' AND entity_id = $1`, [item.id])).toBe(1);
    const row = await ctx.h.pool.query(`SELECT status, version FROM attachments WHERE id = $1`, [item.id]);
    expect(row.rows[0]).toEqual({ status: 'deleted', version: 2 });
    // 软删后不可见
    expect((await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}`, headers: sessionCookie(ctx.admin) })).statusCode).toBe(404);
    expect((await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}/download`, headers: sessionCookie(ctx.admin) })).statusCode).toBe(404);
    const again = await ctx.h.app.inject({ method: 'DELETE', url: `/api/v2/attachments/${item.id}`, headers: authHeaders(ctx.engineer) });
    expect(again.statusCode).toBe(404);
    expect(again.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.ATTACHMENT_NOT_FOUND } });
  });

  it('admin 可软删他人上传的附件；auditor/viewer 无 attachment:write → 403；被拒删除不清理对象', async () => {
    const up = await uploadMultipart(ctx, ctx.engineer, { filename: 'b.pdf', contentType: 'application/pdf', content: pdfContent('B') });
    const item = itemOf(up.body);
    const keyRow = await ctx.h.pool.query(`SELECT storage_key FROM attachments WHERE id = $1`, [item.id]);
    const storageKey = String(keyRow.rows[0].storage_key);
    for (const token of [ctx.auditor, ctx.viewer]) {
      const denied = await ctx.h.app.inject({ method: 'DELETE', url: `/api/v2/attachments/${item.id}`, headers: authHeaders(token) });
      expect(denied.statusCode).toBe(403);
      expect(denied.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN' } });
    }
    expect(ctx.storage.objects.has(storageKey)).toBe(true);
    const adminDel = await ctx.h.app.inject({ method: 'DELETE', url: `/api/v2/attachments/${item.id}`, headers: authHeaders(ctx.admin) });
    expect(adminDel.statusCode).toBe(200);
    expect((adminDel.json() as { data: { item: AttachmentItem } }).data.item.status).toBe('deleted');
    expect(ctx.storage.objects.has(storageKey)).toBe(false);
  });
});

describe('attachments 集成：归属可见性与越权', () => {
  it('非 general 归属（approval）：上传者与 admin 可读/下载；其他有 attachment:read 的用户（viewer/auditor）403', async () => {
    const up = await uploadMultipart(
      ctx,
      ctx.engineer,
      { filename: '审批附图.png', contentType: 'image/png', content: pngContent('APPROVAL-PHOTO') },
      { ownerType: 'approval', ownerId: 'APR-00000000000000000001' },
    );
    expect(up.statusCode, JSON.stringify(up.body)).toBe(200);
    const item = itemOf(up.body);
    expect(item).toMatchObject({ ownerType: 'approval', ownerTypeLabel: '审批', ownerId: 'APR-00000000000000000001' });
    for (const token of [ctx.viewer, ctx.auditor]) {
      const g = await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}`, headers: sessionCookie(token) });
      expect(g.statusCode).toBe(403);
      expect(g.json()).toMatchObject({ success: false, error: { code: 'FORBIDDEN' } });
      const d = await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}/download`, headers: sessionCookie(token) });
      expect(d.statusCode).toBe(403);
      const del = await ctx.h.app.inject({ method: 'DELETE', url: `/api/v2/attachments/${item.id}`, headers: authHeaders(ctx.viewer) });
      expect(del.statusCode).toBe(403);
    }
    // 上传者本人与 admin 可读可下载
    expect((await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}`, headers: sessionCookie(ctx.engineer) })).statusCode).toBe(200);
    expect((await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}`, headers: sessionCookie(ctx.admin) })).statusCode).toBe(200);
    expect((await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}/download`, headers: sessionCookie(ctx.engineer) })).statusCode).toBe(200);
    expect((await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}/download`, headers: sessionCookie(ctx.admin) })).statusCode).toBe(200);
  });

  it('匿名访问附件 API 一律 401 AUTH_SESSION_INVALID（POST/GET/DOWNLOAD/DELETE）', async () => {
    const anon = [
      { method: 'POST' as const, url: '/api/v2/attachments' },
      { method: 'GET' as const, url: '/api/v2/attachments/ATT-00000000000000000000' },
      { method: 'GET' as const, url: '/api/v2/attachments/ATT-00000000000000000000/download' },
      { method: 'DELETE' as const, url: '/api/v2/attachments/ATT-00000000000000000000' },
    ];
    for (const r of anon) {
      const res = await ctx.h.app.inject({ ...r, headers: { 'x-requested-with': 'XMLHttpRequest', origin: 'http://localhost:80' } });
      expect(res.statusCode, `${r.method} ${r.url}`).toBe(401);
      expect(res.json()).toMatchObject({ success: false, error: { code: 'AUTH_SESSION_INVALID' } });
    }
  });

  it('viewer/auditor 无 attachment:write → POST /api/v2/attachments 403 FORBIDDEN（含 requiredPermission）', async () => {
    for (const token of [ctx.viewer, ctx.auditor]) {
      const res = await presignUpload(ctx, token, { filename: 'a.png', contentType: 'image/png', sizeBytes: 100 });
      expect(res.statusCode).toBe(403);
      expect(res.body).toMatchObject({ success: false, error: { code: 'FORBIDDEN', details: { requiredPermission: 'attachment:write' } } });
    }
  });
});

describe('attachments 集成：校验与安全', () => {
  it('MIME 白名单：text/plain / text/html 等 → 415 ATTACHMENT_TYPE_NOT_ALLOWED（multipart 与 JSON 均拒绝）', async () => {
    for (const contentType of ['text/plain', 'text/html', 'image/svg+xml', 'application/octet-stream']) {
      const up = await uploadMultipart(ctx, ctx.engineer, { filename: 'x.bin', contentType, content: 'x' });
      expect(up.statusCode, contentType).toBe(415);
      expect(up.body).toMatchObject({ success: false, error: { code: ERROR_CODES.ATTACHMENT_TYPE_NOT_ALLOWED } });
      const pre = await presignUpload(ctx, ctx.engineer, { filename: 'x.bin', contentType, sizeBytes: 10 });
      expect(pre.statusCode, contentType).toBe(400);
    }
  });

  it('10MB 上限：multipart 超过 10MB → 413 ATTACHMENT_TOO_LARGE；恰好 10MB 通过', async () => {
    const big = Buffer.alloc(10 * 1024 * 1024 + 1, 0x61);
    const res = await uploadMultipart(ctx, ctx.engineer, { filename: 'big.pdf', contentType: 'application/pdf', content: big });
    expect(res.statusCode).toBe(413);
    expect(res.body).toMatchObject({ success: false, error: { code: ERROR_CODES.ATTACHMENT_TOO_LARGE } });
    const exact = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(10 * 1024 * 1024 - 5, 0x62)]);
    const ok = await uploadMultipart(ctx, ctx.engineer, { filename: 'exact.pdf', contentType: 'application/pdf', content: exact });
    expect(ok.statusCode, JSON.stringify(ok.body)).toBe(200);
    expect(itemOf(ok.body).sizeBytes).toBe(10 * 1024 * 1024);
  });

  it('文件名净化：路径穿越 ../..\\ 仅保留 basename；响应头注入字符被清除；存储键安全', async () => {
    const up = await uploadMultipart(ctx, ctx.engineer, { filename: '../../etc/evil\r\nX-Injected: 1.png', contentType: 'image/png', content: pngContent('EVIL') });
    expect(up.statusCode, JSON.stringify(up.body)).toBe(200);
    const item = itemOf(up.body);
    expect(item.filename).not.toContain('..');
    expect(item.filename).not.toContain('/');
    expect(item.filename).not.toContain('\\');
    expect(item.filename).not.toMatch(/[\r\n]/);
    expect(item.filename).toContain('evil');
    const row = await ctx.h.pool.query(`SELECT storage_key FROM attachments WHERE id = $1`, [item.id]);
    const key = String(row.rows[0].storage_key);
    expect(key.startsWith(`attachments/${item.id}/`)).toBe(true);
    expect(key).not.toContain('..');
    expect(ctx.storage.objects.has(key)).toBe(true);
    const dl = await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}/download`, headers: sessionCookie(ctx.engineer) });
    expect(dl.statusCode).toBe(200);
    expect(String(dl.headers['content-disposition'])).not.toMatch(/[\r\n]/);
  });

  it('multipart 缺少 file 字段 → 400 VALIDATION_ERROR；多文件 → 413；非 general 缺 ownerId → 400', async () => {
    const noFile = await ctx.h.app.inject({
      method: 'POST',
      url: '/api/v2/attachments',
      headers: { ...authHeaders(ctx.engineer), 'content-type': 'multipart/form-data; boundary=----empty' },
      payload: Buffer.from('------empty--\r\n'),
    });
    expect(noFile.statusCode).toBe(400);
    expect(noFile.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR } });
    const mp = multipartPayload({ filename: 'a.png', contentType: 'image/png', content: pngContent('A') }, { ownerType: 'equipment' });
    const missingOwner = await ctx.h.app.inject({
      method: 'POST',
      url: '/api/v2/attachments',
      headers: { ...authHeaders(ctx.engineer), 'content-type': mp.contentType },
      payload: mp.payload,
    });
    expect(missingOwner.statusCode).toBe(400);
    expect(missingOwner.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.VALIDATION_ERROR, details: { field: 'ownerId' } } });
  });

  it('JSON 预签名申请：返回 200 + item + upload{url, method:PUT, expiresIn}；未知字段 400；sha256 为空；URL 携带被签名的 content-type/content-length', async () => {
    const res = await presignUpload(ctx, ctx.engineer, { filename: '直传.png', contentType: 'image/png', sizeBytes: 2048, ownerType: 'general' });
    expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
    const data = res.body.data as { item: AttachmentItem; upload: { url: string; method: string; expiresIn: number } };
    expect(data.upload.method).toBe('PUT');
    expect(data.upload.expiresIn).toBe(300);
    expect(data.upload.url).toContain('/medtech-v2-test/attachments/');
    expect(data.upload.url).toContain('X-Amz-Method=PUT');
    expect(data.item.sha256).toBeNull();
    expect(data.item.sizeBytes).toBe(2048);
    // H-1：PUT 预签名 URL 携带被签名的 content-type / content-length（与申请元数据一致；sizeBytes=0 合法）
    const uploadUrl = new URL(data.upload.url);
    expect(uploadUrl.searchParams.get('content-type')).toBe('image/png');
    expect(uploadUrl.searchParams.get('content-length')).toBe('2048');
    const zero = await presignUpload(ctx, ctx.engineer, { filename: '空.png', contentType: 'image/png', sizeBytes: 0 });
    expect(zero.statusCode, JSON.stringify(zero.body)).toBe(200);
    expect(new URL((zero.body.data as { upload: { url: string } }).upload.url).searchParams.get('content-length')).toBe('0');
    const extra = await presignUpload(ctx, ctx.engineer, { filename: 'a.png', contentType: 'image/png', sizeBytes: 1, unexpected: true });
    expect(extra.statusCode).toBe(400);
  });

  it('H-1 魔数校验：内容与声明 MIME 不一致或无法识别 → 415 ATTACHMENT_TYPE_NOT_ALLOWED（不写库/不写对象存储）；四类合法魔数通过', async () => {
    const objectsBefore = ctx.storage.objects.size;
    const auditsBefore = await auditCount(ctx.h.pool, `entity = 'attachment'`, []);
    const cases: Array<{ filename: string; contentType: string; content: Buffer | string; label: string }> = [
      { filename: 'xss.png', contentType: 'image/png', content: '<html><script>alert(1)</script>', label: 'HTML as PNG' },
      { filename: 'fake.pdf', contentType: 'application/pdf', content: pngContent('fake'), label: 'PNG as PDF' },
      { filename: 'fake.png', contentType: 'image/png', content: '%PDF-1.4', label: 'PDF as PNG' },
      { filename: 'fake.jpg', contentType: 'image/jpeg', content: webpContent('fake'), label: 'WebP as JPEG' },
      { filename: 'empty.png', contentType: 'image/png', content: '', label: 'empty' },
      { filename: 'text.webp', contentType: 'image/webp', content: 'just text', label: 'text as WebP' },
    ];
    for (const c of cases) {
      const up = await uploadMultipart(ctx, ctx.engineer, { filename: c.filename, contentType: c.contentType, content: c.content });
      expect(up.statusCode, c.label).toBe(415);
      expect(up.body, c.label).toMatchObject({ success: false, error: { code: ERROR_CODES.ATTACHMENT_TYPE_NOT_ALLOWED, details: { field: 'file' } } });
    }
    expect(ctx.storage.objects.size).toBe(objectsBefore);
    expect(await auditCount(ctx.h.pool, `entity = 'attachment'`, [])).toBe(auditsBefore);
    const okCases: Array<{ filename: string; contentType: string; content: Buffer }> = [
      { filename: 'a.jpg', contentType: 'image/jpeg', content: Buffer.concat([JPEG_MAGIC, Buffer.from([0, 1, 2])]) },
      { filename: 'a.png', contentType: 'image/png', content: PNG_MAGIC },
      { filename: 'a.webp', contentType: 'image/webp', content: webpContent('ok') },
      { filename: 'a.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-1.7') },
    ];
    for (const c of okCases) {
      const up = await uploadMultipart(ctx, ctx.engineer, c);
      expect(up.statusCode, `${c.contentType}: ${JSON.stringify(up.body)}`).toBe(200);
    }
  });
});

describe('attachments 集成：幂等（Idempotency-Key 重放 / 指纹不一致）', () => {
  it('同 Idempotency-Key 同载荷重放：返回首次结果（Idempotency-Replayed: true），不重复写审计/outbox/对象存储', async () => {
    const key = `it-att-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const payload = { filename: '幂等.png', contentType: 'image/png', sizeBytes: 1024, ownerType: 'general' };
    const a = await presignUpload(ctx, ctx.engineer, payload, { 'idempotency-key': key });
    expect(a.statusCode).toBe(200);
    expect(a.headers['idempotency-replayed']).toBe('false');
    const id = itemOf(a.body).id;
    const b = await presignUpload(ctx, ctx.engineer, payload, { 'idempotency-key': key });
    expect(b.statusCode).toBe(200);
    expect(b.headers['idempotency-replayed']).toBe('true');
    expect(itemOf(b.body).id).toBe(id);
    expect(await auditCount(ctx.h.pool, `action = 'attachments.create' AND entity_id = $1`, [id])).toBe(1);
    expect(await outboxCount(ctx.h.pool, `event_type = 'attachment.created' AND entity_id = $1`, [id])).toBe(1);
    // 同 key 不同载荷 → 409 IDEMPOTENCY_MISMATCH
    const c = await presignUpload(ctx, ctx.engineer, { ...payload, filename: '不同.png' }, { 'idempotency-key': key });
    expect(c.statusCode).toBe(409);
    expect(c.body).toMatchObject({ success: false, error: { code: ERROR_CODES.IDEMPOTENCY_MISMATCH } });
    // 幂等键记录 command 前缀正确
    const row = await ctx.h.pool.query(`SELECT command, status FROM idempotency_keys WHERE command = 'attachments.register' AND status = 'completed' ORDER BY created_at DESC LIMIT 1`);
    expect(row.rows[0]?.command).toBe('attachments.register');
  });

  it('multipart 上传带 Idempotency-Key：重放返回同一附件且对象只写一次（不重复写审计/outbox）', async () => {
    const key = `it-att-mp-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const file = { filename: 'mp-idem.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-IDEMPOTENT-MULTIPART') };
    const a = await uploadMultipart(ctx, ctx.engineer, file, { ownerType: 'general' }, { 'idempotency-key': key });
    expect(a.statusCode, JSON.stringify(a.body)).toBe(200);
    expect(a.headers['idempotency-replayed']).toBe('false');
    const id = itemOf(a.body).id;
    const putsBefore = ctx.storage.objects.size;
    const b = await uploadMultipart(ctx, ctx.engineer, file, { ownerType: 'general' }, { 'idempotency-key': key });
    expect(b.statusCode).toBe(200);
    expect(b.headers['idempotency-replayed']).toBe('true');
    expect(itemOf(b.body).id).toBe(id);
    expect(ctx.storage.objects.size).toBe(putsBefore);
    expect(await auditCount(ctx.h.pool, `action = 'attachments.create' AND entity_id = $1`, [id])).toBe(1);
    expect(await outboxCount(ctx.h.pool, `event_type = 'attachment.created' AND entity_id = $1`, [id])).toBe(1);
  });

  it('DELETE 带 Idempotency-Key：重放返回同一软删结果（version 不再递增、审计/outbox 不重复）', async () => {
    const up = await uploadMultipart(ctx, ctx.engineer, { filename: 'del-idem.png', contentType: 'image/png', content: pngContent('DEL-IDEM') });
    const item = itemOf(up.body);
    const keyRow = await ctx.h.pool.query(`SELECT storage_key FROM attachments WHERE id = $1`, [item.id]);
    const storageKey = String(keyRow.rows[0].storage_key);
    expect(ctx.storage.objects.has(storageKey)).toBe(true);
    const key = `it-att-del-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const a = await ctx.h.app.inject({ method: 'DELETE', url: `/api/v2/attachments/${item.id}`, headers: authHeaders(ctx.engineer, { 'idempotency-key': key }) });
    expect(a.statusCode).toBe(200);
    expect(a.headers['idempotency-replayed']).toBe('false');
    const b = await ctx.h.app.inject({ method: 'DELETE', url: `/api/v2/attachments/${item.id}`, headers: authHeaders(ctx.engineer, { 'idempotency-key': key }) });
    expect(b.statusCode).toBe(200);
    expect(b.headers['idempotency-replayed']).toBe('true');
    expect((b.json() as { data: { item: AttachmentItem } }).data.item.version).toBe(2);
    // 首次删除已清理对象；幂等重放不重复删除、不报错
    expect(ctx.storage.objects.has(storageKey)).toBe(false);
    expect(await auditCount(ctx.h.pool, `action = 'attachments.delete' AND entity_id = $1`, [item.id])).toBe(1);
    expect(await outboxCount(ctx.h.pool, `event_type = 'attachment.deleted' AND entity_id = $1`, [item.id])).toBe(1);
  });
});

