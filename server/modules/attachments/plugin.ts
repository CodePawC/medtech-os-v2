/** multipart 插件注册（独立 helper，保持 app.ts ≤150 行）：显式限制单文件 10MB / 1 文件 / 8 字段 / 10 分片。 */
import fastifyMultipart from '@fastify/multipart';
import type { AppInstance } from '../../shared/types.js';
import { ATTACHMENT_MAX_BYTES } from '../../shared/attachment-validation.js';

export async function registerMultipart(app: AppInstance): Promise<void> {
  await app.register(fastifyMultipart, {
    limits: { fileSize: ATTACHMENT_MAX_BYTES, files: 1, fields: 8, parts: 10 },
  });
}
