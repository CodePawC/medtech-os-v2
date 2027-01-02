import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie, authHeaders } from './auth-fixture.js';
import { setupTerminalsFixture, type TerminalsFixture, type DeviceItem } from './terminals-fixture.js';

/**
 * P7-C terminals 集成测试（真实 PG app 角色 + buildApp + 会话）——CSV 导出 GET /api/v2/terminals/export：
 * 1) 响应契约：text/csv; charset=utf-8、attachment 下载头（terminals-YYYYMMDD-HHmm.csv）、no-store、nosniff；
 *    正文 UTF-8 BOM 开头、每行 CRLF 结尾、表头 24 列；
 * 2) 内容口径：与列表相同筛选（q/deviceType/categoryId/departmentId/status）与排序（updated_at DESC, id DESC），不分页；
 *    状态/设备类型输出中文文案，金额/日期/批次号/备注按行映射；
 * 3) 公式注入：= + - @ 前缀字段经 shared/csv sanitizeCell 前置单引号，双引号转义，换行折叠；
 * 4) 权限：匿名 401；admin/auditor/engineer/viewer（读权限）200；坏查询参数 400；导出不产生审计/outbox 写入。
 */

let f: TerminalsFixture;

beforeAll(async () => {
  f = await setupTerminalsFixture();
});

afterAll(async () => {
  await f.h.close();
});

const EXPORT_URL = '/api/v2/terminals/export';

async function exportCsv(token: string | null, query = '') {
  const headers = token ? sessionCookie(token) : {};
  return f.h.app.inject({ method: 'GET', url: `${EXPORT_URL}${query}`, headers });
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

const HEADER_LINE = `\uFEFF"资产编码","设备名称","设备分类","设备类型","使用科室","供应商","责任人","状态","主机名","IP 地址","MAC 地址","操作系统","规格","规格型号","序列号","生产厂家","存放位置","采购金额","采购日期","保修截止日期","入库批次号","备注","版本","更新时间"\r\n`;

describe('terminals 集成：CSV 导出（响应头 / BOM+CRLF / 筛选口径 / 公式注入 / 权限）', () => {
  it('响应契约：text/csv; charset=utf-8 + attachment 文件名 + no-store + nosniff；正文 UTF-8 BOM 开头、CRLF 结尾、表头 24 列', async () => {
    const res = await exportCsv(f.viewer);
    expect(res.statusCode, res.body.slice(0, 200)).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    const cd = String(res.headers['content-disposition'] ?? '');
    expect(cd).toContain('attachment');
    expect(cd).toMatch(/terminals-\d{8}-\d{4}\.csv/);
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
      '设备类型',
      '使用科室',
      '供应商',
      '责任人',
      '状态',
      '主机名',
      'IP 地址',
      'MAC 地址',
      '操作系统',
      '规格',
      '规格型号',
      '序列号',
      '生产厂家',
      '存放位置',
      '采购金额',
      '采购日期',
      '保修截止日期',
      '入库批次号',
      '备注',
      '版本',
      '更新时间',
    ]);
    expect(rows[0]).toHaveLength(24);
  });

  it('内容与筛选口径：全量按 updated_at DESC, id DESC；q/deviceType/categoryId/departmentId/status 与列表一致；状态/类型中文、金额/日期/批次号映射；不分页', async () => {
    const tag = `CSV${Date.now().toString(36).toUpperCase()}`;
    const codeA = f.assetCode('TRM-CSVA');
    const codeB = f.assetCode('TRM-CSVB');
    const codeC = f.assetCode('TRM-CSVC');
    const eqA: DeviceItem = await f.createDeviceOk(f.engineer, f.createBody({
      assetCode: codeA,
      name: `CSV 工作站 ${tag}`,
      categoryId: 'term_desktop',
      deviceType: 'desktop',
      departmentId: f.depId,
      supplierId: f.supId,
      responsibleStaffId: f.staffId,
      hostname: 'CSV-HOST-A',
      ipAddress: '10.1.2.3',
      macAddress: 'aa:bb:cc:dd:ee:ff',
      osName: 'Windows 11',
      spec: 'i7/16G',
      model: 'CSV-M-1',
      serialNo: 'SN-CSV-A',
      manufacturer: 'CSV 厂家甲',
      status: 'in_stock',
      location: '门诊楼 B1',
      purchaseAmount: '1234.50',
      purchasedAt: '2025-06-01',
      warrantyUntil: '2027-06-01',
      remark: 'CSV 备注 A',
    }));
    const eqB: DeviceItem = await f.createDeviceOk(f.engineer, f.createBody({
      assetCode: codeB,
      name: `CSV 手持机 ${tag}`,
      categoryId: 'term_pda',
      deviceType: 'pda',
      departmentId: f.dep2Id,
      supplierId: null,
      responsibleStaffId: null,
      hostname: '',
      ipAddress: '',
      macAddress: '',
      osName: '',
      spec: '',
      model: 'CSV-PDA-2',
      serialNo: 'SN-CSV-B',
      manufacturer: 'CSV 厂家乙',
      status: 'in_use',
      location: '病区',
      purchaseAmount: null,
      purchasedAt: null,
      warrantyUntil: null,
      remark: '',
    }));
    const eqC: DeviceItem = await f.createDeviceOk(f.engineer, f.createBody({
      assetCode: codeC,
      name: `CSV 打印机 ${tag}`,
      categoryId: 'term_printer',
      deviceType: 'printer',
      departmentId: f.depId,
      status: 'under_repair',
      purchaseAmount: '99.00',
      remark: `CSV 备注 C ${tag}`,
    }));

    // 全量（新创建的 3 台按 updated_at DESC 在最前；id 相同时间兜底）
    const all = parseCsv((await exportCsv(f.viewer, `?q=${tag}`)).body);
    const allCodes = all.slice(1).map((r) => r[0]);
    // 最新创建的在最前（三台按创建顺序 updated_at 递增，倒序为 C/B/A）
    expect(allCodes).toEqual([codeC, codeB, codeA]);
    expect(all[0]).toHaveLength(24);
    for (const r of all.slice(1)) expect(r).toHaveLength(24);

    const rowOf = (rows: string[][], code: string): string[] => rows.find((r) => r[0] === code) as string[];
    expect(rowOf(all, codeA)).toEqual([
      codeA,
      `CSV 工作站 ${tag}`,
      '台式电脑',
      '台式电脑',
      '终端测试科室',
      '终端测试供应商',
      '终端责任人',
      '在库',
      'csv-host-a',
      '10.1.2.3',
      'AA:BB:CC:DD:EE:FF',
      'Windows 11',
      'i7/16G',
      'CSV-M-1',
      'SN-CSV-A',
      'CSV 厂家甲',
      '门诊楼 B1',
      '1234.50',
      '2025-06-01',
      '2027-06-01',
      '',
      'CSV 备注 A',
      '1',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/),
    ]);
    expect(rowOf(all, codeB)).toEqual([
      codeB,
      `CSV 手持机 ${tag}`,
      'PDA/手持终端',
      'PDA 终端',
      '终端测试目标科室',
      '',
      '',
      '在用',
      '',
      '',
      '',
      '',
      '',
      'CSV-PDA-2',
      'SN-CSV-B',
      'CSV 厂家乙',
      '病区',
      '',
      '',
      '',
      '',
      '',
      '1',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/),
    ]);
    expect(rowOf(all, codeC)[7]).toBe('维修中');
    expect(rowOf(all, codeC)[3]).toBe('打印机/外设');

    // q 搜索（编码精确）
    const byQ = parseCsv((await exportCsv(f.viewer, `?q=${encodeURIComponent(codeB)}`)).body);
    expect(byQ.slice(1).map((r) => r[0])).toEqual([codeB]);

    // deviceType
    const byType = parseCsv((await exportCsv(f.viewer, `?q=${tag}&deviceType=pda`)).body);
    expect(byType.slice(1).map((r) => r[0])).toEqual([codeB]);

    // categoryId
    const byCat = parseCsv((await exportCsv(f.viewer, `?q=${tag}&categoryId=term_printer`)).body);
    expect(byCat.slice(1).map((r) => r[0])).toEqual([codeC]);

    // departmentId
    const byDep = parseCsv((await exportCsv(f.viewer, `?q=${tag}&departmentId=${f.depId}`)).body);
    const byDepCodes = byDep.slice(1).map((r) => r[0]);
    expect(byDepCodes).toEqual(expect.arrayContaining([codeA, codeC]));
    expect(byDepCodes).not.toContain(codeB);

    // status
    const byStatus = parseCsv((await exportCsv(f.viewer, `?q=${tag}&status=under_repair`)).body);
    expect(byStatus.slice(1).map((r) => r[0])).toEqual([codeC]);

    // 多筛选组合（与列表 API 同口径）
    const combo = parseCsv((await exportCsv(f.viewer, `?q=${tag}&deviceType=desktop&categoryId=term_desktop&departmentId=${f.depId}&status=in_stock`)).body);
    expect(combo.slice(1).map((r) => r[0])).toEqual([codeA]);
    // 与列表 API 条数一致
    const list = await f.h.app.inject({ method: 'GET', url: `/api/v2/terminals?q=${tag}&status=under_repair`, headers: sessionCookie(f.viewer) });
    expect(list.statusCode, list.body).toBe(200);
    expect((list.json() as { meta: { total: number } }).meta.total).toBe(1);

    // 无结果：仅表头 + BOM
    const none = await exportCsv(f.viewer, `?q=${encodeURIComponent(`NO-SUCH-${tag}`)}`);
    expect(none.statusCode).toBe(200);
    expect(none.body).toBe(HEADER_LINE);

    // 不分页：page/pageSize 不参与导出查询（未知查询参数 strict → 400）
    expect((await exportCsv(f.viewer, '?page=2')).statusCode).toBe(400);
    expect((await exportCsv(f.viewer, '?pageSize=1')).statusCode).toBe(400);

    // 入库批次号映射：批量入库设备导出 batchNo
    const batchRes = await f.h.app.inject({
      method: 'POST',
      url: '/api/v2/terminals/intake-batches',
      headers: authHeaders(f.engineer),
      payload: { batchNo: f.assetCode('TEB-CSV'), supplierId: f.supId, departmentId: f.depId, intakeDate: '2027-01-05', remark: 'CSV 导出批次' },
    });
    expect(batchRes.statusCode, batchRes.body).toBe(200);
    const batch = (batchRes.json() as { data: { item: { id: string; batchNo: string } } }).data.item;
    const codeBatch = f.assetCode('TRM-CSVBATCH');
    const intakeRes = await f.h.app.inject({
      method: 'POST',
      url: `/api/v2/terminals/intake-batches/${batch.id}/intake`,
      headers: authHeaders(f.engineer),
      payload: { expectedVersion: 1, rows: [{ assetCode: codeBatch, name: 'CSV 批量入库终端', categoryId: 'term_desktop', purchaseAmount: '88.00' }] },
    });
    expect(intakeRes.statusCode, intakeRes.body).toBe(200);
    const withBatch = parseCsv((await exportCsv(f.viewer, `?q=${encodeURIComponent(codeBatch)}`)).body);
    const batchRow = rowOf(withBatch, codeBatch);
    expect(batchRow[20]).toBe(batch.batchNo);
    expect(batchRow[17]).toBe('88.00');
    expect(batchRow[21]).toBe('');
    expect(batchRow[7]).toBe('在库');
    expect([eqA.id, eqB.id, eqC.id].every((id) => id.startsWith('TRM-'))).toBe(true);
  });

  it('公式注入与转义：= + - @ 前缀经 sanitizeCell 前置单引号；双引号转义为 ""；换行折叠为空格', async () => {
    const tag = `INJ${Date.now().toString(36).toUpperCase()}`;
    const formulaName = '=1+1';
    const formulaRemark = '@SUM(A1:A2)';
    const code = f.assetCode('TRM-CSVINJ');
    await f.createDeviceOk(f.engineer, f.createBody({
      assetCode: code,
      name: formulaName,
      categoryId: 'term_desktop',
      model: '+cmd|" /C calc"',
      serialNo: '-2+3',
      manufacturer: '厂家"引号"',
      location: '位置 制表',
      remark: `${formulaRemark}\n第二行 ${tag}`,
      purchaseAmount: null,
    }));
    const res = await exportCsv(f.viewer, `?q=${encodeURIComponent(code)}`);
    expect(res.statusCode).toBe(200);
    const rows = parseCsv(res.body);
    const row = rows.find((r) => r[0] === code) as string[];
    expect(row).toBeDefined();
    expect(row[1]).toBe(`'${formulaName}`);
    expect(row[21]).toBe(`'${formulaRemark} 第二行 ${tag}`);
    expect(row[13]).toBe(`'+cmd|" /C calc"`);
    expect(row[14]).toBe(`'-2+3`);
    expect(row[15]).toBe('厂家"引号"');
    expect(row[16]).toBe('位置 制表');
    // 原始 CSV 正文中公式单元格带前置单引号
    expect(res.body).toContain('"\'=1+1"');
    expect(res.body).toContain(`"'@SUM(A1:A2) 第二行 ${tag}"`);
    // 双引号字段转义为 ""
    expect(res.body).toContain('"厂家""引号"""');
  });

  it('权限：匿名 401；admin/auditor/engineer/viewer 均 200（读权限）；坏查询参数 400；导出不写审计/outbox', async () => {
    const anon = await exportCsv(null);
    expect(anon.statusCode).toBe(401);
    for (const token of [f.admin, f.auditor, f.engineer, f.viewer]) {
      const res = await exportCsv(token);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    }
    expect((await exportCsv(f.viewer, '?status=bad_status')).statusCode).toBe(400);
    expect((await exportCsv(f.viewer, '?categoryId=BAD!')).statusCode).toBe(400);
    expect((await exportCsv(f.viewer, '?departmentId=bad')).statusCode).toBe(400);
    expect((await exportCsv(f.viewer, '?deviceType=server')).statusCode).toBe(400);
    expect((await exportCsv(f.viewer, '?extra=1')).statusCode).toBe(400);
    // 导出不产生写入（审计/outbox 计数不因导出变化）
    const before = await f.h.pool.query(`SELECT (SELECT count(*)::int FROM audit_logs) AS a, (SELECT count(*)::int FROM outbox_events) AS o`);
    await exportCsv(f.viewer);
    const after = await f.h.pool.query(`SELECT (SELECT count(*)::int FROM audit_logs) AS a, (SELECT count(*)::int FROM outbox_events) AS o`);
    expect(after.rows[0]).toEqual(before.rows[0]);
  });
});
