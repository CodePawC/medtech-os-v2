import fastifyHelmet from '@fastify/helmet';
import type { AppEnv } from './config/env.js';
import type { AppServer } from './shared/types.js';

/**
 * 安全响应头（蓝图 §2.5 / s1-gates §3）：CSP 不含 unsafe-inline / unsafe-eval。
 * 由 app.ts 在装配早期调用，保持与插件注册顺序一致。
 */
export async function registerSecurity(app: AppServer, env: AppEnv): Promise<void> {
  await app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
    crossOriginEmbedderPolicy: false,
    // 不注入 upgrade-insecure-requests（纯内网 HTTP 本地开发；生产由 nginx 负责 HSTS/HTTPS）
    hsts: env.APP_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: false } : false,
    xFrameOptions: { action: 'deny' },
    // Origin 头在跨站/部分导航场景受 Referrer-Policy 影响（no-referrer 会使浏览器发送 Origin: null）。
    // 使用 same-origin 保持同源写请求携带真实 Origin（严格匹配站点 Host 的前提）；跨源请求仍只发送 origin。
    referrerPolicy: { policy: 'same-origin' },
  });
  // 统一补充 Permissions-Policy（蓝图 §2.5）
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  });
}
