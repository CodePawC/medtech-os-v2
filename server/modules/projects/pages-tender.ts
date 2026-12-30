/**
 * projects SSR 页面（招标项目 / 投标人登记 / 招标流程动作）：薄入口（视图模型在 service/page-model-tender 预计算）：
 * - GET  /tenders                          招标项目列表
 * - GET  /tenders/new                      新建招标项目表单
 * - POST /tenders                          新建招标项目
 * - GET  /tenders/:id                      招标详情（投标人 + 流程动作）
 * - GET  /tenders/:id/edit                 编辑招标项目
 * - POST /tenders/:id                      保存招标修改
 * - POST /tenders/:id/action               招标流程动作
 * - POST /tenders/:id/bidders              登记投标人
 * - POST /tenders/:id/bidders/:bid         更新投标人
 * 写请求由全局守卫强制 CSRF；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import { emptyQuerySchema } from './schema.js';
import {
  bidderFormSchema,
  tenderActionFormSchema,
  tenderFormSchema,
  tenderListPageQuerySchema,
  type BidderForm,
  type TenderActionForm,
  type TenderForm,
} from './schema-tender.js';
import type { TenderFormVm } from './page-model-tender.js';
import {
  baseVm,
  isFormPost,
  makeViewPage,
  messageOf,
  NO_STORE,
  refillForm,
  reqCtx,
  statusOf,
  type FormRequest,
  type PageReply,
} from './pages-helpers.js';
import type { ProjectsPagesDeps } from './pages.js';

const FORM_QUERY = { querystring: emptyQuerySchema } as const;

export async function registerTenderPages(app: AppInstance, deps: ProjectsPagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const viewPage = makeViewPage();
  const notFoundView = (reply: PageReply, code: number, title: string, message: string, backHref: string): unknown =>
    viewPage(reply, 'pages/not-found', { ...baseVm(env, title), message, backHref }, code);

  app.get(
    '/tenders',
    {
      config: { permission: PERMISSIONS.TENDER_READ },
      schema: { tags: ['pages'], summary: 'SSR 招标项目列表（方式/状态筛选 + 分页 + 投标人数与定标结果）', querystring: tenderListPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = tenderListPageQuerySchema.safeParse(req.query ?? {});
      const query = parsed.success ? parsed.data : { page: 1, pageSize: 20 };
      const vm = await svc.tenderListPage(principal, query);
      return viewPage(reply, 'pages/tenders-list', { ...baseVm(env, '招标项目 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/tenders/new',
    {
      config: { permission: PERMISSIONS.TENDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建招标项目表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newTenderPage(principal);
      return viewPage(reply, 'pages/tenders-form', { ...baseVm(env, '新建招标项目 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/tenders',
    {
      config: { permission: PERMISSIONS.TENDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建招标项目表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newTenderPage(principal);
        return viewPage(reply, 'pages/tenders-form', { ...baseVm(env, '新建招标项目 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as TenderFormVm, r.body), error: message }, code);
      };
      const parsed = tenderFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（编号 2–32 位；名称 1–200 字；金额最多 2 位小数；日期先后顺序）');
      try {
        const out = await svc.saveTenderForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/tenders/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/tenders/:id',
    {
      config: { permission: PERMISSIONS.TENDER_READ },
      schema: { tags: ['pages'], summary: 'SSR 招标详情（投标人登记 + 流程动作 + 定标表单按权限与状态预计算）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.tenderDetailPage(principal, id);
        return viewPage(reply, 'pages/tenders-detail', { ...baseVm(env, '招标详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '招标项目不存在 · MEDTECH OS v2', messageOf(err, '招标项目不存在'), '/tenders');
        throw err;
      }
    },
  );

  app.get(
    '/tenders/:id/edit',
    {
      config: { permission: PERMISSIONS.TENDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑招标项目表单（终态 422 只读）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editTenderPage(principal, id);
        return viewPage(reply, 'pages/tenders-form', { ...baseVm(env, '编辑招标项目 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该招标项目'), `/tenders/${id}`);
      }
    },
  );

  app.post(
    '/tenders/:id',
    {
      config: { permission: PERMISSIONS.TENDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存招标修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.editTenderPage(principal, id);
          return viewPage(reply, 'pages/tenders-form', { ...baseVm(env, '编辑招标项目 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as TenderFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/tenders/${id}`);
        }
      };
      const parsed = tenderFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（编号 2–32 位；名称 1–200 字；金额最多 2 位小数；日期先后顺序）');
      const form: TenderForm = parsed.data;
      try {
        if (form.expectedVersion === undefined) throw new Error('缺少 expectedVersion');
        const out = await svc.saveTenderForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/tenders/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/tenders/:id/action',
    {
      config: { permission: PERMISSIONS.TENDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 招标流程动作（announce/open_bids/evaluate/award/fail/cancel）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = tenderActionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '招标动作失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/tenders/${id}`);
      const form: TenderActionForm = parsed.data;
      try {
        const out = await svc.tenderAction(principal, id, {
          action: form.action,
          expectedVersion: form.expectedVersion,
          awardWinnerName: form.awardWinnerName,
          awardAmount: form.awardAmount,
          awardDate: form.awardDate,
          resultNote: form.resultNote,
        }, { ...reqCtx(r), idempotencyKey: form._idempotencyKey });
        return reply.redirect(`/tenders/${out.item.id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '招标动作失败 · MEDTECH OS v2', messageOf(err, '招标动作失败'), `/tenders/${id}`);
      }
    },
  );

  app.post(
    '/tenders/:id/bidders',
    {
      config: { permission: PERMISSIONS.TENDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 登记投标人', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = bidderFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '登记投标人失败 · MEDTECH OS v2', '请检查投标人名称、报价与评分（0–100）', `/tenders/${id}`);
      const form: BidderForm = parsed.data;
      try {
        await svc.createBidder(principal, id, {
          supplierName: form.supplierName,
          quoteAmount: form.quoteAmount,
          contactName: form.contactName,
          contactPhone: form.contactPhone,
          bidStatus: form.bidStatus,
          score: form.score,
          remark: form.remark,
          _idempotencyKey: form._idempotencyKey,
        }, { ...reqCtx(r), idempotencyKey: form._idempotencyKey });
        return reply.redirect(`/tenders/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '登记投标人失败 · MEDTECH OS v2', messageOf(err, '登记投标人失败'), `/tenders/${id}`);
      }
    },
  );

  app.post(
    '/tenders/:id/bidders/:bidderId',
    {
      config: { permission: PERMISSIONS.TENDER_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 更新投标人登记（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id, bidderId } = req.params as { id: string; bidderId: string };
      if (!isFormPost(r)) return reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
      const parsed = bidderFormSchema.safeParse(r.body ?? {});
      if (!parsed.success || parsed.data.expectedVersion === undefined) {
        return notFoundView(reply, 400, '更新投标人失败 · MEDTECH OS v2', '请检查投标人名称、报价、评分（0–100）与版本', `/tenders/${id}`);
      }
      try {
        await svc.updateBidder(principal, id, bidderId, {
          expectedVersion: parsed.data.expectedVersion,
          supplierName: parsed.data.supplierName,
          quoteAmount: parsed.data.quoteAmount,
          contactName: parsed.data.contactName,
          contactPhone: parsed.data.contactPhone,
          bidStatus: parsed.data.bidStatus,
          score: parsed.data.score,
          remark: parsed.data.remark,
        }, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/tenders/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '更新投标人失败 · MEDTECH OS v2', messageOf(err, '更新投标人失败'), `/tenders/${id}`);
      }
    },
  );
}
