import { describe, it, expect } from 'vitest';
import { AppError, badRequest, unauthorized, forbidden, notFound, conflict, unprocessable, internal, isUniqueViolation, isRetryablePgError, ERROR_CODES } from '../../server/shared/errors.js';
import { ok, fail } from '../../server/shared/response.js';
import { maskPhone, maskIdCard, maskName, maskPiiDeep } from '../../server/shared/pii.js';
import { hasPermission, ANONYMOUS } from '../../server/shared/rbac.js';
import { paginationQuerySchema, toOffset, idParamSchema } from '../../server/shared/pagination.js';
import { sha256Hex, stableHash, stableStringify, shortId } from '../../server/shared/hash.js';
import { pickLogMeta, LOG_META_ALLOWLIST } from '../../server/shared/logger.js';

describe('shared/errors + response', () => {
  it('AppError 状态码与错误码映射符合蓝图 §2.4', () => {
    expect(badRequest('X', 'bad').status).toBe(400);
    expect(unauthorized().status).toBe(401);
    expect(forbidden().status).toBe(403);
    expect(notFound().status).toBe(404);
    expect(conflict(ERROR_CODES.VERSION_CONFLICT, 'v').status).toBe(409);
    expect(unprocessable(ERROR_CODES.STATE_GUARD_FAILED, 'g').status).toBe(422);
    expect(internal().status).toBe(500);
    expect(internal().message).toBe('服务器内部错误');
  });

  it('AppError.toBody 保留 details（可选）', () => {
    const e = new AppError('CODE', 409, '冲突', { expected: 2 });
    expect(e.toBody()).toEqual({ code: 'CODE', message: '冲突', details: { expected: 2 } });
    expect(notFound().toBody()).toEqual({ code: ERROR_CODES.NOT_FOUND, message: '资源不存在' });
  });

  it('成功/失败统一响应包', () => {
    expect(ok({ a: 1 })).toEqual({ success: true, data: { a: 1 } });
    expect(ok([1], { page: 1, pageSize: 20, total: 1 })).toEqual({ success: true, data: [1], meta: { page: 1, pageSize: 20, total: 1 } });
    expect(fail({ code: 'X', message: 'm' })).toEqual({ success: false, error: { code: 'X', message: 'm' } });
  });

  it('pg 错误判定辅助', () => {
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
    expect(isUniqueViolation({ code: '23503' })).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isRetryablePgError({ code: '40001' })).toBe(true);
    expect(isRetryablePgError({ code: '40P01' })).toBe(true);
    expect(isRetryablePgError({ code: '42501' })).toBe(false);
  });
});

describe('shared/pii', () => {
  it('手机号/身份证/姓名脱敏', () => {
    expect(maskPhone('13800001111')).toBe('138****1111');
    expect(maskPhone('')).toBe('');
    expect(maskPhone('123')).toBe('***');
    expect(maskIdCard('110101199001011234')).toBe('1101**********34');
    expect(maskIdCard('1')).toBe('***');
    expect(maskName('张三')).toBe('张*');
    expect(maskName('张')).toBe('张');
  });

  it('maskPiiDeep 递归替换敏感键', () => {
    const out = maskPiiDeep({ user: { name: 'x', phone: '13800001111', password: 'p' }, list: [{ token: 't', ok: 1 }] });
    expect(out).toEqual({ user: { name: 'x', phone: '***', password: '***' }, list: [{ token: '***', ok: 1 }] });
  });
});

describe('shared/rbac + pagination + hash + logger', () => {
  it('权限点检查', () => {
    expect(hasPermission({ userId: 'u', role: 'r', permissions: ['equipment:read'] }, 'equipment:read')).toBe(true);
    expect(hasPermission(ANONYMOUS, 'equipment:read')).toBe(false);
  });

  it('分页默认 20、最大 200、拒绝未知字段', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(paginationQuerySchema.safeParse({ pageSize: 201 }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ page: 1, extra: 'x' }).success).toBe(false);
    expect(toOffset({ page: 3, pageSize: 20 })).toBe(40);
    expect(idParamSchema.safeParse({ id: 'EQ-0001' }).success).toBe(true);
    expect(idParamSchema.safeParse({ id: 'a b' }).success).toBe(false);
  });

  it('哈希稳定且不依赖键顺序', () => {
    expect(sha256Hex('abc')).toHaveLength(64);
    expect(stableHash({ a: 1, b: [1, 2] })).toBe(stableHash({ b: [1, 2], a: 1 }));
    expect(stableStringify({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
    expect(shortId('w-')).toMatch(/^w-/);
  });

  it('日志元数据白名单：丢弃未登记字段（防敏感信息入日志）', () => {
    const picked = pickLogMeta({ method: 'GET', url: '/x', phone: '13800001111', password: 'secret', cookie: 'session=abc', command: 'c' });
    expect(picked).toEqual({ method: 'GET', url: '/x', command: 'c' });
    expect(LOG_META_ALLOWLIST).toContain('requestId');
    expect(LOG_META_ALLOWLIST).not.toContain('phone');
  });
});
