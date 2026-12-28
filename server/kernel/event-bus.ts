import { EventEmitter } from 'node:events';
import type pg from 'pg';
import type { Logger } from 'pino';
import { SSE_EVENT_FIELDS } from '../config/constants.js';
import type { DomainEvent } from '../shared/response.js';

/** SSE 事件只保留 {entity,id,version,type} 四个字段，丢弃任何额外字段（防敏感数据外泄）。 */
export function sanitizeEvent(raw: unknown): DomainEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const entity = typeof r.entity === 'string' ? r.entity : '';
  const id = typeof r.id === 'string' ? r.id : '';
  const type = typeof r.type === 'string' ? r.type : '';
  const version = typeof r.version === 'number' && Number.isFinite(r.version) ? r.version : -1;
  if (!entity || !id || !type || version < 0) return null;
  const out: Record<string, unknown> = {};
  for (const f of SSE_EVENT_FIELDS) out[f] = f === 'version' ? version : r[f];
  return out as unknown as DomainEvent;
}

export interface EventBusOptions {
  readonly maxConnections: number;
  readonly logger?: Logger;
  /** 多实例预留：PG LISTEN/NOTIFY 扇出通道（S1 可单进程，不启用）。 */
  readonly pgListener?: { readonly pool: pg.Pool; readonly channel: string };
}

interface Subscriber {
  readonly id: number;
  readonly send: (event: DomainEvent, eventId: number) => void;
  readonly close: () => void;
}

/**
 * SSE 事件总线：
 * - 单进程内 EventEmitter 扇出；连接数上限（默认 400）。
 * - 多实例接口预留：publish() 时可同时 NOTIFY pg channel（S1 未启用 LISTEN 侧，见 README 降级说明）。
 * - 事件 ID 单调递增（进程内）；Last-Event-ID 重连时仅补发最近缓冲事件。
 */
export class EventBus {
  private readonly emitter = new EventEmitter();
  private readonly subs = new Map<number, Subscriber>();
  private nextSubId = 1;
  private nextEventId = 1;
  private readonly recent: Array<{ eventId: number; event: DomainEvent }> = [];
  private readonly maxRecent = 100;
  private readonly maxConnections: number;
  private readonly logger?: Logger;
  private readonly pgListener?: { readonly pool: pg.Pool; readonly channel: string };

  constructor(opts: EventBusOptions) {
    this.emitter.setMaxListeners(0);
    this.maxConnections = opts.maxConnections;
    this.logger = opts.logger;
    this.pgListener = opts.pgListener;
  }

  get connectionCount(): number {
    return this.subs.size;
  }

  /** 发布事件：清洗字段 → 分配 eventId → 单进程广播 →（预留）PG NOTIFY。 */
  publish(raw: DomainEvent): DomainEvent | null {
    const event = sanitizeEvent(raw);
    if (!event) return null;
    const eventId = this.nextEventId++;
    this.recent.push({ eventId, event });
    if (this.recent.length > this.maxRecent) this.recent.shift();
    for (const sub of this.subs.values()) sub.send(event, eventId);
    if (this.pgListener) {
      void this.pgListener.pool
        .query('SELECT pg_notify($1, $2)', [this.pgListener.channel, JSON.stringify({ eventId, event })])
        .catch((err: unknown) => this.logger?.warn({ err: (err as Error).message }, 'pg_notify failed'));
    }
    return event;
  }

  /** 订阅：返回取消函数；超过连接上限返回 null。 */
  subscribe(send: (event: DomainEvent, eventId: number) => void, close: () => void): (() => void) | null {
    if (this.subs.size >= this.maxConnections) return null;
    const id = this.nextSubId++;
    this.subs.set(id, { id, send, close });
    return () => {
      this.subs.delete(id);
    };
  }

  /** Last-Event-ID 重连补发：返回 eventId 大于 lastEventId 的最近事件。 */
  replaySince(lastEventId: number): Array<{ eventId: number; event: DomainEvent }> {
    return this.recent.filter((r) => r.eventId > lastEventId);
  }

  /** 优雅停机：关闭全部连接。 */
  closeAll(): void {
    for (const sub of [...this.subs.values()]) {
      try {
        sub.close();
      } catch {
        // 忽略关闭异常
      }
      this.subs.delete(sub.id);
    }
  }
}
