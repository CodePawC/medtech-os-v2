/**
 * 公共二维码编码器单元测试（P7）：结构不变量 / 已知格式与版本信息向量 / 版本选择与容量 / 确定性 /
 * SVG 渲染与安全断言。不访问 DB / 网络。
 * 说明：矩阵与 ISO/IEC 18004 参考实现（reportlab qrencoder）在 L/M/Q/H 四级多载荷下逐位比对通过，
 * 并保留 HELLO（v1-M）与中文标牌载荷（v4-M）矩阵作为回归夹具。
 */
import { describe, it, expect } from 'vitest';
import {
  encodeQr,
  qrToSvg,
  escapeXml,
  formatInfoBits,
  versionInfoBits,
  utf8Bytes,
  QR_MIN_VERSION,
  QR_MAX_VERSION,
  type QrEcc,
  type QrMatrix,
} from '../../server/shared/qr.js';
import {
  BLOCK_SPECS,
  dataCapacityBytes,
  dataCodewordCount,
  interleaveWithEcc,
} from '../../server/shared/qr-ecc.js';

const ECCS: readonly QrEcc[] = ['L', 'M', 'Q', 'H'];
const CN_LABEL = 'ID:EQ-00000000000000000000|SN:SN-001|DEPT:放射科';

function ascii(m: QrMatrix): string[] {
  return m.modules.map((row) => row.map((c) => (c ? '#' : '.')).join(''));
}

function readFormat(m: QrMatrix): number {
  const b = (x: number, y: number): number => (m.modules[y]![x] ? 1 : 0);
  let f = 0;
  for (let i = 0; i <= 5; i += 1) f |= b(8, i) << i;
  f |= b(8, 7) << 6;
  f |= b(8, 8) << 7;
  f |= b(7, 8) << 8;
  for (let i = 9; i < 15; i += 1) f |= b(14 - i, 8) << i;
  return f;
}

function readFormatCopy2(m: QrMatrix): number {
  const b = (x: number, y: number): number => (m.modules[y]![x] ? 1 : 0);
  let f = 0;
  for (let i = 0; i < 8; i += 1) f |= b(m.size - 1 - i, 8) << i;
  for (let i = 8; i < 15; i += 1) f |= b(8, m.size - 15 + i) << i;
  return f;
}

function readVersionBits(m: QrMatrix): number {
  const b = (x: number, y: number): number => (m.modules[y]![x] ? 1 : 0);
  let v = 0;
  for (let i = 0; i < 18; i += 1) {
    const a = m.size - 11 + (i % 3);
    const row = Math.floor(i / 3);
    v |= b(a, row) << i;
  }
  return v;
}

function readVersionBitsCopy2(m: QrMatrix): number {
  const b = (x: number, y: number): number => (m.modules[y]![x] ? 1 : 0);
  let v = 0;
  for (let i = 0; i < 18; i += 1) {
    const a = m.size - 11 + (i % 3);
    const row = Math.floor(i / 3);
    v |= b(row, a) << i;
  }
  return v;
}

describe('qr：格式信息 / 版本信息已知向量（ISO/IEC 18004）', () => {
  it('formatInfoBits：15 位 BCH + 0x5412 掩码（公开参考值）', () => {
    expect(formatInfoBits('M', 0).toString(2).padStart(15, '0')).toBe('101010000010010');
    expect(formatInfoBits('L', 0).toString(2).padStart(15, '0')).toBe('111011111000100');
    expect(formatInfoBits('H', 0).toString(2).padStart(15, '0')).toBe('001011010001001');
    expect(formatInfoBits('Q', 0).toString(2).padStart(15, '0')).toBe('011010101011111');
    expect(formatInfoBits('M', 7).toString(2).padStart(15, '0')).toBe('100101010100000');
  });

  it('versionInfoBits：版本 7 = 000111110010010100，版本 10 = 1010010011010011', () => {
    expect(versionInfoBits(7).toString(2).padStart(18, '0')).toBe('000111110010010100');
    expect(versionInfoBits(10).toString(2).padStart(16, '0')).toBe('1010010011010011');
  });
});

describe('qr：矩阵结构不变量', () => {
  it('尺寸 = 21 + 4 × (version − 1)，版本范围 1–10，模块为只读布尔矩阵', () => {
    expect(QR_MIN_VERSION).toBe(1);
    expect(QR_MAX_VERSION).toBe(10);
    const m = encodeQr('HELLO');
    expect(m.version).toBe(1);
    expect(m.size).toBe(21);
    expect(m.modules).toHaveLength(m.size);
    for (const row of m.modules) {
      expect(row).toHaveLength(m.size);
      for (const cell of row) expect(typeof cell).toBe('boolean');
    }
    for (const len of [0, 10, 40, 60, 90, 130, 160, 190, 213]) {
      const mm = encodeQr('k'.repeat(len));
      expect(mm.size).toBe(21 + 4 * (mm.version - 1));
      expect(mm.modules).toHaveLength(mm.size);
    }
  });

  it('三个角 7×7 定位图形 + 分隔符（白边）+ 右下暗模块', () => {
    for (const ecc of ECCS) {
      const m = encodeQr(CN_LABEL, { ecc });
      const centers: Array<[number, number]> = [[3, 3], [m.size - 4, 3], [3, m.size - 4]];
      for (const [cx, cy] of centers) {
        for (let dy = -4; dy <= 4; dy += 1) {
          for (let dx = -4; dx <= 4; dx += 1) {
            const x = cx + dx;
            const y = cy + dy;
            if (x < 0 || y < 0 || x >= m.size || y >= m.size) continue;
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            expect(m.modules[y]![x], `ecc=${ecc} v=${m.version} (${x},${y})`).toBe(dist !== 2 && dist !== 4);
          }
        }
      }
      // 暗模块位于 (8, size − 8)
      expect(m.modules[m.size - 8]![8]).toBe(true);
    }
  });

  it('定时图形：第 6 行/列在定位图形之间交替', () => {
    for (const len of [0, 60, 120, 213]) {
      const m = encodeQr('k'.repeat(len));
      for (let i = 8; i < m.size - 8; i += 1) {
        expect(m.modules[6]![i]).toBe(i % 2 === 0);
        expect(m.modules[i]![6]).toBe(i % 2 === 0);
      }
    }
  });

  it('格式信息两份拷贝一致并对应请求的纠错等级；版本 ≥7 版本信息两份一致', () => {
    for (const ecc of ECCS) {
      for (const len of [0, 20, 45, 90, 140, 213]) {
        let m: QrMatrix;
        try {
          m = encodeQr('k'.repeat(len), { ecc });
        } catch {
          continue;
        }
        const f1 = readFormat(m);
        expect(f1).toBe(readFormatCopy2(m));
        const candidates = ECCS.flatMap((e) => [0, 1, 2, 3, 4, 5, 6, 7].filter((k) => formatInfoBits(e, k) === f1).map((k) => `${e}${k}`));
        expect(candidates).toHaveLength(1);
        expect(candidates[0]!.startsWith(ecc)).toBe(true);
        if (m.version >= 7) {
          expect(readVersionBits(m)).toBe(versionInfoBits(m.version));
          expect(readVersionBitsCopy2(m)).toBe(versionInfoBits(m.version));
        }
      }
    }
  });

  it('深色模块比例合理（约 35%–65%）', () => {
    for (const text of ['', 'HELLO', CN_LABEL, 'x'.repeat(100), 'y'.repeat(200)]) {
      const m = encodeQr(text);
      let dark = 0;
      for (const row of m.modules) for (const c of row) if (c) dark += 1;
      const ratio = dark / (m.size * m.size);
      expect(ratio).toBeGreaterThan(0.35);
      expect(ratio).toBeLessThan(0.65);
    }
  });
});

describe('qr：版本选择、容量与确定性', () => {
  it('版本随载荷长度增长，默认纠错等级 M；空串可编码为 v1', () => {
    expect(encodeQr('').version).toBe(1);
    expect(encodeQr('').size).toBe(21);
    const versions = [5, 20, 40, 60, 90, 130, 160, 190, 213].map((n) => encodeQr('k'.repeat(n)).version);
    for (let i = 1; i < versions.length; i += 1) expect(versions[i]!).toBeGreaterThanOrEqual(versions[i - 1]!);
    expect(versions[0]).toBe(1);
    expect(versions[versions.length - 1]).toBe(10);
    // 显式 ecc=M 与默认一致
    expect(ascii(encodeQr('HELLO', { ecc: 'M' }))).toEqual(ascii(encodeQr('HELLO')));
  });

  it('同一输入多次编码结果完全一致（确定性）', () => {
    const a = encodeQr(CN_LABEL);
    const b = encodeQr(CN_LABEL);
    expect(ascii(a)).toEqual(ascii(b));
    expect(a.version).toBe(b.version);
    expect(qrToSvg(CN_LABEL)).toBe(qrToSvg(CN_LABEL));
  });

  it('中文 UTF-8 载荷按字节计数：CN_LABEL 45 字符 / 51 字节 → v4（M 级）', () => {
    expect([...CN_LABEL]).toHaveLength(45);
    expect(utf8Bytes(CN_LABEL)).toHaveLength(51);
    expect(utf8Bytes('放射科')).toHaveLength(9);
    expect(utf8Bytes('😀')).toEqual([0xf0, 0x9f, 0x98, 0x80]);
    const m = encodeQr(CN_LABEL);
    expect(m.version).toBe(4);
    expect(m.size).toBe(33);
  });

  it('纠错等级越高同一载荷所需版本不小于低等级', () => {
    for (const len of [10, 40, 90, 110]) {
      const vL = encodeQr('k'.repeat(len), { ecc: 'L' }).version;
      const vM = encodeQr('k'.repeat(len), { ecc: 'M' }).version;
      const vQ = encodeQr('k'.repeat(len), { ecc: 'Q' }).version;
      const vH = encodeQr('k'.repeat(len), { ecc: 'H' }).version;
      expect(vL).toBeLessThanOrEqual(vM);
      expect(vM).toBeLessThanOrEqual(vQ);
      expect(vQ).toBeLessThanOrEqual(vH);
    }
  });

  it('超出最大容量抛出明确错误（「二维码内容过长」）', () => {
    expect(() => encodeQr('k'.repeat(214))).toThrow(/二维码内容过长/);
    expect(() => encodeQr('k'.repeat(300), { ecc: 'H' })).toThrow(/二维码内容过长/);
    expect(() => encodeQr('k'.repeat(120), { ecc: 'H' })).toThrow(/二维码内容过长：120 字节/);
    // 边界：M 级 v10 字节容量 213，213 可编码、214 抛错
    expect(encodeQr('k'.repeat(213)).version).toBe(10);
    expect(() => encodeQr('k'.repeat(214))).toThrow(Error);
  });

  it('全表不变量：v1–10 × L/M/Q/H 数据码字 + 纠错码字 = totalCodewords', () => {
    for (let v = 1; v <= 10; v += 1) {
      for (const ecc of ECCS) {
        const spec = BLOCK_SPECS[v]![ecc];
        let data = 0;
        let blocks = 0;
        for (const [count, size] of spec.groups) {
          data += count * size;
          blocks += count;
        }
        // 关键不变量：数据码字 + 每块纠错码字 × 块数 === 版本总码字数（抄错列会立即失败）
        expect(data + spec.ecPerBlock * blocks, `v${v}-${ecc}`).toBe(spec.totalCodewords);
        expect(dataCodewordCount(v, ecc)).toBe(data);
        // 字节模式容量 = 数据码字 − ceil((4 位模式 + 8/16 位计数) / 8)
        expect(dataCapacityBytes(v, ecc)).toBe(data - (v <= 9 ? 2 : 3));
        // 交织后总码字数等于版本总码字数（防止数据被截断或超出矩阵数据区）
        const interleaved = interleaveWithEcc(new Array<number>(data).fill(0), v, ecc);
        expect(interleaved).toHaveLength(spec.totalCodewords);
      }
    }
  });

  it('L 级 v10 边界：容量 271 字节；230→v9、231→v10；272 抛错', () => {
    expect(BLOCK_SPECS[10]!.L.groups).toEqual([[2, 68], [2, 69]]);
    expect(dataCodewordCount(10, 'L')).toBe(274);
    expect(dataCapacityBytes(10, 'L')).toBe(271);
    const v271 = encodeQr('k'.repeat(271), { ecc: 'L' });
    expect(v271.version).toBe(10);
    expect(v271.size).toBe(57);
    expect(() => encodeQr('k'.repeat(272), { ecc: 'L' })).toThrow(/二维码内容过长：272 字节/);
    expect(encodeQr('k'.repeat(230), { ecc: 'L' }).version).toBe(9);
    expect(encodeQr('k'.repeat(231), { ecc: 'L' }).version).toBe(10);
    // 271 字节 L 级仍能正确写入格式信息（两份一致且为 L）
    const f = readFormat(v271);
    expect(f).toBe(readFormatCopy2(v271));
    const candidates = ECCS.flatMap((e) => [0, 1, 2, 3, 4, 5, 6, 7].filter((k) => formatInfoBits(e, k) === f).map((k) => `${e}${k}`));
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.startsWith('L')).toBe(true);
  });

  it('非法纠错等级/非字符串输入抛错', () => {
    expect(() => encodeQr('x', { ecc: 'X' as QrEcc })).toThrow(/不支持的纠错等级/);
    expect(() => encodeQr(123 as unknown as string)).toThrow(TypeError);
  });

  it('回归夹具：HELLO（v1-M）矩阵与参考实现逐位一致', () => {
    expect(ascii(encodeQr('HELLO'))).toEqual([
      '#######.##.#..#######',
      '#.....#..##.#.#.....#',
      '#.###.#..####.#.###.#',
      '#.###.#.#..#..#.###.#',
      '#.###.#.#...#.#.###.#',
      '#.....#.#.##..#.....#',
      '#######.#.#.#.#######',
      '........#####........',
      '#...#.######.#####..#',
      '...###..#.###..#.####',
      '#.##..#.#.##..###..#.',
      '###..#...#...##.#....',
      '..#.###..#..###...##.',
      '........###.###..#.##',
      '#######.##..##...#.#.',
      '#.....#....##..#...#.',
      '#.###.#.#..#..###.#.#',
      '#.###.#....##....#.##',
      '#.###.#..###..####...',
      '#.....#..#...##......',
      '#######.#...#####.#.#',
    ]);
  });

  it('回归夹具：中文标牌载荷 CN_LABEL（v4-M）首尾行与格式/版本一致性', () => {
    const cn = encodeQr(CN_LABEL);
    expect(cn.version).toBe(4);
    expect(cn.size).toBe(33);
    const rows = ascii(cn);
    expect(rows[0]).toBe('#######.#.#.##.#....#####.#######');
    expect(rows[32]).toBe('#######.##..#...####.#..###..#..#');
    expect(readFormat(cn)).toBe(readFormatCopy2(cn));
    // 校正图形中心 (26,26) 为 5×5 同心方（版本 4 的 positions=[6,26]，右下角唯一校正图形）
    expect(cn.modules[26]![26]).toBe(true);
    expect(cn.modules[26]![25]).toBe(false);
    expect(cn.modules[24]![26]).toBe(true);
  });
});

describe('qr：SVG 渲染', () => {
  it('含 svg/path/viewBox/title/role/aria-label，默认静区 4，无固定 width/height 像素', () => {
    const m = encodeQr('HELLO');
    const svg = qrToSvg('HELLO');
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('viewBox="0 0 29 29"');
    expect(svg).toContain(`viewBox="0 0 ${m.size + 8} ${m.size + 8}"`);
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="二维码"');
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain('<title>二维码</title>');
    expect(svg).toContain('<rect width="100%" height="100%" fill="#fff"/>');
    expect(svg).toContain('<path d="M');
    expect(svg).toContain('" fill="#000"/>');
    expect(svg.endsWith('</svg>')).toBe(true);
    // 根 <svg> 不输出固定像素 width/height
    const openTag = svg.slice(0, svg.indexOf('>') + 1);
    expect(openTag).not.toMatch(/\swidth="/);
    expect(openTag).not.toMatch(/\sheight="/);
  });

  it('margin / dark / light / title 选项生效，静区为 0 时 viewBox 等于矩阵尺寸', () => {
    const m = encodeQr('HELLO');
    const svg = qrToSvg('HELLO', { margin: 0, dark: '#123456', light: '#fafafa', title: '设备标牌' });
    expect(svg).toContain(`viewBox="0 0 ${m.size} ${m.size}"`);
    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain('fill="#fafafa"');
    expect(svg).toContain('<title>设备标牌</title>');
    const svg2 = qrToSvg('HELLO', { margin: 2 });
    expect(svg2).toContain(`viewBox="0 0 ${m.size + 4} ${m.size + 4}"`);
    // 深色模块 path 数量 = 深色模块数
    const darkCount = m.modules.reduce((acc, row) => acc + row.filter(Boolean).length, 0);
    const pathD = /<path d="([^"]*)"/.exec(qrToSvg('HELLO', { margin: 0 }))![1]!;
    expect(pathD.match(/M/g)?.length).toBe(darkCount);
  });

  it('不包含 style=、<script、事件属性（CSP 安全）', () => {
    for (const text of ['HELLO', CN_LABEL, 'a'.repeat(200)]) {
      const svg = qrToSvg(text, { title: '标牌' });
      expect(svg).not.toMatch(/style=/i);
      expect(svg).not.toMatch(/<script/i);
      expect(svg).not.toMatch(/\son[a-z]+\s*=/i);
      expect(svg).not.toMatch(/javascript:/i);
    }
  });

  it('title 做 XML 转义（& < > " \'），颜色值同样转义防属性注入', () => {
    expect(escapeXml(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&apos;');
    const svg = qrToSvg('HELLO', { title: `<script>alert("x")</script> & 'q'` });
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('<title>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &apos;q&apos;</title>');
    const injected = qrToSvg('HELLO', { dark: '" onload="x', light: '#fff' });
    expect(injected).not.toContain('onload="x');
    expect(injected).toContain('fill="&quot; onload=&quot;x"');
  });

  it('空串与中文载荷可生成 SVG', () => {
    const empty = qrToSvg('');
    expect(empty).toContain('viewBox="0 0 29 29"');
    expect(empty).toContain('<path d="M');
    const cn = qrToSvg(CN_LABEL, { ecc: 'M' });
    expect(cn).toContain(`viewBox="0 0 ${33 + 8} ${33 + 8}"`);
    expect(cn).toContain('</svg>');
  });
});
