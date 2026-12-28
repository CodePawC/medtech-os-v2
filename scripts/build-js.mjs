// 构建增强脚本：esbuild target chrome109 → public/js/app.js（ES2019 语法，es-check 校验）
import { build } from 'esbuild';

await build({
  entryPoints: ['public/js/app.src.js'],
  outfile: 'public/js/app.js',
  bundle: false,
  minify: true,
  target: ['chrome109'],
  format: 'iife',
  legalComments: 'none',
  logLevel: 'info',
});
