/**
 * non-medical-equipment SSR 页面（设备台账）：列表/新建/详情/编辑/保存修改/状态变更。
 * 薄入口：视图模型在 page-service / page-model 预计算，模板只做展示循环。
 * 写请求由全局守卫强制 CSRF（Origin 严格匹配 / X-Requested-With）；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import {
  equipmentFormSchema,
  equipmentListPageQuerySchema,
  equipmentStatusFormSchema,
  type EquipmentForm,
  type EquipmentListPageQuery,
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
const DEFAULT_QUERY: EquipmentListPageQuery = { page: 1, pageSize: 20 };
const CREATE_ERR = '请检查必填项与格式（资产编码 2–64 位；分类编码合法；金额最多两位小数；日期 YYYY-MM-DD）';
const EDIT_ERR = '请检查必填项与格式（金额最多两位小数；日期 YYYY-MM-DD；状态流转需合法）';

export async function registerNonMedicalEquipmentPages(app: AppInstance, deps: NmePagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeNmePageKit(env);

  app.get(
    '/non-medical-equipment',
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 非医设备台账列表（筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = equipmentListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query: EquipmentListPageQuery = parsed.success ? parsed.data : DEFAULT_QUERY;
      const vm = await svc.equipmentListPage(principal, query);
      return viewPage(reply, 'pages/non-medical-equipment-list', { ...baseVm(env, '非医设备台账 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/non-medical-equipment/new',
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新增非医设备表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newEquipmentPage(principal);
      return viewPage(reply, 'pages/non-medical-equipment-form', { ...baseVm(env, '新增非医设备 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/non-medical-equipment',
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新增非医设备表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newEquipmentPage(principal);
        return viewPage(reply, 'pages/non-medical-equipment-form', { ...baseVm(env, '新增非医设备 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as NmeFormVm, r.body), error: message }, code);
      };
      const parsed = equipmentFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, CREATE_ERR);
      try {
        const out = await svc.saveEquipmentForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/non-medical-equipment/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/non-medical-equipment/:id',
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_READ },
      schema: { tags: ['pages'], summary: 'SSR 非医设备详情（含状态变更表单与履历时间线）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.equipmentDetailPage(principal, id);
        return viewPage(reply, 'pages/non-medical-equipment-detail', { ...baseVm(env, '非医设备详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '设备不存在 · MEDTECH OS v2', messageOf(err, '非医设备台账记录不存在'), '/non-medical-equipment');
        throw err;
      }
    },
  );

  app.get(
    '/non-medical-equipment/:id/edit',
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑非医设备表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editEquipmentPage(principal, id);
        return viewPage(reply, 'pages/non-medical-equipment-form', { ...baseVm(env, '编辑非医设备 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该设备'), `/non-medical-equipment/${id}`);
      }
    },
  );

  app.post(
    '/non-medical-equipment/:id',
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存非医设备修改（expectedVersion 乐观锁；状态变更同事务写履历）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.editEquipmentPage(principal, id);
          return viewPage(reply, 'pages/non-medical-equipment-form', { ...baseVm(env, '编辑非医设备 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as NmeFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/non-medical-equipment/${id}`);
        }
      };
      const parsed = equipmentFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, EDIT_ERR);
      const form: EquipmentForm = parsed.data;
      try {
        if (form.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion，请刷新页面后重试');
        const out = await svc.saveEquipmentForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/non-medical-equipment/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/non-medical-equipment/:id/status',
    {
      config: { permission: PERMISSIONS.NON_MEDICAL_EQUIPMENT_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 非医设备状态变更（状态机校验；同事务写履历）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const parsed = equipmentStatusFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '状态变更失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/non-medical-equipment/${id}`);
      try {
        await svc.equipmentStatusAction(principal, id, parsed.data, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/non-medical-equipment/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '状态变更失败 · MEDTECH OS v2', messageOf(err, '状态变更失败'), `/non-medical-equipment/${id}`);
      }
    },
  );
}
