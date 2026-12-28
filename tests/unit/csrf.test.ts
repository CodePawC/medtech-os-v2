import { describe, it, expect } from 'vitest';
import { verifyCsrf } from '../../server/shared/csrf.js';

const H = (extra: Record<string, string> = {}): Record<string, string> => extra;

describe('shared/csrf（Origin 严格匹配 + 无 Origin 退回 X-Requested-With）', () => {
  it('安全方法（GET/HEAD/OPTIONS）直接通过', () => {
    expect(verifyCsrf({ method: 'GET', headers: {} })).toEqual({ ok: true });
    expect(verifyCsrf({ method: 'head', headers: {} })).toEqual({ ok: true });
    expect(verifyCsrf({ method: 'OPTIONS', headers: {} })).toEqual({ ok: true });
  });

  it('Origin 与 Host 严格匹配（同协议 + 同主机 + 端口归一化）通过', () => {
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'http://localhost:3000', host: 'localhost:3000' }), protocol: 'http' })).toEqual({ ok: true });
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'https://10.200.0.30:8443', host: '10.200.0.30:8443' }), protocol: 'https' })).toEqual({ ok: true });
    // 默认端口归一化：Origin 省略 :80 而 Host 带 :80
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'http://example.test', host: 'example.test:80' }), protocol: 'http' })).toEqual({ ok: true });
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'https://example.test:443', host: 'example.test' }), protocol: 'https' })).toEqual({ ok: true });
  });

  it('Origin 主机或端口不一致 → origin_mismatch', () => {
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'http://evil.test', host: 'localhost:3000' }), protocol: 'http' })).toEqual({ ok: false, reason: 'origin_mismatch' });
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'http://localhost:3001', host: 'localhost:3000' }), protocol: 'http' })).toEqual({ ok: false, reason: 'origin_mismatch' });
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'http://localhost:3000', host: 'localhost:3000.evil.test' }), protocol: 'http' })).toEqual({ ok: false, reason: 'origin_mismatch' });
  });

  it('协议不一致 → protocol_mismatch（http Origin 发到 https 请求或反之）', () => {
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'http://localhost:3000', host: 'localhost:3000' }), protocol: 'https' })).toEqual({ ok: false, reason: 'protocol_mismatch' });
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'https://localhost:3000', host: 'localhost:3000' }), protocol: 'http' })).toEqual({ ok: false, reason: 'protocol_mismatch' });
  });

  it('Origin: null / 非法 URL / 非 http(s) 协议 → origin_invalid', () => {
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'null', host: 'localhost:3000' }), protocol: 'http' })).toEqual({ ok: false, reason: 'origin_invalid' });
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'not a url', host: 'localhost:3000' }), protocol: 'http' })).toEqual({ ok: false, reason: 'origin_invalid' });
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'file:///etc/passwd', host: 'localhost' }), protocol: 'http' })).toEqual({ ok: false, reason: 'origin_invalid' });
  });

  it('无 Origin：X-Requested-With: XMLHttpRequest 通过（大小写不敏感）', () => {
    expect(verifyCsrf({ method: 'POST', headers: H({ 'x-requested-with': 'XMLHttpRequest', host: 'localhost:3000' }), protocol: 'http' })).toEqual({ ok: true });
    expect(verifyCsrf({ method: 'DELETE', headers: H({ 'x-requested-with': 'xmlhttprequest' }), protocol: 'http' })).toEqual({ ok: true });
  });

  it('无 Origin 且缺 X-Requested-With → missing_origin_and_header；值错误 → bad_requested_with', () => {
    expect(verifyCsrf({ method: 'POST', headers: H({ host: 'localhost:3000' }), protocol: 'http' })).toEqual({ ok: false, reason: 'missing_origin_and_header' });
    expect(verifyCsrf({ method: 'POST', headers: H({ 'x-requested-with': 'fetch' }), protocol: 'http' })).toEqual({ ok: false, reason: 'bad_requested_with' });
  });

  it('Origin 不匹配时不退回 X-Requested-With（防绕过）', () => {
    expect(
      verifyCsrf({ method: 'POST', headers: H({ origin: 'http://evil.test', host: 'localhost:3000', 'x-requested-with': 'XMLHttpRequest' }), protocol: 'http' }),
    ).toEqual({ ok: false, reason: 'origin_mismatch' });
  });

  it('Origin 缺失且无 Host 头 → origin_mismatch', () => {
    expect(verifyCsrf({ method: 'POST', headers: H({ origin: 'http://localhost:3000' }), protocol: 'http' })).toEqual({ ok: false, reason: 'origin_mismatch' });
  });

  it('数组头取第一个值；host 参数优先于 headers.host', () => {
    expect(verifyCsrf({ method: 'POST', headers: { origin: ['http://localhost:3000'], 'x-requested-with': ['XMLHttpRequest'] }, protocol: 'http', host: 'localhost:3000' })).toEqual({ ok: true });
  });

  it('回归：反代必须保留端口（$http_host）——Host 丢端口时 Origin 含非默认端口 → origin_mismatch', () => {
    // nginx 使用 `proxy_set_header Host $host;` 时 Host 变为 10.200.0.30（丢 8443），而浏览器 Origin 为 https://10.200.0.30:8443
    expect(
      verifyCsrf({ method: 'POST', headers: H({ origin: 'https://10.200.0.30:8443', host: '10.200.0.30' }), protocol: 'https' }),
    ).toEqual({ ok: false, reason: 'origin_mismatch' });
    // 使用 `proxy_set_header Host $http_host;` 保留端口后通过
    expect(
      verifyCsrf({ method: 'POST', headers: H({ origin: 'https://10.200.0.30:8443', host: '10.200.0.30:8443' }), protocol: 'https' }),
    ).toEqual({ ok: true });
  });
});
