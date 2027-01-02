/**
 * equipment 二维码标牌服务（P7-E，从 service.ts 拆出控制行数；纯读）：
 * - labelPage：findEquipmentById（不存在 notFound）→ toEquipmentView → buildLabelPayload → qrToSvg 同步生成 SVG → buildEquipmentLabelVm。
 */
import type pg from 'pg';
import { AppError, ERROR_CODES } from '../../shared/errors.js';
import { HTTP_STATUS } from '../../config/constants.js';
import { qrToSvg } from '../../shared/qr.js';
import * as repo from './repository.js';
import { toEquipmentView } from './view-model.js';
import {
  buildEquipmentLabelVm,
  buildLabelPayload,
  LABEL_QR_ECC,
  type EquipmentLabelVm,
} from './page-model-label.js';

function notFound(): AppError {
  return new AppError(ERROR_CODES.EQUIPMENT_NOT_FOUND, HTTP_STATUS.notFound, '设备台账记录不存在');
}

/** 标牌页 VM：查设备 → 生成载荷与二维码 SVG（ecc M、静区 4、标题「设备二维码」）→ 预计算展示字段。 */
export async function equipmentLabelPage(pool: pg.Pool, id: string, now: Date = new Date()): Promise<EquipmentLabelVm> {
  const row = await repo.findEquipmentById(pool, id);
  if (!row) throw notFound();
  const equipment = toEquipmentView(row);
  const payload = buildLabelPayload(equipment);
  const qrSvg = qrToSvg(payload, { ecc: LABEL_QR_ECC, margin: 4, title: '设备二维码' });
  return buildEquipmentLabelVm(equipment, qrSvg, payload, `/equipment/${equipment.id}`, now);
}
