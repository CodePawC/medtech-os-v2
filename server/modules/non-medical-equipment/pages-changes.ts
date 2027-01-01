/**
 * non-medical-equipment SSR 页面（设备变动单）：列表/新建/详情与批准/驳回/取消动作。
 * 薄入口：视图模型在 page-service / page-model 预计算，模板只做展示循环。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import {
  changeDecisionFormSchema,
  changeFormSchema,
  changeListPageQuerySchema,
  type ChangeListPageQuery,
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
const DEFAULT_QUERY: ChangeListPageQuery = { page: 1, pageSize: 20 };
const BASE = `/non-medical-equipment/changes`;
const CREATE_ERR = '请检查必填项（设备、变动类型、原因 1–1000 字）；调拨需填调入科室，指派需填新责任人';

export async function registerNonMedicalEquipmentChangePages(app: AppInstance, deps: NmePagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeNmePageKit(env);

  app.get(
    BASE,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 非医设备变动单列表（筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = changeListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query: ChangeListPageQuery = parsed.success ? parsed.data : DEFAULT_QUERY;
      const vm = await svc.changeListPage(principal, query);
      return viewPage(reply, 'pages/non-medical-equipment-change-list', { ...baseVm(env, '非医设备变动单 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    `${BASE}/new`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建设备变动单表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newChangePage(principal);
      return viewPage(reply, 'pages/non-medical-equipment-change-form', { ...baseVm(env, '新建设备变动单 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    BASE,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建设备变动单表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newChangePage(principal);
        return viewPage(reply, 'pages/non-medical-equipment-change-form', { ...baseVm(env, '新建设备变动单 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as NmeFormVm, r.body), error: message }, code);
      };
      const parsed = changeFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, CREATE_ERR);
      try {
        const out = await svc.saveChangeForm(principal, parsed.data, reqCtx(r));
        return reply.redirect(`${BASE}/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '提交失败'));
      }
    },
  );

  app.get(
    `${BASE}/:id`,
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 设备变动单详情（含批准/驳回/取消动作）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.changeDetailPage(principal, id);
        return viewPage(reply, 'pages/non-medical-equipment-change-detail', { ...baseVm(env, '设备变动单详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '变动单不存在 · MEDTECH OS v2', messageOf(err, '设备变动单不存在'), BASE);
        throw err;
      }
    },
  );

  for (const action of ['approve', 'reject', 'cancel'] as const) {
    const summary =
      action === 'approve'
        ? 'SSR 批准设备变动单（同事务执行设备字段变更并写履历）'
        : action === 'reject'
          ? 'SSR 驳回设备变动单（仅待处理）'
          : 'SSR 取消设备变动单（仅待处理）';
    const failTitle = action === 'approve' ? '批准变动单失败' : action === 'reject' ? '驳回变动单失败' : '取消变动单失败';
    const failFallback = failTitle;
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
        const parsed = changeDecisionFormSchema.safeParse(r.body ?? {});
        if (!parsed.success) return notFoundView(reply, 400, `${failTitle} · MEDTECH OS v2`, '表单参数无效，请返回重试', `${BASE}/${id}`);
        try {
          await svc.changeDecision(principal, id, action, parsed.data, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
          return reply.redirect(`${BASE}/${id}`);
        } catch (err) {
          return notFoundView(reply, statusOf(err, 422), `${failTitle} · MEDTECH OS v2`, messageOf(err, failFallback), `${BASE}/${id}`);
        }
      },
    );
  }
}
