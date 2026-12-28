import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/**
 * 仓库根解析：
 * - 源码运行（server/paths.ts）：__dirname = <root>/server → .. = 仓库根
 * - 构建产物（dist/server/paths.js）：__dirname = <root>/dist/server → ../.. = 仓库根
 * 通过探测 dist 目录特征判断，避免两种运行方式路径错位。
 */
const isDistBuild = __dirname.replace(/\\/g, '/').includes('/dist/');
const ROOT = isDistBuild ? path.resolve(__dirname, '..', '..') : path.resolve(__dirname, '..');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const VIEWS_DIR = path.join(ROOT, isDistBuild ? 'dist/server/views' : 'server/views');
