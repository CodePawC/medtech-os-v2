/**
 * 二维码矩阵生成（P7）：纯 TS 实现的 QR Code（ISO/IEC 18004）字节模式（UTF-8）编码器，无第三方依赖。
 * 支持纠错等级 L/M/Q/H、版本 1–10 自动选最小可容纳版本（容量不足抛出明确 Error）。
 * 流程：数据编码（模式 0100 + 字符计数 8/16 位 + 字节 + 终止符 + 0xEC/0x11 填充）→ Reed-Solomon 分块纠错
 * （qr-ecc.ts）→ 分块交织 → 功能图形（定位/分隔符/定时/校正/暗模块/格式/版本信息）→
 * 8 种数据掩码按 4 条惩罚规则选最优 → Zigzag 填充。
 */
import {
  BLOCK_SPECS,
  dataCapacityBytes,
  dataCodewordCount,
  interleaveWithEcc,
  type QrEcc,
} from './qr-ecc.js';

export type { QrEcc };

export interface QrMatrix {
  /** 版本号 1–10（尺寸 = 17 + 4 × version）。 */
  readonly version: number;
  /** 边长（模块数）：21/25/29/…/57。 */
  readonly size: number;
  /** modules[y][x]：true = 深色模块。 */
  readonly modules: readonly (readonly boolean[])[];
}

export interface QrEncodeOptions {
  readonly ecc?: QrEcc;
}

export const QR_MIN_VERSION = 1;
export const QR_MAX_VERSION = 10;

/** 版本 1–10 各版本的校正图形中心坐标（ISO/IEC 18004 附录 E）。 */
const ALIGNMENT_POSITIONS: readonly (readonly number[])[] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

/** 等级对应的格式信息 2 位编码（ISO/IEC 18004 表 12）：L=01、M=00、Q=11、H=10。 */
const ECC_FORMAT_BITS: Record<QrEcc, number> = { L: 1, M: 0, Q: 3, H: 2 };

/** 把文本按 UTF-8 编码为字节（不依赖 Buffer，浏览器/Node 通用）。 */
export function utf8Bytes(text: string): number[] {
  const bytes: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) bytes.push(cp);
    else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return bytes;
}

/** 选择能容纳 payload 的最小版本（1–10）；超出容量抛出 Error。 */
function chooseVersion(byteLength: number, ecc: QrEcc): number {
  for (let v = QR_MIN_VERSION; v <= QR_MAX_VERSION; v += 1) {
    if (byteLength <= dataCapacityBytes(v, ecc)) return v;
  }
  throw new Error(`二维码内容过长：${byteLength} 字节超出 ${ecc} 级最大容量（${dataCapacityBytes(QR_MAX_VERSION, ecc)} 字节）`);
}

class BitBuffer {
  readonly bits: number[] = [];

  put(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i -= 1) this.bits.push((value >>> i) & 1);
  }

  get length(): number {
    return this.bits.length;
  }
}

/** 数据编码：模式 0100 + 字符计数（v1–9 为 8 位、v10 为 16 位）+ 字节 + 终止符 + 0xEC/0x11 填充，输出数据码字。 */
function encodeDataCodewords(payload: readonly number[], version: number, ecc: QrEcc): number[] {
  const dataCodewords = dataCodewordCount(version, ecc);
  const capacityBits = dataCodewords * 8;
  const buf = new BitBuffer();
  buf.put(0b0100, 4);
  buf.put(payload.length, version <= 9 ? 8 : 16);
  for (const b of payload) buf.put(b, 8);
  const terminator = Math.min(4, capacityBits - buf.length);
  buf.put(0, terminator);
  while (buf.length % 8 !== 0) buf.bits.push(0);
  const out: number[] = [];
  for (let i = 0; i < buf.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | buf.bits[i + j]!;
    out.push(byte);
  }
  const padBytes = [0xec, 0x11];
  let p = 0;
  while (out.length < dataCodewords) {
    out.push(padBytes[p % 2]!);
    p += 1;
  }
  return out;
}

/** 15 位 BCH(15,5) 格式信息：5 位数据（2 位等级 + 3 位掩码）+ 10 位纠错，再与 0x5412 异或。 */
export function formatInfoBits(ecc: QrEcc, mask: number): number {
  const data = (ECC_FORMAT_BITS[ecc] << 3) | (mask & 0x7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return (((data << 10) | rem) ^ 0x5412) & 0x7fff;
}

/** 18 位版本信息（版本 ≥7）：6 位版本号 + 12 位 BCH 纠错（生成多项式 0x1F25）。 */
export function versionInfoBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return ((version << 12) | rem) & 0x3ffff;
}

/** 写入 15 位格式信息（两份拷贝，ISO/IEC 18004 图 25）。 */
function applyFormatInfo(modules: boolean[][], size: number, ecc: QrEcc, mask: number): void {
  const bits = formatInfoBits(ecc, mask);
  const bit = (i: number): boolean => ((bits >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i += 1) modules[i]![8] = bit(i);
  modules[7]![8] = bit(6);
  modules[8]![8] = bit(7);
  modules[8]![7] = bit(8);
  for (let i = 9; i < 15; i += 1) modules[8]![14 - i] = bit(i);
  for (let i = 0; i < 8; i += 1) modules[8]![size - 1 - i] = bit(i);
  for (let i = 8; i < 15; i += 1) modules[size - 15 + i]![8] = bit(i);
}

/** 写入 18 位版本信息（版本 ≥7，两份拷贝，ISO/IEC 18004 图 26）。 */
function applyVersionInfo(modules: boolean[][], size: number, version: number): void {
  const bits = versionInfoBits(version);
  for (let i = 0; i < 18; i += 1) {
    const dark = ((bits >>> i) & 1) === 1;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    modules[b]![a] = dark;
    modules[a]![b] = dark;
  }
}

/** 功能图形：定位/分隔符、定时图形、校正图形、暗模块、格式与版本信息预留。 */
function makeFunctionMask(size: number, version: number, ecc: QrEcc): { reserved: boolean[][]; modules: boolean[][] } {
  const reserved = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean): void => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y]![x] = dark;
    reserved[y]![x] = true;
  };
  const finder = (cx: number, cy: number): void => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  for (let i = 8; i < size - 8; i += 1) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  const positions = ALIGNMENT_POSITIONS[version]!;
  for (let i = 0; i < positions.length; i += 1) {
    for (let j = 0; j < positions.length; j += 1) {
      const atTopLeft = i === 0 && j === 0;
      const atTopRight = i === positions.length - 1 && j === 0;
      const atBottomLeft = i === 0 && j === positions.length - 1;
      if (atTopLeft || atTopRight || atBottomLeft) continue;
      const cx = positions[i]!;
      const cy = positions[j]!;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  // 暗模块：ISO/IEC 18004 规定 (8, 4·version + 9) 即 (x=8, y=size-8) 恒为深色
  set(8, size - 8, true);
  // 左上格式信息预留（列 8 的 y=0..5,7,8；行 8 的 x=0..5,7,8）
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      set(i, 8, false);
      set(8, i, false);
    }
  }
  // 右上格式信息预留（行 8 的 x=size-8..size-1）
  for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, false);
  // 左下格式信息预留（列 8 的 y=size-7..size-1；不含暗模块 y=size-8）
  for (let i = 0; i < 7; i += 1) set(8, size - 7 + i, false);
  if (version >= 7) {
    for (let i = 0; i < 18; i += 1) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, false);
      set(b, a, false);
    }
  }
  applyFormatInfo(modules, size, ecc, 0);
  return { reserved, modules };
}

/** Zigzag 扫描填充数据码字位到非功能模块。 */
function mapData(bits: readonly number[], modules: boolean[][], reserved: readonly boolean[][], size: number): void {
  let idx = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert += 1) {
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        if (reserved[y]![x]) continue;
        const bit = idx < bits.length ? bits[idx]! : 0;
        modules[y]![x] = bit === 1;
        idx += 1;
      }
    }
  }
}

/** 数据掩码函数（8 种，ISO/IEC 18004 表 10）。 */
function maskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

/** 4 条惩罚规则评分（分数越低越优，ISO/IEC 18004 表 11）。 */
function penaltyScore(modules: readonly (readonly boolean[])[], size: number): number {
  let score = 0;
  for (let y = 0; y < size; y += 1) {
    let run = 1;
    for (let x = 1; x < size; x += 1) {
      if (modules[y]![x] === modules[y]![x - 1]) run += 1;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let x = 0; x < size; x += 1) {
    let run = 1;
    for (let y = 1; y < size; y += 1) {
      if (modules[y]![x] === modules[y - 1]![x]) run += 1;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const c = modules[y]![x];
      if (c === modules[y]![x + 1] && c === modules[y + 1]![x] && c === modules[y + 1]![x + 1]) score += 3;
    }
  }
  const pattern = [true, false, true, true, true, false, true, false, false, false, false];
  const check = (get: (i: number) => boolean): number => {
    let s = 0;
    for (let i = 0; i <= size - 11; i += 1) {
      let fwd = true;
      let bwd = true;
      for (let k = 0; k < 11; k += 1) {
        if (get(i + k) !== pattern[k]) fwd = false;
        if (get(i + 10 - k) !== pattern[k]) bwd = false;
      }
      if (fwd) s += 40;
      if (bwd) s += 40;
    }
    return s;
  };
  for (let y = 0; y < size; y += 1) score += check((i) => modules[y]![i]!);
  for (let x = 0; x < size; x += 1) score += check((i) => modules[i]![x]!);
  let dark = 0;
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (modules[y]![x]) dark += 1;
  const percent = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}

/**
 * 把文本编码为二维码矩阵（字节模式 UTF-8，默认纠错等级 M，版本 1–10 自动选最小版本）。
 * 内容超过版本 10 对应等级容量时抛出 Error（「二维码内容过长」）。
 */
export function encodeQr(text: string, opts: QrEncodeOptions = {}): QrMatrix {
  if (typeof text !== 'string') throw new TypeError('二维码内容必须为字符串');
  const ecc: QrEcc = opts.ecc ?? 'M';
  if (!(ecc in BLOCK_SPECS[1]!)) throw new Error(`不支持的纠错等级：${String(ecc)}`);
  const payload = utf8Bytes(text);
  const version = chooseVersion(payload.length, ecc);
  const size = 17 + 4 * version;
  const dataCodewords = encodeDataCodewords(payload, version, ecc);
  const allCodewords = interleaveWithEcc(dataCodewords, version, ecc);
  const bits: number[] = [];
  for (const byte of allCodewords) {
    for (let i = 7; i >= 0; i -= 1) bits.push((byte >>> i) & 1);
  }
  const base = makeFunctionMask(size, version, ecc);
  if (version >= 7) applyVersionInfo(base.modules, size, version);
  mapData(bits, base.modules, base.reserved, size);

  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules: boolean[][] | null = null;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = base.modules.map((row) => row.slice());
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (!base.reserved[y]![x] && maskBit(mask, x, y)) candidate[y]![x] = !candidate[y]![x];
      }
    }
    applyFormatInfo(candidate, size, ecc, mask);
    const score = penaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestModules = candidate;
    }
  }
  const modules = (bestModules ?? base.modules).map((row) => Object.freeze(row.slice()));
  return Object.freeze({ version, size, modules: Object.freeze(modules) });
}
