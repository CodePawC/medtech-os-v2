/**
 * 用户管理 SSR 页面（薄入口，视图模型在此预计算，模板只展示）：
 * - GET  /users                              用户列表 + 创建表单（users:read；admin/auditor 可读）
 * - POST /users                              创建用户（表单 POST，初始口令；must_change_password=true）
 * - POST /users/:id/reset-password           重置口令（强制下次登录改密 + 吊销该用户全部会话）
 * - POST /users/:id/activate                 启用用户（清失败/锁定计数）
 * - POST /users/:id/deactivate               停用用户（禁止停用自己/最后一个启用的 admin；吊销全部会话）
 * 写请求由全局守卫强制 CSRF（Origin 严格匹配 / X-Requested-With）；非表单提交 415。
 * 业务只调 RbacService（不写 SQL）。
 */
import type { AppInstance } from '../../shared/types.js';
import { randomUUID } from 'node:crypto';
import { PERMISSIONS } from '../../shared/rbac.js';
import { getPrincipal, type RequestPrincipal } from '../../shared/request-auth.js';
import type { AppEnv } from '../../config/env.js';
import {
  createUserFormSchema,
  emptyQuerySchema,
  resetPasswordFormSchema,
  userActionFormSchema,
  usersPageQuerySchema,
  type RoleView,
  type UserView,
} from './schema.js';
import type { RbacService } from './rbac.service.js';

export interface UsersPagesDeps {
  readonly rbacService: RbacService;
  readonly env?: Pick<AppEnv, 'APP_ENV'>;
}

interface FormRequest {
  readonly ip?: string;
  readonly id: string;
  readonly headers: Record<string, unknown>;
  readonly body: unknown;
  readonly params: unknown;
  readonly query: unknown;
}

interface PageReply {
  status: (code: number) => PageReply;
  header: (k: string, v: string) => PageReply;
  view: (t: string, vm: Record<string, unknown>, o: Record<string, unknown>) => unknown;
  type: (t: string) => PageReply;
  send: (b: string) => unknown;
  redirect: (url: string, code?: number) => unknown;
}

interface UserRowVm {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly rolesLabel: string;
  readonly statusLabel: string;
  readonly statusTone: string;
  readonly mustChangeLabel: string;
  readonly showMustChange: boolean;
  readonly lastLoginLabel: string;
  readonly resetAction: string;
  readonly resetIdempotencyKey: string;
  readonly showDeactivate: boolean;
  readonly deactivateAction: string;
  readonly deactivateIdempotencyKey: string;
  readonly deactivateDisabled: boolean;
  readonly deactivateHint: string;
  readonly showActivate: boolean;
  readonly activateAction: string;
  readonly activateIdempotencyKey: string;
}

interface RoleOptionVm {
  readonly code: string;
  readonly name: string;
  readonly fieldName: string;
  readonly checked: boolean;
}

interface CreateFormVm {
  readonly username: string;
  readonly displayName: string;
  readonly password: string;
  readonly idempotencyKey: string;
  readonly roleOptions: readonly RoleOptionVm[];
}

const NO_STORE = 'no-store';
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const FORM_QUERY = { querystring: emptyQuerySchema } as const;
const PAGE_TITLE = '用户管理 · MEDTECH OS v2';

function isFormPost(req: FormRequest): boolean {
  return String(req.headers['content-type'] ?? '').toLowerCase().includes('application/x-www-form-urlencoded');
}

function requestMeta(req: FormRequest): { ip?: string; requestId: string; idempotencyKey?: string } {
  const idem = req.headers['idempotency-key'];
  return { ip: req.ip, requestId: req.id, idempotencyKey: typeof idem === 'string' && idem.trim() ? idem.trim().slice(0, 128) : undefined };
}

function statusOf(err: unknown, fallback: number): number {
  const s = (err as { status?: number }).status;
  return typeof s === 'number' && s >= 400 && s < 600 ? s : fallback;
}

function messageOf(err: unknown, fallback: string): string {
  const msg = (err as { message?: string }).message;
  return msg || fallback;
}

function formatDateTime(value: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const shifted = new Date(d.getTime() + SHANGHAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${p(shifted.getUTCMonth() + 1)}-${p(shifted.getUTCDate())} ${p(shifted.getUTCHours())}:${p(shifted.getUTCMinutes())}`;
}

function baseVm(env: Pick<AppEnv, 'APP_ENV'> | undefined, title: string): Record<string, unknown> {
  return {
    title,
    appVersion: '0.1.0',
    environment: env?.APP_ENV ?? 'unknown',
    showNoticesNav: true,
    showWorkordersNav: true,
    showUsersNav: true,
    navKey: 'users',
    assets: {
      css: '/public/css/tokens.css',
      approvalsCss: '/public/css/approvals.css',
      usersCss: '/public/css/users.css',
      htmx: '/public/htmx/htmx.min.js',
      htmxInit: '/public/js/htmx-init.js',
      appJs: '/public/js/app.js',
    },
  };
}

/** 从扁平表单体提取角色多选（checkbox 命名 role_<code>，值 on；未选中时字段缺失）。 */
function extractRoleCodes(body: unknown, roles: readonly RoleView[]): string[] {
  if (!body || typeof body !== 'object') return [];
  const raw = body as Record<string, unknown>;
  const out: string[] = [];
  for (const r of roles) {
    const v = raw[`role_${r.code}`];
    if (v === 'on' || v === 'true' || v === '1') out.push(r.code);
  }
  return out;
}

/** 创建表单回显值：只接受 string，口令不回显。 */
function rawText(body: unknown, key: string): string {
  if (!body || typeof body !== 'object') return '';
  const v = (body as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : '';
}

function rawIdem(body: unknown): string {
  const v = rawText(body, '_idempotencyKey').trim().slice(0, 128);
  return v || cryptoRandom();
}

function cryptoRandom(): string {
  // 隐藏幂等键：仅作为表单重复提交保护（不承载业务状态）
  return `usr-${randomUUID().replace(/-/g, '').slice(0, 24)}`;
}

function roleOptions(roles: readonly RoleView[], selected: readonly string[]): RoleOptionVm[] {
  return roles.map((r) => ({ code: r.code, name: r.name, fieldName: `role_${r.code}`, checked: selected.includes(r.code) }));
}

function buildUserRow(user: UserView, principal: RequestPrincipal): UserRowVm {
  const isSelf = user.id === principal.userId;
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    rolesLabel: user.roles.join('、'),
    statusLabel: user.isActive ? '启用' : '停用',
    statusTone: user.isActive ? 'ok' : 'muted',
    mustChangeLabel: user.mustChangePassword ? '需改密' : '正常',
    showMustChange: user.mustChangePassword,
    lastLoginLabel: formatDateTime(user.lastLoginAt),
    resetAction: `/users/${user.id}/reset-password`,
    resetIdempotencyKey: cryptoRandom(),
    showDeactivate: user.isActive,
    deactivateAction: `/users/${user.id}/deactivate`,
    deactivateIdempotencyKey: cryptoRandom(),
    deactivateDisabled: isSelf,
    deactivateHint: isSelf ? '不能停用当前登录账号' : '',
    showActivate: !user.isActive,
    activateAction: `/users/${user.id}/activate`,
    activateIdempotencyKey: cryptoRandom(),
  };
}

export async function registerUsersPages(app: AppInstance, deps: UsersPagesDeps): Promise<void> {
  const rbac = deps.rbacService;
  const env = deps.env ?? app.env;
  const viewPage = (reply: PageReply, template: string, vm: Record<string, unknown>, code?: number): unknown => {
    const target = code === undefined ? reply : reply.status(code);
    target.header('Cache-Control', NO_STORE);
    return target.view(template, vm, { layout: 'layouts/base' });
  };
  const plain415 = (reply: PageReply): unknown => reply.status(415).header('Cache-Control', NO_STORE).type('text/plain; charset=utf-8').send('仅支持表单提交');
  const renderPage = async (
    reply: PageReply,
    principal: RequestPrincipal,
    opts: { error?: string; notice?: string; rawBody?: unknown; status?: number; roles?: readonly RoleView[]; users?: { users: UserView[]; total: number } } = {},
  ): Promise<unknown> => {
    const roles = opts.roles ?? (await rbac.listRoles());
    const list = opts.users ?? (await rbac.listUsers(1, 200));
    const selected = opts.rawBody !== undefined && opts.error ? extractRoleCodes(opts.rawBody, roles) : [];
    const form: CreateFormVm = {
      username: opts.error && opts.rawBody !== undefined ? rawText(opts.rawBody, 'username') : '',
      displayName: opts.error && opts.rawBody !== undefined ? rawText(opts.rawBody, 'displayName') : '',
      password: '',
      idempotencyKey: opts.error && opts.rawBody !== undefined ? rawIdem(opts.rawBody) : cryptoRandom(),
      roleOptions: roleOptions(roles, selected),
    };
    const vm: Record<string, unknown> = {
      ...baseVm(env, PAGE_TITLE),
      principalName: principal.displayName,
      canWrite: principal.permissions.includes(PERMISSIONS.USERS_WRITE),
      total: list.total,
      rows: list.users.map((u) => buildUserRow(u, principal)),
      form,
      notice: opts.notice ?? null,
      error: opts.error ?? null,
    };
    return viewPage(reply, 'pages/users', vm, opts.status);
  };
  const redirectNotice = (reply: PageReply, notice: string): unknown => reply.redirect(`/users?notice=${encodeURIComponent(notice)}`);

  app.get(
    '/users',
    {
      config: { permission: PERMISSIONS.USERS_READ },
      schema: { tags: ['pages'], summary: 'SSR 用户管理页（用户列表 + 创建/重置口令/启停）', querystring: usersPageQuerySchema },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const parsed = usersPageQuerySchema.safeParse(req.query ?? {});
      const notice = parsed.success ? (parsed.data.notice ?? undefined) : undefined;
      return renderPage(reply, principal, { notice });
    },
  );

  app.post(
    '/users',
    {
      config: { permission: PERMISSIONS.USERS_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 用户创建表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      if (!isFormPost(r)) return plain415(reply);
      try {
        const roles = await rbac.listRoles();
        const raw = (r.body && typeof r.body === 'object' ? r.body : {}) as Record<string, unknown>;
        // 角色多选使用 role_<code> 独立字段名；剥离后与其余字段一起交给 strict schema（未知字段仍拒绝）
        const stripped: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(raw)) {
          if (!k.startsWith('role_')) stripped[k] = v;
        }
        stripped.roleCodes = extractRoleCodes(raw, roles);
        const parsed = createUserFormSchema.safeParse(stripped);
        if (!parsed.success) {
          return renderPage(reply, principal, { error: '请检查必填项与格式（用户名 3–64 位字母/数字/_/./-；至少选择一个角色；口令 1–256 位）', rawBody: r.body, status: 400, roles });
        }
        const { username, displayName, password, roleCodes, _idempotencyKey } = parsed.data;
        await rbac.createUser(principal, { username, displayName, roleCodes, password }, { ...requestMeta(r), idempotencyKey: _idempotencyKey });
        return redirectNotice(reply, `已创建用户 ${username}`);
      } catch (err) {
        return renderPage(reply, principal, { error: messageOf(err, '创建用户失败'), rawBody: r.body, status: statusOf(err, 400) });
      }
    },
  );

  app.post(
    '/users/:id/reset-password',
    {
      config: { permission: PERMISSIONS.USERS_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 用户重置口令表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const id = String((r.params as { id?: string }).id ?? '');
      if (!isFormPost(r)) return plain415(reply);
      try {
        const parsed = resetPasswordFormSchema.safeParse(r.body ?? {});
        if (!parsed.success) {
          return renderPage(reply, principal, { error: '请输入有效的新口令', rawBody: r.body, status: 400 });
        }
        await rbac.resetUserPassword(principal, id, parsed.data.newPassword, { ...requestMeta(r), idempotencyKey: parsed.data._idempotencyKey });
        return redirectNotice(reply, '已重置口令并吊销该用户全部会话');
      } catch (err) {
        return renderPage(reply, principal, { error: messageOf(err, '重置口令失败'), rawBody: r.body, status: statusOf(err, 400) });
      }
    },
  );

  app.post(
    '/users/:id/activate',
    {
      config: { permission: PERMISSIONS.USERS_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 用户启用表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const id = String((r.params as { id?: string }).id ?? '');
      if (!isFormPost(r)) return plain415(reply);
      const parsed = userActionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderPage(reply, principal, { error: '表单参数无效，请返回重试', rawBody: r.body, status: 400 });
      try {
        await rbac.activateUser(principal, id, { ...requestMeta(r), idempotencyKey: parsed.data._idempotencyKey });
        return redirectNotice(reply, '已启用用户');
      } catch (err) {
        return renderPage(reply, principal, { error: messageOf(err, '启用失败'), rawBody: r.body, status: statusOf(err, 400) });
      }
    },
  );

  app.post(
    '/users/:id/deactivate',
    {
      config: { permission: PERMISSIONS.USERS_WRITE },
      schema: { tags: ['pages'], summary: 'SSR 用户停用表单提交', querystring: FORM_QUERY.querystring },
    } as never,
    async (req, reply) => {
      const principal = getPrincipal(req);
      if (!principal) return reply.redirect('/login');
      const r = req as unknown as FormRequest;
      const id = String((r.params as { id?: string }).id ?? '');
      if (!isFormPost(r)) return plain415(reply);
      const parsed = userActionFormSchema.safeParse(r.body ?? {});
      if (!parsed.success) return renderPage(reply, principal, { error: '表单参数无效，请返回重试', rawBody: r.body, status: 400 });
      try {
        await rbac.deactivateUser(principal, id, { ...requestMeta(r), idempotencyKey: parsed.data._idempotencyKey });
        return redirectNotice(reply, '已停用用户并吊销其全部会话');
      } catch (err) {
        return renderPage(reply, principal, { error: messageOf(err, '停用失败'), rawBody: r.body, status: statusOf(err, 400) });
      }
    },
  );
}
