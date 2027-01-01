/**
 * attachments 模块纯函数单元测试（S3-e）：zod 契约 / 常量标签 / view-model / 归属可见性 / 服务构造与降级。
 * 不访问 DB / 网络（pool 传 undefined 仅用于构造；不调用需要 DB 的方法）。
 */
import { describe, it, expect } from 'vitest';
import {
  attachmentIdParamSchema,
  attachmentUploadResponseSchema,
  attachmentViewSchema,
  downloadQuerySchema,
  emptyQuerySchema,
  presignBodySchema,
  multipartFieldsSchema,
  attachmentResponseSchema,
} from '../../server/modules/attachments/schema.js';
import {
  ATTACHMENT_COMMANDS,
  ATTACHMENT_ENTITY,
  ATTACHMENT_ERROR_CODES,
  ATTACHMENT_ID_PREFIX,
  ATTACHMENT_MIME_LABELS,
  ATTACHMENT_MIME_VALUES,
  ATTACHMENT_OWNER_TYPE_LABELS,
  ATTACHMENT_OWNER_TYPE_VALUES,
  ATTACHMENT_STATUSES,
  ATTACHMENT_STATUS_LABELS,
} from '../../server/modules/attachments/constants.js';
import { formatBytes, formatDateTime, ownerTypeLabel, contentTypeLabel, statusLabel, toAttachmentView } from '../../server/modules/attachments/view-model.js';
import { canAccessAttachment, AttachmentsService } from '../../server/modules/attachments/service.js';
import { createMemoryStorageAdapter } from '../../server/adapters/minio/index.js';
import { newAttachmentId } from '../../server/modules/attachments/commands.js';
import type { AttachmentRow } from '../../server/modules/attachments/repository.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import type { RequestPrincipal } from '../../server/shared/request-auth.js';

function row(overrides: Partial<AttachmentRow> = {}): AttachmentRow {
  return {
    id: 'ATT-0123456789abcdef0123',
    owner_type: 'general',
    owner_id: 'general',
    filename: '验收单.pdf',
    content_type: 'application/pdf',
    size_bytes: '2048',
    storage_key: 'attachments/ATT-0123456789abcdef0123/abcdef0123456789-验收单.pdf',
    sha256: 'a'.repeat(64),
    uploaded_by: 'USR-T-ENG',
    uploaded_by_name: '工程师',
    status: 'active',
    version: 1,
    created_at: new Date('2026-01-02T03:04:05Z'), // Asia/Shanghai 2026-01-02 11:04
    updated_at: new Date('2026-01-02T03:04:05Z'),
    ...overrides,
  };
}

function principal(userId: string, role: RequestPrincipal['role'] = 'engineer'): RequestPrincipal {
  return { userId, role, permissions: [] } as unknown as RequestPrincipal;
}

describe('attachments 常量与错误码映射', () => {
  it('归属类型 / MIME / 状态均有中文标签；命令名与实体名稳定', () => {
    for (const t of ATTACHMENT_OWNER_TYPE_VALUES) expect(ATTACHMENT_OWNER_TYPE_LABELS[t]).toBeTruthy();
    for (const m of ATTACHMENT_MIME_VALUES) expect(ATTACHMENT_MIME_LABELS[m]).toBeTruthy();
    for (const s of ATTACHMENT_STATUSES) expect(ATTACHMENT_STATUS_LABELS[s]).toBeTruthy();
    expect(ATTACHMENT_COMMANDS).toEqual({ REGISTER: 'attachments.register', DELETE: 'attachments.delete' });
    expect(ATTACHMENT_ENTITY).toBe('attachment');
    expect(ATTACHMENT_ID_PREFIX).toBe('ATT-');
    expect(ATTACHMENT_ERROR_CODES).toEqual({
      ATTACHMENT_NOT_FOUND: ERROR_CODES.ATTACHMENT_NOT_FOUND,
      ATTACHMENT_TOO_LARGE: ERROR_CODES.ATTACHMENT_TOO_LARGE,
      ATTACHMENT_TYPE_NOT_ALLOWED: ERROR_CODES.ATTACHMENT_TYPE_NOT_ALLOWED,
      STORAGE_UNAVAILABLE: ERROR_CODES.STORAGE_UNAVAILABLE,
    });
  });

  it('newAttachmentId 生成 ATT-<20 位 hex>', () => {
    const id = newAttachmentId();
    expect(id).toMatch(/^ATT-[a-f0-9]{20}$/);
    expect(newAttachmentId()).not.toBe(id);
  });
});

describe('attachments zod 契约', () => {
  it('attachmentIdParamSchema 仅接受 ATT- 前缀合法 ID（.strict()）', () => {
    expect(attachmentIdParamSchema.safeParse({ id: 'ATT-0123456789abcdef0123' }).success).toBe(true);
    for (const bad of [{ id: 'APR-123' }, { id: 'ATT-1' }, { id: 'ATT-0123456789abcdef0123', extra: 1 }, {}]) {
      expect(attachmentIdParamSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('presignBodySchema：合法载荷默认 ownerType=general；未知字段/非法 MIME/超限被拒', () => {
    const ok = presignBodySchema.safeParse({ filename: 'a.png', contentType: 'image/png', sizeBytes: 1024 });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.ownerType).toBe('general');
    const withOwner = presignBodySchema.safeParse({ filename: 'a.png', contentType: 'image/png', sizeBytes: 1024, ownerType: 'approval', ownerId: 'APR-1' });
    expect(withOwner.success).toBe(true);
    expect(presignBodySchema.safeParse({ filename: 'a.png', contentType: 'text/plain', sizeBytes: 1 }).success).toBe(false);
    expect(presignBodySchema.safeParse({ filename: 'a.png', contentType: 'image/png', sizeBytes: 10485761 }).success).toBe(false);
    expect(presignBodySchema.safeParse({ filename: 'a.png', contentType: 'image/png', sizeBytes: 1, extra: true }).success).toBe(false);
    // 非 general 缺 ownerId
    expect(presignBodySchema.safeParse({ filename: 'a.png', contentType: 'image/png', sizeBytes: 1, ownerType: 'approval' }).success).toBe(false);
    // general 非法 ownerId
    expect(presignBodySchema.safeParse({ filename: 'a.png', contentType: 'image/png', sizeBytes: 1, ownerId: '../x' }).success).toBe(false);
    // 负大小/小数
    expect(presignBodySchema.safeParse({ filename: 'a.png', contentType: 'image/png', sizeBytes: -1 }).success).toBe(false);
    expect(presignBodySchema.safeParse({ filename: 'a.png', contentType: 'image/png', sizeBytes: 1.5 }).success).toBe(false);
  });

  it('downloadQuerySchema / emptyQuerySchema / multipartFieldsSchema .strict()', () => {
    expect(downloadQuerySchema.safeParse({}).success).toBe(true);
    expect(downloadQuerySchema.safeParse({ redirect: 'true' }).success).toBe(true);
    expect(downloadQuerySchema.safeParse({ redirect: 'false' }).success).toBe(true);
    expect(downloadQuerySchema.safeParse({ redirect: '1' }).success).toBe(false);
    expect(downloadQuerySchema.safeParse({ other: 'x' }).success).toBe(false);
    expect(emptyQuerySchema.safeParse({}).success).toBe(true);
    expect(emptyQuerySchema.safeParse({ x: 1 }).success).toBe(false);
    expect(multipartFieldsSchema.safeParse({ ownerType: 'equipment', ownerId: 'EQ-1' }).success).toBe(true);
    expect(multipartFieldsSchema.safeParse({ ownerType: 'bad' }).success).toBe(false);
  });

  it('响应契约可序列化校验（view / item envelope / upload envelope）', () => {
    const view = toAttachmentView(row());
    expect(attachmentViewSchema.safeParse(view).success).toBe(true);
    expect(attachmentResponseSchema.safeParse({ success: true, data: { item: view } }).success).toBe(true);
    expect(
      attachmentUploadResponseSchema.safeParse({ success: true, data: { item: view, upload: { url: 'http://x', method: 'PUT', expiresIn: 300 } } }).success,
    ).toBe(true);
    expect(attachmentUploadResponseSchema.safeParse({ success: true, data: { item: view, upload: { url: 'http://x', method: 'POST', expiresIn: 300 } } }).success).toBe(false);
  });
});

describe('attachments view-model', () => {
  it('toAttachmentView：Asia/Shanghai 时间、大小标签、标签文案与 downloadUrl', () => {
    const v = toAttachmentView(row());
    expect(v).toMatchObject({
      id: 'ATT-0123456789abcdef0123',
      ownerType: 'general',
      ownerTypeLabel: '通用',
      ownerId: 'general',
      filename: '验收单.pdf',
      contentType: 'application/pdf',
      contentTypeLabel: 'PDF 文档',
      sizeBytes: 2048,
      sizeLabel: '2.0 KB',
      sha256: 'a'.repeat(64),
      uploadedBy: 'USR-T-ENG',
      uploadedByName: '工程师',
      status: 'active',
      statusLabel: '有效',
      version: 1,
      downloadUrl: '/api/v2/attachments/ATT-0123456789abcdef0123/download',
      createdAt: '2026-01-02 11:04',
      updatedAt: '2026-01-02 11:04',
    });
  });

  it('软删后 downloadUrl=null、状态标签=已删除；uploaded_by_name 缺失回退 uploaded_by', () => {
    const v = toAttachmentView(row({ status: 'deleted', uploaded_by_name: undefined, size_bytes: 10485760 }));
    expect(v.downloadUrl).toBeNull();
    expect(v.statusLabel).toBe('已删除');
    expect(v.uploadedByName).toBe('USR-T-ENG');
    expect(v.sizeLabel).toBe('10.0 MB');
  });

  it('formatBytes / formatDateTime / 标签回退', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1048576)).toBe('1.0 MB');
    expect(formatBytes(-1)).toBe('0 B');
    expect(formatBytes(Number.NaN)).toBe('0 B');
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime('not-a-date')).toBe('');
    expect(formatDateTime('2026-12-31T16:30:00Z')).toBe('2027-01-01 00:30');
    expect(ownerTypeLabel('unknown')).toBe('unknown');
    expect(contentTypeLabel('application/pdf')).toBe('PDF 文档');
    expect(contentTypeLabel('x/y')).toBe('x/y');
    expect(statusLabel('active')).toBe('有效');
    expect(statusLabel('weird')).toBe('weird');
  });
});

describe('canAccessAttachment 归属可见性', () => {
  it('admin、上传者本人、general 归属可读；非 general 其他用户不可读', () => {
    expect(canAccessAttachment(principal('USR-A', 'admin'), row({ owner_type: 'approval', uploaded_by: 'USR-B' }))).toBe(true);
    expect(canAccessAttachment(principal('USR-A', 'engineer'), row({ owner_type: 'approval', uploaded_by: 'USR-A' }))).toBe(true);
    expect(canAccessAttachment(principal('USR-A', 'viewer'), row({ owner_type: 'general', uploaded_by: 'USR-B' }))).toBe(true);
    expect(canAccessAttachment(principal('USR-A', 'viewer'), row({ owner_type: 'approval', uploaded_by: 'USR-B' }))).toBe(false);
    expect(canAccessAttachment(principal('USR-A', 'auditor'), row({ owner_type: 'equipment', uploaded_by: 'USR-B' }))).toBe(false);
  });
});

describe('AttachmentsService 构造与未配置存储降级（不访问 DB）', () => {
  it('不传 pool 也能构造（单测 buildApp 装配）；requireStorage 未配置时 503 STORAGE_UNAVAILABLE', async () => {
    const svc = new AttachmentsService({ pool: undefined as unknown as import('pg').Pool });
    expect(svc).toBeInstanceOf(AttachmentsService);
    // 通过 upload 触发校验→requireStorage 路径：校验失败先返回 415/400（不访问 DB）
    await expect(
      svc.upload(principal('USR-A'), { buffer: Buffer.from('x'), filename: 'a.txt', contentType: 'text/plain' }),
    ).rejects.toMatchObject({ code: ERROR_CODES.ATTACHMENT_TYPE_NOT_ALLOWED, status: 415 });
    await expect(
      svc.upload(principal('USR-A'), { buffer: Buffer.alloc(0), filename: 'a.png', contentType: 'image/png', ownerType: 'approval' }),
    ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR, status: 400 });
    // 校验通过但存储未配置 → 503 STORAGE_UNAVAILABLE（在访问 DB 之前）
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await expect(
      svc.upload(principal('USR-A'), { buffer: pngHeader, filename: 'a.png', contentType: 'image/png' }),
    ).rejects.toMatchObject({ code: ERROR_CODES.STORAGE_UNAVAILABLE, status: 503 });
    // H-1 魔数校验：声明 image/png 但内容非 PNG/与声明不一致 → 415（先于 requireStorage，同样不访问 DB）
    await expect(
      svc.upload(principal('USR-A'), { buffer: Buffer.from('not-a-png'), filename: 'a.png', contentType: 'image/png' }),
    ).rejects.toMatchObject({ code: ERROR_CODES.ATTACHMENT_TYPE_NOT_ALLOWED, status: 415 });
    await expect(
      svc.upload(principal('USR-A'), { buffer: Buffer.from('%PDF-1.4'), filename: 'a.png', contentType: 'image/png' }),
    ).rejects.toMatchObject({ code: ERROR_CODES.ATTACHMENT_TYPE_NOT_ALLOWED, status: 415 });
    await expect(
      svc.presignUpload(principal('USR-A'), { filename: 'a.png', contentType: 'image/png', sizeBytes: 10, ownerType: 'general' }),
    ).rejects.toMatchObject({ code: ERROR_CODES.STORAGE_UNAVAILABLE, status: 503 });
  });

  it('H-1 纵深防御：库内 content_type 非白名单 → download 返回 404（不流式下发/不签 302），不访问存储', async () => {
    const storage = createMemoryStorageAdapter();
    // 伪造 findActiveById 返回非白名单 content_type 的历史行（无 DB）
    const row: AttachmentRow = {
      id: 'ATT-0123456789abcdef0123',
      owner_type: 'general',
      owner_id: 'general',
      filename: 'legacy.html',
      content_type: 'text/html',
      size_bytes: 10,
      storage_key: 'attachments/ATT-0123456789abcdef0123/legacy.html',
      sha256: null,
      uploaded_by: 'USR-B',
      status: 'active',
      version: 1,
      created_at: new Date(),
      updated_at: new Date(),
    };
    const fakePool = { query: async () => ({ rows: [row] }) } as unknown as import('pg').Pool;
    const svc2 = new AttachmentsService({ pool: fakePool, storage });
    for (const redirect of [false, true]) {
      await expect(svc2.download(principal('USR-A'), row.id, { redirect })).rejects.toMatchObject({ code: ERROR_CODES.ATTACHMENT_NOT_FOUND, status: 404 });
    }
    // 白名单行但对象不存在 → 流式 503；302 可签发（预签名带 response-content-disposition）
    const okRow: AttachmentRow = { ...row, filename: 'a.png', content_type: 'image/png', storage_key: 'attachments/ATT-0123456789abcdef0123/a.png' };
    const fakePool2 = { query: async () => ({ rows: [okRow] }) } as unknown as import('pg').Pool;
    const svc3 = new AttachmentsService({ pool: fakePool2, storage });
    await expect(svc3.download(principal('USR-A'), okRow.id, { redirect: false })).rejects.toMatchObject({ code: ERROR_CODES.ATTACHMENT_NOT_FOUND, status: 404 });
    const redir = await svc3.download(principal('USR-A'), okRow.id, { redirect: true });
    expect(redir.kind).toBe('redirect');
    if (redir.kind === 'redirect') {
      expect(new URL(redir.url).searchParams.get('response-content-disposition')).toContain('filename*=UTF-8');
    }
  });
});
