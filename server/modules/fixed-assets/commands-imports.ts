/**
 * fixed-assets 写命令（固定资产导入批次）：全部走 runCommand。
 * 状态机：draft → processing → completed；draft/processing → cancelled。
 * 导入模式仅支持 merge_by_card_no（按卡片号合并，0020 CHECK 约束兜底；replace_all 在 API/表单层拒绝）：
 * 1) 行 card_no 精确匹配现有卡片（finance_fixed_assets.card_no）：
 *    - 同批次内该 card_no 仅 1 行 → status='matched'，match_type='one_to_one'，matched_asset_id=卡片 ID；
 *    - 同批次内该 card_no 出现 ≥2 行且命中同一卡片 → 这些行均 status='matched'，match_type='many_to_one'，
 *      matched_asset_id=同一卡片 ID；
 *    - 命中行仅挂接匹配关系，不改写卡片任何业务字段，不新建卡片、不写卡片履历/审计/outbox。
 * 2) 空 card_no 或未精确匹配到现有卡片 → status='error'，match_type='none'，
 *    error_message='未匹配到卡片编号（仅支持按卡片号合并，不新建卡片）'（≤1000 字）。
 * 3) 不再有新建（created）与一对多（one_to_many）分支：created_count 恒为 0。
 * 批次完成时 total_rows 不变，matched_count/created_count/error_count 按行状态汇总，status='completed'，version+1。
 */
import { runCommand } from '../../kernel/command.js';
import { ERROR_CODES, conflict, unprocessable } from '../../shared/errors.js';
import type { RequestPrincipal } from '../../shared/request-auth.js';
import {
  FIXED_ASSET_COMMANDS,
  IMPORT_BATCH_ENTITY,
  IMPORT_BATCH_ID_PREFIX,
  IMPORT_UNMATCHED_MESSAGE,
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
  versionConflict,
} from './command-helpers.js';
import type { ResolvedRow } from './import-match.js';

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
        importMode: body.importMode ?? 'merge_by_card_no',
        rows: body.rows,
      },
      {
        name: FIXED_ASSET_COMMANDS.IMPORT_CREATE,
        async execute(tx, cmd) {
          if (cmd.importMode !== 'merge_by_card_no') {
            throw unprocessable(ERROR_CODES.VALIDATION_ERROR, '仅支持按卡片号合并导入（merge_by_card_no）', { field: 'importMode' });
          }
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
            detail: { batchNo: cmd.batchNo, totalRows: cmd.rows.length, sourceFilename: cmd.sourceFilename, importMode: 'merge_by_card_no' },
          });
          await tx.outbox({
            eventType: 'fixed_asset_import.created',
            entity: IMPORT_BATCH_ENTITY,
            entityId: id,
            entityVersion: 1,
            payload: { status: 'draft', totalRows: cmd.rows.length, importMode: 'merge_by_card_no' },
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
          if (batch.import_mode !== 'merge_by_card_no') {
            throw invalidTransition('仅支持按卡片号合并导入（merge_by_card_no）');
          }
          const rows = await repo.listImportRows(tx.client, batch.id);
          const pending = rows.filter((r) => r.status === 'pending');
          // 同 card_no 出现行数（pending 行之间；用于 many_to_one 判定）
          const cardNoCounts = new Map<string, number>();
          for (const r of pending) {
            if (r.card_no !== '') cardNoCounts.set(r.card_no, (cardNoCounts.get(r.card_no) ?? 0) + 1);
          }
          const cardNos = [...new Set(pending.map((r) => r.card_no).filter((c) => c !== ''))];
          const existingByCardNo = new Map<string, { id: string; card_no: string }>();
          for (const a of await cardRepo.findAssetsByCardNos(tx.client, cardNos)) existingByCardNo.set(a.card_no, a);
          const resolved: ResolvedRow[] = [];
          for (const row of pending) {
            const hit = row.card_no === '' ? undefined : existingByCardNo.get(row.card_no);
            if (!hit) {
              resolved.push({
                row,
                status: 'error',
                matchType: 'none',
                matchedAssetId: null,
                createdAssetId: null,
                errorMessage: IMPORT_UNMATCHED_MESSAGE,
              });
              continue;
            }
            const many = (cardNoCounts.get(row.card_no) ?? 0) > 1;
            resolved.push({
              row,
              status: 'matched',
              matchType: many ? 'many_to_one' : 'one_to_one',
              matchedAssetId: hit.id,
              createdAssetId: null,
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
          // 汇总批次计数（含历史已处理行；merge_by_card_no 不新建卡片，created 恒为 0）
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
            summary: '执行固定资产导入批次匹配处理（按卡片号合并）',
            detail: {
              batchNo: batch.batch_no,
              importMode: batch.import_mode,
              totalRows: finalRows.length,
              matched,
              created,
              error,
              processed: resolved.length,
            },
          });
          await tx.outbox({
            eventType: 'fixed_asset_import.completed',
            entity: IMPORT_BATCH_ENTITY,
            entityId: batch.id,
            entityVersion: newVersion,
            payload: { status: 'completed', importMode: batch.import_mode, matched, created, error },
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
