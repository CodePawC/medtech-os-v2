/**
 * fixed-assets 写命令（固定资产卡片 / 状态变更 / 折旧计提）：全部走 runCommand
 * （事务 + 行锁 + version 乐观锁 + 幂等键 + 审计/outbox + 履历同事务）。
 * - 新建：cardNo 留空自动生成（FA- 去掉连字符，满足 card_no 格式）；同事务写履历 action='create'（asset_version=1）。
 * - 编辑：已处置只读 422；净值 = 原值 - 累计折旧 且不得为负；status 变化时履历 action='status_change' 否则 'update'。
 * - 状态变更：独立命令（POST /:id/status）；已处置卡片终态只读（不可再变更）。
 * - 折旧计提：同资产同期间唯一（重复 409）；已处置/已提足 422；期间不得早于启用月份；同步更新卡片累计折旧/净值/version，
 *   写履历 action='depreciation'（asset_version=新版本，from_status=to_status=当前状态）。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  ASSET_ENTITY,
  ASSET_ID_PREFIX,
  DEPRECIATION_ENTITY,
  DEPRECIATION_ID_PREFIX,
  FIXED_ASSET_COMMANDS,
} from './constants.js';
import * as repo from './repository-cards.js';
import * as optRepo from './repository-cards-options.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { AssetStatusBody, CreateAssetBody, DepreciateBody, UpdateAssetBody } from './schema.js';
import {
  assetNotFound,
  baseCtx,
  checkError,
  invalidTransition,
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  newId,
  operatorNameOf,
  pgDateString,
  versionConflict,
} from './command-helpers.js';
import { centsToMoney, computeMonthlyDepreciation, moneyToCents } from './calc.js';

export class CardCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateAssetBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        cardNo: body.cardNo ?? null,
        name: body.name,
        category: body.category,
        originalValue: body.originalValue,
        residualRate: body.residualRate,
        usefulLifeYears: body.usefulLifeYears,
        depreciationMethod: body.depreciationMethod,
        startDate: body.startDate,
        usingDepartment: body.usingDepartment,
        responsiblePerson: body.responsiblePerson,
        equipmentId: body.equipmentId,
        status: body.status,
        remark: body.remark,
      },
      {
        name: FIXED_ASSET_COMMANDS.ASSET_CREATE,
        async execute(tx, cmd) {
          const id = newId(ASSET_ID_PREFIX);
          const cardNo = cmd.cardNo ?? id.replace(/-/g, '').slice(0, 32);
          if ((await repo.countAssetsByCardNo(tx.client, cardNo)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '固定资产卡片编号已存在', { field: 'cardNo' });
          }
          if (cmd.equipmentId && !(await optRepo.equipmentExists(tx.client, cmd.equipmentId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联设备不存在', { field: 'equipmentId' });
          }
          try {
            await repo.insertAsset(tx.client, {
              id,
              cardNo,
              name: cmd.name,
              category: cmd.category,
              originalValue: cmd.originalValue,
              residualRate: cmd.residualRate,
              usefulLifeYears: cmd.usefulLifeYears,
              depreciationMethod: cmd.depreciationMethod,
              startDate: cmd.startDate,
              usingDepartment: cmd.usingDepartment,
              responsiblePerson: cmd.responsiblePerson,
              equipmentId: cmd.equipmentId,
              status: cmd.status,
              remark: cmd.remark,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '固定资产卡片编号已存在', { field: 'cardNo' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在', { field: 'equipmentId' });
            throw err;
          }
          await repo.insertHistory(tx.client, {
            assetId: id,
            assetVersion: 1,
            action: 'create',
            fromStatus: null,
            toStatus: cmd.status,
            operatorId: principal.userId,
            operatorName: operatorNameOf(principal),
            comment: '新建固定资产卡片',
          });
          await tx.audit({
            action: 'fixed_asset.create',
            entity: ASSET_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建固定资产卡片',
            detail: { cardNo, name: cmd.name, originalValue: cmd.originalValue },
          });
          await tx.outbox({
            eventType: 'fixed_asset.created',
            entity: ASSET_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: cmd.status, category: cmd.category, originalValue: cmd.originalValue },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async update(principal: RequestPrincipal, id: string, body: UpdateAssetBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        assetId: id,
        expectedVersion: body.expectedVersion,
        cardNo: body.cardNo,
        name: body.name,
        category: body.category,
        originalValue: body.originalValue,
        residualRate: body.residualRate,
        usefulLifeYears: body.usefulLifeYears,
        depreciationMethod: body.depreciationMethod,
        startDate: body.startDate,
        usingDepartment: body.usingDepartment,
        responsiblePerson: body.responsiblePerson,
        equipmentId: body.equipmentId,
        status: body.status,
        remark: body.remark,
      },
      {
        name: FIXED_ASSET_COMMANDS.ASSET_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.AssetRow>('finance_fixed_assets', cmd.assetId);
          if (!locked) throw assetNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status === 'disposed') throw invalidTransition('已处置固定资产为只读，不可编辑');
          if (cmd.cardNo !== locked.card_no && (await repo.countAssetsByCardNo(tx.client, cmd.cardNo, cmd.assetId)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '固定资产卡片编号已存在', { field: 'cardNo' });
          }
          if (cmd.equipmentId && cmd.equipmentId !== locked.equipment_id && !(await optRepo.equipmentExists(tx.client, cmd.equipmentId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联设备不存在', { field: 'equipmentId' });
          }
          const originalCents = moneyToCents(cmd.originalValue);
          const accumulatedCents = moneyToCents(locked.accumulated_depreciation);
          const nbvCents = (Number.isFinite(originalCents) ? originalCents : 0) - (Number.isFinite(accumulatedCents) ? accumulatedCents : 0);
          if (nbvCents < 0) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '原值不得低于累计折旧（净值不能为负）', { field: 'originalValue' });
          }
          const fields = repo.assetFieldsSet(
            {
              cardNo: cmd.cardNo,
              name: cmd.name,
              category: cmd.category,
              originalValue: cmd.originalValue,
              residualRate: cmd.residualRate,
              usefulLifeYears: cmd.usefulLifeYears,
              depreciationMethod: cmd.depreciationMethod,
              startDate: cmd.startDate,
              usingDepartment: cmd.usingDepartment,
              responsiblePerson: cmd.responsiblePerson,
              equipmentId: cmd.equipmentId,
              status: cmd.status,
              remark: cmd.remark,
            },
            centsToMoney(nbvCents),
          );
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_fixed_assets', cmd.assetId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '固定资产卡片编号已存在', { field: 'cardNo' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在', { field: 'equipmentId' });
            throw err;
          }
          const statusChanged = cmd.status !== locked.status;
          await repo.insertHistory(tx.client, {
            assetId: cmd.assetId,
            assetVersion: newVersion,
            action: statusChanged ? 'status_change' : 'update',
            fromStatus: locked.status,
            toStatus: cmd.status,
            operatorId: principal.userId,
            operatorName: operatorNameOf(principal),
            comment: statusChanged ? `状态由 ${locked.status} 变更为 ${cmd.status}` : '编辑固定资产卡片',
          });
          await tx.audit({
            action: statusChanged ? 'fixed_asset.status' : 'fixed_asset.update',
            entity: ASSET_ENTITY,
            entityId: cmd.assetId,
            entityVersion: newVersion,
            summary: statusChanged ? '变更固定资产状态' : '编辑固定资产卡片',
            detail: { cardNo: cmd.cardNo, name: cmd.name, originalValue: cmd.originalValue, status: cmd.status, fromStatus: locked.status },
          });
          await tx.outbox({
            eventType: statusChanged ? 'fixed_asset.status_changed' : 'fixed_asset.updated',
            entity: ASSET_ENTITY,
            entityId: cmd.assetId,
            entityVersion: newVersion,
            payload: { status: cmd.status, category: cmd.category, originalValue: cmd.originalValue, fromStatus: locked.status },
          });
          return { id: cmd.assetId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async changeStatus(principal: RequestPrincipal, id: string, body: AssetStatusBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        assetId: id,
        expectedVersion: body.expectedVersion,
        status: body.status,
        comment: body.comment,
      },
      {
        name: FIXED_ASSET_COMMANDS.ASSET_STATUS,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.AssetRow>('finance_fixed_assets', cmd.assetId);
          if (!locked) throw assetNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status === 'disposed') throw invalidTransition('已处置固定资产为终态，不可变更状态');
          if (locked.status === cmd.status) throw invalidTransition(`固定资产已处于「${cmd.status}」状态`);
          const fields = repo.assetStatusFieldsSet(cmd.status);
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_fixed_assets', cmd.assetId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          const isDispose = cmd.status === 'disposed';
          await repo.insertHistory(tx.client, {
            assetId: cmd.assetId,
            assetVersion: newVersion,
            action: isDispose ? 'disposal' : 'status_change',
            fromStatus: locked.status,
            toStatus: cmd.status,
            operatorId: principal.userId,
            operatorName: operatorNameOf(principal),
            comment: cmd.comment || (isDispose ? '处置固定资产' : `状态由 ${locked.status} 变更为 ${cmd.status}`),
          });
          await tx.audit({
            action: 'fixed_asset.status',
            entity: ASSET_ENTITY,
            entityId: cmd.assetId,
            entityVersion: newVersion,
            summary: '变更固定资产状态',
            detail: { fromStatus: locked.status, toStatus: cmd.status },
          });
          await tx.outbox({
            eventType: 'fixed_asset.status_changed',
            entity: ASSET_ENTITY,
            entityId: cmd.assetId,
            entityVersion: newVersion,
            payload: { status: cmd.status, fromStatus: locked.status },
          });
          return { id: cmd.assetId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async depreciate(principal: RequestPrincipal, id: string, body: DepreciateBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), assetId: id, period: body.period, note: body.note },
      {
        name: FIXED_ASSET_COMMANDS.DEPRECIATION_ACCRUE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.AssetRow>('finance_fixed_assets', cmd.assetId);
          if (!locked) throw assetNotFound();
          if (locked.status === 'disposed') throw invalidTransition('已处置固定资产不可计提折旧');
          const startMonth = pgDateString(locked.start_date).slice(0, 7);
          if (cmd.period < startMonth) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, `计提期间不得早于资产启用月份（${startMonth}）`, { field: 'period' });
          }
          const existing = await repo.findDepreciationByAssetPeriod(tx.client, cmd.assetId, cmd.period);
          if (existing) throw conflict(ERROR_CODES.CONFLICT, '该资产在此期间已计提折旧', { field: 'period' });
          const calc = computeMonthlyDepreciation({
            method: locked.depreciation_method,
            originalValue: locked.original_value,
            residualRate: locked.residual_rate,
            usefulLifeYears: locked.useful_life_years,
            accumulatedDepreciation: locked.accumulated_depreciation,
            netBookValue: locked.net_book_value,
          });
          if (calc.amount === '0.00') {
            throw invalidTransition('该资产已提足折旧，无需继续计提');
          }
          const id = newId(DEPRECIATION_ID_PREFIX);
          let entryRow: repo.DepreciationRow;
          try {
            entryRow = await repo.insertDepreciationEntry(tx.client, {
              id,
              assetId: cmd.assetId,
              period: cmd.period,
              method: locked.depreciation_method,
              amount: calc.amount,
              accumulatedAfter: calc.accumulatedAfter,
              netValueAfter: calc.netValueAfter,
              note: cmd.note,
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '该资产在此期间已计提折旧', { field: 'period' });
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          const fields = repo.assetDepreciationFieldsSet(calc.accumulatedAfter, calc.netValueAfter);
          let newVersion: number;
          try {
            newVersion = await tx.updateWithVersion('finance_fixed_assets', cmd.assetId, locked.version, fields.setSql, fields.params);
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await repo.insertHistory(tx.client, {
            assetId: cmd.assetId,
            assetVersion: newVersion,
            action: 'depreciation',
            fromStatus: locked.status,
            toStatus: locked.status,
            operatorId: principal.userId,
            operatorName: operatorNameOf(principal),
            comment: `计提 ${cmd.period} 折旧 ${calc.amount} 元`,
          });
          await tx.audit({
            action: 'fixed_asset.depreciation.accrue',
            entity: DEPRECIATION_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '计提固定资产折旧',
            detail: { assetId: cmd.assetId, period: cmd.period, amount: calc.amount, assetVersion: newVersion },
          });
          await tx.outbox({
            eventType: 'fixed_asset.depreciation.accrued',
            entity: DEPRECIATION_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { assetId: cmd.assetId, period: cmd.period, amount: calc.amount, assetVersion: newVersion },
          });
          return { id, version: entryRow.version };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
