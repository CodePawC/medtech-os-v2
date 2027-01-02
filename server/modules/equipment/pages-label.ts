/**
 * equipment 二维码标牌 SSR 页面（P7-E，薄入口：VM 在 service 预计算，模板只展示）：
 * - GET /equipment/:id/label 设备资产标牌打印页（QR SVG + 设备信息 + 打印按钮 data-print-trigger）
 * 注意：必须注册在 /equipment/:id 之前（pages.ts 在 registerEquipmentBatchPages 之后调用本函数）。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import type { EquipmentService } from './service.js';

export interface EquipmentPagesDeps {
  readonly equipmentService: EquipmentService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

type PageReply = {
  status: (code: number) => PageReply;
  header: (k: string, v: string) => PageReply;
  view: (t: string, vm: Record<string, unknown>, o: Record<string, unknown>) => unknown;
  type: (t: string) => PageReply;
  send: (b: string) => unknown;
  redirect: (url: string, code?: number) => unknown;
};

function statusOf(err: unknown, fallback: number): number {
  const s = (err as { status?: number }).status;
  return typeof s === 'number' && s >= 400 && s < 600 ? s : fallback;
}

function messageOf(err: unknown, fallback: string): string {
  const msg = (err as { message?: string }).message;
  return msg || fallback;
}

function baseVm(env: Pick<AppEnv, 'APP_ENV'> | undefined, title: string): Record<string, unknown> {
  return {
    title,
    appVersion: '0.1.0',
    environment: env?.APP_ENV ?? 'unknown',
    showNoticesNav: true,
    showWorkordersNav: true,
    navKey: 'equipment',
    assets: {
      css: '/public/css/tokens.css',
      approvalsCss: '/public/css/approvals.css',
      equipmentCss: '/public/css/equipment.css',
      equipmentBatchCss: '/public/css/equipment-label.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

const NO_STORE = 'no-store';
const LOOSE_QUERY = { querystring: z.unknown() } as const;

export async function registerEquipmentLabelPages(app: AppInstance, deps: EquipmentPagesDeps): Promise<void> {
  const svc = deps.equipmentService;
  const env = deps.env ?? app.env;
  const viewPage = (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number): unknown => {
    const target = code === undefined ? reply : reply.status(code);
    target.header('Cache-Control', NO_STORE);
    return target.view(template, vm, { layout: 'layouts/base' });
  };
  const notFoundView = (reply: PageReply, code: number, title: string, message: string, backHref: string): unknown =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, title), message, backHref }, code);

  app.get(
    '/equipment/:id/label',
    {
      config: { permission: PERMISSIONS.EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 设备二维码标牌打印页', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.labelPage(id);
        return viewPage(reply, 'pages/equipment-label', { ...baseVm(env, '打印标牌 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '设备不存在 · MEDTECH OS v2', messageOf(err, '设备台账记录不存在'), '/equipment');
        throw err;
      }
    },
  );
}
