/**
 * CSRF 校验纯函数（蓝图 §2.4 / §2.5，沿用 v1 已验证做法并固化为规范）：
 * - 安全方法（GET/HEAD/OPTIONS）直接通过；
 * - 写请求若带 Origin：必须严格匹配站点 Host（含端口归一化）且协议与请求协议一致；
 * - 无 Origin（非浏览器客户端/老客户端）时退回 X-Requested-With: XMLHttpRequest 自定义头校验；
 * - Origin: null 或非法 Origin 一律拒绝（不退回自定义头，防绕过）。
 */

export type CsrfReason =
  | 'origin_mismatch'
  | 'origin_invalid'
  | 'protocol_mismatch'
  | 'missing_origin_and_header'
  | 'bad_requested_with';

export type CsrfResult = { ok: true } | { ok: false; reason: CsrfReason };

export interface CsrfInput {
  readonly method: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  /** 请求协议（http/https），来自 Fastify req.protocol（尊重 trustProxy）。 */
  readonly protocol?: string;
  /** 请求 Host 头（含端口，如 localhost:3000）。 */
  readonly host?: string;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function headerValue(v: string | string[] | undefined): string | undefined {
  if (Array.isArray(v)) return v[0];
  return v;
}

function defaultPort(protocol: string): string {
  return protocol === 'https:' ? '443' : '80';
}

/** 归一化 host：小写并去掉与协议一致的默认端口。 */
function normalizeHost(host: string, protocol: string): string {
  const h = host.trim().toLowerCase();
  const suffix = `:${defaultPort(protocol)}`;
  return h.endsWith(suffix) ? h.slice(0, -suffix.length) : h;
}

export function verifyCsrf(input: CsrfInput): CsrfResult {
  const method = input.method.toUpperCase();
  if (SAFE_METHODS.has(method)) return { ok: true };

  const originRaw = headerValue(input.headers.origin)?.trim();
  if (originRaw !== undefined && originRaw !== '') {
    let origin: URL;
    try {
      origin = new URL(originRaw);
    } catch {
      return { ok: false, reason: 'origin_invalid' };
    }
    if (origin.protocol !== 'http:' && origin.protocol !== 'https:') return { ok: false, reason: 'origin_invalid' };
    if (origin.origin === 'null') return { ok: false, reason: 'origin_invalid' };
    const hostHeader = input.host ?? headerValue(input.headers.host);
    if (!hostHeader) return { ok: false, reason: 'origin_mismatch' };
    const reqProtocol = (input.protocol ?? 'http').replace(/:$/, '').toLowerCase();
    const originProto = origin.protocol.replace(/:$/, '');
    if (originProto !== reqProtocol) return { ok: false, reason: 'protocol_mismatch' };
    const expected = normalizeHost(hostHeader, origin.protocol);
    const actual = normalizeHost(origin.host, origin.protocol);
    if (!actual || actual !== expected) return { ok: false, reason: 'origin_mismatch' };
    return { ok: true };
  }

  // 无 Origin：退回 X-Requested-With 自定义头（跨站表单无法携带自定义头，需预检）
  const requestedWith = headerValue(input.headers['x-requested-with'])?.trim().toLowerCase();
  if (!requestedWith) return { ok: false, reason: 'missing_origin_and_header' };
  if (requestedWith !== 'xmlhttprequest') return { ok: false, reason: 'bad_requested_with' };
  return { ok: true };
}
