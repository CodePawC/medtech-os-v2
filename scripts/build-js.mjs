// 构建增强脚本（门禁 8 / 蓝图 §2.6）：esbuild 构建 public/js/*.src.js → public/js/*.js（target chrome109）。
// 说明：
// - app.src.js → app.js：bundle:false 单文件（保持既有首屏脚本体积不变）；
// - negotiation-room.src.js → negotiation-room.js：独立 chunk，不进首屏；livekit-client 不打进产物，
//   由房间脚本运行时动态 import('/public/js/livekit-client.bundle.js')（该大包约 647KB/gzip 175KB，仅进房间才加载）；
// - livekit-client.bundle.js 由同一构建脚本输出到 public/js/vendor/（仅议价房间页动态加载；首屏/房间页预算不含它）。
import { build } from 'esbuild';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const OUT_DIR = 'public/js';
const VENDOR_DIR = 'public/js/vendor';
mkdirSync(VENDOR_DIR, { recursive: true });

// 1) 既有首屏 app.js：保持原有单文件不打包策略
await build({
  entryPoints: ['public/js/app.src.js'],
  outfile: join(OUT_DIR, 'app.js'),
  bundle: false,
  minify: true,
  target: ['chrome109'],
  format: 'iife',
  legalComments: 'none',
  logLevel: 'info',
});

// 2) 议价房间脚本：独立 chunk；livekit-client 走外部动态 import（不进本文件）
await build({
  entryPoints: ['public/js/negotiation-room.src.js'],
  outfile: join(OUT_DIR, 'negotiation-room.js'),
  bundle: true,
  minify: true,
  target: ['chrome109'],
  format: 'iife',
  legalComments: 'none',
  logLevel: 'info',
  external: ['/public/js/vendor/livekit-client.bundle.js'],
});

// 3) livekit-client 独立大包（仅房间页动态 import；ESM 输出供浏览器 import()）
await build({
  entryPoints: ['node_modules/livekit-client/dist/livekit-client.esm.mjs'],
  outfile: join(VENDOR_DIR, 'livekit-client.bundle.js'),
  bundle: true,
  minify: true,
  target: ['chrome109'],
  format: 'esm',
  legalComments: 'none',
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': '"production"' },
});

// 清理旧 chunk 目录（如存在）
try { rmSync('public/js/chunks', { recursive: true, force: true }); } catch { /* ignore */ }
console.log(`build-js: ${readdirSync(OUT_DIR).filter((f) => f.endsWith('.js')).join(', ')}; vendor: ${readdirSync(VENDOR_DIR).join(', ')}`);
