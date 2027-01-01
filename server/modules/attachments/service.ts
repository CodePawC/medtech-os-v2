/**
 * attachments 服务（S3-e）：通用附件上传（multipart 直传 / 预签名申请）、元数据、流式下载/302 预签名、软删。
 * 写操作全部走 runCommand（事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox 同事务）；
 * 存储未配置时统一 503 STORAGE_UNAVAILABLE（不伪装成功）；构造时不访问 DB/存储（单测不传 pool 也能装配）。
 * H-1 安全修复：multipart 内容魔数校验（与声明 MIME 一致，否则 415）；PUT 预签名签 content-type/content-length；
 * GET 预签名带 response-content-disposition=attachment；删除成功后 best-effort 清理对象存储文件体。
 */
import type pg from 'pg';
import { AppError, ERROR_CODES, serviceUnavailable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  formatContentDisposition,
  isAllowedContentType,
  isSafeStorageKey,
  normalizeContentType,
  sha256OfBuffer,
  validateAttachmentContent,
  validateAttachmentInput,
  type AttachmentValidationFailure,
} from '../../shared/attachment-validation.js';
import { getStorageAdapter, StorageNotConfiguredError, type ObjectStorageAdapter, type StorageObjectStream } from '../../adapters/minio/index.js';
import * as repo from './repository.js';
import { AttachmentCommands } from './commands.js';
import { toAttachmentView } from './view-model.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
import type { AttachmentView, PresignBody } from './schema.js';

export interface AttachmentsServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
  /** 测试/装配可注入存储适配器；默认读取全局适配器（按 MINIO_* 配置）。 */
  readonly storage?: ObjectStorageAdapter;
  /** 预签名 URL 有效期（秒）；默认 300。 */
  readonly presignExpiresSeconds?: number;
}

export interface UploadInput {
  readonly buffer: Buffer;
  readonly filename: string;
  readonly contentType: string;
  readonly ownerType?: string;
  readonly ownerId?: string;
}

export interface AttachmentWriteOutcome {
  readonly item: AttachmentView;
  readonly replayed: boolean;
}

export interface PresignOutcome extends AttachmentWriteOutcome {
  readonly upload: { readonly url: string; readonly method: 'PUT'; readonly expiresIn: number };
}

export type DownloadOutcome =
  | { readonly kind: 'stream'; readonly body: StorageObjectStream['body']; readonly contentType: string; readonly contentLength: number; readonly filename: string }
  | { readonly kind: 'redirect'; readonly url: string };

export type { CommandDeps, RequestCtx };

function notFound(): AppError {
  return new AppError(ERROR_CODES.ATTACHMENT_NOT_FOUND, HTTP_STATUS.notFound, '附件不存在');
}

function forbidden(): AppError {
  return new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, '无权访问该附件');
}

function failureToError(f: AttachmentValidationFailure): AppError {
  const status =
    f.code === ERROR_CODES.ATTACHMENT_TYPE_NOT_ALLOWED
      ? HTTP_STATUS.unsupportedMediaType
      : f.code === ERROR_CODES.ATTACHMENT_TOO_LARGE
        ? HTTP_STATUS.payloadTooLarge
        : HTTP_STATUS.badRequest;
  return new AppError(f.code, status, f.message, f.field ? { field: f.field } : undefined);
}

/** 存储异常统一映射：未配置/不可用 → 503 STORAGE_UNAVAILABLE；对象缺失(404) → 404 ATTACHMENT_NOT_FOUND。 */
function storageError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof StorageNotConfiguredError || (err as { code?: string } | null)?.code === 'MINIO_NOT_CONFIGURED') {
    return serviceUnavailable(ERROR_CODES.STORAGE_UNAVAILABLE, '附件存储未配置（MinIO）');
  }
  const msg = err instanceof Error ? err.message : '';
  if (msg.endsWith(':404')) return new AppError(ERROR_CODES.ATTACHMENT_NOT_FOUND, HTTP_STATUS.notFound, '附件文件不存在');
  return serviceUnavailable(ERROR_CODES.STORAGE_UNAVAILABLE, '附件存储暂不可用');
}

/** 归属可见性：general 共享可读；非 general（approval/equipment/workorder/notice）仅上传者或 admin 可读/下载。 */
export function canAccessAttachment(principal: RequestPrincipal, row: Pick<repo.AttachmentRow, 'uploaded_by' | 'owner_type'>): boolean {
  return principal.role === 'admin' || row.uploaded_by === principal.userId || row.owner_type === 'general';
}

export class AttachmentsService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly storageAdapter?: ObjectStorageAdapter;
  private readonly presignExpires: number;
  private readonly commands: AttachmentCommands;

  constructor(opts: AttachmentsServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    this.storageAdapter = opts.storage;
    this.presignExpires = opts.presignExpiresSeconds ?? 300;
    this.commands = new AttachmentCommands(() => this.cmdDeps());
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  private requireStorage(): ObjectStorageAdapter {
    const adapter = this.storageAdapter ?? getStorageAdapter();
    if (!adapter.configured) throw serviceUnavailable(ERROR_CODES.STORAGE_UNAVAILABLE, '附件存储未配置（MinIO）');
    return adapter;
  }

  // ---------- 读 ----------

  async get(principal: RequestPrincipal, id: string): Promise<AttachmentView> {
    const row = await repo.findActiveById(this.db(), id);
    if (!row) throw notFound();
    if (!canAccessAttachment(principal, row)) throw forbidden();
    return toAttachmentView(row);
  }

  async download(principal: RequestPrincipal, id: string, opts: { redirect: boolean }): Promise<DownloadOutcome> {
    const row = await repo.findActiveById(this.db(), id);
    if (!row) throw notFound();
    if (!canAccessAttachment(principal, row)) throw forbidden();
    // 库内 content_type 亦须在白名单内（纵深防御：防历史脏数据以 text/html 等类型流式下发或签发 302）
    if (!isAllowedContentType(row.content_type)) throw notFound();
    const adapter = this.requireStorage();
    if (opts.redirect) {
      try {
        return {
          kind: 'redirect',
          url: await adapter.presignGet(row.storage_key, this.presignExpires, {
            contentDisposition: formatContentDisposition(row.filename),
          }),
        };
      } catch (err) {
        throw storageError(err);
      }
    }
    let obj: StorageObjectStream;
    try {
      obj = await adapter.getObject(row.storage_key);
    } catch (err) {
      throw storageError(err);
    }
    // 对象存储返回的 Content-Type 与库内白名单不一致时拒绝流式下发（纵深防御：不信任对象元数据）
    if (obj.contentType !== undefined && normalizeContentType(obj.contentType) !== normalizeContentType(row.content_type)) {
      throw serviceUnavailable(ERROR_CODES.STORAGE_UNAVAILABLE, '附件对象类型与登记信息不一致');
    }
    return {
      kind: 'stream',
      body: obj.body,
      contentType: row.content_type,
      contentLength: obj.contentLength ?? Number(row.size_bytes),
      filename: row.filename,
    };
  }

  // ---------- 写（全部 runCommand；实现见 commands.ts） ----------

  /** multipart 直传：校验 → 登记元数据（审计/outbox 同事务）→ 写入对象存储（失败补偿软删）；幂等重放不重复写入。 */
  async upload(principal: RequestPrincipal, input: UploadInput, ctx: RequestCtx = {}): Promise<AttachmentWriteOutcome> {
    const sha = sha256OfBuffer(input.buffer);
    const v = validateAttachmentInput({
      filename: input.filename,
      contentType: input.contentType,
      sizeBytes: input.buffer.byteLength,
      ownerType: input.ownerType,
      ownerId: input.ownerId,
      sha256: sha,
    });
    if (!v.ok) throw failureToError(v);
    // 魔数校验：文件内容必须与声明 MIME 一致（在元数据校验之后、requireStorage 之前；不符 415）
    const contentFailure = validateAttachmentContent(input.buffer, v.value.contentType);
    if (contentFailure) throw failureToError(contentFailure);
    const adapter = this.requireStorage();
    const res = await this.commands.register(
      principal,
      {
        ownerType: v.value.ownerType,
        ownerId: v.value.ownerId,
        filename: v.value.filename,
        contentType: v.value.contentType,
        sizeBytes: input.buffer.byteLength,
        sha256: sha,
      },
      ctx,
    );
    if (!res.replayed) {
      try {
        await adapter.putObject(res.storageKey, input.buffer, v.value.contentType);
      } catch (err) {
        try {
          await this.commands.remove(principal, res.id, {});
        } catch {
          // 补偿失败不掩盖存储错误
        }
        throw storageError(err);
      }
    }
    return { item: await this.get(principal, res.id), replayed: res.replayed };
  }

  /** 预签名上传申请：登记元数据（sha256 可空）并返回 PUT 预签名 URL（文件体由客户端直传）。 */
  async presignUpload(principal: RequestPrincipal, body: PresignBody, ctx: RequestCtx = {}): Promise<PresignOutcome> {
    const v = validateAttachmentInput({
      filename: body.filename,
      contentType: body.contentType,
      sizeBytes: body.sizeBytes,
      ownerType: body.ownerType,
      ownerId: body.ownerId,
      sha256: null,
    });
    if (!v.ok) throw failureToError(v);
    const adapter = this.requireStorage();
    const res = await this.commands.register(
      principal,
      {
        ownerType: v.value.ownerType,
        ownerId: v.value.ownerId,
        filename: v.value.filename,
        contentType: v.value.contentType,
        sizeBytes: v.value.sizeBytes,
        sha256: null,
      },
      ctx,
    );
    let url: string;
    try {
      url = await adapter.presignPut(res.storageKey, this.presignExpires, {
        contentType: v.value.contentType,
        contentLength: v.value.sizeBytes,
      });
    } catch (err) {
      throw storageError(err);
    }
    return { item: await this.get(principal, res.id), replayed: res.replayed, upload: { url, method: 'PUT', expiresIn: this.presignExpires } };
  }

  /**
   * 删除附件：先走命令软删（事务 + 审计/outbox），成功后清理对象存储中的文件体。
   * - 幂等重放（replayed）不重复删除对象；
   * - 存储未配置/对象删除失败为 best-effort：不阻断软删结果（DB 已标记 deleted，对象不可再经 API 访问），
   *   但对象清理失败不静默忽略——记录告警日志便于运维补删。
   */
  async remove(principal: RequestPrincipal, id: string, ctx: RequestCtx = {}): Promise<AttachmentWriteOutcome> {
    const res = await this.commands.remove(principal, id, ctx);
    const row = await repo.findByIdAnyStatus(this.db(), res.id);
    if (!row) throw notFound();
    // 幂等重放不重复删除对象；首次删除成功后 best-effort 清理对象存储文件体
    if (!res.replayed) await this.cleanupDeletedObject(row.storage_key);
    return { item: toAttachmentView(row), replayed: res.replayed };
  }

  /**
   * 对象清理（best-effort）：
   * - storage_key 为空或不是安全对象键 → 不调用存储（防路径穿越/非法键进入 DELETE 请求）；
   * - 存储未配置 → 无对象可删（软删结果保持）；
   * - 删除失败（含 404 容忍由适配器处理）→ 不阻断软删结果（DB 已标记 deleted，API 不可见；对象位于私有桶），
   *   记录结构化告警日志便于运维补删。
   */
  private async cleanupDeletedObject(storageKey: string): Promise<void> {
    if (!storageKey || !isSafeStorageKey(storageKey)) return;
    let adapter: ObjectStorageAdapter;
    try {
      adapter = this.requireStorage();
    } catch {
      // 存储未配置：无对象可删（软删结果保持）
      return;
    }
    try {
      await adapter.deleteObject(storageKey);
    } catch (err) {
      console.warn(
        JSON.stringify({ level: 'warn', msg: 'attachment object cleanup failed', storageKey, error: err instanceof Error ? err.message : String(err) }),
      );
    }
  }
}
