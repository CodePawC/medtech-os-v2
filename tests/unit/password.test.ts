import { describe, it, expect } from 'vitest';
import {
  SCRYPT_PARAMS,
  hashPassword,
  parsePasswordHash,
  verifyPassword,
  verifyDummyPassword,
  isCurrentScryptParams,
  generateSessionToken,
  generateSessionId,
} from '../../server/modules/auth/password.js';
import { validatePasswordStrength } from '../../server/modules/auth/password-policy.js';
import { sessionCookieOptions, SESSION_COOKIE_NAME } from '../../server/modules/auth/cookie.js';
import { AUTH_ERROR_CODES } from '../../server/modules/auth/constants.js';
import { ERROR_CODES } from '../../server/shared/errors.js';
import { DEFAULT_ADMIN } from '../../server/db/seed-data.js';

describe('auth/password（异步 scrypt 显式参数 + timingSafeEqual）', () => {
  it('SCRYPT_PARAMS 符合蓝图 §2.5：N=2^15, r=8, p=1', () => {
    expect(SCRYPT_PARAMS.N).toBe(32768);
    expect(SCRYPT_PARAMS.r).toBe(8);
    expect(SCRYPT_PARAMS.p).toBe(1);
    expect(SCRYPT_PARAMS.keyLen).toBe(64);
    expect(SCRYPT_PARAMS.saltLen).toBe(16);
  });

  it('默认参数哈希格式为 scrypt$N=32768,r=8,p=1$salt$hash，校验正确/错误密码', async () => {
    const stored = await hashPassword('Corr3ct#Horse-Battery');
    expect(stored).toMatch(/^scrypt\$N=32768,r=8,p=1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(isCurrentScryptParams(stored)).toBe(true);
    const parsed = parsePasswordHash(stored);
    expect(parsed?.N).toBe(32768);
    expect(parsed?.salt.length).toBe(16);
    expect(parsed?.hash.length).toBe(64);
    expect(await verifyPassword('Corr3ct#Horse-Battery', stored)).toBe(true);
    expect(await verifyPassword('wrong-password', stored)).toBe(false);
  });

  it('同一密码两次哈希盐不同（随机盐）', async () => {
    const a = await hashPassword('Same#Password-123', { N: 1024 });
    const b = await hashPassword('Same#Password-123', { N: 1024 });
    expect(a).not.toBe(b);
    expect(await verifyPassword('Same#Password-123', a)).toBe(true);
    expect(await verifyPassword('Same#Password-123', b)).toBe(true);
  });

  it('parsePasswordHash 拒绝非法格式/非 2 的幂 N/过短盐或哈希', () => {
    expect(parsePasswordHash('')).toBeNull();
    expect(parsePasswordHash('plain-text')).toBeNull();
    expect(parsePasswordHash('scrypt$N=32768,r=8,p=1$short$short')).toBeNull();
    expect(parsePasswordHash('scrypt$N=1000,r=8,p=1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==')).toBeNull();
    expect(parsePasswordHash('scrypt$N=32768,r=0,p=1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==')).toBeNull();
  });

  it('verifyPassword 对格式非法哈希返回 false（不抛错）', async () => {
    expect(await verifyPassword('x', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$N=32768,r=8,p=1$bad$bad')).toBe(false);
  });

  it('verifyDummyPassword 恒返回 false（用户不存在时固定耗时假校验）', async () => {
    expect(await verifyDummyPassword('anything')).toBe(false);
  });

  it('isCurrentScryptParams 识别旧参数哈希', async () => {
    const old = await hashPassword('Old#Password-123', { N: 1024 });
    expect(isCurrentScryptParams(old)).toBe(false);
    expect(await verifyPassword('Old#Password-123', old)).toBe(true);
  });

  it('会话 token 为 32 字节随机 base64url；会话 ID 为 SES-<uuid>', () => {
    const t1 = generateSessionToken();
    const t2 = generateSessionToken();
    expect(t1).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(t1).not.toBe(t2);
    expect(generateSessionId()).toMatch(/^SES-[0-9a-f-]{36}$/);
  });

  it('种子默认管理员哈希与初始口令 Medtech#Init2026 匹配（首次登录强制改密）', async () => {
    expect(DEFAULT_ADMIN.passwordHash.startsWith('scrypt$N=32768,r=8,p=1$')).toBe(true);
    expect(isCurrentScryptParams(DEFAULT_ADMIN.passwordHash)).toBe(true);
    expect(await verifyPassword(DEFAULT_ADMIN.initialPasswordHint, DEFAULT_ADMIN.passwordHash)).toBe(true);
    expect(await verifyPassword('wrong', DEFAULT_ADMIN.passwordHash)).toBe(false);
  });
});

describe('auth/password-policy + cookie + error codes', () => {
  it('密码强度：≥12 位且至少三类字符，拒绝常见弱词', () => {
    expect(validatePasswordStrength('short')).toContain('至少 12 位');
    expect(validatePasswordStrength('alllowercaseletters')).toContain('至少三类');
    expect(validatePasswordStrength('Abcdef123456')).toContain('过于简单');
    expect(validatePasswordStrength('Password#2026x')).toContain('过于简单');
    expect(validatePasswordStrength('Str0ng!Passphrase#2026')).toBeNull();
  });

  it('会话 Cookie 固定 HttpOnly; Secure; SameSite=Lax; Path=/；maxAge 取整且不为负', () => {
    const opts = sessionCookieOptions({ APP_ENV: 'test', APP_BASE_URL: 'http://localhost:3000' }, 3600.9);
    expect(opts).toEqual({ httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 3600 });
    expect(sessionCookieOptions({ APP_ENV: 'production', APP_BASE_URL: 'https://x' }, -5).maxAge).toBe(0);
    expect(SESSION_COOKIE_NAME).toBe('session');
  });

  it('认证错误码全局唯一且与 shared/errors.ts 登记一致', () => {
    const authCodes = Object.values(AUTH_ERROR_CODES);
    expect(new Set(authCodes).size).toBe(authCodes.length);
    for (const code of authCodes) {
      expect(ERROR_CODES[code as keyof typeof ERROR_CODES], `ERROR_CODES 缺少 ${code}`).toBe(code);
    }
    const registeredAuth = Object.keys(ERROR_CODES).filter((k) => k.startsWith('AUTH_'));
    expect(registeredAuth.sort()).toEqual([...authCodes].sort());
    expect(authCodes).toEqual(
      expect.arrayContaining(['AUTH_INVALID_CREDENTIALS', 'AUTH_ACCOUNT_LOCKED', 'AUTH_SESSION_INVALID', 'AUTH_CSRF_FAILED', 'AUTH_PASSWORD_CHANGE_REQUIRED']),
    );
  });
});
