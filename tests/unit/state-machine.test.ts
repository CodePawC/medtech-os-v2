import { describe, it, expect } from 'vitest';
import {
  executeTransition,
  canExecute,
  availableActions,
  findTransition,
  type StateMachineDefinition,
} from '../../server/kernel/state-machine.js';
import { ERROR_CODES } from '../../server/shared/errors.js';

interface SampleCtx {
  readonly comment?: string;
  readonly approvedAmount?: number;
}
interface SampleData {
  readonly amount: number;
}

/** 样例状态机：draft → pending → approved/rejected → archived（7 状态线性链的缩影）。 */
const machine: StateMachineDefinition<SampleCtx, SampleData> = {
  id: 'sample.approval',
  initial: 'draft',
  states: ['draft', 'pending_dept', 'pending_engineering', 'approved', 'rejected', 'archived'],
  terminal: ['archived'],
  transitions: [
    {
      action: 'submit',
      from: ['draft'],
      to: 'pending_dept',
      roles: ['applicant'],
      guards: [(i) => i.data.amount > 0],
      effects: [],
    },
    {
      action: 'dept_approve',
      from: ['pending_dept'],
      to: 'pending_engineering',
      roles: ['dept_head', 'admin'],
      guards: [(i) => (i.ctx.comment ?? '').length > 0],
    },
    {
      action: 'approve',
      from: ['pending_engineering'],
      to: 'approved',
      roles: ['committee'],
      effects: [(i) => { if (i.data.amount > 1_000_000) throw new Error('effect guard failed'); }],
    },
    { action: 'reject', from: ['pending_dept', 'pending_engineering'], to: 'rejected', roles: ['dept_head', 'committee', 'admin'] },
    { action: 'archive', from: ['approved', 'rejected'], to: 'archived', roles: ['admin'] },
  ],
};

const base = { machine, actor: { id: 'u1', role: 'applicant' }, ctx: {} as SampleCtx, data: { amount: 5000 } };

describe('kernel/state-machine', () => {
  it('findTransition 仅匹配当前状态与动作', () => {
    expect(findTransition(machine, 'draft', 'submit')?.to).toBe('pending_dept');
    expect(findTransition(machine, 'draft', 'approve')).toBeUndefined();
  });

  it('合法转换按序执行 onTransition → onPersist → effects 并返回结果', async () => {
    const order: string[] = [];
    const res = await executeTransition({
      ...base,
      current: 'draft',
      action: 'submit',
      onTransition: (from, to, action) => { order.push(`transition:${from}->${to}:${action}`); },
      onPersist: (to) => { order.push(`persist:${to}`); },
    });
    expect(res).toMatchObject({ from: 'draft', to: 'pending_dept', action: 'submit', effectsRan: 0 });
    expect(order).toEqual(['transition:draft->pending_dept:submit', 'persist:pending_dept']);
  });

  it('未知状态 / 非法动作抛 STATE_INVALID_TRANSITION(422)', async () => {
    await expect(executeTransition({ ...base, current: 'nope', action: 'submit' })).rejects.toMatchObject({
      code: ERROR_CODES.STATE_INVALID_TRANSITION, status: 422,
    });
    await expect(executeTransition({ ...base, current: 'draft', action: 'approve' })).rejects.toMatchObject({
      code: ERROR_CODES.STATE_INVALID_TRANSITION, status: 422,
    });
  });

  it('终态只读：archived 不允许任何动作', async () => {
    await expect(executeTransition({ ...base, current: 'archived', action: 'archive' })).rejects.toMatchObject({
      code: ERROR_CODES.STATE_INVALID_TRANSITION, status: 422, message: expect.stringContaining('终态'),
    });
    expect((await canExecute({ ...base, current: 'archived', action: 'archive' })).allowed).toBe(false);
  });

  it('角色不符抛 STATE_FORBIDDEN_ROLE(403)', async () => {
    await expect(executeTransition({ ...base, current: 'draft', action: 'submit', actor: { id: 'u2', role: 'guest' } })).rejects.toMatchObject({
      code: ERROR_CODES.STATE_FORBIDDEN_ROLE, status: 403,
    });
  });

  it('守卫未通过抛 STATE_GUARD_FAILED(422) 且不执行副作用', async () => {
    let persisted = false;
    await expect(
      executeTransition({ ...base, current: 'draft', action: 'submit', data: { amount: 0 }, onPersist: () => { persisted = true; } }),
    ).rejects.toMatchObject({ code: ERROR_CODES.STATE_GUARD_FAILED, status: 422 });
    expect(persisted).toBe(false);
    await expect(
      executeTransition({ ...base, current: 'pending_dept', action: 'dept_approve', actor: { id: 'd', role: 'dept_head' }, ctx: { comment: '' } }),
    ).rejects.toMatchObject({ code: ERROR_CODES.STATE_GUARD_FAILED });
  });

  it('副作用抛错会向上抛出（调用方事务回滚）', async () => {
    await expect(
      executeTransition({ ...base, current: 'pending_engineering', action: 'approve', actor: { id: 'c', role: 'committee' }, data: { amount: 2_000_000 } }),
    ).rejects.toThrow('effect guard failed');
  });

  it('canExecute / availableActions 返回角色×状态×动作矩阵', async () => {
    expect((await canExecute({ ...base, current: 'draft', action: 'submit' })).allowed).toBe(true);
    const applicant = await availableActions({ ...base, current: 'draft', actor: { id: 'u1', role: 'applicant' } });
    expect(applicant).toEqual(['submit']);
    const admin = await availableActions({ ...base, current: 'pending_dept', actor: { id: 'a', role: 'admin' }, ctx: { comment: 'ok' } });
    expect(admin.sort()).toEqual(['dept_approve', 'reject']);
    const guest = await availableActions({ ...base, current: 'pending_dept', actor: { id: 'g', role: 'guest' }, ctx: { comment: 'ok' } });
    expect(guest).toEqual([]);
  });

  it('dept_approve → approve → archive 全链转换', async () => {
    let state = 'draft';
    const data: SampleData = { amount: 5000 };
    const run = async (action: string, role: string, ctx: SampleCtx = {}): Promise<void> => {
      const r = await executeTransition({ machine, current: state, action, actor: { id: 'x', role }, ctx, data });
      state = r.to;
    };
    await run('submit', 'applicant');
    await run('dept_approve', 'dept_head', { comment: '同意' });
    await run('approve', 'committee');
    await run('archive', 'admin');
    expect(state).toBe('archived');
    expect(data.amount).toBe(5000);
  });
});
