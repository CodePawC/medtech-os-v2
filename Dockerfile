# MEDTECH OS v2 应用镜像（多阶段构建；仅构建应用，不涉及任何生产服务器/密钥）
# 运行期：非 root（node 用户 1000）、只读根文件系统兼容（无运行期写盘）、healthcheck 用 node fetch。

# ---- 构建阶段 ----
FROM node:24-alpine AS build
WORKDIR /app

# 先复制依赖清单，利用层缓存
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# 复制源码并构建（tsc → dist，复制 Eta 视图，esbuild 生成 public/js/app.js）
COPY tsconfig.json tsconfig.build.json ./
COPY server ./server
COPY public ./public
COPY scripts/build-js.mjs scripts/copy-views.mjs ./scripts/
RUN npm run build && npm prune --omit=dev

# ---- 运行阶段 ----
FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

# 运行期仅保留：生产依赖 + 构建产物 + 静态资源 + 视图（dist/server/views 已含）
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public

# 以镜像内置非 root 用户 node（uid 1000）运行
USER node

EXPOSE 3000

# 容器健康检查：仅依赖 Node 24 内置 fetch（不装 curl/wget）
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.APP_PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/server/main.js"]
