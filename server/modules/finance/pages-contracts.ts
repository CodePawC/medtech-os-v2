/**
 * finance SSR 页面：财务概览（/finance）与合同台账（/finance/contracts 列表/新建/编辑/详情/状态动作/变更记录）。
 * 薄入口：视图模型在 page-service/page-model 预计算，模板只做展示循环。写请求由全局守卫强制 CSRF；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import { z } from 'zod';
import {
  contractChangeFormSchema,
  contractFormSchema,
  contractStatusFormSchema,
} from './schema-forms.js';
import {
  contractListPageQuerySchema,
  emptyQuerySchema,
  type ContractListPageQuery,
} from './schema.js';
import { dropEmptyStrings } from './schema-common.js';
import type { FinancePageService } from './page-service.js';
import type { FinanceFormVm } from './page-model-forms.js';
import {
  baseVm,
  isFormPost,
  makeFinancePageKit,
  messageOf,
  refillForm,
  reqCtx,
  statusOf,
  type FormRequest,
  type PageReply,
} from './pages-helpers.js';

export interface FinancePagesDeps {
  readonly pagesService: FinancePageService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
/** 页面查询的宽松校验：空串/非法值回退默认，不因筛选参数 400（页面自行 safeParse）。 */
const LOOSE_QUERY = { querystring: z.unknown() } as const;
const DEFAULT_QUERY: ContractListPageQuery = { page: 1, pageSize: 20 };

export async function registerContractPages(app: AppInstance, deps: FinancePagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeFinancePageKit(env);

  // ---------- 财务概览 ----------

  app.get(
    '/finance',
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: { tags: ['pages'], summary: 'SSR 财务概览（合同/发票/预算/固定资产统计 + 到期预警/待处理发票/超支预算）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.homePage(principal);
      return viewPage(reply, 'pages/finance-home', { ...baseVm(env, '财务概览 · MEDTECH OS v2'), ...vm });
    },
  );

  // ---------- 合同台账 ----------

  app.get(
    '/finance/contracts',
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: { tags: ['pages'], summary: 'SSR 合同台账列表（类型/状态筛选 + 分页 + 到期预警）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = contractListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query = parsed.success ? parsed.data : DEFAULT_QUERY;
      const vm = await svc.contractListPage(principal, query);
      return viewPage(reply, 'pages/finance-contracts-list', { ...baseVm(env, '合同台账 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/finance/contracts/new',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建合同表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newContractPage(principal);
      return viewPage(reply, 'pages/finance-contract-form', { ...baseVm(env, '新建合同 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/finance/contracts',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建合同表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newContractPage(principal);
        return viewPage(reply, 'pages/finance-contract-form', { ...baseVm(env, '新建合同 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FinanceFormVm, r.body), error: message }, code);
      };
      const parsed = contractFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（编号 2–32 位；名称/相对方 1–200 字；金额最多 2 位小数；结束日期不得早于开始日期）');
      try {
        const out = await svc.saveContractForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/finance/contracts/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/finance/contracts/:id',
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: { tags: ['pages'], summary: 'SSR 合同详情（状态动作/变更记录/关联发票）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.contractDetailPage(principal, id);
        return viewPage(reply, 'pages/finance-contract-detail', { ...baseVm(env, '合同详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '合同不存在 · MEDTECH OS v2', messageOf(err, '合同不存在'), '/finance/contracts');
        throw err;
      }
    },
  );

  app.get(
    '/finance/contracts/:id/edit',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑合同表单（已归档 422 只读）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editContractPage(principal, id);
        return viewPage(reply, 'pages/finance-contract-form', { ...baseVm(env, '编辑合同 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该合同'), `/finance/contracts/${id}`);
      }
    },
  );

  app.post(
    '/finance/contracts/:id',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存合同修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.editContractPage(principal, id);
          return viewPage(reply, 'pages/finance-contract-form', { ...baseVm(env, '编辑合同 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FinanceFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/finance/contracts/${id}`);
        }
      };
      const parsed = contractFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（编号 2–32 位；名称/相对方 1–200 字；金额最多 2 位小数；结束日期不得早于开始日期）');
      const form = parsed.data;
      try {
        if (form.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion，请刷新页面后重试');
        const out = await svc.saveContractForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/finance/contracts/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/finance/contracts/:id/status',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 合同状态动作（mark_partially_invoiced/mark_fully_invoiced/mark_expiring/archive/reopen）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const parsed = contractStatusFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '状态变更失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/finance/contracts/${id}`);
      try {
        await svc.contractAction(principal, id, {
          action: parsed.data.action,
          expectedVersion: parsed.data.expectedVersion,
          comment: parsed.data.comment,
        }, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/finance/contracts/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '状态变更失败 · MEDTECH OS v2', messageOf(err, '状态变更失败'), `/finance/contracts/${id}`);
      }
    },
  );

  app.post(
    '/finance/contracts/:id/changes',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新增合同变更记录（金额变更同步调整合同金额）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const parsed = contractChangeFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '新增变更失败 · MEDTECH OS v2', '请检查变更类型、日期、金额增减与变更说明', `/finance/contracts/${id}`);
      try {
        await svc.createContractChange(principal, id, parsed.data, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/finance/contracts/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '新增变更失败 · MEDTECH OS v2', messageOf(err, '新增变更失败'), `/finance/contracts/${id}`);
      }
    },
  );
}

export type { PageReply };
