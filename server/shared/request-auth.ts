/**
 * 请求级登录主体存储（WeakMap，随请求生命周期回收）：
 * - guard 中间件认证通过后写入；
 * - 路由/service 通过 getPrincipal(req) 读取（避免在 FastifyRequest 上做全局类型增强）。
 */
import type { FastifyRequest } from 'fastify';
import type { Principal } from './rbac.js';

export interface RequestPrincipal extends Principal {
  readonly sessionId: string;
  readonly username: string;
  readonly displayName: string;
  readonly mustChangePassword: boolean;
}

const store = new WeakMap<object, RequestPrincipal>();

export function setPrincipal(req: FastifyRequest, principal: RequestPrincipal): void {
  store.set(req, principal);
}

export function getPrincipal(req: FastifyRequest): RequestPrincipal | undefined {
  return store.get(req);
}

export function requirePrincipal(req: FastifyRequest): RequestPrincipal {
  const p = store.get(req);
  if (!p) throw new Error('principal not set: route must declare a non-public permission');
  return p;
}
