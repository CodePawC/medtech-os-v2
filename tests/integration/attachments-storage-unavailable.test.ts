import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, authHeaders, sessionCookie, auditCount, type TestHarness } from './auth-fixture.js';
import { multipartPayload } from './attachments-fixture.js';
import { pngContent } from './attachment-magic.js';
import { configureStorageFromEnv } from '../../server/adapters/minio/index.js';
import { ERROR_CODES } from '../../server/shared/errors.js';

/**
 * S3-e 附件存储未配置降级集成测试（真实 PG app 角色 + buildApp，不注入存储适配器）：
 * MINIO_* 为占位（change-me）→ 适配器 configured=false：
 * 1) 上传（JSON 预签名 / multipart）→ 503 STORAGE_UNAVAILABLE，不写库、不写审计/outbox；
 * 2) 已登记附件的元数据仍可读，但下载（流式与 302）→ 503 STORAGE_UNAVAILABLE；
 * 3) 审批附件兼容：POST /api/v2/approvals/:id/attachments 登记正常，GET .../download 仍 503 SERVICE_UNAVAILABLE。
 */

let plain: TestHarness;
let adminToken: string;
let engineerToken: string;

beforeAll(async () => {
  // 不注入存储适配器：configureStorageFromEnv(IT_ENV) 按 MINIO_*（占位 change-me）→ 未配置
  configureStorageFromEnv({ MINIO_ENDPOINT: 'localhost', MINIO_ACCESS_KEY: 'change-me', MINIO_SECRET_KEY: 'change-me' });
  plain = await createHarness();
  adminToken = await login(plain.app, 'it_admin');
  engineerToken = await login(plain.app, 'it_engineer');
});

afterAll(async () => {
  await plain.close();
});

describe('attachments 集成：存储未配置降级（503）与审批附件兼容', () => {
  it('存储未配置：上传（JSON 预签名与 multipart）503 STORAGE_UNAVAILABLE（不写库、不写审计/outbox）', async () => {
    const before = await auditCount(plain.pool, `entity = 'attachment'`, []);
    const res = await plain.app.inject({
      method: 'POST',
      url: '/api/v2/attachments',
      headers: authHeaders(engineerToken),
      payload: { filename: 'no-storage.png', contentType: 'image/png', sizeBytes: 100, ownerType: 'general' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.STORAGE_UNAVAILABLE, message: '附件存储未配置（MinIO）' } });
    expect(await auditCount(plain.pool, `entity = 'attachment'`, [])).toBe(before);
    // multipart 上传同样 503（元数据校验 + 魔数校验通过后 requireStorage 拒绝）
    const mp = multipartPayload({ filename: 'a.png', contentType: 'image/png', content: pngContent('A') });
    const mpRes = await plain.app.inject({
      method: 'POST',
      url: '/api/v2/attachments',
      headers: { ...authHeaders(engineerToken), 'content-type': mp.contentType },
      payload: mp.payload,
    });
    expect(mpRes.statusCode).toBe(503);
    expect(mpRes.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.STORAGE_UNAVAILABLE } });
  });

  it('存储未配置：已登记附件的元数据仍可读，但下载（流式与 302）503 STORAGE_UNAVAILABLE', async () => {
    // 直接插入一条元数据（模拟历史已登记附件），下载时触发存储未配置
    const id = 'ATT-000000000000000000aa';
    await plain.pool.query(
      `INSERT INTO attachments (id, owner_type, owner_id, filename, content_type, size_bytes, storage_key, sha256, uploaded_by, status, version)
       VALUES ($1, 'general', 'general', 'legacy.png', 'image/png', 10, $2, NULL, 'USR-T-ENG', 'active', 1)`,
      [id, `attachments/${id}/legacy.png`],
    );
    const meta = await plain.app.inject({ method: 'GET', url: `/api/v2/attachments/${id}`, headers: sessionCookie(engineerToken) });
    expect(meta.statusCode).toBe(200);
    const dl = await plain.app.inject({ method: 'GET', url: `/api/v2/attachments/${id}/download`, headers: sessionCookie(engineerToken) });
    expect(dl.statusCode).toBe(503);
    expect(dl.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.STORAGE_UNAVAILABLE } });
    const redir = await plain.app.inject({ method: 'GET', url: `/api/v2/attachments/${id}/download?redirect=true`, headers: sessionCookie(engineerToken) });
    expect(redir.statusCode).toBe(503);
    expect(redir.json()).toMatchObject({ success: false, error: { code: ERROR_CODES.STORAGE_UNAVAILABLE } });
  });

  it('审批附件兼容：POST /api/v2/approvals/:id/attachments 登记 + GET .../download 在存储未配置时仍 503 SERVICE_UNAVAILABLE（不改审批既有接口/测试）', async () => {
    const created = await plain.app.inject({
      method: 'POST',
      url: '/api/v2/approvals',
      headers: authHeaders(engineerToken),
      payload: {
        title: '附件兼容探针申请',
        department: '影像科',
        urgency: 'normal',
        summary: 'DR 球管老化导致检查排队',
        details: {
          deviceName: 'DR 球管',
          deviceCategory: 'imaging',
          deviceModel: 'X-100',
          quantity: 2,
          unitPrice: '1234.56',
          budgetAmount: '5000.00',
          budgetSource: '2026 年设备更新专项',
          supplierName: '某医疗设备公司',
          supplierPhone: '13800138000',
          procurementMethod: 'competitive',
          comparisonCount: 3,
          comparisonSummary: '三家比价，价格最低者中标',
          justification: '设备老化导致检查排队，需增配以保障临床诊疗需求',
          expectedBenefit: '日均检查量提升 30%',
          expectedDeliveryAt: '2026-03-01',
          contactName: '张三',
          contactPhone: '13900139000',
        },
      },
    });
    expect(created.statusCode, created.body).toBe(200);
    const approvalId = (created.json() as { data: { approval: { id: string } } }).data.approval.id;
    const add = await plain.app.inject({
      method: 'POST',
      url: `/api/v2/approvals/${approvalId}/attachments`,
      headers: authHeaders(engineerToken),
      payload: { category: 'site_photo', fileName: 'probe.png', contentType: 'image/png', sizeBytes: 1024, objectKey: `probe/${approvalId}.png` },
    });
    expect(add.statusCode, add.body).toBe(200);
    const attId = (add.json() as { data: { attachment: { id: string } } }).data.attachment.id;
    const dl = await plain.app.inject({ method: 'GET', url: `/api/v2/approvals/${approvalId}/attachments/${attId}/download`, headers: sessionCookie(adminToken) });
    expect(dl.statusCode).toBe(503);
    expect(dl.json()).toMatchObject({ success: false, error: { code: 'SERVICE_UNAVAILABLE', message: '附件存储未配置（MinIO）' } });
  });
});
