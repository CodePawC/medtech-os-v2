/** PII 脱敏纯函数：日志/响应统一使用；S2 接入权限判断后按权限返回明文。 */

export function maskPhone(value: string | null | undefined): string {
  if (!value) return '';
  const digits = value.trim();
  if (digits.length < 7) return '***';
  return `${digits.slice(0, 3)}****${digits.slice(-4)}`;
}

export function maskIdCard(value: string | null | undefined): string {
  if (!value) return '';
  const v = value.trim();
  if (v.length < 8) return '***';
  return `${v.slice(0, 4)}**********${v.slice(-2)}`;
}

export function maskName(value: string | null | undefined): string {
  if (!value) return '';
  const v = value.trim();
  if (v.length <= 1) return v;
  return `${v[0]}${'*'.repeat(v.length - 1)}`;
}

/** 金额脱敏：不泄露任何数字位，仅保留货币符号占位（金额按权限脱敏）。 */
export function maskMoney(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '***';
  return '¥ ****';
}

/** 通用键名脱敏（递归）：键名命中敏感清单时替换值。 */
const SENSITIVE_KEY = /(password|passwd|secret|token|authorization|cookie|idcard|id_card|phone|mobile)/i;

export function maskPiiDeep<T>(input: T): T {
  if (Array.isArray(input)) return input.map((v) => maskPiiDeep(v)) as unknown as T;
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? '***' : maskPiiDeep(v);
    }
    return out as T;
  }
  return input;
}
