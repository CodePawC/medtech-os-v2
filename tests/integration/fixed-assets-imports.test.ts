import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { auditCount, outboxCount } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupFixedAssets,
  cleanupFixedAssets,
  uniq,
  uniqCode,
  type FixedAssetsCtx,
  type ImportBatchItem,
  type ImportRowItem,
  type FixedAssetItem,
  type HistoryItem,
} from './fixed-assets-fixture.js';

/**
 * fixed-assets API 集成测试（导入批次）：新建（draft + 行 1..n + 宽松归一）、重复批次号 409、校验 400、
 * process 五类匹配（one_to_one / many_to_one / one_to_many 前缀与名称+原值合计 / 新建卡片 + import 履历 /
 * error 行）、批次计数与状态 completed、重复 process 422、取消（draft→cancelled；completed 422）、乐观锁 409、
 * 404、幂等重放、RBAC 403。
 */
let c: FixedAssetsCtx;
let h: FixedAssetsCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: FixedAssetsCtx['call'];
let createCard: FixedAssetsCtx['createCard'];
let createImportBatch: FixedAssetsCtx['createImportBatch'];

beforeAll(async () => {
  c = await setupFixedAssets();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createCard = c.createCard;
  createImportBatch = c.createImportBatch;
});

afterAll(async () => {
  await cleanupFixedAssets(h.pool);
  await h.close();
});

interface ImportDetail {
  item: ImportBatchItem;
  rows: ImportRowItem[];
}

async function detailOf(id: string): Promise<ImportDetail> {
  const res = await call<ImportDetail>('GET', `/api/v2/fixed-assets/import-batches/${id}`, viewer);
  expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
  return res.body.data!;
}

describe('fixed-assets API：导入批次（新建 / 匹配处理 / 取消）', () => {
  it('新建 draft：行号 1..n、宽松归一、重复批次号 409、非法入参 400、审计/outbox', async () => {
    const batchNo = uniqCode('IMP');
    const created = await call<{ item: ImportBatchItem }>('POST', '/api/v2/fixed-assets/import-batches', engineer, {
      batchNo,
      sourceFilename: 'assets-2026.csv',
      remark: '首批',
      rows: [
        { cardNo: 'FA-ROW-1', assetName: '甲设备', category: '医疗设备', originalValue: '1000.50', residualRate: '5', usefulLifeYears: '8', depreciationMethod: '年限平均法', startDate: '2026-01-15', usingDepartment: '影像科', responsiblePerson: '王工' },
        { cardNo: 'FA-ROW-2', assetName: '乙设备', category: '不存在', originalValue: 'abc', residualRate: '120', usefulLifeYears: '0', depreciationMethod: '不存在', startDate: '2026-02-30' },
      ],
    });
    expect(created.statusCode, JSON.stringify(created.body)).toBe(200);
    const item = created.body.data!.item;
    expect(item.id).toMatch(/^FIM-[A-Za-z0-9_-]{6,64}$/);
    expect(item).toMatchObject({ batchNo, sourceFilename: 'assets-2026.csv', totalRows: 2, matchedCount: 0, createdCount: 0, errorCount: 0, status: 'draft', statusLabel: '草稿', remark: '首批', createdBy: 'USR-T-ENG', version: 1 });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_import_batch' AND entity_id = $1 AND action = 'fixed_asset_import.create' AND entity_version = 1`, [item.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_import_batch' AND entity_id = $1 AND event_type = 'fixed_asset_import.created'`, [item.id])).toBe(1);
    const detail = await detailOf(item.id);
    expect(detail.rows.map((r) => r.rowNo)).toEqual([1, 2]);
    // 宽松归一：中文标签 → 枚举；非法值 → null；状态 pending / matchType none
    expect(detail.rows[0]).toMatchObject({ batchId: item.id, rowNo: 1, cardNo: 'FA-ROW-1', assetName: '甲设备', category: 'medical_equipment', categoryLabel: '医疗设备', originalValue: '1000.50', residualRate: '5.00', usefulLifeYears: 8, depreciationMethod: 'straight_line', depreciationMethodLabel: '年限平均法', startDate: '2026-01-15', usingDepartment: '影像科', responsiblePerson: '王工', status: 'pending', statusLabel: '待处理', matchType: 'none', matchTypeLabel: '未匹配', matchedAssetId: null, createdAssetId: null, errorMessage: '' });
    expect(detail.rows[1]).toMatchObject({ rowNo: 2, category: null, categoryLabel: '', originalValue: null, residualRate: null, usefulLifeYears: null, depreciationMethod: null, depreciationMethodLabel: '', startDate: null, status: 'pending', matchType: 'none' });
    // 重复批次号 409
    const dup = await call('POST', '/api/v2/fixed-assets/import-batches', admin, { batchNo, rows: [{ assetName: 'x' }] });
    expect(dup.statusCode).toBe(409);
    expect(dup.body.error).toMatchObject({ code: ERROR_CODES.CONFLICT, message: '导入批次号已存在' });
    expect(dup.body.error?.details).toMatchObject({ field: 'batchNo' });
    // 非法入参 400：空 rows / 缺 batchNo / 未知字段 / 超 500 行
    expect((await call('POST', '/api/v2/fixed-assets/import-batches', engineer, { batchNo: uniqCode('IMP'), rows: [] })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/import-batches', engineer, { rows: [{ assetName: 'x' }] })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/import-batches', engineer, { batchNo: uniqCode('IMP'), rows: [{ assetName: 'x' }], extra: 1 })).statusCode).toBe(400);
    expect((await call('POST', '/api/v2/fixed-assets/import-batches', engineer, { batchNo: uniqCode('IMP'), rows: Array.from({ length: 501 }, () => ({ assetName: 'x' })) })).statusCode).toBe(400);
  });

  it('process：一对一 / 多对一 / 一对多（前缀、名称+原值合计）/ 新建卡片（import 履历 + 审计 + outbox）/ error 行；计数汇总；重复处理 422', async () => {
    const prefix = uniqCode('IMPP');
    const single = await createCard({ name: uniq('精确匹配卡'), originalValue: '500.00' });
    const exact = await createCard({ name: uniq('多对一卡'), originalValue: '800.00' });
    const prefA = await createCard({ cardNo: `${prefix}A`, name: uniq('前缀卡A'), originalValue: '100.00' });
    const prefB = await createCard({ cardNo: `${prefix}B`, name: uniq('前缀卡B'), originalValue: '200.00' });
    expect(prefA.cardNo < prefB.cardNo).toBe(true);
    const namePrefix = uniqCode('IMPNAME');
    const sharedName = uniq('同名卡');
    const name1 = await createCard({ cardNo: `${namePrefix}1`, name: sharedName, originalValue: '100.00' });
    const name2 = await createCard({ cardNo: `${namePrefix}2`, name: sharedName, originalValue: '200.00' });
    expect(name1.cardNo < name2.cardNo).toBe(true);
    const batchNo = uniqCode('IMP');
    const explicitCardNo = uniqCode('IMPX');
    const newName = uniq('导入新卡');
    const batch = await createImportBatch({
      batchNo,
      rows: [
        { cardNo: single.cardNo, assetName: '一对一' },
        { cardNo: exact.cardNo, assetName: '多对一甲' },
        { cardNo: exact.cardNo, assetName: '多对一乙' },
        { cardNo: prefix, assetName: '前缀汇总' },
        { assetName: sharedName, originalValue: '300.00' },
        { assetName: newName, category: '医疗设备', originalValue: '12000.00', residualRate: '5.00', usefulLifeYears: '10', depreciationMethod: '年限平均法', startDate: '2026-02-01', usingDepartment: '影像科', responsiblePerson: '周工' },
        { cardNo: explicitCardNo, assetName: uniq('指定编号新卡'), category: 'general_equipment', originalValue: '800.00', residualRate: '0', usefulLifeYears: 3, depreciationMethod: 'double_declining', startDate: '2026-03-01' },
        { cardNo: uniqCode('IMPE'), assetName: '', originalValue: '100.00', startDate: '2026-01-01' },
        { cardNo: uniqCode('IMPE'), assetName: uniq('无原值'), originalValue: 'abc', startDate: '2026-01-01' },
        { cardNo: uniqCode('IMPE'), assetName: uniq('无日期'), originalValue: '100.00' },
        { cardNo: uniqCode('IMPE'), assetName: uniq('坏分类'), originalValue: '100.00', category: '不存在的分类', startDate: '2026-01-01' },
        { cardNo: uniqCode('IMPE'), assetName: uniq('坏方法'), originalValue: '100.00', category: '医疗设备', depreciationMethod: '年数总和法', startDate: '2026-01-01' },
        { cardNo: uniqCode('IMPE'), assetName: uniq('坏残值'), originalValue: '100.00', category: '医疗设备', depreciationMethod: '年限平均法', residualRate: '120', startDate: '2026-01-01' },
        { cardNo: uniqCode('IMPE'), assetName: uniq('坏年限'), originalValue: '100.00', category: '医疗设备', depreciationMethod: '年限平均法', residualRate: '5', usefulLifeYears: '0', startDate: '2026-01-01' },
        { cardNo: 'A', assetName: uniq('坏编号'), originalValue: '100.00', category: '医疗设备', depreciationMethod: '年限平均法', residualRate: '5', usefulLifeYears: '5', startDate: '2026-01-01' },
      ],
    });
    expect(batch.totalRows).toBe(15);
    // 处理：draft → completed，version 2
    const proc = await call<{ item: ImportBatchItem }>('POST', `/api/v2/fixed-assets/import-batches/${batch.id}/process`, engineer, { expectedVersion: 1 });
    expect(proc.statusCode, JSON.stringify(proc.body)).toBe(200);
    expect(proc.body.data!.item).toMatchObject({ status: 'completed', statusLabel: '已完成', totalRows: 15, matchedCount: 5, createdCount: 2, errorCount: 8, version: 2 });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_import_batch' AND entity_id = $1 AND action = 'fixed_asset_import.process' AND entity_version = 2`, [batch.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_import_batch' AND entity_id = $1 AND event_type = 'fixed_asset_import.completed' AND entity_version = 2`, [batch.id])).toBe(1);
    const detail = await detailOf(batch.id);
    expect(detail.item).toMatchObject({ matchedCount: 5, createdCount: 2, errorCount: 8, status: 'completed', version: 2 });
    const byNo = (n: number): ImportRowItem => detail.rows.find((r) => r.rowNo === n)!;
    // 1: one_to_one
    expect(byNo(1)).toMatchObject({ status: 'matched', statusLabel: '已匹配', matchType: 'one_to_one', matchTypeLabel: '一对一', matchedAssetId: single.id, matchedAssetCardNo: single.cardNo, createdAssetId: null, errorMessage: '' });
    // 2/3: many_to_one（同 card_no 两行）
    expect(byNo(2)).toMatchObject({ status: 'matched', matchType: 'many_to_one', matchTypeLabel: '多对一', matchedAssetId: exact.id, matchedAssetCardNo: exact.cardNo });
    expect(byNo(3)).toMatchObject({ status: 'matched', matchType: 'many_to_one', matchedAssetId: exact.id, matchedAssetCardNo: exact.cardNo });
    // 4: one_to_many（前缀命中 ≥2 张，首张 = card_no 升序第一张）
    expect(byNo(4)).toMatchObject({ status: 'matched', matchType: 'one_to_many', matchTypeLabel: '一对多', matchedAssetId: prefA.id, matchedAssetCardNo: prefA.cardNo, createdAssetId: null });
    // 5: one_to_many（名称精确匹配 ≥2 张且原值合计 300.00）
    expect(byNo(5)).toMatchObject({ status: 'matched', matchType: 'one_to_many', matchedAssetId: name1.id, matchedAssetCardNo: name1.cardNo });
    // 6: 新建（cardNo 留空自动生成）
    const r6 = byNo(6);
    expect(r6).toMatchObject({ status: 'created', statusLabel: '已新建', matchType: 'none', matchTypeLabel: '未匹配', matchedAssetId: null, errorMessage: '', assetName: newName, category: 'medical_equipment', originalValue: '12000.00', residualRate: '5.00', usefulLifeYears: 10, depreciationMethod: 'straight_line', startDate: '2026-02-01', usingDepartment: '影像科', responsiblePerson: '周工' });
    expect(r6.createdAssetId).toMatch(/^FA-[A-Za-z0-9_-]{6,64}$/);
    expect(r6.createdAssetCardNo).toBe(r6.createdAssetId!.replace(/-/g, '').slice(0, 32));
    const newCard = await call<{ item: FixedAssetItem }>('GET', `/api/v2/fixed-assets/${r6.createdAssetId}`, viewer);
    expect(newCard.statusCode).toBe(200);
    expect(newCard.body.data!.item).toMatchObject({ id: r6.createdAssetId, cardNo: r6.createdAssetCardNo, name: newName, category: 'medical_equipment', originalValue: '12000.00', residualRate: '5.00', usefulLifeYears: 10, depreciationMethod: 'straight_line', startDate: '2026-02-01', usingDepartment: '影像科', responsiblePerson: '周工', status: 'in_use', remark: `导入批次 ${batchNo}`, createdBy: 'USR-T-ENG', version: 1, entryCount: 0 });
    const hist = await call<{ items: HistoryItem[] }>('GET', `/api/v2/fixed-assets/${r6.createdAssetId}/history`, viewer);
    expect(hist.body.data!.items).toHaveLength(1);
    expect(hist.body.data!.items[0]).toMatchObject({ assetVersion: 1, action: 'import', actionLabel: '导入', fromStatus: null, toStatus: 'in_use', operatorId: 'USR-T-ENG', comment: `导入批次 ${batchNo} 第 6 行新建卡片` });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND action = 'fixed_asset.import.commit' AND entity_version = 1`, [r6.createdAssetId])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset' AND entity_id = $1 AND event_type = 'fixed_asset.imported'`, [r6.createdAssetId])).toBe(1);
    // 7: 新建（显式 cardNo + 双倍余额递减法 + 残值率 0）
    const r7 = byNo(7);
    expect(r7).toMatchObject({ status: 'created', matchType: 'none', cardNo: explicitCardNo, createdAssetCardNo: explicitCardNo, depreciationMethod: 'double_declining', residualRate: '0.00', usefulLifeYears: 3 });
    expect(r7.createdAssetId).not.toBeNull();
    // 8–15: error 行及错误信息
    const errorCases: [number, string][] = [
      [8, '缺少资产名称'],
      [9, '原值缺失或格式不正确'],
      [10, '启用日期缺失或格式不正确'],
      [11, '资产分类缺失或无效'],
      [12, '折旧方法缺失或无效'],
      [13, '残值率缺失或超出 0–100'],
      [14, '使用年限缺失或超出 1–100'],
      [15, '卡片编号格式不正确（2–64 位字母/数字/下划线/连字符）'],
    ];
    for (const [rowNo, msg] of errorCases) {
      expect(byNo(rowNo), `row ${rowNo}`).toMatchObject({ status: 'error', statusLabel: '错误', matchType: 'none', matchedAssetId: null, createdAssetId: null, errorMessage: msg });
    }
    // 已完成批次不可重复处理、不可取消
    const again = await call('POST', `/api/v2/fixed-assets/import-batches/${batch.id}/process`, engineer, {});
    expect(again.statusCode).toBe(422);
    expect(again.body.error?.message).toBe('仅草稿或处理中的导入批次可执行匹配处理');
    const cancelDone = await call('POST', `/api/v2/fixed-assets/import-batches/${batch.id}/cancel`, engineer, {});
    expect(cancelDone.statusCode).toBe(422);
    expect(cancelDone.body.error?.message).toBe('仅草稿或处理中的导入批次可取消');
  });

  it('取消 / 乐观锁 / 404 / 幂等重放 / RBAC / 列表筛选', async () => {
    // 取消草稿：draft → cancelled，version 2
    const d = await createImportBatch({ batchNo: uniqCode('IMP'), rows: [{ assetName: 'x' }] });
    const cancelled = await call<{ item: ImportBatchItem }>('POST', `/api/v2/fixed-assets/import-batches/${d.id}/cancel`, engineer, { expectedVersion: 1 });
    expect(cancelled.statusCode, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.data!.item).toMatchObject({ status: 'cancelled', statusLabel: '已取消', version: 2 });
    expect(await auditCount(h.pool, `entity = 'finance_fixed_asset_import_batch' AND entity_id = $1 AND action = 'fixed_asset_import.cancel' AND entity_version = 2`, [d.id])).toBe(1);
    expect(await outboxCount(h.pool, `entity = 'finance_fixed_asset_import_batch' AND entity_id = $1 AND event_type = 'fixed_asset_import.cancelled'`, [d.id])).toBe(1);
    const cancelAgain = await call('POST', `/api/v2/fixed-assets/import-batches/${d.id}/cancel`, engineer, {});
    expect(cancelAgain.statusCode).toBe(422);
    // 乐观锁：process expectedVersion 不匹配 409
    const lock = await createImportBatch({ batchNo: uniqCode('IMP'), rows: [{ assetName: 'x' }] });
    const stale = await call('POST', `/api/v2/fixed-assets/import-batches/${lock.id}/process`, engineer, { expectedVersion: 9 });
    expect(stale.statusCode).toBe(409);
    expect(stale.body.error?.code).toBe(ERROR_CODES.VERSION_CONFLICT);
    // 不存在 404
    const nf = await call('GET', '/api/v2/fixed-assets/import-batches/FIM-00000000000000000000', viewer);
    expect(nf.statusCode).toBe(404);
    expect(nf.body.error).toMatchObject({ code: ERROR_CODES.FIXED_ASSET_IMPORT_BATCH_NOT_FOUND, message: '固定资产导入批次不存在' });
    expect((await call('POST', '/api/v2/fixed-assets/import-batches/FIM-00000000000000000000/process', engineer, {})).statusCode).toBe(404);
    expect((await call('POST', '/api/v2/fixed-assets/import-batches/FIM-00000000000000000000/cancel', engineer, {})).statusCode).toBe(404);
    // 幂等重放：新建同 key 同 payload → 同一批次；同 key 不同 payload 409
    const idem = `fa-imp-${uniqCode('K')}`;
    const body = { batchNo: uniqCode('IMPI'), rows: [{ assetName: '幂等行' }] };
    const first = await call<{ item: ImportBatchItem }>('POST', '/api/v2/fixed-assets/import-batches', engineer, body, { 'idempotency-key': idem });
    expect(first.statusCode, JSON.stringify(first.body)).toBe(200);
    expect(first.headers['idempotency-replayed']).toBe('false');
    const replay = await call<{ item: ImportBatchItem }>('POST', '/api/v2/fixed-assets/import-batches', engineer, body, { 'idempotency-key': idem });
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.body.data!.item.id).toBe(first.body.data!.item.id);
    const mismatch = await call('POST', '/api/v2/fixed-assets/import-batches', engineer, { ...body, batchNo: uniqCode('IMPI2') }, { 'idempotency-key': idem });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error?.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
    // 列表筛选 + 非法枚举 400
    const list = await call<{ items: ImportBatchItem[] }>('GET', `/api/v2/fixed-assets/import-batches?q=${encodeURIComponent(body.batchNo)}&status=draft&page=1&pageSize=10`, viewer);
    expect(list.statusCode).toBe(200);
    expect(list.body.data!.items.map((i) => i.id)).toEqual([first.body.data!.item.id]);
    expect((list.body as unknown as { meta: { page: number; pageSize: number; total: number } }).meta).toEqual({ page: 1, pageSize: 10, total: 1 });
    expect((await call('GET', '/api/v2/fixed-assets/import-batches?status=bogus', admin)).statusCode).toBe(400);
    // RBAC：viewer/auditor 写入 403；可读
    expect((await call('POST', '/api/v2/fixed-assets/import-batches', viewer, { batchNo: uniqCode('IMPR'), rows: [{ assetName: 'x' }] })).statusCode).toBe(403);
    expect((await call('POST', '/api/v2/fixed-assets/import-batches', auditor, { batchNo: uniqCode('IMPR'), rows: [{ assetName: 'x' }] })).statusCode).toBe(403);
    expect((await call('POST', `/api/v2/fixed-assets/import-batches/${lock.id}/process`, viewer, {})).statusCode).toBe(403);
    expect((await call('POST', `/api/v2/fixed-assets/import-batches/${lock.id}/cancel`, auditor, {})).statusCode).toBe(403);
    expect((await call('GET', '/api/v2/fixed-assets/import-batches', viewer)).statusCode).toBe(200);
    expect((await call('GET', `/api/v2/fixed-assets/import-batches/${lock.id}`, auditor)).statusCode).toBe(200);
  });
});
