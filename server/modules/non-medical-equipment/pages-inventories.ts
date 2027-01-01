/**
 * non-medical-equipment SSR 页面（盘点单）：列表/新建/详情与开始/完成/取消动作、盘点明细登记。
 * 薄入口：视图模型在 page-service / page-model 预计算，模板只做展示循环。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import {
  inventoryActionFormSchema,
  inventoryFormSchema,
  inventoryItemFormSchema,
  inventoryListPageQuerySchema,
  type InventoryListPageQuery,
} from './schema-forms.js';
import { emptyQuerySchema, dropEmptyStrings } from './schema-common.js';
import type { NmeFormVm } from './page-model-forms.js';
import {
  baseVm,
  isFormPost,
  makeNmePageKit,
  messageOf,
  refillForm,
  reqCtx,
  statusOf,
  type FormRequest,
  type NmePagesDeps,
} from './pages-helpers.js';

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
const LOOSE_QUERY = { querystring: z.unknown() } as const;
const DEFAULT_QUERY: InventoryListPageQuery = { page: 1, pageSize: 20 };
const BASE = `/non-medical-equipment/inventories`;
const CREATE_ERR = '请检查必填项（盘点标题 1–200 字；备注最多 1000 字）';

export async function registerNonMedicalEquipmentInventoryPages(app: AppInstance, deps: NmePagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeNmePageKit(env);

  app.get(
    BASE,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 非医设备盘点单列表（筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = inventoryListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query: InventoryListPageQuery = parsed.success ? parsed.data : DEFAULT_QUERY;
      const vm = await svc.inventoryListPage(principal, query);
      return viewPage(reply, 'pages/non-medical-equipment-inventory-list', { ...baseVm(env, '非医设备盘点 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    `${BASE}/new`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建盘点单表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newInventoryPage(principal);
      return viewPage(reply, 'pages/non-medical-equipment-inventory-form', { ...baseVm(env, '新建盘点单 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    BASE,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建盘点单表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newInventoryPage(principal);
        return viewPage(reply, 'pages/non-medical-equipment-inventory-form', { ...baseVm(env, '新建盘点单 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as NmeFormVm, r.body), error: message }, code);
      };
      const parsed = inventoryFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, CREATE_ERR);
      try {
        const out = await svc.saveInventoryForm(principal, parsed.data, reqCtx(r));
        return reply.redirect(`${BASE}/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    `${BASE}/:id`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 盘点单详情（含明细登记表单与开始/完成/取消动作）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.inventoryDetailPage(principal, id);
        return viewPage(reply, 'pages/non-medical-equipment-inventory-detail', { ...baseVm(env, '盘点单详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '盘点单不存在 · MEDTECH OS v2', messageOf(err, '盘点单不存在'), BASE);
        throw err;
      }
    },
  );

  for (const action of ['start', 'complete', 'cancel'] as const) {
    const summary =
      action === 'start'
        ? 'SSR 开始盘点（生成快照明细）'
        : action === 'complete'
          ? 'SSR 完成盘点（记录完成人与时间；不自动改设备）'
          : 'SSR 取消盘点单';
    const failTitle = action === 'start' ? '开始盘点失败' : action === 'complete' ? '完成盘点失败' : '取消盘点失败';
    app.post(
      `${BASE}/:id/${action}`,
      {
        config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
        schema: { tags: ['pages'], summary, querystring: FORM_QUERY.querystring },
      } as never,
      async (req, reply) => {
        const principal = getPrincipal(req);
        if (!principal) return reply.redirect('/login');
        const r = req as unknown as FormRequest;
        const { id } = req.params as { id: string };
        if (!isFormPost(r)) return plain415(reply);
        const parsed = inventoryActionFormSchema.safeParse(r.body ?? {});
        if (!parsed.success) return notFoundView(reply, 400, `${failTitle} · MEDTECH OS v2`, '表单参数无效，请返回重试', `${BASE}/${id}`);
        try {
          await svc.inventoryAction(principal, id, action, parsed.data, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
          return reply.redirect(`${BASE}/${id}`);
        } catch (err) {
          return notFoundView(reply, statusOf(err, 422), `${failTitle} · MEDTECH OS v2`, messageOf(err, failTitle), `${BASE}/${id}`);
        }
      },
    );
  }

  app.post(
    `${BASE}/:id/items/:itemId`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 登记盘点明细（result/actualLocation/remark；仅 in_progress）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id, itemId } = req.params as { id: string; itemId: string };
      if (!isFormPost(r)) return plain415(reply);
      const parsed = inventoryItemFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '登记盘点明细失败 · MEDTECH OS v2', '请检查盘点结果与实际位置（最多 200 字）', `${BASE}/${id}`);
      try {
        await svc.checkInventoryItem(principal, id, itemId, parsed.data, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`${BASE}/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '登记盘点明细失败 · MEDTECH OS v2', messageOf(err, '登记盘点明细失败'), `${BASE}/${id}`);
      }
    },
  );
}
