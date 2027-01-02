/**
 * equipment 二维码标牌视图模型（P7-E，纯函数无 SQL/IO）：
 * - 载荷格式：ID:<id>|SN:<serialNo>|DEPT:<departmentName>（空值用 `-`）；
 * - 超过 M 级 v10 字节容量（dataCapacityBytes(10,'M') = 213 字节）时回退短载荷 ID:<id>（id 固定 22 字符不会超）；
 * - buildEquipmentLabelVm 产出标牌页 VM：设备、二维码 SVG、载荷、标题、返回链接、打印提示与打印时间（Asia/Shanghai）。
 */
import { dataCapacityBytes } from '../../shared/qr-ecc.js';
import { utf8Bytes, type QrEcc } from '../../shared/qr.js';
import type { EquipmentView } from './schema.js';
import { formatDateTime } from './view-model.js';

/** 标牌二维码纠错等级（M 级约 15% 容错，兼顾容量与打印容错）。 */
export const LABEL_QR_ECC: QrEcc = 'M';
/** M 级 v10 字节模式最大载荷字节数（216 − 2 = 213）。 */
export const LABEL_PAYLOAD_MAX_BYTES = dataCapacityBytes(10, LABEL_QR_ECC);
export const LABEL_TITLE = '医疗设备资产标牌';
export const LABEL_PRINT_HINT = '请沿标牌边框裁切后粘贴于设备机身；二维码用于扫码查看设备详情。';

/** 标牌载荷：ID:<id>|SN:<serialNo>|DEPT:<departmentName>，空值以 `-` 占位；超过 213 字节回退 ID:<id>。 */
export function buildLabelPayload(equipment: Pick<EquipmentView, 'id' | 'serialNo' | 'departmentName'>): string {
  const serial = equipment.serialNo.trim() || '-';
  const dept = (equipment.departmentName ?? '').trim() || '-';
  const full = `ID:${equipment.id}|SN:${serial}|DEPT:${dept}`;
  if (utf8Bytes(full).length <= LABEL_PAYLOAD_MAX_BYTES) return full;
  return `ID:${equipment.id}`;
}

export interface EquipmentLabelVm {
  readonly equipment: EquipmentView;
  readonly qrSvg: string;
  readonly payload: string;
  readonly labelTitle: string;
  readonly backHref: string;
  readonly printHint: string;
  readonly printedAtLabel: string;
}

/** 标牌页 VM（纯函数）：qrSvg 为 qrToSvg 预生成字符串（模板以 <%~ %> 输出）；printedAtLabel 为打印时间文案。 */
export function buildEquipmentLabelVm(
  equipment: EquipmentView,
  qrSvg: string,
  payload: string,
  backHref: string,
  now: Date = new Date(),
): EquipmentLabelVm {
  return {
    equipment,
    qrSvg,
    payload,
    labelTitle: LABEL_TITLE,
    backHref,
    printHint: LABEL_PRINT_HINT,
    printedAtLabel: formatDateTime(now),
  };
}
