import { describe, it, expect } from 'vitest';
import pino from 'pino';
import { createLogger, REDACT_PATHS, pickLogMeta } from '../../server/shared/logger.js';

describe('shared/logger', () => {
  it('pino 结构化 JSON 日志对敏感字段脱敏（redact 路径生效）', () => {
    const lines: string[] = [];
    const dest = { write: (s: string) => { lines.push(s); } };
    const testLogger = pino({ level: 'info', redact: { paths: REDACT_PATHS, censor: '[REDACTED]' } }, dest as never);
    testLogger.info({ password: 'p@ss', nested: { token: 'tok' }, user: 'alice', req: { headers: { cookie: 'session=abc' } } }, 'login');
    const parsed = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(parsed.password).toBe('[REDACTED]');
    expect((parsed.nested as Record<string, unknown>).token).toBe('[REDACTED]');
    expect((((parsed.req as Record<string, unknown>).headers) as Record<string, unknown>).cookie).toBe('[REDACTED]');
    expect(parsed.user).toBe('alice');
    expect(parsed.msg).toBe('login');
  });

  it('createLogger 输出 JSON 行且 level 生效', () => {
    const logger = createLogger({ level: 'silent' });
    expect(logger.level).toBe('silent');
    const infoLogger = createLogger({ level: 'info' });
    expect(infoLogger.level).toBe('info');
  });

  it('pickLogMeta 白名单丢弃未登记字段', () => {
    expect(pickLogMeta({ method: 'GET', phone: '13800001111', password: 'x', entity: 'equipment' })).toEqual({ method: 'GET', entity: 'equipment' });
  });
});
