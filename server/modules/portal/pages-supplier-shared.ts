/**
 * portal SSR 供应商自助页面共享依赖与助手（pages-supplier.ts / pages-supplier-docs.ts 复用）。
 */
import type { AppEnv } from '../../config/env.js';
import { emptyQuerySchema } from './schema.js';
import {
  statusOf,
  messageOf,
  type FormRequest,
  type PageReply,
  type ViewPageFn,
  type ErrorViewFn,
  type BaseVmFn,
} from './page-types.js';
import { supplierNav, type LinkVm } from './page-model.js';
import type { AnnouncementView } from './schema.js';
import type { PortalService } from './service.js';
import type { PortalSupplierService } from './service-supplier.js';

export interface PortalSupplierPageDeps {
  readonly portalService: PortalService;
  readonly portalSupplierService: PortalSupplierService;
  readonly baseVm: BaseVmFn;
  readonly viewPage: ViewPageFn;
  readonly errorView: ErrorViewFn;
  readonly env?: { readonly APP_ENV?: string };
  readonly isFormPost: (req: FormRequest) => boolean;
  readonly reqCtx: (req: FormRequest) => { ip?: string; requestId?: string; idempotencyKey?: string };
}

export const FORM_QUERY = { querystring: emptyQuerySchema } as const;
export const PAGE_LIMIT = 20;

export interface SupplierAnnouncementVm {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly categoryLabel: string;
  readonly publishAtLabel: string;
  readonly isPinned: boolean;
}

export function toSupplierAnnouncementVm(v: AnnouncementView): SupplierAnnouncementVm {
  return {
    id: v.id,
    title: v.title,
    summary: v.summary,
    categoryLabel: v.categoryLabel,
    publishAtLabel: v.publishAt ?? '—',
    isPinned: v.isPinned,
  };
}

export function pageOf(query: unknown): { page: number; pageSize: number; q: string; status: string } {
  const q = (query ?? {}) as Record<string, unknown>;
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || PAGE_LIMIT));
  const text = typeof q.q === 'string' ? q.q.trim().slice(0, 100) : '';
  const status = typeof q.status === 'string' ? q.status.trim().slice(0, 32) : '';
  return { page, pageSize, q: text, status };
}

export function navFor(active: string): LinkVm[] {
  return supplierNav(active);
}

/** 绑定失败统一页面：未绑定 409 / 暂停 403 / 其他 4xx。 */
export function bindingError(errorView: ErrorViewFn, reply: PageReply, err: unknown, backHref: string): unknown {
  return errorView(reply, statusOf(err, 409), '供应商协同不可用 · MEDTECH OS v2', messageOf(err, '当前账号未绑定供应商协同身份'), backHref);
}
