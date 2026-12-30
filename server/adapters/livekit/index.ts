/**
 * LiveKit 适配器（S5-c 阳光议价；server/adapters 边界内唯一允许接触 livekit 的地方）：
 * - 原生 fetch + 自签 HS256 JWT（不安装 livekit-server-sdk）；
 * - 能力：签发房间 token、房间/参会状态查询、Webhook 验签、Egress 录制启动/停止；
 * - 未配置（env 缺失或占位值 change-me/placeholder）时 configured=false：
 *   议价降级“仅信令议价”，token/egress 调用抛 LIVEKIT_NOT_CONFIGURED；
 * - 录制仅服务端 Egress：egressEnabled=false 时 startEgress 抛 RECORDING_UNAVAILABLE（不退回浏览器录屏）。
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { AppEnv } from '../../config/env.js';

export class LiveKitNotConfiguredError extends Error {
  readonly code = 'LIVEKIT_NOT_CONFIGURED';
  constructor() {
    super('LIVEKIT_NOT_CONFIGURED');
    this.name = 'LiveKitNotConfiguredError';
  }
}

export class RecordingUnavailableError extends Error {
  readonly code = 'RECORDING_UNAVAILABLE';
  constructor(message = 'RECORDING_UNAVAILABLE') {
    super(message);
    this.name = 'RecordingUnavailableError';
  }
}

export interface LiveKitTokenRequest {
  readonly roomName: string;
  readonly identity: string;
  readonly name?: string;
  readonly canPublishAudio: boolean;
  readonly canPublishVideo: boolean;
  readonly canSubscribe?: boolean;
  readonly ttlSeconds?: number;
  readonly metadata?: string;
}

export interface LiveKitAdapter {
  readonly configured: boolean;
  readonly url: string;
  readonly egressEnabled: boolean;
  createToken(req: LiveKitTokenRequest): Promise<string>;
  listParticipants(roomName: string): Promise<LiveKitParticipantInfo[]>;
  removeParticipant(roomName: string, identity: string): Promise<void>;
  muteParticipantTrack(roomName: string, identity: string, trackSid: string, muted: boolean): Promise<void>;
  startEgress(req: { roomName: string; negotiationId: string }): Promise<{ egressId: string; status: string }>;
  stopEgress(egressId: string): Promise<void>;
  verifyWebhook(rawBody: string, authHeader: string): boolean;
}

export interface LiveKitParticipantInfo {
  readonly identity: string;
  readonly name: string;
  readonly state: string;
  readonly joinedAt: string;
}

export interface LiveKitConfig {
  readonly url: string;
  readonly wsUrl: string;
  readonly httpUrl: string;
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly webhookSecret: string;
  readonly egressEnabled: boolean;
  readonly tokenTtlSeconds: number;
}

function isPlaceholder(v: string | undefined): boolean {
  if (!v) return true;
  const t = v.trim().toLowerCase();
  return t === '' || t.includes('change-me') || t.includes('changeme') || t.includes('placeholder');
}

/** 解析 env → LiveKit 配置；缺失或占位值返回 null（视为未配置）。 */
export function resolveLiveKitConfig(env: Partial<AppEnv>): LiveKitConfig | null {
  if (isPlaceholder(env.LIVEKIT_URL) || isPlaceholder(env.LIVEKIT_API_KEY) || isPlaceholder(env.LIVEKIT_API_SECRET)) return null;
  const rawUrl = String(env.LIVEKIT_URL).trim();
  const wsUrl = rawUrl.startsWith('ws://') || rawUrl.startsWith('wss://') ? rawUrl : rawUrl.replace(/^https?:\/\//, (m) => (m === 'https://' ? 'wss://' : 'ws://'));
  const httpUrl = rawUrl.startsWith('http://') || rawUrl.startsWith('https://') ? rawUrl : rawUrl.replace(/^wss:\/\//, 'https://').replace(/^ws:\/\//, 'http://');
  return {
    url: rawUrl,
    wsUrl,
    httpUrl,
    apiKey: String(env.LIVEKIT_API_KEY).trim(),
    apiSecret: String(env.LIVEKIT_API_SECRET),
    webhookSecret: isPlaceholder(env.LIVEKIT_WEBHOOK_SECRET) ? String(env.LIVEKIT_API_SECRET) : String(env.LIVEKIT_WEBHOOK_SECRET),
    egressEnabled: Boolean(env.LIVEKIT_EGRESS_ENABLED),
    tokenTtlSeconds: Number(env.LIVEKIT_TOKEN_TTL_SECONDS ?? 3600),
  };
}

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function signJwtHs256(payload: Record<string, unknown>, secret: string, header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' }): string {
  const h = base64url(JSON.stringify(header));
  const p = base64url(JSON.stringify(payload));
  const sig = createHmac('sha256', secret).update(`${h}.${p}`).digest();
  return `${h}.${p}.${base64url(sig)}`;
}

export function verifyJwtHs256(token: string, secret: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, s] = parts as [string, string, string];
  const expected = base64url(createHmac('sha256', secret).update(`${h}.${p}`).digest());
  const a = Buffer.from(s);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const json = JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) as Record<string, unknown>;
    const now = Math.floor(Date.now() / 1000);
    if (typeof json.exp === 'number' && json.exp < now) return null;
    return json;
  } catch {
    return null;
  }
}

/** LiveKit AccessToken（JWT）：iss=API Key，sub=identity，video grants 控制音视频发布。 */
export function buildAccessToken(cfg: LiveKitConfig, req: LiveKitTokenRequest): string {
  const now = Math.floor(Date.now() / 1000);
  const ttl = req.ttlSeconds ?? cfg.tokenTtlSeconds;
  const grants: Record<string, unknown> = {
    room: req.roomName,
    roomJoin: true,
    canPublish: req.canPublishAudio || req.canPublishVideo,
    canPublishData: true,
    canSubscribe: req.canSubscribe !== false,
    canPublishAudio: req.canPublishAudio,
    canPublishVideo: req.canPublishVideo,
  };
  const payload: Record<string, unknown> = {
    iss: cfg.apiKey,
    sub: req.identity,
    name: req.name ?? req.identity,
    nbf: now - 10,
    exp: now + ttl,
    video: grants,
  };
  if (req.metadata) payload.metadata = req.metadata;
  return signJwtHs256(payload, cfg.apiSecret);
}

/** Webhook 验签：Authorization 为 LiveKit JWT（sha256 = base64(body)）；返回 true 表示签名有效且未过期。 */
export function verifyLiveKitWebhook(cfg: LiveKitConfig, rawBody: string, authHeader: string): boolean {
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) return false;
  const claims = verifyJwtHs256(token, cfg.webhookSecret);
  if (!claims) return false;
  const bodyHash = base64url(createHash('sha256').update(rawBody, 'utf8').digest());
  const claimHash = String(claims.sha256 ?? '');
  return claimHash === bodyHash;
}

async function livekitFetch(cfg: LiveKitConfig, path: string, init: { method?: string; body?: unknown; token: string }): Promise<Response> {
  const headers: Record<string, string> = { Authorization: `Bearer ${init.token}`, Accept: 'application/json' };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.body);
  }
  return fetch(`${cfg.httpUrl.replace(/\/+$/, '')}${path}`, { method: init.method ?? 'GET', headers, body });
}

function roomServiceToken(cfg: LiveKitConfig): string {
  const now = Math.floor(Date.now() / 1000);
  return signJwtHs256({ iss: cfg.apiKey, sub: cfg.apiKey, nbf: now - 10, exp: now + 120, video: { roomList: true, roomAdmin: true } }, cfg.apiSecret);
}

export class LiveKitHttpAdapter implements LiveKitAdapter {
  private readonly cfg: LiveKitConfig;

  constructor(cfg: LiveKitConfig) {
    this.cfg = cfg;
  }

  get configured(): boolean {
    return true;
  }
  get url(): string {
    return this.cfg.wsUrl;
  }
  get egressEnabled(): boolean {
    return this.cfg.egressEnabled;
  }

  async createToken(req: LiveKitTokenRequest): Promise<string> {
    return buildAccessToken(this.cfg, req);
  }

  async listParticipants(roomName: string): Promise<LiveKitParticipantInfo[]> {
    const res = await livekitFetch(this.cfg, `/twirp/livekit.RoomService/ListParticipants`, {
      method: 'POST',
      body: { room: roomName },
      token: roomServiceToken(this.cfg),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { participants?: Array<{ identity?: string; name?: string; state?: string; joined_at?: string }> };
    return (json.participants ?? []).map((p) => ({
      identity: String(p.identity ?? ''),
      name: String(p.name ?? ''),
      state: String(p.state ?? ''),
      joinedAt: String(p.joined_at ?? ''),
    }));
  }

  async removeParticipant(roomName: string, identity: string): Promise<void> {
    await livekitFetch(this.cfg, `/twirp/livekit.RoomService/RemoveParticipant`, {
      method: 'POST',
      body: { room: roomName, identity },
      token: roomServiceToken(this.cfg),
    });
  }

  async muteParticipantTrack(roomName: string, identity: string, trackSid: string, muted: boolean): Promise<void> {
    await livekitFetch(this.cfg, `/twirp/livekit.RoomService/MutePublishedTrack`, {
      method: 'POST',
      body: { room: roomName, identity, track_sid: trackSid, muted },
      token: roomServiceToken(this.cfg),
    });
  }

  async startEgress(req: { roomName: string; negotiationId: string }): Promise<{ egressId: string; status: string }> {
    if (!this.cfg.egressEnabled) throw new RecordingUnavailableError();
    const now = Math.floor(Date.now() / 1000);
    const token = signJwtHs256({ iss: this.cfg.apiKey, sub: this.cfg.apiKey, nbf: now - 10, exp: now + 120, video: { roomRecord: true } }, this.cfg.apiSecret);
    const res = await livekitFetch(this.cfg, `/twirp/livekit.Egress/StartRoomCompositeEgress`, {
      method: 'POST',
      body: { room_name: req.roomName, file_outputs: [] },
      token,
    });
    if (!res.ok) throw new RecordingUnavailableError('LIVEKIT_EGRESS_START_FAILED');
    const json = (await res.json()) as { egress_id?: string; status?: string };
    return { egressId: String(json.egress_id ?? ''), status: json.status === 'EGRESS_ACTIVE' ? 'active' : 'pending' };
  }

  async stopEgress(egressId: string): Promise<void> {
    if (!this.cfg.egressEnabled) throw new RecordingUnavailableError();
    const now = Math.floor(Date.now() / 1000);
    const token = signJwtHs256({ iss: this.cfg.apiKey, sub: this.cfg.apiKey, nbf: now - 10, exp: now + 120, video: { roomRecord: true } }, this.cfg.apiSecret);
    await livekitFetch(this.cfg, `/twirp/livekit.Egress/StopEgress`, { method: 'POST', body: { egress_id: egressId }, token });
  }

  verifyWebhook(rawBody: string, authHeader: string): boolean {
    return verifyLiveKitWebhook(this.cfg, rawBody, authHeader);
  }
}

/** 未配置适配器：configured=false；token 抛 LIVEKIT_NOT_CONFIGURED，egress 抛 RECORDING_UNAVAILABLE。 */
export class UnconfiguredLiveKitAdapter implements LiveKitAdapter {
  get configured(): boolean {
    return false;
  }
  get url(): string {
    return '';
  }
  get egressEnabled(): boolean {
    return false;
  }
  async createToken(): Promise<string> {
    throw new LiveKitNotConfiguredError();
  }
  async listParticipants(): Promise<LiveKitParticipantInfo[]> {
    return [];
  }
  async removeParticipant(): Promise<void> {
    return undefined;
  }
  async muteParticipantTrack(): Promise<void> {
    return undefined;
  }
  async startEgress(): Promise<{ egressId: string; status: string }> {
    throw new RecordingUnavailableError();
  }
  async stopEgress(): Promise<void> {
    throw new RecordingUnavailableError();
  }
  verifyWebhook(): boolean {
    return false;
  }
}

const unconfigured = new UnconfiguredLiveKitAdapter();
let current: LiveKitAdapter = unconfigured;

/** 兼容导出：当前生效适配器（未配置时 configured=false）。 */
export const livekitAdapter: LiveKitAdapter = {
  get configured() {
    return current.configured;
  },
  get url() {
    return current.url;
  },
  get egressEnabled() {
    return current.egressEnabled;
  },
  createToken: (req) => current.createToken(req),
  listParticipants: (room) => current.listParticipants(room),
  removeParticipant: (room, identity) => current.removeParticipant(room, identity),
  muteParticipantTrack: (room, identity, trackSid, muted) => current.muteParticipantTrack(room, identity, trackSid, muted),
  startEgress: (req) => current.startEgress(req),
  stopEgress: (egressId) => current.stopEgress(egressId),
  verifyWebhook: (raw, auth) => current.verifyWebhook(raw, auth),
};

export function getLiveKitAdapter(): LiveKitAdapter {
  return current;
}

export function setLiveKitAdapter(adapter: LiveKitAdapter | null): void {
  current = adapter ?? unconfigured;
}

export function configureLiveKitFromEnv(env: Partial<AppEnv>): LiveKitAdapter {
  const cfg = resolveLiveKitConfig(env);
  current = cfg ? new LiveKitHttpAdapter(cfg) : unconfigured;
  return current;
}
