/**
 * negotiation 服务（S5-c 阳光议价）：列表/详情/报价/日志/会签/参与者/录制 + 主持控制命令。
 * - 供应商隔离：服务端按身份裁剪视图（supplier 只见自己报价、公开日志，不见其他供应商报价/内部合议/会签）；
 * - LiveKit 未配置降级：token 抛 503 LIVEKIT_NOT_CONFIGURED，其余信令议价功能完整；
 * - 录制仅服务端 Egress：未启用 503 RECORDING_UNAVAILABLE；
 * - 写操作全部走 runCommand（实现见 commands.ts）。
 * 构造时不访问 DB（单测 buildApp 不传 pool 也能装配）。
 */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES, serviceUnavailable } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { hasPermission, PERMISSIONS } from '../../shared/rbac.js';
import * as repo from './repository.js';
import { NegotiationCommands, notFound } from './commands.js';
import { buildNegotiationDetailVm, buildNegotiationForm, buildNegotiationFilterSelects, buildNegotiationPagination, buildNegotiationRowVm } from './page-model.js';
import { toLogView, toNegotiationView, toParticipantView, toQuoteView, toRecordingView, toRoundView, toSignoffView } from './view-model.js';
import { getLiveKitAdapter, LiveKitNotConfiguredError, RecordingUnavailableError } from '../../adapters/index.js';
import type { BroadcastFn, CommandDeps, RequestCtx } from './types.js';
import type {
  ActionBody,
  AdmitBody,
  CreateNegotiationBody,
  ListNegotiationsQuery,
  MuteBody,
  NegotiationDetailView,
  NegotiationForm,
  NegotiationListPageQuery,
  NegotiationView,
  QuoteReturnBody,
  QuoteSubmitBody,
  QuoteView,
  RegisterBody,
  SignoffBody,
  UpdateNegotiationBody,
} from './schema.js';
import { PARTICIPANT_ROLES } from './constants.js';

export interface NegotiationServiceOptions {
  readonly pool: pg.Pool;
  readonly broadcast?: BroadcastFn;
  readonly livekitUrl?: string;
}

export interface NegotiationListResult {
  readonly items: NegotiationView[];
  readonly total: number;
}

export interface NegotiationWriteOutcome {
  readonly item: NegotiationView;
  readonly replayed: boolean;
}

export interface QuoteWriteOutcome {
  readonly quote: QuoteView;
  readonly replayed: boolean;
}

export interface LiveKitTokenOutcome {
  readonly token: string;
  readonly url: string;
  readonly roomName: string;
  readonly identity: string;
  readonly expiresInSeconds: number;
}

export type { CommandDeps, RequestCtx };

export function newSsrKey(): string {
  return `ssr-${randomUUID()}`;
}

function actorSupplierId(principal: RequestPrincipal): string | null {
  const p = principal as RequestPrincipal & { supplierId?: string | null };
  return p.supplierId ?? null;
}

/** 供应商隔离：判断当前主体是否按供应商视图裁剪（非内部角色且持有 supplierId，或仅具备 read+quote 无 host/signoff/create）。 */
export function isSupplierScoped(principal: RequestPrincipal): boolean {
  if (principal.role === 'admin' || principal.role === 'engineer') return false;
  if (actorSupplierId(principal)) return true;
  const hasHost = hasPermission(principal, PERMISSIONS.NEGOTIATION_HOST);
  const hasCreate = hasPermission(principal, PERMISSIONS.NEGOTIATION_CREATE);
  const hasSignoff = hasPermission(principal, PERMISSIONS.NEGOTIATION_SIGNOFF);
  const hasQuote = hasPermission(principal, PERMISSIONS.NEGOTIATION_QUOTE);
  return hasQuote && !hasHost && !hasCreate && !hasSignoff;
}

export class NegotiationService {
  private readonly pool: pg.Pool;
  private readonly broadcast?: BroadcastFn;
  private readonly livekitUrl: string;
  private readonly commands: NegotiationCommands;

  constructor(opts: NegotiationServiceOptions) {
    this.pool = opts.pool;
    this.broadcast = opts.broadcast;
    this.livekitUrl = opts.livekitUrl ?? '';
    this.commands = new NegotiationCommands(() => this.cmdDeps());
  }

  private db(): pg.Pool {
    if (!this.pool) throw new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, HTTP_STATUS.serviceUnavailable, '数据库未就绪');
    return this.pool;
  }

  private cmdDeps(): CommandDeps {
    return this.broadcast ? { pool: this.db(), broadcast: this.broadcast } : { pool: this.db() };
  }

  private actorSupplier(principal: RequestPrincipal): string | null {
    return actorSupplierId(principal);
  }

  // ---------- 读 ----------

  async list(principal: RequestPrincipal, query: ListNegotiationsQuery): Promise<NegotiationListResult> {
    const { rows, total } = await repo.listNegotiations(this.db(), {
      q: query.q,
      status: query.status,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return { items: rows.map(toNegotiationView), total };
  }

  async get(id: string): Promise<NegotiationView> {
    const row = await repo.findNegotiationById(this.db(), id);
    if (!row) throw notFound();
    return toNegotiationView(row);
  }

  async detail(principal: RequestPrincipal, id: string): Promise<NegotiationDetailView> {
    const negotiation = await repo.findNegotiationById(this.db(), id);
    if (!negotiation) throw notFound();
    const scoped = isSupplierScoped(principal);
    const supplierId = this.actorSupplier(principal);
    const [rounds, quotes, logs, signoffs, participants, recordings] = await Promise.all([
      repo.listRounds(this.db(), id),
      repo.listQuotes(this.db(), id, scoped && supplierId ? supplierId : undefined),
      repo.listLogs(this.db(), id, !scoped),
      scoped ? Promise.resolve([]) : repo.listSignoffs(this.db(), id),
      repo.listParticipants(this.db(), id),
      scoped ? Promise.resolve([]) : repo.listRecordings(this.db(), id),
    ]);
    const adapter = getLiveKitAdapter();
    const isHost = negotiation.hostId === principal.userId || principal.role === 'admin';
    const isParticipant = participants.some((p) => p.userId === principal.userId);
    const canHost = hasPermission(principal, PERMISSIONS.NEGOTIATION_HOST) && (isHost || principal.role === 'admin');
    const canQuote = hasPermission(principal, PERMISSIONS.NEGOTIATION_QUOTE) && (!scoped || Boolean(supplierId) || participants.some((p) => p.userId === principal.userId && p.supplierId !== null));
    const canSignoff = hasPermission(principal, PERMISSIONS.NEGOTIATION_SIGNOFF) && !scoped;
    const canArchive = hasPermission(principal, PERMISSIONS.NEGOTIATION_ARCHIVE) && !scoped && (isHost || principal.role === 'admin');
    const canEdit = hasPermission(principal, PERMISSIONS.NEGOTIATION_CREATE) && !scoped && (isHost || principal.role === 'admin');
    return {
      negotiation: toNegotiationView(negotiation),
      rounds: rounds.map(toRoundView),
      quotes: quotes.map(toQuoteView),
      logs: logs.map(toLogView),
      signoffs: signoffs.map(toSignoffView),
      participants: scoped ? participants.filter((p) => p.userId === principal.userId || p.role === 'host').map(toParticipantView) : participants.map(toParticipantView),
      recordings: recordings.map(toRecordingView),
      viewer: {
        isHost,
        isSupplierScoped: scoped,
        supplierId: scoped ? supplierId : null,
        canHost,
        canQuote,
        canSignoff,
        canArchive,
        canEdit,
        livekitConfigured: adapter.configured,
        egressEnabled: adapter.egressEnabled,
      },
    };
  }

  /** 详情页附加参与者（即使 scoped 也不暴露其他供应商参与者）。 */
  async detailForPage(principal: RequestPrincipal, id: string): Promise<NegotiationDetailView> {
    return this.detail(principal, id);
  }

  // ---------- 写（全部 runCommand；实现见 commands.ts） ----------

  async create(principal: RequestPrincipal, body: CreateNegotiationBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.create(principal, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateNegotiationBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.update(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async register(principal: RequestPrincipal, id: string, body: RegisterBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.register(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async admit(principal: RequestPrincipal, id: string, body: AdmitBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.admit(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async mute(principal: RequestPrincipal, id: string, body: MuteBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.mute(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async openRound(principal: RequestPrincipal, id: string, body: ActionBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.openRound(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async closeRound(principal: RequestPrincipal, id: string, body: ActionBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.closeRound(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async pause(principal: RequestPrincipal, id: string, body: ActionBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.pause(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async resume(principal: RequestPrincipal, id: string, body: ActionBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.resume(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async quoteSubmit(principal: RequestPrincipal, id: string, body: QuoteSubmitBody, ctx: RequestCtx = {} as RequestCtx): Promise<QuoteWriteOutcome> {
    const res = await this.commands.quoteSubmit(principal, id, body, ctx);
    const row = await repo.findQuoteById(this.db(), id, res.id);
    if (!row) throw notFound();
    return { quote: toQuoteView(row), replayed: res.replayed };
  }

  async quoteReturn(principal: RequestPrincipal, id: string, body: QuoteReturnBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.quoteReturn(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async signoff(principal: RequestPrincipal, id: string, body: SignoffBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.signoff(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async end(principal: RequestPrincipal, id: string, body: ActionBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.end(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async archive(principal: RequestPrincipal, id: string, body: ActionBody, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.archive(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  async recordingStart(principal: RequestPrincipal, id: string, body: ActionBody, ctx: RequestCtx = {} as RequestCtx): Promise<{ recordingId: string; replayed: boolean }> {
    const res = await this.commands.recordingStart(principal, id, body, ctx);
    return { recordingId: res.id, replayed: res.replayed };
  }

  async recordingStop(principal: RequestPrincipal, id: string, body: { expectedVersion: number; recordingId: string; _idempotencyKey?: string }, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const res = await this.commands.recordingStop(principal, id, body, ctx);
    return { item: await this.get(res.id), replayed: res.replayed };
  }

  // ---------- LiveKit token（未配置/权限拒绝降级仅信令） ----------

  async livekitToken(principal: RequestPrincipal, id: string): Promise<LiveKitTokenOutcome> {
    const negotiation = await repo.findNegotiationById(this.db(), id);
    if (!negotiation) throw notFound();
    const adapter = getLiveKitAdapter();
    if (!adapter.configured) throw serviceUnavailable(ERROR_CODES.LIVEKIT_NOT_CONFIGURED, '音视频服务未配置，请使用仅信令议价');
    const participants = await repo.listParticipants(this.db(), id);
    const me = participants.find((p) => p.userId === principal.userId);
    const scoped = isSupplierScoped(principal);
    const canHost = hasPermission(principal, PERMISSIONS.NEGOTIATION_HOST) && (negotiation.hostId === principal.userId || principal.role === 'admin');
    if (scoped) {
      const allowed = me && (me.status === 'admitted' || me.status === 'checked_in' || me.status === 'waiting');
      if (!allowed) throw new AppError(ERROR_CODES.FORBIDDEN, HTTP_STATUS.forbidden, '未准入的供应商不可获取音视频 token');
    }
    const canPublishAudio = Boolean(me && me.status === 'admitted') || canHost;
    const canPublishVideo = false; // 手机进房间默认关摄像头仅音频；可手动开视频由客户端请求新 token
    let token: string;
    try {
      token = await adapter.createToken({
        roomName: id,
        identity: principal.userId,
        name: principal.displayName,
        canPublishAudio,
        canPublishVideo,
      });
    } catch (err) {
      if (err instanceof LiveKitNotConfiguredError) throw serviceUnavailable(ERROR_CODES.LIVEKIT_NOT_CONFIGURED, '音视频服务未配置，请使用仅信令议价');
      throw err;
    }
    return {
      token,
      url: adapter.url,
      roomName: id,
      identity: principal.userId,
      expiresInSeconds: 3600,
    };
  }

  // ---------- SSR 页面视图模型（预计算，模板只展示） ----------

  async listPage(principal: RequestPrincipal, query: NegotiationListPageQuery): Promise<Record<string, unknown>> {
    const list = await this.list(principal, { q: query.q, status: query.status, page: query.page, pageSize: query.pageSize });
    return {
      rows: list.items.map(buildNegotiationRowVm),
      total: list.total,
      filters: { q: query.q ?? '', status: query.status ?? '' },
      selects: buildNegotiationFilterSelects({ status: query.status }),
      pagination: buildNegotiationPagination({ q: query.q, status: query.status, page: query.page, pageSize: query.pageSize, total: list.total }),
      canCreate: hasPermission(principal, PERMISSIONS.NEGOTIATION_CREATE),
      principalName: principal.displayName,
    };
  }

  async detailPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const detail = await this.detail(principal, id);
    const suppliers = isSupplierScoped(principal) ? [] : (await repo.listSupplierOptions(this.db())).map((s) => ({ id: s.id, name: s.name }));
    const adapter = getLiveKitAdapter();
    const vm = buildNegotiationDetailVm({ detail, currentUserId: principal.userId, livekitUrl: adapter.configured ? adapter.url : '', supplierOptions: suppliers });
    return { ...vm };
  }

  async newPage(principal: RequestPrincipal): Promise<Record<string, unknown>> {
    return {
      form: buildNegotiationForm('create', null, newSsrKey()),
      canWrite: hasPermission(principal, PERMISSIONS.NEGOTIATION_CREATE),
      principalName: principal.displayName,
    };
  }

  async editPage(principal: RequestPrincipal, id: string): Promise<Record<string, unknown>> {
    const row = await repo.findNegotiationById(this.db(), id);
    if (!row) throw notFound();
    if (row.status !== 'draft') throw new AppError(ERROR_CODES.STATE_INVALID_TRANSITION, HTTP_STATUS.unprocessable, '仅草稿状态可编辑');
    return {
      form: buildNegotiationForm('edit', { id: row.id, title: row.title, description: row.description, version: row.version }, newSsrKey()),
      canWrite: hasPermission(principal, PERMISSIONS.NEGOTIATION_CREATE),
      principalName: principal.displayName,
    };
  }

  async saveForm(principal: RequestPrincipal, form: NegotiationForm, opts: { id?: string; expectedVersion?: number }, ctx: RequestCtx = {} as RequestCtx): Promise<NegotiationWriteOutcome> {
    const c: RequestCtx = { ...ctx, idempotencyKey: ctx.idempotencyKey ?? form._idempotencyKey };
    if (opts.id !== undefined) {
      if (opts.expectedVersion === undefined) throw new AppError(ERROR_CODES.VALIDATION_ERROR, HTTP_STATUS.badRequest, '缺少 expectedVersion');
      return this.update(principal, opts.id, { expectedVersion: opts.expectedVersion, title: form.title, description: form.description }, c);
    }
    return this.create(principal, { title: form.title, description: form.description }, c);
  }
}

export type { NegotiationForm, QuoteSubmitBody, RegisterBody, SignoffBody, RecordingStopBody } from './schema.js';
export { PARTICIPANT_ROLES };
export { RecordingUnavailableError };
