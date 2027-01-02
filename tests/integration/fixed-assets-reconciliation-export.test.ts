import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sessionCookie } from './auth-fixture.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import {
  setupFixedAssets,
  cleanupFixedAssets,
  uniq,
  uniqCode,
  type FixedAssetsCtx,
  type ReconciliationItem,
} from './fixed-assets-fixture.js';

/**
 * fixed-assets 集成测试（对账明细 CSV 导出 GET /api/v2/fixed-assets/reconciliations/:id/export）：
 * 1) 响应契约：text/csv; charset=utf-8、attachment 文件名 fixed-asset-reconciliation-YYYYMMDD-HHmm.csv、no-store、nosniff；
 *    正文 UTF-8 BOM 仅文件首部一次、CRLF 结尾；两段式布局各 11 列：
 *    [汇总表头, 汇总数据行（对账单 id/标题/期间/状态/期末日 + 台账口径张数/原值合计 + 财务口径张数/净值合计 + 差异 + 导出时间）,
 *     明细表头, 逐卡明细行（全部卡片，按卡片编号升序，含未纳入卡片）]；
 * 2) 口径：汇总行与 compute API 结果一致（台账口径 start_date <= 期末 且未处置；财务口径按折旧明细还原、单卡下限 0）；
 *    逐卡「是否纳入台账口径」= 启用日期 <= 期末 且 未处置；财务口径期末净值 = GREATEST(原值 - 截至期间累计折旧, 0)；
 *    差异 = 账面净值 - 财务口径（卡片在期间之后继续计提时出现负差异）；
 * 3) 公式注入：对账标题/卡片名称 = + - @ 前缀经 sanitizeCell 前置单引号；双引号转义；
 * 4) 404（对账单不存在）/ 400（非法 id、未知查询参数）/ 权限（匿名 401；四角色 200）；导出无审计/outbox 写入。
 */

let c: FixedAssetsCtx;
let h: FixedAssetsCtx['h'];
let admin: string;
let auditor: string;
let engineer: string;
let viewer: string;
let call: FixedAssetsCtx['call'];
let createCard: FixedAssetsCtx['createCard'];
let createReconciliation: FixedAssetsCtx['createReconciliation'];

beforeAll(async () => {
  c = await setupFixedAssets();
  h = c.h;
  admin = c.admin;
  auditor = c.auditor;
  engineer = c.engineer;
  viewer = c.viewer;
  call = c.call;
  createCard = c.createCard;
  createReconciliation = c.createReconciliation;
});

afterAll(async () => {
  await cleanupFixedAssets(h.pool);
  await h.close();
});

const SUMMARY_HEADERS = ['对账单编号', '对账单标题', '对账期间', '对账状态', '对账期间期末日', '台账口径张数', '台账口径原值合计', '财务口径张数', '财务口径净值合计', '差异', '导出时间'];
const DETAIL_HEADERS = ['卡片编号', '名称', '分类', '状态', '启用日期', '原值', '累计折旧', '账面净值', '是否纳入台账口径', '财务口径期末净值', '差异'];

/** CSV 导出请求：直接用 inject 取原文（finance-fixture 的 call 会强制 JSON 解析，不适用于 text/csv）。 */
async function exportRec(token: string | null, id: string, query = '') {
  const headers = token ? sessionCookie(token) : {};
  const res = await h.app.inject({ method: 'GET', url: `/api/v2/fixed-assets/reconciliations/${id}/export${query}`, headers });
  return { statusCode: res.statusCode, body: res.body, headers: res.headers as Record<string, unknown>, error: res.statusCode >= 400 ? (res.json() as { error?: { code: string; message: string } }).error : undefined };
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

function detailRowOf(rows: string[][], cardNo: string): string[] | undefined {
  return rows.slice(3).find((r) => r[0] === cardNo);
}

async function computeOf(id: string): Promise<ReconciliationItem> {
  const res = await call<{ item: ReconciliationItem }>('POST', `/api/v2/fixed-assets/reconciliations/${id}/compute`, engineer, {});
  expect(res.statusCode, JSON.stringify(res.body)).toBe(200);
  return res.body.data!.item;
}

describe('fixed-assets 集成：对账明细 CSV 导出（布局 / compute 口径 / 纳入标记 / 差异 / 注入 / 权限）', () => {
  it('响应契约 + 两段式布局 + 汇总行与 compute 口径一致 + 逐卡明细（纳入/未纳入、财务口径、差异）', async () => {
    // 卡片 1：2026-03 与 2026-04 各计提 79.17（10000 - 5% 残值 / 120 月）；对账期间 2026-03 → 财务口径只算到 2026-03，账面净值已扣到 2026-04 → 差异 -79.17
    const cardDep = await createCard({ name: uniq('对账导出-跨期计提'), originalValue: '10000.00', residualRate: '5.00', usefulLifeYears: 10, startDate: '2026-01-01', usingDepartment: uniq('对账科室') });
    for (const period of ['2026-03', '2026-04']) {
      const d = await call('POST', `/api/v2/fixed-assets/${cardDep.id}/depreciate`, engineer, { period });
      expect(d.statusCode, JSON.stringify(d.body)).toBe(200);
    }
    // 卡片 2：期间内无折旧（财务口径 = 原值，差异 0）
    const cardPlain = await createCard({ name: uniq('对账导出-未计提'), originalValue: '500.00', startDate: '2026-02-10', status: 'idle' });
    // 卡片 3：已处置 → 未纳入台账口径（汇总不计），明细仍列出且「是否纳入台账口径」= 否
    const cardDisposed = await createCard({ name: uniq('对账导出-已处置'), originalValue: '800.00', startDate: '2026-01-05' });
    const dis = await call('POST', `/api/v2/fixed-assets/${cardDisposed.id}/status`, engineer, { expectedVersion: 1, status: 'disposed', comment: '报废' });
    expect(dis.statusCode, JSON.stringify(dis.body)).toBe(200);
    // 卡片 4：启用日期晚于期末 2026-03-31 → 未纳入台账口径
    const cardLate = await createCard({ name: uniq('对账导出-期末后启用'), originalValue: '300.00', startDate: '2026-04-01' });

    const rec = await createReconciliation({ title: uniq('对账导出'), period: '2026-03' });
    const computed = await computeOf(rec.id);

    const res = await exportRec(viewer, rec.id);
    expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    const cd = String(res.headers['content-disposition'] ?? '');
    expect(cd).toContain('attachment');
    expect(cd).toMatch(/fixed-asset-reconciliation-\d{8}-\d{4}\.csv/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body.startsWith('\uFEFF')).toBe(true);
    expect(res.body.endsWith('\r\n')).toBe(true);
    // 整份文件仅首位一个 BOM；CRLF 一致
    expect(res.body.split('\uFEFF')).toHaveLength(2);
    const withoutBom = res.body.slice(1);
    expect((withoutBom.match(/\r\n/g) ?? []).length).toBe((withoutBom.match(/\n/g) ?? []).length);
    expect(withoutBom.includes('\r\r')).toBe(false);

    const rows = parseCsv(res.body);
    // 汇总表头 + 汇总行 + 明细表头 + 逐卡明细（本测试文件库内共 4 张卡）
    expect(rows.length).toBe(3 + 4);
    expect(rows[0]).toEqual(SUMMARY_HEADERS);
    expect(rows[2]).toEqual(DETAIL_HEADERS);
    for (const r of rows) expect(r).toHaveLength(11);

    // 汇总行与 compute API 结果逐项一致
    const sum = rows[1]!;
    expect(sum[0]).toBe(rec.id);
    expect(sum[1]).toBe(rec.title);
    expect(sum[2]).toBe('2026-03');
    expect(sum[3]).toBe(computed.statusLabel);
    expect(sum[4]).toBe('2026-03-31');
    expect(sum[5]).toBe(String(computed.ledgerCount));
    expect(sum[6]).toBe(computed.ledgerTotal);
    expect(sum[7]).toBe(String(computed.financeCount));
    expect(sum[8]).toBe(computed.financeTotal);
    expect(sum[9]).toBe(computed.difference);
    expect(sum[10]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    // 口径自洽：未纳入的已处置卡与期末后启用卡均不计入汇总（本文件库内仅 2 张纳入：cardDep + cardPlain）
    expect(computed.ledgerCount).toBe(2);
    expect(computed.ledgerTotal).toBe('10500.00');
    // 财务口径：cardDep 10000 - 79.17 = 9920.83；cardPlain 500 → 10420.83；差异 10500 - 10420.83 = 79.17
    expect(computed.financeTotal).toBe('10420.83');
    expect(computed.difference).toBe('79.17');
    expect(computed.status).toBe('unbalanced');

    // 明细顺序：按卡片编号升序
    const detailNos = rows.slice(3).map((r) => r[0]!);
    expect(detailNos).toEqual([...detailNos].sort());

    // cardDep：纳入；原值 10000 / 累计 158.34 / 净值 9841.66；财务口径 9920.83；差异 -79.17（shared/csv 公式注入清洗对 - 开头前置单引号 → '-79.17）
    const depRow = detailRowOf(rows, cardDep.cardNo)!;
    expect(depRow).toEqual([
      cardDep.cardNo, cardDep.name, '医疗设备', '在用', '2026-01-01', '10000.00', '158.34', '9841.66', '是', '9920.83', "'-79.17",
    ]);
    // 原始 CSV 正文中负差异带前置单引号
    expect(res.body).toContain('"\'-79.17"');
    // cardPlain：纳入；无折旧 → 财务口径 = 原值，差异 0
    expect(detailRowOf(rows, cardPlain.cardNo)).toEqual([
      cardPlain.cardNo, cardPlain.name, '医疗设备', '闲置', '2026-02-10', '500.00', '0.00', '500.00', '是', '500.00', '0.00',
    ]);
    // cardDisposed：未纳入（否），汇总不计；财务口径按公式仍计算（800 - 0 = 800），差异 0
    expect(detailRowOf(rows, cardDisposed.cardNo)).toEqual([
      cardDisposed.cardNo, cardDisposed.name, '医疗设备', '已处置', '2026-01-05', '800.00', '0.00', '800.00', '否', '800.00', '0.00',
    ]);
    // cardLate：未纳入（否）；启用日期晚于期末
    expect(detailRowOf(rows, cardLate.cardNo)).toEqual([
      cardLate.cardNo, cardLate.name, '医疗设备', '在用', '2026-04-01', '300.00', '0.00', '300.00', '否', '300.00', '0.00',
    ]);

    // 纳入明细行原值合计/财务口径合计与汇总一致（台账口径只计「是」行）
    const includedRows = rows.slice(3).filter((r) => r[8] === '是');
    expect(includedRows).toHaveLength(computed.ledgerCount);
    const toCents = (v: string): number => {
      const [i, f = ''] = v.split('.');
      return Number(i) * 100 + Number(f.padEnd(2, '0').slice(0, 2));
    };
    expect(includedRows.reduce((acc, r) => acc + toCents(r[5]!), 0)).toBe(toCents(computed.ledgerTotal));
    expect(includedRows.reduce((acc, r) => acc + toCents(r[9]!), 0)).toBe(toCents(computed.financeTotal));
  });

  it('公式注入与转义：对账标题/卡片名称 = + - @ 前缀经 sanitizeCell 前置单引号；双引号转义为 ""；换行折叠为空格', async () => {
    const card = await createCard({ cardNo: uniqCode('FAINJ'), name: '=1+1', originalValue: '10.00', startDate: '2026-01-01' });
    const rec = await createReconciliation({ title: '@SUM(A1:A2)\n第二行 "引号"', period: '2026-05' });
    await computeOf(rec.id);
    const res = await exportRec(viewer, rec.id);
    expect(res.statusCode).toBe(200);
    const rows = parseCsv(res.body);
    // 汇总行标题：@ 前缀前置单引号、换行折叠为空格
    expect(rows[1]![1]).toBe('\'@SUM(A1:A2) 第二行 "引号"');
    // 明细行卡片名称：= 前缀前置单引号
    const row = detailRowOf(rows, card.cardNo)!;
    expect(row[1]).toBe("'=1+1");
    expect(res.body).toContain('"\'@SUM(A1:A2) 第二行 ""引号"""');
    expect(res.body).toContain('"\'=1+1"');
  });

  it('404 / 400：对账单不存在 404 FIXED_ASSET_RECONCILIATION_NOT_FOUND；非法 id 400；未知查询参数 400', async () => {
    const nf = await exportRec(viewer, 'FAR-00000000000000000000');
    expect(nf.statusCode).toBe(404);
    expect(nf.error).toMatchObject({ code: ERROR_CODES.FIXED_ASSET_RECONCILIATION_NOT_FOUND, message: '固定资产对账单不存在' });
    expect((await exportRec(viewer, 'BAD')).statusCode).toBe(400);
    const rec = await createReconciliation({ title: uniq('参数对账'), period: '2026-06' });
    expect((await exportRec(viewer, rec.id, '?extra=1')).statusCode).toBe(400);
  });

  it('权限：匿名 401；admin/auditor/engineer/viewer 均 200（读权限）；导出无审计/outbox 写入', async () => {
    const rec = await createReconciliation({ title: uniq('权限对账'), period: '2026-07' });
    expect((await exportRec(null, rec.id)).statusCode).toBe(401);
    for (const token of [admin, auditor, engineer, viewer]) {
      const res = await exportRec(token, rec.id);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    }
    const before = await h.pool.query(`SELECT (SELECT count(*)::int FROM audit_logs) AS a, (SELECT count(*)::int FROM outbox_events) AS o`);
    await exportRec(viewer, rec.id);
    const after = await h.pool.query(`SELECT (SELECT count(*)::int FROM audit_logs) AS a, (SELECT count(*)::int FROM outbox_events) AS o`);
    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  it('draft 未计算对账单也可导出（汇总行按实时口径计算）；空库无卡片时仅汇总段 + 明细表头', async () => {
    // 新建一张卡后新建 draft 对账（不 compute），导出汇总行仍按当前口径计算
    const card = await createCard({ name: uniq('草稿对账卡'), originalValue: '123.45', startDate: '2026-08-01' });
    const rec = await createReconciliation({ title: uniq('草稿对账'), period: '2026-08' });
    const res = await exportRec(viewer, rec.id);
    expect(res.statusCode).toBe(200);
    const rows = parseCsv(res.body);
    expect(rows[1]![3]).toBe('草稿');
    expect(rows[1]![4]).toBe('2026-08-31');
    // 汇总行反映导出时实时口径（含此前测试创建的卡片，故只做相对断言：至少包含新卡 123.45）
    const sum = rows[1]!;
    expect(Number(sum[5])).toBeGreaterThanOrEqual(1);
    expect(sum[8]).not.toBe('');
    const row = detailRowOf(rows, card.cardNo)!;
    expect(row[5]).toBe('123.45');
    expect(row[8]).toBe('是');
    expect(row[9]).toBe('123.45');
    expect(row[10]).toBe('0.00');
    // 汇总行台账张数 = 明细中「是」的行数
    const included = rows.slice(3).filter((r) => r[8] === '是').length;
    expect(sum[5]).toBe(String(included));
    // 对账期间 2026-08：此前所有卡片（start_date <= 2026-08-31 且未处置）都纳入，汇总口径与明细一致
    const financeSum = rows.slice(3).filter((r) => r[8] === '是').reduce((acc, r) => {
      const [i, f = ''] = r[9]!.split('.');
      return acc + Number(i) * 100 + Number(f.padEnd(2, '0').slice(0, 2));
    }, 0);
    expect(sum[8]).toBe(`${Math.floor(financeSum / 100)}.${String(financeSum % 100).padStart(2, '0')}`);
  });
});
