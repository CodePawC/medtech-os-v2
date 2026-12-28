// 复制 Eta 视图模板到 dist/server/views（构建产物自包含）
import { cpSync, existsSync, mkdirSync } from 'node:fs';

const src = 'server/views';
const dest = 'dist/server/views';
if (!existsSync(src)) {
  console.error(`copy-views: missing ${src}`);
  process.exit(1);
}
mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true });
console.log(`copy-views: ${src} -> ${dest}`);
