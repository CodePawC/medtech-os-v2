/**
 * finance SSR 页面：发票管理（/finance/invoices 列表/登记/编辑/详情/状态动作）。
 * 薄入口：视图模型在 page-service/page-model 预计算，模板只做展示循环。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { invoiceFormSchema, invoiceStatusFormSchema } from './schema-forms.js';
import { emptyQuerySchema, invoiceListPageQuerySchema, type InvoiceListPageQuery } from './schema.js';
import { dropEmptyStrings } from './schema-common.js';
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
} from './pages-helpers.js';
import type { FinancePagesDeps } from './pages-contracts.js';

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
/** 页面查询的宽松校验：空串/非法值回退默认，不因筛选参数 400（页面自行 safeParse）。 */
const LOOSE_QUERY = { querystring: z.unknown() } as const;
const DEFAULT_QUERY: InvoiceListPageQuery = { page: 1, pageSize: 20 };

export async function registerInvoicePages(app: AppInstance, deps: FinancePagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeFinancePageKit(env);

  app.get(
    '/finance/invoices',
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: { tags: ['pages'], summary: 'SSR 发票列表（方向/状态/合同筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = invoiceListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query = parsed.success ? parsed.data : DEFAULT_QUERY;
      const vm = await svc.invoiceListPage(principal, query);
      return viewPage(reply, 'pages/finance-invoices-list', { ...baseVm(env, '发票管理 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/finance/invoices/new',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 登记发票表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newInvoicePage(principal);
      return viewPage(reply, 'pages/finance-invoice-form', { ...baseVm(env, '登记发票 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/finance/invoices',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 登记发票表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newInvoicePage(principal);
        return viewPage(reply, 'pages/finance-invoice-form', { ...baseVm(env, '登记发票 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FinanceFormVm, r.body), error: message }, code);
      };
      const parsed = invoiceFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（发票号必填；金额最多 2 位小数；税率 0–100；开票日期 YYYY-MM-DD）');
      try {
        const out = await svc.saveInvoiceForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/finance/invoices/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/finance/invoices/:id',
    {
      config: { permission: PERMISSIONS.FINANCE_READ },
      schema: { tags: ['pages'], summary: 'SSR 发票详情（状态动作按权限与状态预计算）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.invoiceDetailPage(principal, id);
        return viewPage(reply, 'pages/finance-invoice-detail', { ...baseVm(env, '发票详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '发票不存在 · MEDTECH OS v2', messageOf(err, '发票不存在'), '/finance/invoices');
        throw err;
      }
    },
  );

  app.get(
    '/finance/invoices/:id/edit',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑发票表单（仅待核验可编辑）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editInvoicePage(principal, id);
        return viewPage(reply, 'pages/finance-invoice-form', { ...baseVm(env, '编辑发票 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该发票'), `/finance/invoices/${id}`);
      }
    },
  );

  app.post(
    '/finance/invoices/:id',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存发票修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.editInvoicePage(principal, id);
          return viewPage(reply, 'pages/finance-invoice-form', { ...baseVm(env, '编辑发票 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as FinanceFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/finance/invoices/${id}`);
        }
      };
      const parsed = invoiceFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（发票号必填；金额最多 2 位小数；税率 0–100；开票日期 YYYY-MM-DD）');
      const form = parsed.data;
      try {
        if (form.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion，请刷新页面后重试');
        const out = await svc.saveInvoiceForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/finance/invoices/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/finance/invoices/:id/status',
    {
      config: { permission: PERMISSIONS.FINANCE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 发票状态动作（verify/reject/write_off/pay/reopen）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const parsed = invoiceStatusFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '状态变更失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/finance/invoices/${id}`);
      try {
        await svc.invoiceAction(principal, id, {
          action: parsed.data.action,
          expectedVersion: parsed.data.expectedVersion,
          comment: parsed.data.comment,
        }, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/finance/invoices/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '状态变更失败 · MEDTECH OS v2', messageOf(err, '状态变更失败'), `/finance/invoices/${id}`);
      }
    },
  );
}
