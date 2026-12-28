import { describe, it, expect } from 'vitest';
import { EventBus, sanitizeEvent } from '../../server/kernel/event-bus.js';
import type { DomainEvent } from '../../server/shared/response.js';

describe('kernel/event-bus', () => {
  it('sanitizeEvent 只保留 {entity,id,version,type}，丢弃敏感字段', () => {
    const ev = sanitizeEvent({ entity: 'approval', id: 'AP-1', version: 3, type: 'approval.approved', phone: '13800001111', amount: 99 } as unknown as DomainEvent);
    expect(ev).toEqual({ entity: 'approval', id: 'AP-1', version: 3, type: 'approval.approved' });
    expect(Object.keys(ev ?? {}).sort()).toEqual(['entity', 'id', 'type', 'version']);
  });

  it('sanitizeEvent 拒绝不完整事件', () => {
    expect(sanitizeEvent(null)).toBeNull();
    expect(sanitizeEvent({ entity: 'a', id: '1', type: 't' })).toBeNull();
    expect(sanitizeEvent({ entity: 'a', id: '', version: 1, type: 't' })).toBeNull();
    expect(sanitizeEvent({ entity: 'a', id: '1', version: -1, type: 't' })).toBeNull();
  });

  it('publish 扇出到订阅者并分配递增 eventId', () => {
    const bus = new EventBus({ maxConnections: 2 });
    const got: Array<{ eventId: number; event: DomainEvent }> = [];
    const unsub = bus.subscribe((event, eventId) => got.push({ eventId, event }), () => undefined);
    expect(unsub).toBeTypeOf('function');
    bus.publish({ entity: 'equipment', id: 'EQ-1', version: 1, type: 'equipment.updated' });
    bus.publish({ entity: 'equipment', id: 'EQ-1', version: 2, type: 'equipment.updated' });
    expect(got.map((g) => g.eventId)).toEqual([1, 2]);
    expect(got[1]?.event.version).toBe(2);
    unsub?.();
    bus.publish({ entity: 'equipment', id: 'EQ-2', version: 1, type: 'equipment.created' });
    expect(got).toHaveLength(2);
  });

  it('连接数上限：超限 subscribe 返回 null，释放后可再订阅', () => {
    const bus = new EventBus({ maxConnections: 1 });
    const first = bus.subscribe(() => undefined, () => undefined);
    expect(first).not.toBeNull();
    expect(bus.subscribe(() => undefined, () => undefined)).toBeNull();
    expect(bus.connectionCount).toBe(1);
    first?.();
    expect(bus.connectionCount).toBe(0);
    expect(bus.subscribe(() => undefined, () => undefined)).not.toBeNull();
  });

  it('replaySince 补发最近事件（Last-Event-ID）', () => {
    const bus = new EventBus({ maxConnections: 5 });
    for (let i = 1; i <= 5; i += 1) bus.publish({ entity: 'e', id: `ID-${i}`, version: i, type: 'e.changed' });
    const replayed = bus.replaySince(3);
    expect(replayed.map((r) => r.eventId)).toEqual([4, 5]);
    expect(replayed[0]?.event.id).toBe('ID-4');
  });

  it('closeAll 关闭全部连接并清空计数', () => {
    const bus = new EventBus({ maxConnections: 5 });
    let closed = 0;
    bus.subscribe(() => undefined, () => { closed += 1; });
    bus.subscribe(() => undefined, () => { closed += 1; });
    bus.closeAll();
    expect(closed).toBe(2);
    expect(bus.connectionCount).toBe(0);
  });
});
