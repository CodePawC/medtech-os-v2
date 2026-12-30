# MEDTECH OS v2 部署资产说明

本目录是**通用部署模板**（无真实密钥/证书）；部署机专用 compose 与 nginx 配置在部署机 `/opt/medtech-os-v2/deploy`（不入库），部署边界见 `docs/COLLABORATION.md` §3.1。

## 入口与端口

- 内网入口：`https://10.200.0.30:8443`（HTTP 8444 仅 301 跳转）。
- 公网入口：`https://43.143.80.14:8443`（经 VPS frps 转发到部署机 frpc，再回源 v2 nginx 18443）。
- 部署机 nginx 容器端口映射（`/opt/medtech-os-v2/deploy/docker-compose.yml`，不入库）：
  - `10.200.0.30:8443:8443`（内网 HTTPS）
  - `127.0.0.1:18443:18443`（frp 回源，仅本机监听）
  - `10.200.0.30:8444:8080`（HTTP 301）

## 公网 frp 方案（2026-12-29 晚启用）

- **VPS frps**：`remotePort = 8443` 由 frpc 注册；**`frps.toml` 保持原始 3 行配置，不写 `proxies` 字段**（frps 不支持 `proxies`，proxy 仅在 frpc 侧配置）。
- **部署机 frpc**（host 网络，`/opt/frp/frpc.toml`，含 token 不入库）：配置**两条 proxy**：
  1. v1 现有公网 proxy（公网 8080 → v1，保持不动，实测仍 200）；
  2. 新增 v2 proxy（带 PROXY protocol v2）：

```toml
[[proxies]]
name = "medtech-v2-https"
type = "tcp"
localIP = "127.0.0.1"
localPort = 18443
remotePort = 8443
transport.proxyProtocolVersion = "v2"
```

- **v2 nginx**（`deploy/nginx/medtech-os-v2.conf` 已同步）：
  - 新增 18443 server 块：`listen 18443 ssl proxy_protocol;`，复制 8443 块（同证书/安全头/反代/SSE），并加 `set_real_ip_from 172.19.0.0/16; real_ip_header proxy_protocol;`（仅信任 Docker 网桥的 PROXY protocol）；
  - 所有反代 `proxy_set_header X-Forwarded-For $remote_addr;`（不信任客户端自带 XFF，防伪造）；应用 `APP_TRUST_PROXY=true` 下日志 `remoteAddress` 为真实客户端 IP；
  - 8443 内网入口保持不变。
- **重启顺序**：修改 frpc / nginx 配置后先重启 frpc，再 reload/recreate v2 nginx（`frpc → nginx`）；变更前用 `nginx -t` 校验配置。

## 证书与 SAN 要求

- v2 证书由 v1 现有 `MEDTECH OS Local Root CA` 签发（部署机 `v2-server.crt`），**SAN 必须包含公网 IP `43.143.80.14`**，以及内网 IP `10.200.0.30`、`127.0.0.1`、`10.200.0.200`、`192.168.93.112`、`172.16.1.126` 与 DNS `localhost`；到期 2029-04-02。
- 公网启用时原地重签 v2 证书补 SAN；**v1 证书/配置不得改动**（重签后核对 v1 证书与 nginx 配置 md5 未变）。
- 私钥/证书/`.env` 只放部署机（`.env` 600、`certs` 600），不入库、不入日志、不入 PR 描述/截图。

## 验收要点

- 公网 `https://43.143.80.14:8443/` 返回 200（TLS 证书 SAN 含 `43.143.80.14`、由 v1 rootCA 签发）；内网 `https://10.200.0.30:8443/` 仍 200；v1 公网 8080 仍 200。
- 伪造 `X-Forwarded-For` 不影响应用日志中的 `remoteAddress`（为真实客户端 IP）。
- `deploy/nginx/medtech-os-v2.conf` 通过 `node scripts/check-nginx.mjs` 门禁（所有反代 `Host $http_host`、5 项安全头齐全）。

## 数据库迁移与角色初始化

- 本地开发：`npm run migrate:up` / `migrate:down`（`-m server/db/migrations -j ts`，需源码与 tsx）。
- 容器 / compose：`docker-compose.yml` 的 `migrate` 服务以 owner 角色执行 `node node_modules/.bin/node-pg-migrate up -m dist/server/db/migrations -j js -t pgmigrations --ignore-pattern ".*\.map$"`（runtime 镜像只含 `dist/`，无 `server/` 源码与 tsx；`--ignore-pattern` 用于跳过 tsc 产出的 `*.js.map`，否则 node-pg-migrate 9 报 `ERR_UNKNOWN_FILE_EXTENSION`）；先 `npm run build` 或 `docker compose build` 让 tsc 产出 `dist/server/db/migrations/*.js`。迁移后由部署流程以 owner 执行 GRANT（`grantAppDml` / `deploy/postgres/init-roles.sql` 第 5 节参考语句）。
- 角色初始化：`deploy/postgres/init-roles.sql` 为模板，不含真实密钥；口令只通过 `psql -v owner_password=... -v app_password=...` 传入（用法见文件头注释），第 1 节用 `\gexec` 幂等建角色。
