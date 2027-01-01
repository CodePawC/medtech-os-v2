import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import {
  createAttachmentsHarness,
  uploadMultipart,
  authHeaders,
  sessionCookie,
  type AttachmentsCtx,
  type AttachmentItem,
} from './attachments-fixture.js';
import { pngContent } from './attachment-magic.js';
import { ERROR_CODES } from '../../server/shared/errors.js';

/**
 * H-1 纵深防御集成测试（真实 PG app 角色 + buildApp + 内存对象存储）：
 * 1) 对象存储返回的 Content-Type 与登记类型不一致（对象被篡改）→ 流式下载 503 STORAGE_UNAVAILABLE，不流式下发；
 * 2) 删除时对象清理失败（存储抛错）→ 软删仍成功（best-effort），不向调用方泄露存储细节，并记录告警日志。
 * 库内 content_type 非白名单的 404 防御由 PG CHECK 约束 + service 单元测试（tests/unit/attachments.test.ts）覆盖。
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

describe('attachments 集成：H-1 纵深防御（对象类型 / 删除清理失败）', () => {
  it('对象存储 Content-Type 与登记类型不一致 → 流式下载 503 STORAGE_UNAVAILABLE；恢复后 200', async () => {
    const up = await uploadMultipart(ctx, ctx.engineer, { filename: 'a.png', contentType: 'image/png', content: pngContent('MISMATCH') });
    expect(up.statusCode, JSON.stringify(up.body)).toBe(200);
    const item = itemOf(up.body);
    const keyRow = await ctx.h.pool.query(`SELECT storage_key FROM attachments WHERE id = $1`, [item.id]);
    const storageKey = String(keyRow.rows[0].storage_key);
    const original = ctx.storage.objects.get(storageKey)!;
    ctx.storage.objects.set(storageKey, { body: original.body, contentType: 'text/html' });
    const bad = await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}/download`, headers: sessionCookie(ctx.viewer) });
    expect(bad.statusCode).toBe(503);
    expect(bad.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.STORAGE_UNAVAILABLE } });
    ctx.storage.objects.set(storageKey, original);
    const restored = await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}/download`, headers: sessionCookie(ctx.viewer) });
    expect(restored.statusCode).toBe(200);
  });

  it('删除时对象清理失败 → 软删仍成功（best-effort），不向调用方泄露存储错误；记录告警日志', async () => {
    const up = await uploadMultipart(ctx, ctx.engineer, { filename: 'cleanup-fail.png', contentType: 'image/png', content: pngContent('CLEANUP-FAIL') });
    expect(up.statusCode, JSON.stringify(up.body)).toBe(200);
    const item = itemOf(up.body);
    const keyRow = await ctx.h.pool.query(`SELECT storage_key FROM attachments WHERE id = $1`, [item.id]);
    const storageKey = String(keyRow.rows[0].storage_key);
    const originalDelete = ctx.storage.deleteObject.bind(ctx.storage);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let deleteCalls = 0;
    ctx.storage.deleteObject = async (key: string) => {
      deleteCalls += 1;
      if (key === storageKey) throw new Error('STORAGE_DELETE_FAILED:500');
      return originalDelete(key);
    };
    try {
      const del = await ctx.h.app.inject({ method: 'DELETE', url: `/api/v2/attachments/${item.id}`, headers: authHeaders(ctx.engineer) });
      expect(del.statusCode).toBe(200);
      expect((del.json() as { data: { item: AttachmentItem } }).data.item).toMatchObject({ id: item.id, status: 'deleted', version: 2 });
      expect(deleteCalls).toBe(1);
      // 软删已生效，API 不可见
      expect((await ctx.h.app.inject({ method: 'GET', url: `/api/v2/attachments/${item.id}`, headers: sessionCookie(ctx.admin) })).statusCode).toBe(404);
      // 对象清理失败写入告警日志（含 storageKey，便于运维补删）
      const warned = warnSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(warned).toContain('attachment object cleanup failed');
      expect(warned).toContain(storageKey);
    } finally {
      ctx.storage.deleteObject = originalDelete;
      warnSpy.mockRestore();
    }
  });
});
