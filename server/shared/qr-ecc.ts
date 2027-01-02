/**
 * 二维码分块参数表与 Reed-Solomon 纠错（P7）：从 qr-encode.ts 拆出以保持单文件 ≤400 行。
 * 数据来源：ISO/IEC 18004 表 9（版本 1–10 × 等级 L/M/Q/H 的纠错码字数与分块结构）。
 */
export type QrEcc = 'L' | 'M' | 'Q' | 'H';

export interface QrBlockSpec {
  readonly totalCodewords: number;
  readonly ecPerBlock: number;
  /** [块数, 数据码字数/块] 列表。 */
  readonly groups: readonly (readonly [number, number])[];
}

/** 分块参数表：索引 0 为占位，索引 1–10 对应版本号（与 `version` 一一对应）。 */
export const BLOCK_SPECS: readonly Record<QrEcc, QrBlockSpec>[] = [
  { L: { totalCodewords: 26, ecPerBlock: 7, groups: [[1, 19]] }, M: { totalCodewords: 26, ecPerBlock: 10, groups: [[1, 16]] }, Q: { totalCodewords: 26, ecPerBlock: 13, groups: [[1, 13]] }, H: { totalCodewords: 26, ecPerBlock: 17, groups: [[1, 9]] } },
  { L: { totalCodewords: 26, ecPerBlock: 7, groups: [[1, 19]] }, M: { totalCodewords: 26, ecPerBlock: 10, groups: [[1, 16]] }, Q: { totalCodewords: 26, ecPerBlock: 13, groups: [[1, 13]] }, H: { totalCodewords: 26, ecPerBlock: 17, groups: [[1, 9]] } },
  { L: { totalCodewords: 44, ecPerBlock: 10, groups: [[1, 34]] }, M: { totalCodewords: 44, ecPerBlock: 16, groups: [[1, 28]] }, Q: { totalCodewords: 44, ecPerBlock: 22, groups: [[1, 22]] }, H: { totalCodewords: 44, ecPerBlock: 28, groups: [[1, 16]] } },
  { L: { totalCodewords: 70, ecPerBlock: 15, groups: [[1, 55]] }, M: { totalCodewords: 70, ecPerBlock: 26, groups: [[1, 44]] }, Q: { totalCodewords: 70, ecPerBlock: 18, groups: [[2, 17]] }, H: { totalCodewords: 70, ecPerBlock: 22, groups: [[2, 13]] } },
  { L: { totalCodewords: 100, ecPerBlock: 20, groups: [[1, 80]] }, M: { totalCodewords: 100, ecPerBlock: 18, groups: [[2, 32]] }, Q: { totalCodewords: 100, ecPerBlock: 26, groups: [[2, 24]] }, H: { totalCodewords: 100, ecPerBlock: 16, groups: [[4, 9]] } },
  { L: { totalCodewords: 134, ecPerBlock: 26, groups: [[1, 108]] }, M: { totalCodewords: 134, ecPerBlock: 24, groups: [[2, 43]] }, Q: { totalCodewords: 134, ecPerBlock: 18, groups: [[2, 15], [2, 16]] }, H: { totalCodewords: 134, ecPerBlock: 22, groups: [[2, 11], [2, 12]] } },
  { L: { totalCodewords: 172, ecPerBlock: 18, groups: [[2, 68]] }, M: { totalCodewords: 172, ecPerBlock: 16, groups: [[4, 27]] }, Q: { totalCodewords: 172, ecPerBlock: 24, groups: [[4, 19]] }, H: { totalCodewords: 172, ecPerBlock: 28, groups: [[4, 15]] } },
  { L: { totalCodewords: 196, ecPerBlock: 20, groups: [[2, 78]] }, M: { totalCodewords: 196, ecPerBlock: 18, groups: [[4, 31]] }, Q: { totalCodewords: 196, ecPerBlock: 18, groups: [[2, 14], [4, 15]] }, H: { totalCodewords: 196, ecPerBlock: 26, groups: [[4, 13], [1, 14]] } },
  { L: { totalCodewords: 242, ecPerBlock: 24, groups: [[2, 97]] }, M: { totalCodewords: 242, ecPerBlock: 22, groups: [[2, 38], [2, 39]] }, Q: { totalCodewords: 242, ecPerBlock: 22, groups: [[4, 18], [2, 19]] }, H: { totalCodewords: 242, ecPerBlock: 26, groups: [[4, 14], [2, 15]] } },
  { L: { totalCodewords: 292, ecPerBlock: 30, groups: [[2, 116]] }, M: { totalCodewords: 292, ecPerBlock: 22, groups: [[3, 36], [2, 37]] }, Q: { totalCodewords: 292, ecPerBlock: 20, groups: [[4, 16], [4, 17]] }, H: { totalCodewords: 292, ecPerBlock: 24, groups: [[4, 12], [4, 13]] } },
  { L: { totalCodewords: 346, ecPerBlock: 18, groups: [[2, 68], [2, 69]] }, M: { totalCodewords: 346, ecPerBlock: 26, groups: [[4, 43], [1, 44]] }, Q: { totalCodewords: 346, ecPerBlock: 24, groups: [[6, 19], [2, 20]] }, H: { totalCodewords: 346, ecPerBlock: 28, groups: [[6, 15], [2, 16]] } },
];

/** 数据码字总数（= totalCodewords − 纠错码字总数）。 */
export function dataCodewordCount(version: number, ecc: QrEcc): number {
  const spec = BLOCK_SPECS[version]![ecc];
  let n = 0;
  for (const [count, size] of spec.groups) n += count * size;
  return n;
}

/** 字节模式在指定版本/等级下的最大载荷字节数（扣除 4 位模式 + 8/16 位字符计数）。 */
export function dataCapacityBytes(version: number, ecc: QrEcc): number {
  const countBits = version <= 9 ? 8 : 16;
  return dataCodewordCount(version, ecc) - Math.ceil((4 + countBits) / 8);
}

/** GF(256) 指数/对数表，本原多项式 0x11D。 */
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255]!;
}

export function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

/** 生成 t 个纠错码字的 Reed-Solomon 生成多项式系数（降幂，首项为 1）。 */
export function rsGenerator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const root = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j]! ^ poly[j]!) & 0xff;
      next[j + 1] = (next[j + 1]! ^ gfMul(poly[j]!, root)) & 0xff;
    }
    poly = next;
  }
  return poly;
}

/** 计算数据码字的 RS 纠错码字（多项式除法取余）。 */
export function rsRemainder(data: readonly number[], ecCount: number): number[] {
  const gen = rsGenerator(ecCount);
  const rem = new Array<number>(ecCount).fill(0);
  for (const byte of data) {
    const factor = (byte ^ rem[0]!) & 0xff;
    rem.shift();
    rem.push(0);
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j += 1) rem[j] = (rem[j]! ^ gfMul(gen[j + 1]!, factor)) & 0xff;
    }
  }
  return rem;
}

/** 把数据码字按版本/等级分块、计算纠错码字并交织（数据码字在前、纠错码字在后）。 */
export function interleaveWithEcc(dataCodewords: readonly number[], version: number, ecc: QrEcc): number[] {
  const spec = BLOCK_SPECS[version]![ecc];
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (const [count, size] of spec.groups) {
    for (let i = 0; i < count; i += 1) {
      const block = dataCodewords.slice(offset, offset + size);
      offset += size;
      dataBlocks.push(block);
      ecBlocks.push(rsRemainder(block, spec.ecPerBlock));
    }
  }
  const out: number[] = [];
  const maxData = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxData; i += 1) {
    for (const block of dataBlocks) if (i < block.length) out.push(block[i]!);
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const block of ecBlocks) out.push(block[i]!);
  }
  return out;
}
