/**
 * fixed-assets 写命令辅助（固定资产变更审批的卡片执行）：从 commands-changes.ts 拆出以保持单文件 ≤400 行。
 * 审批通过后的卡片副作用：transfer/dispose/revalue/append/adjust/split/merge；
 * 履历 (asset_id, asset_version) 唯一：无字段变更时也推进卡片版本承载本次变更履历；split/merge 同时推进目标卡片版本并写目标履历。
 * 0020 分摊语义（原值守恒）：
 * - split：源卡原值 -= amount（拆分后原值 >= 累计折旧，否则 422），净值重算 = 新原值 - 累计折旧；目标卡原值 += amount（净值 += amount）；
 *   未指定 target_asset_id 时自动生成子卡（卡号 `${源卡号}-S1`…，继承名称/分类/残值率/年限/折旧方法/启用日期/科室/责任人，
 *   status=in_use、原值=amount、累计折旧=0、净值=amount、equipment_id=null），并回写 changes.target_asset_id。
 *   守恒：源卡原值减少 = 目标/子卡原值增加 = amount。
 * - merge：整卡合并——目标卡原值 += 源卡原值、累计折旧 += 源卡累计折旧、净值 = 新原值 - 新累计折旧（恒 >= 0）；
 *   源卡原值/累计折旧/净值归零并 status='disposed'（单条 UPDATE，版本只推进一次）；源卡履历 toStatus='disposed'。
 */
import type { CommandContext, CommandTx } from '../../kernel/command.js';
import { ERROR_CODES, unprocessable } from '../../shared/errors.js';
import { ASSET_ENTITY, ASSET_ID_PREFIX, type HistoryAction } from './constants.js';
import * as cardRepo from './repository-cards.js';
import * as repo from './repository-changes.js';
import { checkError, isCheckViolation, isForeignKeyViolation, isUniqueViolation, newId, pgDateString } from './command-helpers.js';
import { centsToMoney, moneyToCents } from './calc.js';

export interface AppliedChangeResult {
  readonly assetVersion: number;
  readonly createdTargetAssetId: string | null;
}

export async function applyApprovedChange(
  tx: CommandTx<CommandContext>,
  change: repo.ChangeRow,
  asset: cardRepo.AssetRow,
  comment: string,
  actorId: string,
  opName: string,
): Promise<AppliedChangeResult> {
  const type = change.change_type;
  let newVersion = asset.version;
  let historyAction: HistoryAction = 'change';
  let historyComment = `变更申请 ${change.id} 已批准${comment ? `：${comment}` : ''}`;
  let newStatus = asset.status;
  let extraAudit: Record<string, unknown> = {};
  let createdTargetAssetId: string | null = null;
  const updateAsset = async (set: { setSql: string; params: unknown[] }): Promise<void> => {
    try {
      newVersion = await tx.updateWithVersion('finance_fixed_assets', asset.id, asset.version, set.setSql, set.params);
    } catch (err) {
      if (isCheckViolation(err)) throw checkError(err);
      throw err;
    }
  };
  const updateCard = async (card: cardRepo.AssetRow, set: { setSql: string; params: unknown[] }): Promise<number> => {
    try {
      return await tx.updateWithVersion('finance_fixed_assets', card.id, card.version, set.setSql, set.params);
    } catch (err) {
      if (isCheckViolation(err)) throw checkError(err);
      throw err;
    }
  };
  const lockTarget = async (): Promise<cardRepo.AssetRow> => {
    const targetId = change.target_asset_id;
    if (!targetId) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '合并变更缺少目标资产', { field: 'targetAssetId' });
    const target = await tx.lockById<cardRepo.AssetRow>('finance_fixed_assets', targetId);
    if (!target) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '目标资产不存在', { field: 'targetAssetId' });
    if (target.status === 'disposed') throw unprocessable(ERROR_CODES.STATE_INVALID_TRANSITION, '目标资产已处置，不可作为变更目标', { field: 'targetAssetId' });
    return target;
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
    const amountCents = moneyToCents(change.amount);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '拆分金额必须大于 0', { field: 'amount' });
    }
    const originalCents = moneyToCents(asset.original_value);
    const accumulatedCents = moneyToCents(asset.accumulated_depreciation);
    // 累计拆分额（含本次）≤ 源卡原始原值（= 当前原值 + 已批准拆分额）
    const already = moneyToCents(await repo.sumApprovedSplitAmount(tx.client, asset.id, change.id)) || 0;
    if (already + amountCents > originalCents + already) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '拆分金额合计不得超过资产原值', { field: 'amount' });
    }
    const nextOriginalCents = originalCents - amountCents;
    if (nextOriginalCents < 0) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '拆分金额合计不得超过资产原值', { field: 'amount' });
    }
    const nextNbvCents = nextOriginalCents - accumulatedCents;
    if (nextNbvCents < 0) {
      throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '拆分后原值不得低于累计折旧', { field: 'amount' });
    }
    // 源卡原值减少 amount，净值重算 = 新原值 - 累计折旧
    await updateAsset(cardRepo.assetOriginalValueFieldsSet(centsToMoney(nextOriginalCents), centsToMoney(nextNbvCents)));
    let targetId: string;
    let targetCardNo: string;
    if (change.target_asset_id) {
      const target = await lockTarget();
      const targetOriginalCents = moneyToCents(target.original_value) + amountCents;
      const targetAccumulatedCents = moneyToCents(target.accumulated_depreciation);
      const targetNbvCents = targetOriginalCents - targetAccumulatedCents;
      if (targetNbvCents < 0) {
        throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '目标资产净值不能为负', { field: 'targetAssetId' });
      }
      const targetVersion = await updateCard(
        target,
        cardRepo.assetOriginalValueFieldsSet(centsToMoney(targetOriginalCents), centsToMoney(targetNbvCents)),
      );
      await cardRepo.insertHistory(tx.client, {
        assetId: target.id,
        assetVersion: targetVersion,
        action: 'split',
        fromStatus: target.status,
        toStatus: target.status,
        operatorId: actorId,
        operatorName: opName,
        comment: `由资产 ${asset.card_no} 拆分并入 ${centsToMoney(amountCents)} 元（申请 ${change.id}）`,
      });
      targetId = target.id;
      targetCardNo = target.card_no;
    } else {
      // 未指定目标：自动生成子卡（原值=amount、累计折旧=0、净值=amount、status=in_use）
      const childId = newId(ASSET_ID_PREFIX);
      const childCardNo = await cardRepo.nextSplitChildCardNo(tx.client, asset.card_no);
      const childName = `${asset.name}（拆分）`.slice(0, 200);
      const childRemark = `由 ${asset.card_no} 拆分生成（申请 ${change.id}）`.slice(0, 1000);
      try {
        await cardRepo.insertAsset(tx.client, {
          id: childId,
          cardNo: childCardNo,
          name: childName,
          category: asset.category,
          originalValue: centsToMoney(amountCents),
          residualRate: asset.residual_rate,
          usefulLifeYears: asset.useful_life_years,
          depreciationMethod: asset.depreciation_method,
          startDate: pgDateString(asset.start_date),
          usingDepartment: asset.using_department,
          responsiblePerson: asset.responsible_person,
          equipmentId: null,
          status: 'in_use',
          remark: childRemark,
          createdBy: actorId,
        });
      } catch (err) {
        if (isCheckViolation(err)) throw checkError(err);
        if (isUniqueViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '自动生成的子卡编号冲突，请重试', { field: 'targetAssetId' });
        if (isForeignKeyViolation(err)) throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '子卡关联数据不存在', { field: 'targetAssetId' });
        throw err;
      }
      await cardRepo.insertHistory(tx.client, {
        assetId: childId,
        assetVersion: 1,
        action: 'split',
        fromStatus: null,
        toStatus: 'in_use',
        operatorId: actorId,
        operatorName: opName,
        comment: `由资产 ${asset.card_no} 拆分生成，原值 ${centsToMoney(amountCents)} 元（申请 ${change.id}）`,
      });
      await repo.setChangeTargetAssetId(tx.client, change.id, childId);
      createdTargetAssetId = childId;
      targetId = childId;
      targetCardNo = childCardNo;
    }
    historyAction = 'split';
    historyComment = `拆分至 ${targetCardNo}，金额 ${centsToMoney(amountCents)} 元（申请 ${change.id}）`;
    extraAudit = {
      targetAssetId: targetId,
      createdTargetAssetId,
      amount: centsToMoney(amountCents),
      approvedSplitTotal: centsToMoney(already + amountCents),
    };
  } else if (type === 'merge') {
    const target = await lockTarget();
    const sourceOriginalCents = moneyToCents(asset.original_value);
    const sourceAccumulatedCents = moneyToCents(asset.accumulated_depreciation);
    const targetOriginalCents = moneyToCents(target.original_value);
    const targetAccumulatedCents = moneyToCents(target.accumulated_depreciation);
    const mergedOriginal = targetOriginalCents + sourceOriginalCents;
    const mergedAccumulated = targetAccumulatedCents + sourceAccumulatedCents;
    const mergedNbv = mergedOriginal - mergedAccumulated;
    const targetVersion = await updateCard(
      target,
      cardRepo.assetMergeTargetFieldsSet(centsToMoney(mergedOriginal), centsToMoney(mergedAccumulated), centsToMoney(mergedNbv)),
    );
    await cardRepo.insertHistory(tx.client, {
      assetId: target.id,
      assetVersion: targetVersion,
      action: 'merge',
      fromStatus: target.status,
      toStatus: target.status,
      operatorId: actorId,
      operatorName: opName,
      comment: `由 ${asset.card_no} 合并并入原值 ${centsToMoney(sourceOriginalCents)}、累计折旧 ${centsToMoney(sourceAccumulatedCents)}（申请 ${change.id}）`,
    });
    // 源卡归零并置为已处置（单条 UPDATE，版本只推进一次）
    await updateAsset(cardRepo.assetMergeSourceFieldsSet());
    newStatus = 'disposed';
    historyAction = 'merge';
    historyComment = `合并至 ${target.card_no}（申请 ${change.id}）`;
    extraAudit = {
      targetAssetId: target.id,
      amount: change.amount,
      sourceOriginal: centsToMoney(sourceOriginalCents),
      sourceAccumulated: centsToMoney(sourceAccumulatedCents),
      targetOriginal: centsToMoney(targetOriginalCents),
      targetAccumulated: centsToMoney(targetAccumulatedCents),
      mergedOriginal: centsToMoney(mergedOriginal),
      mergedAccumulated: centsToMoney(mergedAccumulated),
      mergedNetBookValue: centsToMoney(mergedNbv),
    };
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
  return { assetVersion: newVersion, createdTargetAssetId };
}
