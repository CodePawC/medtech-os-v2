/**
 * 二维码 SVG 渲染（P7）：把 qr-encode.ts 生成的矩阵渲染为无内联样式/无脚本的 SVG 字符串。
 * 深色模块合并为单个 <path>（体积小），浅色底为 <rect width="100%" height="100%">；
 * 不输出固定 width/height 像素（打印标牌尺寸由 CSS 控制）；margin 默认 4 个模块（静区）。
 */
import { encodeQr, type QrEcc } from './qr-encode.js';

export interface QrSvgOptions {
  readonly ecc?: QrEcc;
  /** 静区宽度（模块数），默认 4。 */
  readonly margin?: number;
  /** 深色模块颜色，默认 #000。 */
  readonly dark?: string;
  /** 浅色底色，默认 #fff。 */
  readonly light?: string;
  /** 无障碍标题（<title> 文本，XML 转义后输出）；默认「二维码」。 */
  readonly title?: string;
}

/** XML 文本/属性转义：& < > " '。 */
export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** 把矩阵转为单 path 的 d 属性（每个深色模块 M x y h1 v1 h-1 z）。 */
function modulesToPath(modules: readonly (readonly boolean[])[], margin: number): string {
  const parts: string[] = [];
  for (let y = 0; y < modules.length; y += 1) {
    const row = modules[y]!;
    for (let x = 0; x < row.length; x += 1) {
      if (row[x]) parts.push(`M${x + margin} ${y + margin}h1v1h-1z`);
    }
  }
  return parts.join('');
}

/**
 * 生成二维码 SVG 字符串：含 <title>、浅色底 rect、深色模块单 path；viewBox 含静区。
 * 输出不含 style=、<script、事件属性；颜色仅来自参数（默认 #000/#fff，由调用方传入 var(--color-*) 时需保证为合法 CSS 颜色值）。
 */
export function qrToSvg(text: string, opts: QrSvgOptions = {}): string {
  const margin = Math.max(0, Math.floor(opts.margin ?? 4));
  const dark = opts.dark ?? '#000';
  const light = opts.light ?? '#fff';
  const title = opts.title ?? '二维码';
  const matrix = encodeQr(text, opts.ecc ? { ecc: opts.ecc } : {});
  const n = matrix.size + margin * 2;
  const path = modulesToPath(matrix.modules, margin);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" role="img" aria-label="二维码" shape-rendering="crispEdges">` +
    `<title>${escapeXml(title)}</title>` +
    `<rect width="100%" height="100%" fill="${escapeXml(light)}"/>` +
    `<path d="${path}" fill="${escapeXml(dark)}"/>` +
    `</svg>`
  );
}
