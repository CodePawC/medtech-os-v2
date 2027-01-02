/**
 * 公共二维码入口（P7）：矩阵编码（qr-encode.ts）+ SVG 渲染（qr-svg.ts）。
 * 纯 TS、无第三方依赖；供医械/非医/终端/固定资产四类台账的二维码标牌与打印页复用。
 */
export {
  encodeQr,
  formatInfoBits,
  versionInfoBits,
  utf8Bytes,
  QR_MIN_VERSION,
  QR_MAX_VERSION,
  type QrEcc,
  type QrEncodeOptions,
  type QrMatrix,
} from './qr-encode.js';
export { qrToSvg, escapeXml, type QrSvgOptions } from './qr-svg.js';
