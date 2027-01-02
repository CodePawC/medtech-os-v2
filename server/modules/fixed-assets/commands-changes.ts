/**
 * fixed-assets 写命令（固定资产变更申请）：全部走 runCommand。
 * - 创建：pending；校验资产存在且非已处置；记录 from_department/from_person（留空时取卡片当前值）；同事务写卡片履历 action='change'。
 *   - split：amount > 0；allocatedAmount 缺省取 amount（填写须相等）；allocationRatio 缺省按 amount / 源卡原值 × 100（2 位小数，四舍五入），
 *     填写须与计算值相差 ≤ 0.01；targetAssetId 可留空（批准时自动生成子卡）。
 *   - merge：整卡合并，amount 须为 0/留空（落库取源卡原值）或等于源卡原值；allocatedAmount 同源卡原值；allocationRatio 固定 100.00。
 *   - 其余类型：allocatedAmount = 0.00、allocationRatio = 0.00。
 * - 审批通过（pending → approved，写 decided_by/decided_at/decision_comment）：
 *   - transfer：更新卡片 using_department/responsible_person（to_* 非空时）；
 *   - dispose：卡片 status='disposed'，履历 action='disposal'；
 *   - revalue：原值改为 amount（须 > 0 且 >= 累计折旧，重算净值 = 原值 - 累计折旧 >= 0，否则 422）；
 *   - append：原值 += amount（> 0），重算净值；
 *   - adjust：to_department / to_person 非空时更新卡片对应字段；
 *   - split：源卡原值 -= amount（拆分后原值 >= 累计折旧），目标卡原值 += amount；目标缺省时自动生成子卡（卡号 `${源卡号}-S1`…）；
 *   - merge：目标卡原值/累计折旧 += 源卡原值/累计折旧，源卡归零并 status='disposed'；
 *   以上均写卡片履历 action='change'（split/merge 为 'split'/'merge'）。
 * - 驳回/撤销：仅 pending 可操作；驳回需 decided_by（CHECK decision_consistent），撤销不写 decided_by。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { CHANGE_ENTITY, CHANGE_ID_PREFIX, FIXED_ASSET_COMMANDS } from './constants.js';
import * as cardRepo from './repository-cards.js';
import * as repo from './repository-changes.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { ChangeDecisionBody, CreateChangeBody } from './schema.js';
import {
  assetNotFound,
  baseCtx,
  changeNotFound,
  checkError,
  invalidTransition,
  isCheckViolation,
  isUniqueViolation,
  newId,
  operatorNameOf,
  versionConflict,
} from './command-helpers.js';
import { centsToMoney, moneyToCents } from './calc.js';
import { applyApprovedChange } from './commands-changes-apply.js';

export interface ChangeAllocation {
  readonly amount: string;
  readonly allocatedAmount: string;
  readonly allocationRatio: string;
}

/**
 * 拆分/合并分摊归一（纯函数，整数分/万分比运算）：
 * 拆分：allocatedAmount 缺省取 amount；allocationRatio 缺省 = amount / 源卡原值 × 100（四舍五入 2 位），
 *       填写则与计算值相差 ≤ 0.01 才接受（否则 422 field=allocationRatio）。
 * 合并：整卡合并——amount 为 0/留空时落源卡原值，填写则必须等于源卡原值；allocatedAmount = 源卡原值；allocationRatio = 100.00。
 * 其余类型：amount 原样，allocatedAmount = 0.00，allocationRatio = 0.00。
 */
export function resolveChangeAllocation(
  changeType: string,
  amount: string,
  allocatedAmount: string | null | undefined,
  allocationRatio: string | null | undefined,
  sourceOriginalValue: string,
): ChangeAllocation {
  const allocatedRaw = allocatedAmount === undefined || allocatedAmount === null || allocatedAmount === '' ? null : allocatedAmount;
  const allocatedCents = allocatedRaw === null ? null : moneyToCents(allocatedRaw);
  if (allocatedRaw !== null && (!Number.isFinite(allocatedCents) || (allocatedCents as number) < 0)) {
    throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '分摊金额格式不正确', { field: 'allocatedAmount' });
  }
  const originalCents = moneyToCents(sourceOriginalValue);
  if (changeType === 'split') {
    const amountCents = moneyToCents(amount);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '拆分金额必须大于 0', { field: 'amount' });
    }
    if (originalCents > 0 && amountCents > originalCents) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '拆分金额合计不得超过资产原值', { field: 'amount' });
    }
    if (allocatedCents !== null && allocatedCents !== amountCents) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '拆分分摊金额须等于拆分金额', { field: 'allocatedAmount' });
    }
    const computedRatio = originalCents > 0 ? Math.round((amountCents * 10000) / originalCents) : 0;
    if (allocationRatio !== undefined && allocationRatio !== null && allocationRatio !== '') {
      const suppliedHundredths = moneyToCents(allocationRatio);
      if (!Number.isFinite(suppliedHundredths) || Math.abs(suppliedHundredths - computedRatio) > 1) {
        throw unprocessable(ERROR_CODES.VALIDATION_ERROR, `分摊比例与分摊金额/源卡原值不一致（应为 ${centsToMoney(computedRatio)}%）`, { field: 'allocationRatio' });
      }
    }
    return { amount: centsToMoney(amountCents), allocatedAmount: centsToMoney(amountCents), allocationRatio: centsToMoney(computedRatio) };
  }
  if (changeType === 'merge') {
    const amountCents = moneyToCents(amount);
    // 整卡合并：金额留空（0）按源卡原值落账；填写则必须等于源卡原值。
    if (!Number.isFinite(amountCents) || (amountCents !== 0 && amountCents !== originalCents)) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '合并为整卡合并，金额须为源卡原值或留空', { field: 'amount' });
    }
    if (allocatedCents !== null && allocatedCents !== originalCents) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '合并分摊金额须等于源卡原值', { field: 'allocatedAmount' });
    }
    if (allocationRatio !== undefined && allocationRatio !== null && allocationRatio !== '') {
      const suppliedHundredths = moneyToCents(allocationRatio);
      if (!Number.isFinite(suppliedHundredths) || Math.abs(suppliedHundredths - 10000) > 1) {
        throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '整卡合并的分摊比例应为 100.00%', { field: 'allocationRatio' });
      }
    }
    const original = centsToMoney(originalCents);
    return { amount: original, allocatedAmount: original, allocationRatio: '100.00' };
  }
  return { amount, allocatedAmount: '0.00', allocationRatio: '0.00' };
}

export class ChangeCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateChangeBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        assetId: body.assetId,
        changeType: body.changeType,
        targetAssetId: body.targetAssetId,
        fromDepartment: body.fromDepartment,
        toDepartment: body.toDepartment,
        fromPerson: body.fromPerson,
        toPerson: body.toPerson,
        amount: body.amount,
        allocatedAmount: body.allocatedAmount ?? null,
        allocationRatio: body.allocationRatio ?? null,
        reason: body.reason,
      },
      {
        name: FIXED_ASSET_COMMANDS.CHANGE_CREATE,
        async execute(tx, cmd) {
          const asset = await tx.lockById<cardRepo.AssetRow>('finance_fixed_assets', cmd.assetId);
          if (!asset) throw assetNotFound();
          if (asset.status === 'disposed') throw invalidTransition('已处置固定资产不可发起变更申请');
          if (cmd.targetAssetId) {
            if (cmd.targetAssetId === cmd.assetId) {
              throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '目标资产不能与源资产相同', { field: 'targetAssetId' });
            }
            const target = await cardRepo.findAssetById(tx.client, cmd.targetAssetId);
            if (!target) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '目标资产不存在', { field: 'targetAssetId' });
            if (target.status === 'disposed') throw invalidTransition('目标资产已处置，不可作为变更目标');
          }
          // 合并必须指定目标资产；拆分可不指定（批准时自动生成子卡）。
          if (cmd.changeType === 'merge' && !cmd.targetAssetId) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '合并变更必须指定目标资产', { field: 'targetAssetId' });
          }
          const alloc = resolveChangeAllocation(cmd.changeType, cmd.amount, cmd.allocatedAmount, cmd.allocationRatio, asset.original_value);
          const id = newId(CHANGE_ID_PREFIX);
          try {
            await repo.insertChange(tx.client, {
              id,
              assetId: cmd.assetId,
              targetAssetId: cmd.targetAssetId,
              changeType: cmd.changeType,
              fromDepartment: cmd.fromDepartment || asset.using_department,
              toDepartment: cmd.toDepartment,
              fromPerson: cmd.fromPerson || asset.responsible_person,
              toPerson: cmd.toPerson,
              amount: alloc.amount,
              allocatedAmount: alloc.allocatedAmount,
              allocationRatio: alloc.allocationRatio,
              reason: cmd.reason,
              requestedBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '变更申请编号冲突，请重试');
            throw err;
          }
          // 履历 (asset_id, asset_version) 唯一：发起申请即推进卡片版本，履历记在新版本上。
          let historyVersion: number;
          try {
            historyVersion = await tx.updateWithVersion(
              'finance_fixed_assets',
              asset.id,
              asset.version,
              cardRepo.assetTouchFieldsSet(asset.status).setSql,
              cardRepo.assetTouchFieldsSet(asset.status).params,
            );
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await cardRepo.insertHistory(tx.client, {
            assetId: cmd.assetId,
            assetVersion: historyVersion,
            action: 'change',
            fromStatus: asset.status,
            toStatus: asset.status,
            operatorId: principal.userId,
            operatorName: operatorNameOf(principal),
            comment: `发起${cmd.changeType}变更申请 ${id}：${cmd.reason}`.slice(0, 2000),
          });
          await tx.audit({
            action: 'fixed_asset_change.create',
            entity: CHANGE_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '发起固定资产变更申请',
            detail: {
              assetId: cmd.assetId,
              changeType: cmd.changeType,
              amount: alloc.amount,
              allocatedAmount: alloc.allocatedAmount,
              allocationRatio: alloc.allocationRatio,
              targetAssetId: cmd.targetAssetId,
            },
          });
          await tx.outbox({
            eventType: 'fixed_asset_change.created',
            entity: CHANGE_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { assetId: cmd.assetId, changeType: cmd.changeType, amount: alloc.amount },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async approve(principal: RequestPrincipal, id: string, body: ChangeDecisionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), changeId: id, expectedVersion: body.expectedVersion, comment: body.comment },
      {
        name: FIXED_ASSET_COMMANDS.CHANGE_APPROVE,
        async execute(tx, cmd) {
          const change = await tx.lockById<repo.ChangeRow>('finance_fixed_asset_changes', cmd.changeId);
          if (!change) throw changeNotFound();
          if (cmd.expectedVersion !== undefined && change.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (change.status !== 'pending') throw invalidTransition('仅待审批的变更申请可批准');
          const asset = await tx.lockById<cardRepo.AssetRow>('finance_fixed_assets', change.asset_id);
          if (!asset) throw assetNotFound();
          if (asset.status === 'disposed' && change.change_type !== 'dispose') {
            throw invalidTransition('资产已处置，变更申请不可再执行');
          }
          const opName = operatorNameOf(principal);
          const applied = await applyApprovedChange(tx, change, asset, cmd.comment, principal.userId, opName);
          const decFields = repo.changeDecisionFieldsSet('approved', principal.userId, cmd.comment);
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_fixed_asset_changes', change.id, change.version, decFields.setSql, decFields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'fixed_asset_change.approve',
            entity: CHANGE_ENTITY,
            entityId: change.id,
            entityVersion: newVersion,
            summary: '批准固定资产变更申请',
            detail: {
              assetId: change.asset_id,
              changeType: change.change_type,
              amount: change.amount,
              assetVersion: applied.assetVersion,
              createdTargetAssetId: applied.createdTargetAssetId ?? null,
            },
          });
          await tx.outbox({
            eventType: 'fixed_asset_change.approved',
            entity: CHANGE_ENTITY,
            entityId: change.id,
            entityVersion: newVersion,
            payload: { assetId: change.asset_id, changeType: change.change_type, assetVersion: applied.assetVersion },
          });
          return { id: change.id, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async reject(principal: RequestPrincipal, id: string, body: ChangeDecisionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.decide(principal, id, body, reqCtx, 'rejected');
  }

  async cancel(principal: RequestPrincipal, id: string, body: ChangeDecisionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    return this.decide(principal, id, body, reqCtx, 'cancelled');
  }

  private async decide(
    principal: RequestPrincipal,
    id: string,
    body: ChangeDecisionBody,
    reqCtx: RequestCtx,
    target: 'rejected' | 'cancelled',
  ): Promise<CommandResultRef> {
    const cmdName = target === 'rejected' ? FIXED_ASSET_COMMANDS.CHANGE_REJECT : FIXED_ASSET_COMMANDS.CHANGE_CANCEL;
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), changeId: id, expectedVersion: body.expectedVersion, comment: body.comment },
      {
        name: cmdName,
        async execute(tx, cmd) {
          const change = await tx.lockById<repo.ChangeRow>('finance_fixed_asset_changes', cmd.changeId);
          if (!change) throw changeNotFound();
          if (cmd.expectedVersion !== undefined && change.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (change.status !== 'pending') throw invalidTransition(target === 'rejected' ? '仅待审批的变更申请可驳回' : '仅待审批的变更申请可撤销');
          const fields = target === 'rejected'
            ? repo.changeDecisionFieldsSet('rejected', principal.userId, cmd.comment)
            : repo.changeCancelFieldsSet(cmd.comment);
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_fixed_asset_changes', change.id, change.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: target === 'rejected' ? 'fixed_asset_change.reject' : 'fixed_asset_change.cancel',
            entity: CHANGE_ENTITY,
            entityId: change.id,
            entityVersion: newVersion,
            summary: target === 'rejected' ? '驳回固定资产变更申请' : '撤销固定资产变更申请',
            detail: { assetId: change.asset_id, changeType: change.change_type, comment: cmd.comment },
          });
          await tx.outbox({
            eventType: target === 'rejected' ? 'fixed_asset_change.rejected' : 'fixed_asset_change.cancelled',
            entity: CHANGE_ENTITY,
            entityId: change.id,
            entityVersion: newVersion,
            payload: { assetId: change.asset_id, status: target },
          });
          return { id: change.id, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
