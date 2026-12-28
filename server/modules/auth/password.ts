/**
 * 密码学工具（蓝图 §2.5）：异步 crypto.scrypt 显式参数 N=2^15, r=8, p=1 + timingSafeEqual。
 * 存储格式：scrypt$N=32768,r=8,p=1$<salt base64>$<hash base64>。
 * - 永不使用同步 scryptSync（避免阻塞事件循环）；
 * - 校验/改密都走同一参数；解析失败返回 false/抛错，不泄露细节；
 * - 本模块是纯函数（无 DB/网络），可在单测中直接验证参数与 timingSafeEqual 语义。
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual, randomUUID } from 'node:crypto';

export const SCRYPT_PARAMS = { N: 32768, r: 8, p: 1, keyLen: 64, saltLen: 16, maxmem: 128 * 1024 * 1024 } as const;

const SCRYPT_PREFIX = `scrypt$N=${SCRYPT_PARAMS.N},r=${SCRYPT_PARAMS.r},p=${SCRYPT_PARAMS.p}$`;
const HASH_RE = /^scrypt\$N=(\d+),r=(\d+),p=(\d+)\$([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)$/;

function scryptAsync(password: string, salt: Buffer, keyLen: number, opts: { N: number; r: number; p: number; maxmem: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keyLen, { N: opts.N, r: opts.r, p: opts.p, maxmem: opts.maxmem }, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

export interface PasswordHashOptions {
  readonly N?: number;
  readonly r?: number;
  readonly p?: number;
  readonly saltLen?: number;
  readonly keyLen?: number;
  /** 仅测试用：降低 N 以加速单测；生产路径固定使用 SCRYPT_PARAMS。 */
  readonly maxmem?: number;
}

/** 生成密码哈希（异步 scrypt，显式参数）。 */
export async function hashPassword(password: string, opts: PasswordHashOptions = {}): Promise<string> {
  const N = opts.N ?? SCRYPT_PARAMS.N;
  const r = opts.r ?? SCRYPT_PARAMS.r;
  const p = opts.p ?? SCRYPT_PARAMS.p;
  const saltLen = opts.saltLen ?? SCRYPT_PARAMS.saltLen;
  const keyLen = opts.keyLen ?? SCRYPT_PARAMS.keyLen;
  const maxmem = opts.maxmem ?? SCRYPT_PARAMS.maxmem;
  const salt = randomBytes(saltLen);
  const derived = await scryptAsync(password, salt, keyLen, { N, r, p, maxmem });
  return `scrypt$N=${N},r=${r},p=${p}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

/** 解析存储格式；格式非法返回 null（调用方按验证失败处理）。 */
export function parsePasswordHash(stored: string): { N: number; r: number; p: number; salt: Buffer; hash: Buffer } | null {
  const m = HASH_RE.exec(stored);
  if (!m) return null;
  const N = Number(m[1]);
  const r = Number(m[2]);
  const p = Number(m[3]);
  const salt = Buffer.from(m[4] ?? '', 'base64');
  const hash = Buffer.from(m[5] ?? '', 'base64');
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return null;
  if (salt.length < 8 || hash.length < 16) return null;
  if (N < 1024 || (N & (N - 1)) !== 0 || r < 1 || p < 1) return null;
  return { N, r, p, salt, hash };
}

/**
 * 校验密码：按存储参数重算并用 timingSafeEqual 比较。
 * 格式非法/密码不匹配均返回 false；不会因长度差异短路抛出。
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parsePasswordHash(stored);
  if (!parsed) return false;
  // maxmem 需覆盖 128*N*r；按存储参数动态计算，避免默认 32MB 限制误拒合法哈希
  const maxmem = Math.max(SCRYPT_PARAMS.maxmem, 128 * parsed.N * parsed.r * 2);
  let derived: Buffer;
  try {
    derived = await scryptAsync(password, parsed.salt, parsed.hash.length, { N: parsed.N, r: parsed.r, p: parsed.p, maxmem });
  } catch {
    return false;
  }
  if (derived.length !== parsed.hash.length) return false;
  return timingSafeEqual(derived, parsed.hash);
}

/**
 * 固定耗时假校验：用户不存在时也执行一次同等参数 scrypt，避免用户名枚举时序差异。
 * 返回恒为 false。
 */
export async function verifyDummyPassword(password: string): Promise<false> {
  const salt = Buffer.alloc(SCRYPT_PARAMS.saltLen, 7);
  try {
    const derived = await scryptAsync(password, salt, SCRYPT_PARAMS.keyLen, SCRYPT_PARAMS);
    const expected = Buffer.alloc(SCRYPT_PARAMS.keyLen, 0);
    // 恒执行一次定时安全比较以保持与真实校验一致的耗时特征；结果恒为 false。
    void timingSafeEqual(derived, expected);
    return false;
  } catch {
    return false;
  }
}

/** 判断存储哈希是否使用了当前规范参数（用于未来参数升级检测）。 */
export function isCurrentScryptParams(stored: string): boolean {
  return stored.startsWith(SCRYPT_PREFIX);
}

/** 生成会话 token（32 字节随机，base64url）与会话 ID。 */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function generateSessionId(): string {
  return `SES-${randomUUID()}`;
}
