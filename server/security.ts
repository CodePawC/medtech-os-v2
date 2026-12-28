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
    referrerPolicy: { policy: 'no-referrer' },
  });
  // 统一补充 Permissions-Policy（蓝图 §2.5）
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  });
}
