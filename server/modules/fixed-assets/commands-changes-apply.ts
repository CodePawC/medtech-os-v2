/**
 * fixed-assets 写命令辅助（固定资产变更审批的卡片执行）：从 commands-changes.ts 拆出以保持单文件 ≤400 行。
 * 审批通过后的卡片副作用：transfer/dispose/revalue/append/adjust/split/merge；
 * 履历 (asset_id, asset_version) 唯一：无字段变更时也推进卡片版本承载本次变更履历；split/merge 同时推进目标卡片版本并写目标履历。
 */
import type { CommandContext, CommandTx } from '../../kernel/command.js';
import { ERROR_CODES, unprocessable } from '../../shared/errors.js';
import { ASSET_ENTITY, type HistoryAction } from './constants.js';
import * as cardRepo from './repository-cards.js';
import * as repo from './repository-changes.js';
import { checkError, isCheckViolation } from './command-helpers.js';
import { centsToMoney, moneyToCents } from './calc.js';

export async function applyApprovedChange(
  tx: CommandTx<CommandContext>,
  change: repo.ChangeRow,
  asset: cardRepo.AssetRow,
  comment: string,
  actorId: string,
  opName: string,
): Promise<number> {
  const type = change.change_type;
  let newVersion = asset.version;
  let historyAction: HistoryAction = 'change';
  let historyComment = `变更申请 ${change.id} 已批准${comment ? `：${comment}` : ''}`;
  let newStatus = asset.status;
  let extraAudit: Record<string, unknown> = {};
  const updateAsset = async (set: { setSql: string; params: unknown[] }): Promise<void> => {
    try {
      newVersion = await tx.updateWithVersion('finance_fixed_assets', asset.id, asset.version, set.setSql, set.params);
    } catch (err) {
      if (isCheckViolation(err)) throw checkError(err);
      throw err;
    }
  };
  if (type === 'transfer') {
    const dept = change.to_department || asset.using_department;
    const person = change.to_person || asset.responsible_person;
    if (dept !== asset.using_department || person !== asset.responsible_person) {
      await updateAsset(cardRepo.assetTransferFieldsSet(dept, person));
    }
    historyComment = `调拨：${asset.using_department || '（空）'} → ${dept || '（空）'}，${asset.responsible_person || '（空）'} → ${person || '（空）'}`;
    extraAudit = { toDepartment: dept, toPerson: person };
  } else if (type === 'dispose') {
    await updateAsset(cardRepo.assetStatusFieldsSet('disposed'));
    newStatus = 'disposed';
    historyAction = 'disposal';
    historyComment = `处置审批通过（申请 ${change.id}）${comment ? `：${comment}` : ''}`;
  } else if (type === 'revalue' || type === 'append') {
    const originalCents = moneyToCents(asset.original_value);
    const amountCents = moneyToCents(change.amount);
    const accumulatedCents = moneyToCents(asset.accumulated_depreciation);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '重估/追加原值金额必须大于 0', { field: 'amount' });
    }
    const nextOriginal = type === 'revalue' ? amountCents : originalCents + amountCents;
    const nextNbv = nextOriginal - accumulatedCents;
    if (nextNbv < 0) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '变更后原值不得低于累计折旧（净值不能为负）', { field: 'amount' });
    }
    await updateAsset(cardRepo.assetOriginalValueFieldsSet(centsToMoney(nextOriginal), centsToMoney(nextNbv)));
    historyComment = `${type === 'revalue' ? '重估原值' : '追加原值'}：${asset.original_value} → ${centsToMoney(nextOriginal)}（申请 ${change.id}）`;
    extraAudit = { originalValue: centsToMoney(nextOriginal), netBookValue: centsToMoney(nextNbv) };
  } else if (type === 'adjust') {
    const dept = change.to_department || asset.using_department;
    const person = change.to_person || asset.responsible_person;
    if (dept !== asset.using_department || person !== asset.responsible_person) {
      await updateAsset(cardRepo.assetTransferFieldsSet(dept, person));
    }
    historyComment = `信息调整：科室 ${dept || '（空）'}，责任人 ${person || '（空）'}（申请 ${change.id}）`;
    extraAudit = { toDepartment: dept, toPerson: person };
  } else if (type === 'split') {
    const targetId = change.target_asset_id;
    if (!targetId) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '拆分变更缺少目标资产', { field: 'targetAssetId' });
    const amountCents = moneyToCents(change.amount);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '拆分金额必须大于 0', { field: 'amount' });
    }
    const target = await tx.lockById<cardRepo.AssetRow>('finance_fixed_assets', targetId);
    if (!target) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '目标资产不存在', { field: 'targetAssetId' });
    const already = moneyToCents(await repo.sumApprovedSplitAmount(tx.client, asset.id, change.id));
    const originalCents = moneyToCents(asset.original_value);
    if (already + amountCents > originalCents) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '拆分金额合计不得超过资产原值', { field: 'amount' });
    }
    // 拆分边界：本模块记录变更并写双方卡片履历；不改写双方原值/累计折旧（由后续重估/追加变更或财务凭证处理）。
    let targetVersion: number;
    try {
      const touch = cardRepo.assetTouchFieldsSet(target.status);
      targetVersion = await tx.updateWithVersion('finance_fixed_assets', target.id, target.version, touch.setSql, touch.params);
    } catch (err) {
      if (isCheckViolation(err)) throw checkError(err);
      throw err;
    }
    await cardRepo.insertHistory(tx.client, {
      assetId: target.id,
      assetVersion: targetVersion,
      action: 'split',
      fromStatus: target.status,
      toStatus: target.status,
      operatorId: actorId,
      operatorName: opName,
      comment: `由资产 ${asset.card_no} 拆分并入 ${change.amount} 元（申请 ${change.id}）`,
    });
    historyAction = 'split';
    historyComment = `拆分至 ${target.card_no}，金额 ${change.amount} 元（申请 ${change.id}）`;
    extraAudit = { targetAssetId: target.id, amount: change.amount, approvedSplitTotal: centsToMoney(already + amountCents) };
  } else if (type === 'merge') {
    const targetId = change.target_asset_id;
    if (!targetId) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '合并变更缺少目标资产', { field: 'targetAssetId' });
    const target = await tx.lockById<cardRepo.AssetRow>('finance_fixed_assets', targetId);
    if (!target) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '目标资产不存在', { field: 'targetAssetId' });
    let targetVersion: number;
    try {
      const touch = cardRepo.assetTouchFieldsSet(target.status);
      targetVersion = await tx.updateWithVersion('finance_fixed_assets', target.id, target.version, touch.setSql, touch.params);
    } catch (err) {
      if (isCheckViolation(err)) throw checkError(err);
      throw err;
    }
    await cardRepo.insertHistory(tx.client, {
      assetId: target.id,
      assetVersion: targetVersion,
      action: 'merge',
      fromStatus: target.status,
      toStatus: target.status,
      operatorId: actorId,
      operatorName: opName,
      comment: `由资产 ${asset.card_no} 合并并入（金额 ${change.amount} 元，申请 ${change.id}）`,
    });
    historyAction = 'merge';
    historyComment = `合并至 ${target.card_no}，金额 ${change.amount} 元（申请 ${change.id}）`;
    extraAudit = { targetAssetId: target.id, amount: change.amount };
  }
  if (newVersion === asset.version) {
    // 无字段变更的变更类型（或调拨/调整目标值未变）：仍推进卡片版本，承载本次变更履历。
    await updateAsset(cardRepo.assetTouchFieldsSet(asset.status));
  }
  await cardRepo.insertHistory(tx.client, {
    assetId: asset.id,
    assetVersion: newVersion,
    action: historyAction,
    fromStatus: asset.status,
    toStatus: newStatus,
    operatorId: actorId,
    operatorName: opName,
    comment: historyComment.slice(0, 2000),
  });
  await tx.audit({
    action: 'fixed_asset_change.applied',
    entity: ASSET_ENTITY,
    entityId: asset.id,
    entityVersion: newVersion,
    summary: '执行固定资产变更',
    detail: { changeId: change.id, changeType: type, ...extraAudit },
  });
  await tx.outbox({
    eventType: 'fixed_asset.changed',
    entity: ASSET_ENTITY,
    entityId: asset.id,
    entityVersion: newVersion,
    payload: { changeId: change.id, changeType: type, status: newStatus },
  });
  return newVersion;
}
