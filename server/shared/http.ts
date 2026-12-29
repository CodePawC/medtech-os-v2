import type { FastifyReply, FastifyRequest } from 'fastify';
import { ERROR_CODES } from './errors.js';
import { fail } from './response.js';

/** 统一 404：JSON API 返回失败包；页面路由返回纯文本 404（避免泄露内部信息）。 */
export function registerNotFoundHandler(req: FastifyRequest, reply: FastifyReply): void {
  reply.header('Cache-Control', 'no-store');
  if (req.url.startsWith('/api/')) {
    void reply.status(404).send(fail({ code: ERROR_CODES.NOT_FOUND, message: '资源不存在' }));
    return;
  }
  void reply.status(404).type('text/plain; charset=utf-8').send('404 Not Found');
}
