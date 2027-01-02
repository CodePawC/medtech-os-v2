import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie } from './auth-fixture.js';
import {
  setupFixedAssets,
  cleanupFixedAssets,
  uniq,
  uniqCode,
  type FixedAssetsCtx,
  type FixedAssetItem,
} from './fixed-assets-fixture.js';

/**
 * fixed-assets 集成测试（CSV 导出 GET /api/v2/fixed-assets/export）：
 * 1) 响应契约：text/csv; charset=utf-8、attachment 下载头（fixed-assets-YYYYMMDD-HHmm.csv）、no-store、nosniff；
 *    正文 UTF-8 BOM 开头、每行 CRLF、表头 18 列、每行 18 列；
 * 2) 内容口径：与列表相同筛选（q/category/status/usingDepartment）与排序（updated_at DESC, id DESC），不分页取全量；
 *    金额字符串原样、日期 YYYY-MM-DD、时间 YYYY-MM-DD HH:mm（Asia/Shanghai）、分类/状态/折旧方法中文文案、关联设备编号/名称；
 * 3) 公式注入：= + - @ 前缀经 shared/csv sanitizeCell 前置单引号；双引号转义为 ""；换行折叠为空格；
 * 4) 权限：匿名 401；admin/auditor/engineer/viewer（读权限）200；坏查询参数/分页参数 400；导出无审计/outbox 写入。
 */

let c: FixedAssetsCtx;
let h: FixedAssetsCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: FixedAssetsCtx['call'];
let createCard: FixedAssetsCtx['createCard'];

beforeAll(async () => {
  c = await setupFixedAssets();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createCard = c.createCard;
});

afterAll(async () => {
  await cleanupFixedAssets(h.pool);
  await h.close();
});

const EXPORT_URL = '/api/v2/fixed-assets/export';
const HEADER_LINE = '\uFEFF"卡片编号","名称","资产分类","状态","原值","残值率","使用年限","折旧方法","累计折旧","账面净值","启用日期","使用科室","责任人","关联设备编号","关联设备名称","备注","创建时间","更新时间"\r\n';

/** CSV 导出请求：直接用 inject 取原文（finance-fixture 的 call 会强制 JSON 解析，不适用于 text/csv）。 */
async function exportCsv(token: string | null, query = '') {
  const headers = token ? sessionCookie(token) : {};
  const res = await h.app.inject({ method: 'GET', url: `${EXPORT_URL}${query}`, headers });
  return { statusCode: res.statusCode, body: res.body, headers: res.headers as Record<string, unknown> };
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

function rowOf(rows: string[][], code: string): string[] | undefined {
  return rows.find((r) => r[0] === code);
}

/** 创建关联设备（medical_equipment 由 auth-fixture 统一清理；admin 有 equipment:write）。 */
async function createEquipment(name: string): Promise<{ id: string; code: string }> {
  const code = uniqCode('EQCSV');
  const res = await call<{ item: { id: string; assetCode: string } }>('POST', '/api/v2/equipment', admin, { assetCode: code, name, categoryId: 'imaging' });
  expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
  return { id: res.body.data!.item.id, code };
}

describe('fixed-assets 集成：CSV 导出（响应头 / BOM+CRLF / 筛选口径 / 公式注入 / 权限）', () => {
  it('响应契约：text/csv; charset=utf-8 + attachment 文件名 + no-store + nosniff；UTF-8 BOM 开头、CRLF 结尾、表头 18 列', async () => {
    const res = await exportCsv(viewer);
    expect(res.statusCode, res.body.slice(0, 200)).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    const cd = String(res.headers['content-disposition'] ?? '');
    expect(cd).toContain('attachment');
    expect(cd).toMatch(/fixed-assets-\d{8}-\d{4}\.csv/);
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
      '卡片编号', '名称', '资产分类', '状态', '原值', '残值率', '使用年限', '折旧方法', '累计折旧', '账面净值',
      '启用日期', '使用科室', '责任人', '关联设备编号', '关联设备名称', '备注', '创建时间', '更新时间',
    ]);
    expect(rows[0]).toHaveLength(18);
  });

  it('内容与筛选口径：全量按 updated_at DESC, id DESC；q/category/status/usingDepartment 与列表一致；金额原样、日期/时间/标签/关联设备映射；不分页', async () => {
    const eq = await createEquipment('CSV 关联设备 CT 主机');
    const dept = uniq('CSV科室');
    const dept2 = uniq('CSV科室二');
    const cardA = await createCard({
      name: uniq('CSV 超声诊断仪'),
      category: 'medical_equipment',
      originalValue: '120000.00',
      residualRate: '5.00',
      usefulLifeYears: 10,
      depreciationMethod: 'straight_line',
      startDate: '2026-01-15',
      usingDepartment: dept,
      responsiblePerson: '王工',
      equipmentId: eq.id,
      status: 'in_use',
      remark: 'CSV 备注 A',
    });
    const cardB = await createCard({
      name: uniq('CSV 公务车辆'),
      category: 'vehicle',
      originalValue: '2000.50',
      residualRate: '0.00',
      usefulLifeYears: 4,
      depreciationMethod: 'double_declining',
      startDate: '2026-02-01',
      usingDepartment: dept2,
      responsiblePerson: '',
      status: 'idle',
      remark: '',
    });
    const cardC = await createCard({
      name: uniq('CSV 办公家具'),
      category: 'furniture',
      originalValue: '300.00',
      residualRate: '5.00',
      usefulLifeYears: 5,
      startDate: '2025-12-20',
      usingDepartment: dept,
      responsiblePerson: '李工',
      status: 'pending_scrap',
      remark: 'CSV 备注 C',
    });

    // 全量（新创建的 3 张按 updated_at DESC 在最前；id 相同时间兜底）
    const all = parseCsv((await exportCsv(viewer)).body);
    const allCodes = all.slice(1).map((r) => r[0]);
    expect(allCodes).toEqual(expect.arrayContaining([cardA.cardNo, cardB.cardNo, cardC.cardNo]));
    expect(allCodes.slice(0, 3)).toEqual([cardC.cardNo, cardB.cardNo, cardA.cardNo]);
    expect(all[0]).toHaveLength(18);
    for (const r of all.slice(1)) expect(r).toHaveLength(18);

    const rowA = rowOf(all, cardA.cardNo)!;
    expect(rowA).toEqual([
      cardA.cardNo,
      cardA.name,
      '医疗设备',
      '在用',
      '120000.00',
      '5.00',
      '10',
      '年限平均法',
      '0.00',
      '120000.00',
      '2026-01-15',
      dept,
      '王工',
      eq.id,
      'CSV 关联设备 CT 主机',
      'CSV 备注 A',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/),
      expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/),
    ]);
    const rowB = rowOf(all, cardB.cardNo)!;
    expect(rowB).toEqual([
      cardB.cardNo, cardB.name, '车辆', '闲置', '2000.50', '0.00', '4', '双倍余额递减法', '0.00', '2000.50',
      '2026-02-01', dept2, '', '', '', '', expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/), expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/),
    ]);
    expect(rowOf(all, cardC.cardNo)![2]).toBe('家具');
    expect(rowOf(all, cardC.cardNo)![3]).toBe('待报废');

    // q 搜索（卡片编号 / 名称 / 科室 / 责任人）
    const byQ = parseCsv((await exportCsv(viewer, `?q=${encodeURIComponent(cardB.cardNo)}`)).body);
    expect(byQ.slice(1).map((r) => r[0])).toEqual([cardB.cardNo]);
    const byName = parseCsv((await exportCsv(viewer, `?q=${encodeURIComponent('CSV 办公家具')}`)).body);
    expect(byName.slice(1).map((r) => r[0])).toContain(cardC.cardNo);

    // category / status / usingDepartment
    expect(parseCsv((await exportCsv(viewer, '?category=vehicle')).body).slice(1).map((r) => r[0])).toEqual([cardB.cardNo]);
    expect(parseCsv((await exportCsv(viewer, '?status=pending_scrap')).body).slice(1).map((r) => r[0])).toContain(cardC.cardNo);
    const byDept = parseCsv((await exportCsv(viewer, `?usingDepartment=${encodeURIComponent(dept)}`)).body);
    const byDeptCodes = byDept.slice(1).map((r) => r[0]);
    expect(byDeptCodes).toEqual(expect.arrayContaining([cardA.cardNo, cardC.cardNo]));
    expect(byDeptCodes).not.toContain(cardB.cardNo);

    // 多筛选组合（与列表 API 同口径）
    const combo = parseCsv((await exportCsv(viewer, `?q=${encodeURIComponent('CSV')}&category=medical_equipment&status=in_use&usingDepartment=${encodeURIComponent(dept)}`)).body);
    expect(combo.slice(1).map((r) => r[0])).toEqual([cardA.cardNo]);

    // 与列表 API 返回顺序一致（同筛选取前 50 条对比）
    const list = await call<{ items: FixedAssetItem[] }>('GET', `/api/v2/fixed-assets?q=${encodeURIComponent('CSV')}&page=1&pageSize=50`, viewer);
    expect(list.statusCode).toBe(200);
    const listCodes = list.body.data!.items.map((i) => i.cardNo);
    const exportCodes = parseCsv((await exportCsv(viewer, `?q=${encodeURIComponent('CSV')}`)).body).slice(1).map((r) => r[0]);
    expect(exportCodes.slice(0, listCodes.length)).toEqual(listCodes);

    // 无结果：仅表头 + BOM
    const none = await exportCsv(viewer, `?q=${encodeURIComponent(uniqCode('NO-SUCH'))}`);
    expect(none.statusCode).toBe(200);
    expect(none.body).toBe(HEADER_LINE);

    // 不分页：page/pageSize 不参与导出查询（未知查询参数 strict → 400）
    expect((await exportCsv(viewer, '?page=2')).statusCode).toBe(400);
    expect((await exportCsv(viewer, '?pageSize=10')).statusCode).toBe(400);
  });

  it('公式注入与转义：= + - @ 前缀经 sanitizeCell 前置单引号；双引号转义为 ""；换行折叠为空格', async () => {
    const code = uniqCode('FAINJ');
    const card = await createCard({
      cardNo: code,
      name: '=1+1',
      originalValue: '10.00',
      usingDepartment: '+科室',
      responsiblePerson: '-王"工',
      remark: '@SUM(A1:A2)\n第二行',
    });
    expect(card.cardNo).toBe(code);
    const res = await exportCsv(viewer, `?q=${encodeURIComponent(code)}`);
    expect(res.statusCode).toBe(200);
    const rows = parseCsv(res.body);
    const row = rowOf(rows, code)!;
    expect(row).toBeDefined();
    expect(row[1]).toBe("'=1+1");
    expect(row[11]).toBe("'+科室");
    expect(row[12]).toBe("'-王\"工");
    expect(row[15]).toBe("'@SUM(A1:A2) 第二行");
    // 原始 CSV 正文中公式单元格带前置单引号
    expect(res.body).toContain('"\'=1+1"');
    expect(res.body).toContain('"\'@SUM(A1:A2) 第二行"');
    // 双引号字段转义为 ""（前置单引号来自公式注入清洗：以 - 开头）
    expect(res.body).toContain('"\'@SUM(A1:A2) 第二行"');
    expect(res.body).toContain('"\'-王""工"');
  });

  it('权限：匿名 401；admin/auditor/engineer/viewer 均 200（读权限）；坏查询参数 400；导出无审计/outbox 写入', async () => {
    expect((await exportCsv(null)).statusCode).toBe(401);
    for (const token of [admin, auditor, engineer, viewer]) {
      const res = await exportCsv(token);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    }
    expect((await exportCsv(viewer, '?status=bad_status')).statusCode).toBe(400);
    expect((await exportCsv(viewer, '?category=bad_category')).statusCode).toBe(400);
    expect((await exportCsv(viewer, '?extra=1')).statusCode).toBe(400);
    expect((await exportCsv(viewer, `?q=${'x'.repeat(101)}`)).statusCode).toBe(400);
    // 导出不产生写入（审计/outbox 计数不因导出变化）
    const before = await h.pool.query(`SELECT (SELECT count(*)::int FROM audit_logs) AS a, (SELECT count(*)::int FROM outbox_events) AS o`);
    await exportCsv(viewer);
    const after = await h.pool.query(`SELECT (SELECT count(*)::int FROM audit_logs) AS a, (SELECT count(*)::int FROM outbox_events) AS o`);
    expect(after.rows[0]).toEqual(before.rows[0]);
  });
});
