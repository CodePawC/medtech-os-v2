/**
 * incentive SSR 页面：积分概览（/incentive）与积分规则（/incentive/rules 列表/新建/编辑/详情/启停）与积分发放/调整表单。
 * 薄入口：视图模型在 page-service/page-model 预计算，模板只做展示循环。写请求由全局守卫强制 CSRF；非表单提交 415。
 */
import type { AppInstance } from '../../shared/types.js';
import { z } from 'zod';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  adjustFormSchema,
  awardFormSchema,
  ruleFormSchema,
  toggleFormSchema,
} from './schema-forms.js';
import {
  emptyQuerySchema,
  ruleListPageQuerySchema,
  type RuleListPageQuery,
} from './schema.js';
import { dropEmptyStrings } from './schema-common.js';
import type { IncentivePageService } from './page-service.js';
import type { IncentiveFormVm } from './page-model.js';
import {
  baseVm,
  isFormPost,
  makeIncentivePageKit,
  messageOf,
  refillForm,
  reqCtx,
  statusOf,
  type FormRequest,
  type PageReply,
} from './pages-helpers.js';

export interface IncentivePagesDeps {
  readonly pagesService: IncentivePageService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

const FORM_QUERY = { querystring: emptyQuerySchema } as const;
/** 页面查询的宽松校验：空串/非法值回退默认，不因筛选参数 400（页面自行 safeParse）。 */
const LOOSE_QUERY = { querystring: z.unknown() } as const;
const DEFAULT_RULE_QUERY: RuleListPageQuery = { page: 1, pageSize: 20 };

export async function registerIncentiveCorePages(app: AppInstance, deps: IncentivePagesDeps): Promise<void> {
  const svc = deps.pagesService;
  const env = deps.env ?? app.env;
  const { viewPage, notFoundView, plain415 } = makeIncentivePageKit(env);

  // ---------- 积分概览 ----------

  app.get(
    '/incentive',
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: { tags: ['pages'], summary: 'SSR 报修积分概览（我的积分/榜单/待审核兑换/上架商品/规则统计）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.homePage(principal);
      return viewPage(reply, 'pages/incentive-home', { ...baseVm(env, '报修积分 · MEDTECH OS v2'), ...vm });
    },
  );

  // ---------- 积分规则 ----------

  app.get(
    '/incentive/rules',
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: { tags: ['pages'], summary: 'SSR 积分规则列表（分类/状态筛选 + 分页）', querystring: LOOSE_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = ruleListPageQuerySchema.safeParse(dropEmptyStrings(req.query ?? {}));
      const query = parsed.success ? parsed.data : DEFAULT_RULE_QUERY;
      const vm = await svc.ruleListPage(principal, query);
      return viewPage(reply, 'pages/incentive-rules-list', { ...baseVm(env, '积分规则 · MEDTECH OS v2'), ...vm });
    },
  );

  app.get(
    '/incentive/rules/new',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建积分规则表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newRulePage(principal);
      return viewPage(reply, 'pages/incentive-rule-form', { ...baseVm(env, '新建积分规则 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/incentive/rules',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 新建积分规则表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newRulePage(principal);
        return viewPage(reply, 'pages/incentive-rule-form', { ...baseVm(env, '新建积分规则 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as IncentiveFormVm, r.body), error: message }, code);
      };
      const parsed = ruleFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（编码 3–64 位小写字母/数字/下划线；积分 1–100000 整数；每月上限留空或 1–1000）');
      try {
        const out = await svc.saveRuleForm(principal, parsed.data, {}, reqCtx(r));
        return reply.redirect(`/incentive/rules/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.get(
    '/incentive/rules/:id',
    {
      config: { permission: PERMISSIONS.INCENTIVE_READ },
      schema: { tags: ['pages'], summary: 'SSR 积分规则详情（启停动作）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.ruleDetailPage(principal, id);
        return viewPage(reply, 'pages/incentive-rule-detail', { ...baseVm(env, '积分规则详情 · MEDTECH OS v2'), ...vm });
      } catch (err) {
        if (statusOf(err, 404) === 404) return notFoundView(reply, 404, '积分规则不存在 · MEDTECH OS v2', messageOf(err, '积分规则不存在'), '/incentive/rules');
        throw err;
      }
    },
  );

  app.get(
    '/incentive/rules/:id/edit',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 编辑积分规则表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const { id } = req.params as { id: string };
      try {
        const vm = await svc.editRulePage(principal, id);
        return viewPage(reply, 'pages/incentive-rule-form', { ...baseVm(env, '编辑积分规则 · MEDTECH OS v2'), ...vm, error: null });
      } catch (err) {
        return notFoundView(reply, statusOf(err, 404), '无法编辑 · MEDTECH OS v2', messageOf(err, '无法编辑该积分规则'), `/incentive/rules/${id}`);
      }
    },
  );

  app.post(
    '/incentive/rules/:id',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 保存积分规则修改（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        try {
          const vm = await svc.editRulePage(principal, id);
          return viewPage(reply, 'pages/incentive-rule-form', { ...baseVm(env, '编辑积分规则 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as IncentiveFormVm, r.body), error: message }, code);
        } catch {
          return notFoundView(reply, code, '无法保存 · MEDTECH OS v2', message, `/incentive/rules/${id}`);
        }
      };
      const parsed = ruleFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（编码 3–64 位小写字母/数字/下划线；积分 1–100000 整数；每月上限留空或 1–1000）');
      const form = parsed.data;
      try {
        if (form.expectedVersion === undefined) return renderErr(400, '缺少 expectedVersion，请刷新页面后重试');
        const out = await svc.saveRuleForm(principal, form, { id, expectedVersion: form.expectedVersion }, reqCtx(r));
        return reply.redirect(`/incentive/rules/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '保存失败'));
      }
    },
  );

  app.post(
    '/incentive/rules/:id/toggle',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 启用/停用积分规则（expectedVersion 乐观锁）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const { id } = req.params as { id: string };
      if (!isFormPost(r)) return plain415(reply);
      const parsed = toggleFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return notFoundView(reply, 400, '状态变更失败 · MEDTECH OS v2', '表单参数无效，请返回重试', `/incentive/rules/${id}`);
      try {
        await svc.toggleRuleAction(principal, id, parsed.data.expectedVersion, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/incentive/rules/${id}`);
      } catch (err) {
        return notFoundView(reply, statusOf(err, 422), '状态变更失败 · MEDTECH OS v2', messageOf(err, '状态变更失败'), `/incentive/rules/${id}`);
      }
    },
  );

  // ---------- 积分发放 / 人工调整 ----------

  app.get(
    '/incentive/points/award',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 发放积分表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newAwardPage(principal);
      return viewPage(reply, 'pages/incentive-award-form', { ...baseVm(env, '发放积分 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/incentive/points/award',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 发放积分表单提交（规则/来源唯一/月度上限）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newAwardPage(principal);
        return viewPage(reply, 'pages/incentive-award-form', { ...baseVm(env, '发放积分 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as IncentiveFormVm, r.body), error: message }, code);
      };
      const parsed = awardFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（目标用户；未指定规则时发放积分为 1–1000000 整数）');
      try {
        const out = await svc.saveAwardForm(principal, parsed.data, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/incentive/points/ledger/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '发放失败'));
      }
    },
  );

  app.get(
    '/incentive/points/adjust',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 人工调整积分表单', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const vm = await svc.newAdjustPage(principal);
      return viewPage(reply, 'pages/incentive-adjust-form', { ...baseVm(env, '人工调整积分 · MEDTECH OS v2'), ...vm, error: null });
    },
  );

  app.post(
    '/incentive/points/adjust',
    {
      config: { permission: PERMISSIONS.INCENTIVE_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 人工调整积分表单提交（非零整数；余额不得为负）', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      const renderErr = async (code: number, message: string): Promise<unknown> => {
        const vm = await svc.newAdjustPage(principal);
        return viewPage(reply, 'pages/incentive-adjust-form', { ...baseVm(env, '人工调整积分 · MEDTECH OS v2'), ...vm, form: refillForm(vm.form as IncentiveFormVm, r.body), error: message }, code);
      };
      const parsed = adjustFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderErr(400, '请检查必填项与格式（目标用户；调整积分为非零整数，-1000000–1000000）');
      try {
        const out = await svc.saveAdjustForm(principal, parsed.data, { ...reqCtx(r), idempotencyKey: parsed.data._idempotencyKey });
        return reply.redirect(`/incentive/points/ledger/${out.item.id}`);
      } catch (err) {
        return renderErr(statusOf(err, 400), messageOf(err, '调整失败'));
      }
    },
  );
}

export type { PageReply };
