/**
 * finance 写命令（固定资产卡片）：全部走 runCommand。
 * 新建：累计折旧 = 0，净值 = 原值；已处置（disposed）资产只读，不可编辑。
 * 编辑：净值 = 原值 - 累计折旧（不得为负，否则 422）；status 可随编辑调整（在用/闲置/待报废/已处置）。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import { ASSET_ENTITY, ASSET_ID_PREFIX, FINANCE_COMMANDS } from './constants.js';
import * as repo from './repository-budget.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateAssetBody, UpdateAssetBody } from './schema.js';
import {
  assetNotFound,
  baseCtx,
  checkError,
  invalidTransition,
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  newId,
  versionConflict,
} from './command-helpers.js';
import { centsToMoney, moneyToCents } from './view-model.js';

export class AssetCommands {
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
        name: FINANCE_COMMANDS.ASSET_CREATE,
        async execute(tx, cmd) {
          if ((await repo.countAssetsByCardNo(tx.client, cmd.cardNo)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '固定资产卡片编号已存在', { field: 'cardNo' });
          }
          if (cmd.equipmentId && !(await repo.equipmentExists(tx.client, cmd.equipmentId))) {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联设备不存在', { field: 'equipmentId' });
          }
          const id = newId(ASSET_ID_PREFIX);
          try {
            await repo.insertAsset(tx.client, {
              id,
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
              createdBy: principal.userId,
            });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '固定资产卡片编号已存在', { field: 'cardNo' });
            if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '关联数据不存在', { field: 'equipmentId' });
            throw err;
          }
          await tx.audit({
            action: 'finance.asset.create',
            entity: ASSET_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建固定资产卡片',
            detail: { cardNo: cmd.cardNo, name: cmd.name, originalValue: cmd.originalValue },
          });
          await tx.outbox({
            eventType: 'finance.asset.created',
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
        name: FINANCE_COMMANDS.ASSET_UPDATE,
        async execute(tx, cmd) {
          const locked = await tx.lockById<repo.AssetRow>('finance_fixed_assets', cmd.assetId);
          if (!locked) throw assetNotFound();
          if (locked.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (locked.status === 'disposed') throw invalidTransition('已处置固定资产为只读，不可编辑');
          if (cmd.cardNo !== locked.card_no && (await repo.countAssetsByCardNo(tx.client, cmd.cardNo, cmd.assetId)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '固定资产卡片编号已存在', { field: 'cardNo' });
          }
          if (cmd.equipmentId && cmd.equipmentId !== locked.equipment_id && !(await repo.equipmentExists(tx.client, cmd.equipmentId))) {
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
          await tx.audit({
            action: 'finance.asset.update',
            entity: ASSET_ENTITY,
            entityId: cmd.assetId,
            entityVersion: newVersion,
            summary: '编辑固定资产卡片',
            detail: { cardNo: cmd.cardNo, name: cmd.name, originalValue: cmd.originalValue, status: cmd.status },
          });
          await tx.outbox({
            eventType: 'finance.asset.updated',
            entity: ASSET_ENTITY,
            entityId: cmd.assetId,
            entityVersion: newVersion,
            payload: { status: cmd.status, category: cmd.category, originalValue: cmd.originalValue },
          });
          return { id: cmd.assetId, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
