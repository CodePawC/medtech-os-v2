/**
 * fixed-assets 写命令（固定资产导入批次）：全部走 runCommand。
 * 状态机：draft → processing → completed；draft/processing → cancelled。
 * 匹配规则（process 在单个事务内顺序处理全部 pending 行；批次计数按行汇总后一次写回）：
 * 1) 一对一（one_to_one）：行 card_no 精确匹配现有卡片（finance_fixed_assets.card_no）→ status='matched'，matched_asset_id=卡片 ID。
 * 2) 多对一（many_to_one）：同一批次内多行（≥2）使用同一 card_no 且该 card_no 命中现有卡片 → 这些行均 status='matched'，
 *    match_type='many_to_one'，matched_asset_id=同一卡片 ID（若首个同名行已被一对一匹配，其余同名行回填为 many_to_one）。
 * 3) 一对多（one_to_many）：行 card_no 未精确命中，但：
 *    a. 该 card_no 为现有卡片编号前缀（至少 2 位）且命中 ≥2 张卡片；或
 *    b. 行 asset_name 精确匹配 ≥2 张现有卡片，且行 original_value 非空并等于这些卡片原值合计；
 *    → 首个命中行 status='matched'，match_type='one_to_many'，matched_asset_id=候选首张卡片 ID（候选清单写入行备注? 不写库，
 *      以 matched_asset_id + error_message 留空；完整候选见审计 detail）；同 card_no 后续行沿用同一候选集合。
 * 4) 新建（none）：未命中任何规则且行字段完整合法（asset_name、original_value、start_date 必填；category/depreciation_method
 *    缺省按 medical_equipment/straight_line；residual_rate 缺省 5.00；useful_life_years 缺省 5；card_no 缺省自动生成）→
 *    创建卡片（同事务写履历 action='import'，audit fixed_asset.import.commit，outbox fixed_asset.imported），
 *    行 status='created'，created_asset_id=新卡片 ID，match_type='none'。
 * 5) 错误（error）：不满足上述任一条件（如缺名称/原值/启用日期、非法枚举、card_no 格式不合法、新建时 card_no 与现有卡片冲突
 *    但未走匹配等）→ status='error'，error_message 记录原因（≤1000 字）。
 * 批次完成时 total_rows 不变，matched_count/created_count/error_count 按行状态汇总，status='completed'，version+1。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  ASSET_ENTITY,
  FIXED_ASSET_COMMANDS,
  IMPORT_BATCH_ENTITY,
  IMPORT_BATCH_ID_PREFIX,
} from './constants.js';
import * as cardRepo from './repository-cards.js';
import * as repo from './repository-imports.js';
import type { CommandDeps, CommandResultRef, RequestCtx } from './types.js';
import type { CreateImportBatchBody, ImportActionBody } from './schema.js';
import {
  baseCtx,
  checkError,
  importBatchNotFound,
  invalidTransition,
  isCheckViolation,
  isUniqueViolation,
  newId,
  operatorNameOf,
  versionConflict,
} from './command-helpers.js';
import { moneyToCents } from './calc.js';
import { rowError, validateForCreate, type ResolvedRow } from './import-match.js';

export class ImportCommands {
  private readonly deps: () => CommandDeps;

  constructor(deps: () => CommandDeps) {
    this.deps = deps;
  }

  private get runDeps(): CommandDeps {
    return this.deps();
  }

  async create(principal: RequestPrincipal, body: CreateImportBatchBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      {
        ...baseCtx(principal, reqCtx),
        batchNo: body.batchNo,
        sourceFilename: body.sourceFilename,
        remark: body.remark,
        rows: body.rows,
      },
      {
        name: FIXED_ASSET_COMMANDS.IMPORT_CREATE,
        async execute(tx, cmd) {
          if ((await repo.countImportBatchesByBatchNo(tx.client, cmd.batchNo)) > 0) {
            throw conflict(ERROR_CODES.CONFLICT, '导入批次号已存在', { field: 'batchNo' });
          }
          const id = newId(IMPORT_BATCH_ID_PREFIX);
          try {
            await repo.insertImportBatch(tx.client, {
              id,
              batchNo: cmd.batchNo,
              sourceFilename: cmd.sourceFilename,
              totalRows: cmd.rows.length,
              remark: cmd.remark,
              createdBy: principal.userId,
            });
            for (let i = 0; i < cmd.rows.length; i += 1) {
              const r = cmd.rows[i] as (typeof cmd.rows)[number];
              await repo.insertImportRow(tx.client, {
                batchId: id,
                rowNo: i + 1,
                cardNo: r.cardNo,
                assetName: r.assetName,
                category: r.category ?? null,
                originalValue: r.originalValue,
                residualRate: r.residualRate,
                usefulLifeYears: r.usefulLifeYears,
                depreciationMethod: r.depreciationMethod ?? null,
                startDate: r.startDate,
                usingDepartment: r.usingDepartment,
                responsiblePerson: r.responsiblePerson,
              });
            }
          } catch (err) {
            if (isUniqueViolation(err)) throw conflict(ERROR_CODES.CONFLICT, '导入批次号已存在', { field: 'batchNo' });
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'fixed_asset_import.create',
            entity: IMPORT_BATCH_ENTITY,
            entityId: id,
            entityVersion: 1,
            summary: '新建固定资产导入批次',
            detail: { batchNo: cmd.batchNo, totalRows: cmd.rows.length, sourceFilename: cmd.sourceFilename },
          });
          await tx.outbox({
            eventType: 'fixed_asset_import.created',
            entity: IMPORT_BATCH_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: 'draft', totalRows: cmd.rows.length },
          });
          return { id, version: 1 };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async process(principal: RequestPrincipal, id: string, body: ImportActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), batchId: id, expectedVersion: body.expectedVersion },
      {
        name: FIXED_ASSET_COMMANDS.IMPORT_PROCESS,
        async execute(tx, cmd) {
          const batch = await tx.lockById<repo.ImportBatchRow>('finance_fixed_asset_import_batches', cmd.batchId);
          if (!batch) throw importBatchNotFound();
          if (cmd.expectedVersion !== undefined && batch.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (batch.status !== 'draft' && batch.status !== 'processing') {
            throw invalidTransition('仅草稿或处理中的导入批次可执行匹配处理');
          }
          const rows = await repo.listImportRows(tx.client, batch.id);
          const pending = rows.filter((r) => r.status === 'pending');
          // 同名 card_no 计数（pending 行之间；用于 many_to_one 判定）
          const cardNoCounts = new Map<string, number>();
          for (const r of pending) {
            if (r.card_no !== '') cardNoCounts.set(r.card_no, (cardNoCounts.get(r.card_no) ?? 0) + 1);
          }
          const cardNos = [...new Set(pending.map((r) => r.card_no).filter((c) => c !== ''))];
          const existingByCardNo = new Map<string, { id: string; card_no: string; name: string; status: string; original_value: string }>();
          for (const a of await cardRepo.findAssetsByCardNos(tx.client, cardNos)) existingByCardNo.set(a.card_no, a);
          const resolved: ResolvedRow[] = [];
          const processedByCardNo = new Map<string, { assetId: string; matchType: 'one_to_one' | 'many_to_one' | 'one_to_many'; candidates: string[] }>();
          for (const row of pending) {
            const cardNo = row.card_no;
            const dupCount = cardNo === '' ? 0 : (cardNoCounts.get(cardNo) ?? 0);
            const hit = cardNo === '' ? undefined : existingByCardNo.get(cardNo);
            if (hit) {
              const many = dupCount > 1;
              resolved.push({
                row,
                status: 'matched',
                matchType: many ? 'many_to_one' : 'one_to_one',
                matchedAssetId: hit.id,
                createdAssetId: null,
                errorMessage: '',
              });
              processedByCardNo.set(cardNo, { assetId: hit.id, matchType: many ? 'many_to_one' : 'one_to_one', candidates: [hit.id] });
              continue;
            }
            // 同 card_no 后续行沿用首个已解析行的匹配（多对一/一对多）
            const prior = cardNo === '' ? undefined : processedByCardNo.get(cardNo);
            if (prior) {
              const mType = dupCount > 1 && prior.matchType !== 'one_to_many' ? 'many_to_one' : prior.matchType;
              resolved.push({
                row,
                status: 'matched',
                matchType: mType,
                matchedAssetId: prior.assetId,
                createdAssetId: null,
                errorMessage: '',
              });
              continue;
            }
            // 一对多：card_no 前缀命中 ≥2 张卡片
            let manyCandidates: { id: string; card_no: string; name: string; original_value: string }[] = [];
            if (cardNo.length >= 2) {
              const byPrefix = await cardRepo.findCardsByCardNoPrefix(tx.client, cardNo);
              if (byPrefix.length >= 2) manyCandidates = byPrefix;
            }
            // 一对多：asset_name 精确匹配 ≥2 张卡片且原值合计相等
            if (manyCandidates.length === 0 && row.asset_name !== '' && row.original_value !== null) {
              const byName = await cardRepo.findCardsByName(tx.client, row.asset_name);
              if (byName.length >= 2) {
                const sum = byName.reduce((acc, c) => acc + (moneyToCents(c.original_value) || 0), 0);
                if (sum === moneyToCents(row.original_value)) manyCandidates = byName;
              }
            }
            if (manyCandidates.length >= 2) {
              const first = manyCandidates[0] as { id: string };
              resolved.push({
                row,
                status: 'matched',
                matchType: 'one_to_many',
                matchedAssetId: first.id,
                createdAssetId: null,
                errorMessage: '',
              });
              if (cardNo !== '') {
                processedByCardNo.set(cardNo, { assetId: first.id, matchType: 'one_to_many', candidates: manyCandidates.map((c) => c.id) });
              }
              continue;
            }
            // 新建：未命中任何规则
            const autoId = newId('FA-');
            const autoCardNo = cardNo !== '' ? cardNo : autoId.replace(/-/g, '').slice(0, 32);
            const invalid = validateForCreate(row, autoCardNo);
            if (invalid) {
              resolved.push(rowError(row, invalid));
              continue;
            }
            if (cardNo !== '' && (await cardRepo.countAssetsByCardNo(tx.client, autoCardNo)) > 0) {
              resolved.push(rowError(row, '卡片编号已存在但未匹配到卡片'));
              continue;
            }
            try {
              await cardRepo.insertAsset(tx.client, {
                id: autoId,
                cardNo: autoCardNo,
                name: row.asset_name,
                category: row.category as string,
                originalValue: row.original_value as string,
                residualRate: row.residual_rate as string,
                usefulLifeYears: row.useful_life_years as number,
                depreciationMethod: row.depreciation_method as string,
                startDate: row.start_date as string,
                usingDepartment: row.using_department,
                responsiblePerson: row.responsible_person,
                equipmentId: null,
                status: 'in_use',
                remark: `导入批次 ${batch.batch_no}`,
                createdBy: principal.userId,
              });
            } catch (err) {
              if (isCheckViolation(err)) {
                resolved.push(rowError(row, checkError(err).message));
                continue;
              }
              if (isUniqueViolation(err)) {
                resolved.push(rowError(row, '卡片编号已存在'));
                continue;
              }
              throw err;
            }
            await cardRepo.insertHistory(tx.client, {
              assetId: autoId,
              assetVersion: 1,
              action: 'import',
              fromStatus: null,
              toStatus: 'in_use',
              operatorId: principal.userId,
              operatorName: operatorNameOf(principal),
              comment: `导入批次 ${batch.batch_no} 第 ${row.row_no} 行新建卡片`,
            });
            await tx.audit({
              action: 'fixed_asset.import.commit',
              entity: ASSET_ENTITY,
              entityId: autoId,
              entityVersion: 1,
              summary: '导入新建固定资产卡片',
              detail: { batchId: batch.id, batchNo: batch.batch_no, rowNo: row.row_no, cardNo: autoCardNo, originalValue: row.original_value },
            });
            await tx.outbox({
              eventType: 'fixed_asset.imported',
              entity: ASSET_ENTITY,
              entityId: autoId,
              entityVersion: 1,
              payload: { batchId: batch.id, rowNo: row.row_no, cardNo: autoCardNo },
            });
            resolved.push({
              row,
              status: 'created',
              matchType: 'none',
              matchedAssetId: null,
              createdAssetId: autoId,
              errorMessage: '',
            });
          }
          for (const r of resolved) {
            try {
              await repo.updateImportRowResult(tx.client, r.row.id, {
                status: r.status,
                matchType: r.matchType,
                matchedAssetId: r.matchedAssetId,
                createdAssetId: r.createdAssetId,
                errorMessage: r.errorMessage,
              });
            } catch (err) {
              if (isCheckViolation(err)) throw checkError(err);
              throw err;
            }
          }
          // 汇总批次计数（含历史已处理行）
          const finalRows = await repo.listImportRows(tx.client, batch.id);
          const matched = finalRows.filter((r) => r.status === 'matched').length;
          const created = finalRows.filter((r) => r.status === 'created').length;
          const error = finalRows.filter((r) => r.status === 'error').length;
          let newVersion: number;
          try {
            newVersion = await repo.updateImportBatchStatus(tx.client, batch.id, 'completed', { matched, created, error });
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'fixed_asset_import.process',
            entity: IMPORT_BATCH_ENTITY,
            entityId: batch.id,
            entityVersion: newVersion,
            summary: '执行固定资产导入批次匹配处理',
            detail: { batchNo: batch.batch_no, totalRows: finalRows.length, matched, created, error, processed: resolved.length },
          });
          await tx.outbox({
            eventType: 'fixed_asset_import.completed',
            entity: IMPORT_BATCH_ENTITY,
            entityId: batch.id,
            entityVersion: newVersion,
            payload: { status: 'completed', matched, created, error },
          });
          return { id: batch.id, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }

  async cancel(principal: RequestPrincipal, id: string, body: ImportActionBody, reqCtx: RequestCtx): Promise<CommandResultRef> {
    const res = await runCommand(
      this.runDeps,
      { ...baseCtx(principal, reqCtx), batchId: id, expectedVersion: body.expectedVersion },
      {
        name: FIXED_ASSET_COMMANDS.IMPORT_CANCEL,
        async execute(tx, cmd) {
          const batch = await tx.lockById<repo.ImportBatchRow>('finance_fixed_asset_import_batches', cmd.batchId);
          if (!batch) throw importBatchNotFound();
          if (cmd.expectedVersion !== undefined && batch.version !== cmd.expectedVersion) throw versionConflict(cmd.expectedVersion);
          if (batch.status !== 'draft' && batch.status !== 'processing') throw invalidTransition('仅草稿或处理中的导入批次可取消');
          let newVersion: number;
          try {
            newVersion = await repo.updateImportBatchStatus(tx.client, batch.id, 'cancelled');
          } catch (err) {
            if (isCheckViolation(err)) throw checkError(err);
            throw err;
          }
          await tx.audit({
            action: 'fixed_asset_import.cancel',
            entity: IMPORT_BATCH_ENTITY,
            entityId: batch.id,
            entityVersion: newVersion,
            summary: '取消固定资产导入批次',
            detail: { batchNo: batch.batch_no, fromStatus: batch.status },
          });
          await tx.outbox({
            eventType: 'fixed_asset_import.cancelled',
            entity: IMPORT_BATCH_ENTITY,
            entityId: batch.id,
            entityVersion: newVersion,
            payload: { status: 'cancelled' },
          });
          return { id: batch.id, version: newVersion };
        },
      },
    );
    return { id: res.result.id, replayed: res.replayed };
  }
}
