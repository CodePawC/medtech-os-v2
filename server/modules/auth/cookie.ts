/** 会话 Cookie 选项（蓝图 §2.4：HttpOnly; Secure; SameSite=Lax）。 */
export interface SessionCookieEnv {
  readonly APP_ENV: string;
  readonly APP_BASE_URL: string;
}

export const SESSION_COOKIE_NAME = 'session';

export function sessionCookieOptions(
  _env: SessionCookieEnv,
  maxAgeSeconds: number,
): { httpOnly: true; secure: true; sameSite: 'lax'; path: string; maxAge: number } {
  // Secure 始终开启（蓝图硬要求）；浏览器对 http://localhost 的 Secure Cookie 放行（Chromium/Firefox 规范行为），
  // 本地 e2e 因此可正常携带；生产经 HTTPS 入口访问。
  return { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: Math.max(0, Math.floor(maxAgeSeconds)) };
}

/** 清除会话 Cookie：属性与写入时一致（HttpOnly; Secure; SameSite=Lax; Path=/），浏览器才会真正删除。 */
export function sessionCookieClearOptions(): { httpOnly: true; secure: true; sameSite: 'lax'; path: string } {
  return { httpOnly: true, secure: true, sameSite: 'lax', path: '/' };
}
