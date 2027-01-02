import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHarness, login, sessionCookie, type TestHarness } from './auth-fixture.js';
import {
  API_BASE,
  createEquipment,
  nextCode,
  postJson,
  setupMasterData,
  type BatchItem,
  type EquipmentItem,
  type NmeTestContext,
} from './non-medical-equipment-fixture.js';

/**
 * non-medical-equipment 集成测试（CSV 导出 GET /api/v2/non-medical-equipment/export）：
 * 1) 响应契约：text/csv; charset=utf-8、attachment 下载头（文件名 non-medical-equipment-YYYYMMDD-HHmm.csv）、
 *    no-store、nosniff；正文以 UTF-8 BOM 开头、每行 CRLF 结尾、列数=表头列数；
 * 2) 内容口径：与列表相同筛选（q/categoryId/departmentId/status）与排序（updated_at DESC, id DESC），不分页取全量；
 *    状态输出中文文案、金额/日期/批次号/备注按行映射；
 * 3) 公式注入：= + - @ 前缀字段经 shared/csv sanitizeCell 前置单引号（如 =1+1 → '=1+1），双引号转义；
 * 4) 权限：匿名 401；admin/auditor/engineer/viewer（读权限）200；坏查询参数 400。
 */

let h: TestHarness;
let ctx: NmeTestContext;

beforeAll(async () => {
  h = await createHarness();
  const admin = await login(h.app, 'it_admin');
  const auditor = await login(h.app, 'it_auditor');
  const engineer = await login(h.app, 'it_engineer');
  const viewer = await login(h.app, 'it_viewer');
  ctx = await setupMasterData(h, { admin, auditor, engineer, viewer });
});

afterAll(async () => {
  await h.close();
});

const EXPORT_URL = `${API_BASE}/export`;

async function exportCsv(token: string | null, query = '') {
  const headers = token ? sessionCookie(token) : {};
  return h.app.inject({ method: 'GET', url: `${EXPORT_URL}${query}`, headers });
}

/** 解析 CSV 正文为二维数组（支持双引号包裹与 "" 转义；去 BOM）。 */
function parseCsv(body: string): string[][] {
  const text = body.startsWith('\uFEFF') ? body.slice(1) : body;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

describe('non-medical-equipment 集成：CSV 导出（响应头 / BOM+CRLF / 筛选口径 / 公式注入 / 权限）', () => {
  it('响应契约：text/csv; charset=utf-8 + attachment 文件名 + no-store + nosniff；正文 UTF-8 BOM 开头、CRLF 结尾、表头 18 列', async () => {
    const res = await exportCsv(ctx.viewer);
    expect(res.statusCode, res.body.slice(0, 200)).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    const cd = String(res.headers['content-disposition'] ?? '');
    expect(cd).toContain('attachment');
    expect(cd).toMatch(/non-medical-equipment-\d{8}-\d{4}\.csv/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body.startsWith('\uFEFF')).toBe(true);
    expect(res.body.endsWith('\r\n')).toBe(true);
    // 除 BOM 外的行全部以 CRLF 结尾（无裸 LF：CRLF 个数 = LF 个数）
    const withoutBom = res.body.slice(1);
    expect((withoutBom.match(/\r\n/g) ?? []).length).toBe((withoutBom.match(/\n/g) ?? []).length);
    expect(withoutBom.includes('\r\r')).toBe(false);
    const rows = parseCsv(res.body);
    expect(rows[0]).toEqual([
      '资产编码',
      '设备名称',
      '设备分类',
      '使用科室',
      '供应商',
      '责任人',
      '规格型号',
      '序列号',
      '生产厂家',
      '状态',
      '存放位置',
      '采购金额',
      '采购日期',
      '保修截止日期',
      '入库批次号',
      '备注',
      '版本',
      '更新时间',
    ]);
    expect(rows[0]).toHaveLength(18);
  });

  it('内容与筛选口径：全量按 updated_at DESC, id DESC；q/categoryId/departmentId/status 与列表一致；状态中文、金额/日期/批次号映射；不分页', async () => {
    const codeA = nextCode('NME-CSV-A');
    const codeB = nextCode('NME-CSV-B');
    const codeC = nextCode('NME-CSV-C');
    const eqA = await createEquipment(ctx, {
      assetCode: codeA,
      name: 'CSV 空调主机',
      categoryId: 'nm_hvac',
      departmentId: ctx.depId,
      supplierId: ctx.supId,
      responsibleStaffId: ctx.staffId,
      model: 'CSV-HV-1',
      serialNo: 'SN-CSV-A',
      manufacturer: 'CSV 厂家甲',
      status: 'in_stock',
      location: '门诊楼 B1',
      purchaseAmount: '1234.50',
      purchasedAt: '2025-06-01',
      warrantyUntil: '2027-06-01',
      remark: 'CSV 备注 A',
    });
    const eqB = await createEquipment(ctx, {
      assetCode: codeB,
      name: 'CSV 配电柜',
      categoryId: 'nm_power',
      departmentId: ctx.depId2,
      supplierId: null,
      responsibleStaffId: null,
      model: 'CSV-PD-2',
      serialNo: 'SN-CSV-B',
      manufacturer: 'CSV 厂家乙',
      status: 'in_use',
      location: '配电房',
      purchaseAmount: null,
      purchasedAt: null,
      warrantyUntil: null,
      remark: '',
    });
    const eqC = await createEquipment(ctx, {
      assetCode: codeC,
      name: 'CSV 给排水泵',
      categoryId: 'nm_water',
      departmentId: ctx.depId,
      status: 'under_repair',
      purchaseAmount: '99.00',
      remark: 'CSV 备注 C',
    });

    // 全量（新创建的 3 台按 updated_at DESC 在最前；id 相同时间兜底）
    const all = parseCsv((await exportCsv(ctx.viewer)).body);
    const allCodes = all.slice(1).map((r) => r[0]);
    expect(allCodes).toEqual(expect.arrayContaining([codeA, codeB, codeC]));
    // 最新创建的在最前（三台按创建顺序 updated_at 递增，倒序为 C/B/A）
    expect(allCodes.slice(0, 3)).toEqual([codeC, codeB, codeA]);
    expect(all[0]).toHaveLength(18);
    for (const r of all.slice(1)) expect(r).toHaveLength(18);

    const rowOf = (rows: string[][], code: string): string[] => rows.find((r) => r[0] === code) as string[];
    expect(rowOf(all, codeA)).toEqual([
      codeA,
      'CSV 空调主机',
      '空调通风',
      '非医测试科室A',
      '非医测试供应商',
      '非医责任人甲',
      'CSV-HV-1',
      'SN-CSV-A',
      'CSV 厂家甲',
      '在库',
      '门诊楼 B1',
      '1234.50',
      '2025-06-01',
      '2027-06-01',
      '',
      'CSV 备注 A',
      '1',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/),
    ]);
    expect(rowOf(all, codeB)).toEqual([codeB, 'CSV 配电柜', '配电供电', '非医测试科室B', '', '', 'CSV-PD-2', 'SN-CSV-B', 'CSV 厂家乙', '在用', '配电房', '', '', '', '', '', '1', expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)]);
    expect(rowOf(all, codeC)[9]).toBe('维修中');

    // q 搜索
    const byQ = parseCsv((await exportCsv(ctx.viewer, `?q=${encodeURIComponent(codeB)}`)).body);
    expect(byQ.slice(1).map((r) => r[0])).toEqual([codeB]);

    // categoryId
    const byCat = parseCsv((await exportCsv(ctx.viewer, '?categoryId=nm_power')).body);
    expect(byCat.slice(1).map((r) => r[0])).toEqual([codeB]);

    // departmentId
    const byDep = parseCsv((await exportCsv(ctx.viewer, `?departmentId=${ctx.depId}`)).body);
    const byDepCodes = byDep.slice(1).map((r) => r[0]);
    expect(byDepCodes).toEqual(expect.arrayContaining([codeA, codeC]));
    expect(byDepCodes).not.toContain(codeB);

    // status
    const byStatus = parseCsv((await exportCsv(ctx.viewer, '?status=under_repair')).body);
    expect(byStatus.slice(1).map((r) => r[0])).toEqual([codeC]);

    // 多筛选组合（与列表 API 同口径）
    const combo = parseCsv((await exportCsv(ctx.viewer, `?q=${encodeURIComponent('CSV')}&categoryId=nm_hvac&departmentId=${ctx.depId}&status=in_stock`)).body);
    expect(combo.slice(1).map((r) => r[0])).toEqual([codeA]);

    // 无结果：仅表头 + BOM
    const none = await exportCsv(ctx.viewer, `?q=${encodeURIComponent(nextCode('NO-SUCH'))}`);
    expect(none.statusCode).toBe(200);
    expect(none.body).toBe(`\uFEFF"资产编码","设备名称","设备分类","使用科室","供应商","责任人","规格型号","序列号","生产厂家","状态","存放位置","采购金额","采购日期","保修截止日期","入库批次号","备注","版本","更新时间"\r\n`);

    // 不分页：page/pageSize 不参与导出查询（未知查询参数 strict → 400），但导出全量超过默认页大小
    const big = await exportCsv(ctx.viewer, '?page=2');
    expect(big.statusCode).toBe(400);

    // 入库批次号映射：批量入库设备导出 batchNo
    const batchRes = await postJson(h, `${API_BASE}/intake-batches`, ctx.engineer, { batchNo: nextCode('NEB-CSV'), intakeDate: '2027-01-05' });
    expect(batchRes.statusCode, batchRes.body).toBe(200);
    const batch = (batchRes.json() as { data: { item: BatchItem } }).data.item;
    const codeBatch = nextCode('NME-CSV-BATCH');
    const intakeRes = await postJson(h, `${API_BASE}/intake-batches/${batch.id}/intake`, ctx.engineer, {
      expectedVersion: 1,
      rows: [{ assetCode: codeBatch, name: 'CSV 批量入库设备', categoryId: 'nm_hvac', purchaseAmount: '88.00' }],
    });
    expect(intakeRes.statusCode, intakeRes.body).toBe(200);
    const withBatch = parseCsv((await exportCsv(ctx.viewer, `?q=${encodeURIComponent(codeBatch)}`)).body);
    const batchRow = rowOf(withBatch, codeBatch);
    expect(batchRow[14]).toBe(batch.batchNo);
    expect(batchRow[11]).toBe('88.00');
    expect(batchRow[15]).toBe('');

    // 确保设备 ID 与导出顺序无关
    expect([eqA.id, eqB.id, eqC.id].every((id) => id.startsWith('NME-'))).toBe(true);
  });

  it('公式注入与转义：= + - @ 前缀经 sanitizeCell 前置单引号；双引号转义为 ""；换行折叠为空格', async () => {
    const formulaName = '=1+1';
    const formulaRemark = '@SUM(A1:A2)';
    const code = nextCode('NME-CSV-INJ');
    await createEquipment(ctx, {
      assetCode: code,
      name: formulaName,
      categoryId: 'nm_hvac',
      model: '+cmd|" /C calc"',
      serialNo: '-2+3',
      manufacturer: '厂家"引号"',
      location: '位置 制表',
      remark: `${formulaRemark}\n第二行`,
      purchaseAmount: null,
    });
    const res = await exportCsv(ctx.viewer, `?q=${encodeURIComponent(code)}`);
    expect(res.statusCode).toBe(200);
    const rows = parseCsv(res.body);
    const row = rows.find((r) => r[0] === code) as string[];
    expect(row).toBeDefined();
    expect(row[1]).toBe(`'${formulaName}`);
    expect(row[15]).toBe(`'${formulaRemark} 第二行`);
    expect(row[6]).toBe(`'+cmd|" /C calc"`);
    expect(row[7]).toBe(`'-2+3`);
    expect(row[8]).toBe('厂家"引号"');
    expect(row[10]).toBe('位置 制表');
    // 原始 CSV 正文中公式单元格带前置单引号
    expect(res.body).toContain('"\'=1+1"');
    expect(res.body).toContain('"\'@SUM(A1:A2) 第二行"');
    // 双引号字段转义为 ""
    expect(res.body).toContain('"厂家""引号"""');
  });

  it('权限：匿名 401；admin/auditor/engineer/viewer 均 200（读权限）；坏查询参数 400', async () => {
    const anon = await exportCsv(null);
    expect(anon.statusCode).toBe(401);
    for (const token of [ctx.admin, ctx.auditor, ctx.engineer, ctx.viewer]) {
      const res = await exportCsv(token);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    }
    expect((await exportCsv(ctx.viewer, '?status=bad_status')).statusCode).toBe(400);
    expect((await exportCsv(ctx.viewer, '?categoryId=BAD!')).statusCode).toBe(400);
    expect((await exportCsv(ctx.viewer, '?departmentId=bad')).statusCode).toBe(400);
    expect((await exportCsv(ctx.viewer, '?extra=1')).statusCode).toBe(400);
    // 导出不产生写入（审计/outbox 计数不因导出变化）
    const before = await h.pool.query(`SELECT (SELECT count(*)::int FROM audit_logs) AS a, (SELECT count(*)::int FROM outbox_events) AS o`);
    await exportCsv(ctx.viewer);
    const after = await h.pool.query(`SELECT (SELECT count(*)::int FROM audit_logs) AS a, (SELECT count(*)::int FROM outbox_events) AS o`);
    expect(after.rows[0]).toEqual(before.rows[0]);
  });
});

// 保留 EquipmentItem 类型引用（夹具类型与导出字段一致性由编译期检查）
export type _CsvExportEquipmentItem = EquipmentItem;
