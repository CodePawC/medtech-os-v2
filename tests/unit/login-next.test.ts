import { describe, it, expect } from 'vitest';
import { safeNextPath } from '../../server/modules/auth/pages.js';
import { loginFormSchema, loginQuerySchema } from '../../server/modules/auth/schema.js';

/**
 * 登录后回跳目标安全校验（防开放重定向）：
 * - 仅接受单个 `/` 开头的站内相对路径；`//evil`、`https://evil`、`/\evil`、换行/控制字符、
 *   协议/冒号前缀、`/login*`（避免登录循环）、`/api/*` 一律回退 `/`。
 * - 查询串中的冒号（如 `?t=12:00`）允许；路径部分的冒号拒绝。
 */
describe('auth/login next 回跳安全校验（safeNextPath）', () => {
  it('合法站内相对路径原样保留（含查询串/锚点/中文编码）', () => {
    expect(safeNextPath('/')).toBe('/');
    expect(safeNextPath('/approvals')).toBe('/approvals');
    expect(safeNextPath('/approvals?type=all&page=2')).toBe('/approvals?type=all&page=2');
    expect(safeNextPath('/approvals/APR-00000000000000000000#timeline')).toBe('/approvals/APR-00000000000000000000#timeline');
    expect(safeNextPath('/approvals?q=%E5%BD%B1%E5%83%8F')).toBe('/approvals?q=%E5%BD%B1%E5%83%8F');
    expect(safeNextPath('/approvals?t=12:00')).toBe('/approvals?t=12:00');
  });

  it('开放重定向/协议/反斜杠/换行/登录循环/API 前缀一律回退 `/`', () => {
    const bad = [
      undefined,
      null,
      123,
      {},
      '',
      'approvals',
      '//evil.com',
      '//evil.com/approvals',
      'https://evil.com',
      'http://evil.com/approvals',
      'javascript:alert(1)',
      '/\\evil.com',
      '\\\\evil.com',
      '/approvals\\..\\evil',
      '/approvals\r\nLocation: https://evil.com',
      '/approvals\n',
      '/approvals\u0000',
      '/login',
      '/login?next=/approvals',
      '/login/extra',
      '/api/',
      '/api/v2/approvals',
      ':' + '/approvals',
      '/a:b',
      '/' + 'x'.repeat(512),
    ];
    for (const raw of bad) {
      expect(safeNextPath(raw), `raw=${String(raw)}`).toBe('/');
    }
  });

  it('schema：loginQuerySchema / loginFormSchema 接受可选 next，仍拒绝未知字段；表单 next 限 512 字符', () => {
    expect(loginQuerySchema.safeParse({}).success).toBe(true);
    expect(loginQuerySchema.safeParse({ next: '/approvals' }).success).toBe(true);
    // query 的 next 由 pages.ts 的 nextForVm/safeNextPath 校验（超长/非法静默回退为空，不 400）
    expect(loginQuerySchema.safeParse({ next: 'x'.repeat(513) }).success).toBe(true);
    expect(loginQuerySchema.safeParse({ next: '/approvals', evil: '1' }).success).toBe(false);

    expect(loginFormSchema.safeParse({ username: 'admin', password: 'x' }).success).toBe(true);
    expect(loginFormSchema.safeParse({ username: 'admin', password: 'x', next: '/approvals' }).success).toBe(true);
    expect(loginFormSchema.safeParse({ username: 'admin', password: 'x', next: 'x'.repeat(513) }).success).toBe(false);
    expect(loginFormSchema.safeParse({ username: 'admin', password: 'x', next: '/approvals', evil: '1' }).success).toBe(false);
  });
});
