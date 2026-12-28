import { z } from 'zod';
import { PAGINATION } from '../config/constants.js';

/** 分页 query schema：默认 20，最大 200，拒绝未知字段（strict）。 */
export const paginationQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(PAGINATION.defaultPage),
    pageSize: z.coerce.number().int().min(1).max(PAGINATION.maxPageSize).default(PAGINATION.defaultPageSize),
  })
  .strict();

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export function toOffset(q: PaginationQuery): number {
  return (q.page - 1) * q.pageSize;
}

/** 通用 ID 参数（业务主键 TEXT，沿用 EQ-xxxx / WO-xxxx）。 */
export const idParamSchema = z
  .object({
    id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_.:-]+$/),
  })
  .strict();
