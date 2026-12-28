/**
 * 显式状态机：类型与运行时（可单测的最小实现）。
 * 业务规则只允许在 kernel/ 与 modules 的 definitions/service 中：
 * 状态/动作/角色/守卫/副作用全部显式声明；转换执行只依赖注入的上下文。
 */
import { ERROR_CODES, AppError, unprocessable } from '../shared/errors.js';

export type StateId = string;
export type ActionId = string;
export type RoleId = string;

export interface GuardContext<TCtx, TData = unknown> {
  readonly ctx: TCtx;
  readonly data: TData;
  readonly actor: { readonly id: string; readonly role: RoleId };
  readonly from: StateId;
  readonly action: ActionId;
}

export type Guard<TCtx, TData = unknown> = (input: GuardContext<TCtx, TData>) => boolean | Promise<boolean>;

export type SideEffect<TCtx, TData = unknown> = (
  input: GuardContext<TCtx, TData> & { readonly to: StateId },
) => void | Promise<void>;

export interface TransitionDefinition<TCtx, TData = unknown> {
  readonly action: ActionId;
  readonly from: readonly StateId[];
  readonly to: StateId;
  /** 允许执行该动作的角色；空数组表示仅需通过守卫（不推荐）。 */
  readonly roles: readonly RoleId[];
  readonly guards?: readonly Guard<TCtx, TData>[];
  readonly effects?: readonly SideEffect<TCtx, TData>[];
}

export interface StateMachineDefinition<TCtx, TData = unknown> {
  readonly id: string;
  readonly initial: StateId;
  readonly states: readonly StateId[];
  readonly terminal: readonly StateId[];
  readonly transitions: readonly TransitionDefinition<TCtx, TData>[];
}

export interface TransitionResult<TData = unknown> {
  readonly from: StateId;
  readonly to: StateId;
  readonly action: ActionId;
  readonly data: TData;
  readonly effectsRan: number;
}

export interface ExecuteInput<TCtx, TData> {
  readonly machine: StateMachineDefinition<TCtx, TData>;
  readonly current: StateId;
  readonly action: ActionId;
  readonly actor: { readonly id: string; readonly role: RoleId };
  readonly ctx: TCtx;
  readonly data: TData;
  /** 守卫通过后、状态变更前调用（命令处理器用于乐观锁/行锁/写审计）。 */
  readonly onTransition?: (from: StateId, to: StateId, action: ActionId) => void | Promise<void>;
  /** 状态变更后、副作用前调用（命令处理器用于落库新状态与版本）。 */
  readonly onPersist?: (to: StateId, data: TData) => void | Promise<void>;
}

function assertKnownState<TCtx, TData>(machine: StateMachineDefinition<TCtx, TData>, state: StateId): void {
  if (!machine.states.includes(state)) {
    throw new AppError(ERROR_CODES.STATE_INVALID_TRANSITION, 422, `未知状态：${state}`);
  }
}

/** 查找某状态下某动作的转换定义；不存在返回 undefined。 */
export function findTransition<TCtx, TData>(
  machine: StateMachineDefinition<TCtx, TData>,
  state: StateId,
  action: ActionId,
): TransitionDefinition<TCtx, TData> | undefined {
  return machine.transitions.find((t) => t.action === action && t.from.includes(state));
}

/** 只读判定（不执行副作用）：用于 UI 按钮可见性/权限矩阵测试。 */
export async function canExecute<TCtx, TData>(
  input: Omit<ExecuteInput<TCtx, TData>, 'onTransition' | 'onPersist'>,
): Promise<{ allowed: boolean; reason?: string; code?: string }> {
  const { machine, current, action, actor, ctx, data } = input;
  if (!machine.states.includes(current)) return { allowed: false, reason: `未知状态：${current}`, code: ERROR_CODES.STATE_INVALID_TRANSITION };
  const t = findTransition(machine, current, action);
  if (!t) return { allowed: false, reason: `状态 ${current} 不允许动作 ${action}`, code: ERROR_CODES.STATE_INVALID_TRANSITION };
  if (!t.roles.includes(actor.role)) return { allowed: false, reason: `角色 ${actor.role} 无权执行 ${action}`, code: ERROR_CODES.STATE_FORBIDDEN_ROLE };
  for (const guard of t.guards ?? []) {
    const ok = await guard({ ctx, data, actor, from: current, action });
    if (!ok) return { allowed: false, reason: `守卫未通过：${action}`, code: ERROR_CODES.STATE_GUARD_FAILED };
  }
  return { allowed: true };
}

/**
 * 执行一次状态转换：
 * 1) 校验状态/动作/角色；2) 顺序执行守卫；3) onTransition；4) onPersist；5) 顺序执行副作用。
 * 任一步抛错则中止，调用方（命令处理器）负责事务回滚。
 */
export async function executeTransition<TCtx, TData>(
  input: ExecuteInput<TCtx, TData>,
): Promise<TransitionResult<TData>> {
  const { machine, current, action, actor, ctx, data, onTransition, onPersist } = input;
  assertKnownState(machine, current);
  if (machine.terminal.includes(current)) {
    throw unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, `终态 ${current} 只读，不允许动作 ${action}`);
  }
  const t = findTransition(machine, current, action);
  if (!t) {
    throw unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, `状态 ${current} 不允许动作 ${action}`);
  }
  if (!t.roles.includes(actor.role)) {
    throw new AppError(ERROR_CODES.STATE_FORBIDDEN_ROLE, 403, `角色 ${actor.role} 无权执行 ${action}`, { from: current, action });
  }
  const guardCtx: GuardContext<TCtx, TData> = { ctx, data, actor, from: current, action };
  for (const guard of t.guards ?? []) {
    const ok = await guard(guardCtx);
    if (!ok) {
      throw unprocessable(ERROR_CODES.STATE_GUARD_FAILED, `守卫未通过：${action}`, { from: current, action });
    }
  }
  if (onTransition) await onTransition(current, t.to, action);
  if (onPersist) await onPersist(t.to, data);
  let effectsRan = 0;
  for (const effect of t.effects ?? []) {
    await effect({ ...guardCtx, to: t.to });
    effectsRan += 1;
  }
  return { from: current, to: t.to, action, data, effectsRan };
}

/** 枚举某状态下的可执行动作（角色过滤 + 守卫判定），用于矩阵测试与视图模型准备。 */
export async function availableActions<TCtx, TData>(
  input: Omit<ExecuteInput<TCtx, TData>, 'onTransition' | 'onPersist' | 'action'>,
): Promise<ActionId[]> {
  const actions = new Set<ActionId>();
  for (const t of input.machine.transitions) {
    if (!t.from.includes(input.current)) continue;
    const verdict = await canExecute({ ...input, action: t.action });
    if (verdict.allowed) actions.add(t.action);
  }
  return [...actions];
}
