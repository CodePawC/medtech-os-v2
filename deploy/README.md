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
- **单文件 bind mount 注意**：`deploy/nginx/medtech-os-v2.conf` 以单文件 bind mount 挂进 nginx 容器；宿主机改文件后 `reload` 可能仍读旧 inode，需 `docker restart medtech-v2-nginx` 才生效（2027-01-01 热修 `/public/` 缓存 no-cache 时已实测）。

## nginx 安全加固（2027-01-01 安全审计整改 M-6 / M-1 / L-1 / L-6 / H-1 配套）

> 仓库模板 `deploy/nginx/medtech-os-v2.conf` 已包含下列全部加固；部署机 `/opt/medtech-os-v2/deploy/nginx/medtech-os-v2.conf` 由 PM 按本模板同步后执行 `docker restart medtech-v2-nginx`（单文件 bind mount，见上）。

- **Host 白名单 + 未知 Host 拒绝（M-6）**：
  - 8443 / 18443 / 8080 的 `server_name` 仅允许证书 SAN 内地址：`10.200.0.30`、`43.143.80.14`、`localhost`、`127.0.0.1`、`10.200.0.200`、`192.168.93.112`、`172.16.1.126`；
  - 每个对外端口各有一个 `default_server`（`server_name _;`）直接 `return 444;` 断开连接，不返回任何响应（未知 Host 不再进入站点配置）；
  - 内部 `listen 80` 仅 `server_name medtech-v2-nginx;`（含端口由 nginx 自动匹配），仅供 app 经容器网络访问 MinIO 反代。
- **保留 `proxy_set_header Host $http_host`（含端口）**：CSRF 校验（`server/shared/csrf.ts`）要求 `Origin` 与 `Host` 含端口严格一致；`$host` 会丢端口导致 403 `AUTH_CSRF_FAILED`。仅 `location /medtech-v2/` 固定 `Host medtech-v2-nginx`（SigV4 预签名要求）。
- **预签名 URL 改写不再回写任意 Host**：`/api/` 与 `/` 的 `proxy_redirect` / `sub_filter` 使用 http 级 `map $host $v2_canonical_host` 白名单校验后的规范主机（仅白名单地址映射为非空，其余为空串），端口固定 `8443`（内网 8443 与公网 frp 8443 对外入口端口一致）：`https://$v2_canonical_host:8443/`；8080 的 301 跳转同样用 `https://$v2_canonical_host:8443$request_uri`。
- **HSTS 统一**：全部 `add_header Strict-Transport-Security` 改为 `"max-age=31536000; includeSubDomains"`；`server/security.ts` 同步 `includeSubDomains: true`（生产环境 app 直出与 nginx 一致）。
- **安全头去重（L-1）**：反代到 app 的 location（`/`、`/api/`、`= /api/v2/events`、`= /login`、`= /api/v2/auth/login`）用 `proxy_hide_header` 隐藏 app helmet 重复输出的 `Strict-Transport-Security`、`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy` 与 `Cache-Control`，仅保留 nginx 一套（值与 app 一致，`Cache-Control: no-store`）；`Content-Security-Policy` 仍由 app helmet 输出（nginx 不覆盖）。`/public/`、`/public/htmx/`、`/medtech-v2/`、`/`（内部 80）与错误响应仍由 nginx 声明完整 5 项安全头。
- **登录限流（M-1，nginx 层第一道）**：http 级 `limit_req_zone $binary_remote_addr zone=v2_login:10m rate=10r/m;`；8443 与 18443 的 `location = /login`、`location = /api/v2/auth/login` 均配置 `limit_req zone=v2_login burst=5 nodelay;` + `limit_req_status 429;`（应用层登录失败锁定/限流由认证模块负责，二者叠加）。18443 的 `set_real_ip_from 172.19.0.0/16; real_ip_header proxy_protocol;` 在 server 级、先于 location 的 `limit_req` 生效（realip 模块在 preaccess 阶段、limit_req 在 preaccess 之后），按 frp 还原的真实客户端 IP 计数。
- **`/medtech-v2/` 响应加固（H-1 配套）**：内部 80、8443、18443 三处 `location /medtech-v2/` 均增加 `proxy_hide_header Content-Disposition;` + `Content-Disposition: attachment` 与 `Content-Security-Policy: "default-src 'none'; sandbox"`，保留 `X-Content-Type-Options: nosniff` / `X-Frame-Options: DENY` 等；即使对象被浏览器直接打开也不会以同源文档执行脚本。
- **门禁**：`node scripts/check-nginx.mjs`（`npm run lint` 内含）与 `tests/unit/nginx-config.test.ts` 校验上述 Host 白名单 / default_server 444 / `limit_req` / `/medtech-v2/` 新头 / HSTS includeSubDomains / 安全头去重 / 缓存策略，防回归。

## 证书与 SAN 要求

- v2 证书由 v1 现有 `MEDTECH OS Local Root CA` 签发（部署机 `v2-server.crt`），**SAN 必须包含公网 IP `43.143.80.14`**，以及内网 IP `10.200.0.30`、`127.0.0.1`、`10.200.0.200`、`192.168.93.112`、`172.16.1.126` 与 DNS `localhost`；到期 2029-04-02。
- 公网启用时原地重签 v2 证书补 SAN；**v1 证书/配置不得改动**（重签后核对 v1 证书与 nginx 配置 md5 未变）。
- 私钥/证书/`.env` 只放部署机（`.env` 600、`certs` 600），不入库、不入日志、不入 PR 描述/截图。

## 验收要点

- 公网 `https://43.143.80.14:8443/` 返回 200（TLS 证书 SAN 含 `43.143.80.14`、由 v1 rootCA 签发）；内网 `https://10.200.0.30:8443/` 仍 200；v1 公网 8080 仍 200。
- 伪造 `X-Forwarded-For` 不影响应用日志中的 `remoteAddress`（为真实客户端 IP）。
- `deploy/nginx/medtech-os-v2.conf` 通过 `node scripts/check-nginx.mjs` 门禁（所有反代 `Host $http_host`、5 项安全头齐全且 HSTS `includeSubDomains`、Host 白名单 + default_server 444、登录 `limit_req`、`/medtech-v2/` attachment + sandbox CSP、反代响应头去重）。
- 未知 Host 访问 `https://10.200.0.30:8443/`（如 `curl -H 'Host: evil.example' -k https://10.200.0.30:8443/`）连接被直接关闭（curl exit 52/56，无 HTTP 响应）；白名单 Host 仍正常 200/30x。
- 登录接口连续超限（10r/m + burst 5）返回 `429`（nginx 层，`limit_req_status 429`）；公网入口按 frp 还原的真实客户端 IP 计数。

## 数据库迁移与角色初始化

- 本地开发：`npm run migrate:up` / `migrate:down`（`-m server/db/migrations -j ts`，需源码与 tsx）。
- 容器 / compose：`docker-compose.yml` 的 `migrate` 服务以 owner 角色执行 `node node_modules/.bin/node-pg-migrate up -m dist/server/db/migrations -j js -t pgmigrations --ignore-pattern ".*\.map$"`（runtime 镜像只含 `dist/`，无 `server/` 源码与 tsx；`--ignore-pattern` 用于跳过 tsc 产出的 `*.js.map`，否则 node-pg-migrate 9 报 `ERR_UNKNOWN_FILE_EXTENSION`）；先 `npm run build` 或 `docker compose build` 让 tsc 产出 `dist/server/db/migrations/*.js`。迁移后由部署流程以 owner 执行 GRANT（`grantAppDml` / `deploy/postgres/init-roles.sql` 第 5 节参考语句）。
- 角色初始化：`deploy/postgres/init-roles.sql` 为模板，不含真实密钥；口令只通过 `psql -v owner_password=... -v app_password=...` 传入（用法见文件头注释），第 1 节用 `\gexec` 幂等建角色。
- **引导超级用户收口（M-4，2027-01-01）**：初始化阶段使用的超级用户 `medtech_v2_bootstrap` 在初始化完成后必须 `ALTER ROLE medtech_v2_bootstrap NOLOGIN;`（或 `DROP ROLE`），并移除部署机 `.env` 中 bootstrap 口令；已停用的旧超级用户（`medtech_v2_bootstrap_old`）保持 NOLOGIN/删除。核对 SQL：`SELECT rolname FROM pg_roles WHERE rolsuper AND rolcanlogin ORDER BY 1;` 除 `postgres` 外应为空（见 `init-roles.sql` 第 6 节）。
- **pg_hba 收敛为 scram-sha-256（M-4，2027-01-01）**：官方镜像默认 `pg_hba.conf` 的 `local`/`127.0.0.1`/`::1` 为 `trust`，容器内任意进程可免密登录超级用户；收敛为仅 `local all postgres trust`，其余 `local`/`host` 行全部 `scram-sha-256`（完整行见 `init-roles.sql` 第 7 节），修改后 `SELECT pg_reload_conf();`。收敛后容器内 TCP 连接（含备份脚本）与 local 非 postgres 角色均需口令。
- **`.env` 敏感项**：`DATABASE_URL_OWNER`（owner 口令）与 `DATABASE_URL` 含数据库口令，`REDIS_PASSWORD`/`REDIS_URL` 含 Redis 口令；部署机 `.env` 必须 600 权限，不入库、不入日志、不入 PR/截图。
- **台账模块（2027-01-02 已上线）**：迁移 `0016_asset_ledgers.ts`（四类台账一账一表，20 张新表，权限点 58，`role_permissions` 154）与 `0019_fixed_asset_ops.ts`（对账取消 CHECK 补丁，可逆）；生产 `pgmigrations` 17 行（`0001–0016` + `0019`，`0017`/`0018` 跳号），`public` 表 107，权限矩阵 738，OpenAPI `0.17.0` 584 paths。部署机手工迁移仍为 `docker exec medtech-v2-postgres node_modules/.bin/node-pg-migrate up ...`（或按既有流程 `docker exec medtech-v2-migrate ...`）；预迁移备份 `medtech_v2_pre_ledgers_0016_20270101T150051Z.dump`、`medtech_v2_pre_fixed_assets_0019_20270101T211105Z.dump`。

## MinIO 对象存储（2026-12-31 上线，独立容器 `medtech-v2-minio`）

- **容器**：`medtech-v2-minio`（`minio/minio:latest`，网络 `medtech-v2-net`，数据卷绑定 `/opt/medtech-os-v2/miniodata`，`server /data --console-address ":9001"`，healthcheck `mc ready local`）。宿主仅监听 `127.0.0.1:59000:9000`（S3 API）与 `127.0.0.1:59001:9001`（控制台），不对外暴露；**不复用 v1 `medtech-minio`**。
- **内部反代（仅容器网络）**：v2 nginx `listen 80` 内部 server（不对外发布）`location /medtech-v2/` 反代到 `http://medtech-v2-minio:9000`（`resolver 127.0.0.11 valid=30s` + 变量 `proxy_pass`，Host 保持 `$http_host`）；app 以 `MINIO_ENDPOINT=medtech-v2-nginx`、`MINIO_PORT=80`、`MINIO_USE_SSL=false` 访问；其余路径 404。
- **对外读取**：8443/18443 的 `location /medtech-v2/` 反代到 `http://medtech-v2-minio:9000`，`Host` 固定 `medtech-v2-nginx`（匹配预签名 URL 的 SigV4 签名）；`/api/` 与 `/` 用 `proxy_redirect` + `sub_filter` 将 `http://medtech-v2-nginx/` 改写为 `https://$v2_canonical_host:8443/`（Host 白名单 map 规范化值，不再使用 `$http_host`）；`location /api/` 关闭上游压缩（`Accept-Encoding ""`）以便改写 JSON 中的预签名 URL。
- **Bucket 与访问策略**：bucket `medtech-v2` 为**私有桶**（PM 已于 2027-01-01 在 .30 执行 `mc anonymous set none`，未签名访问 403；不再配置匿名 `s3:GetObject`）；附件上传/下载仅经应用签发的预签名 URL（短时效）访问，`/medtech-v2/` 响应由 nginx 强制 `Content-Disposition: attachment` + `Content-Security-Policy: "default-src 'none'; sandbox"`；附件上传/下载/预签名/软删冒烟通过。
- **本地/开发 compose**：`docker-compose.yml` 的 `minio` 服务（`minio/minio:RELEASE.2025-09-07T16-13-09Z` 固定 digest）带 healthcheck（`mc ready local`），`app` 通过 `depends_on minio: condition: service_healthy` 等待就绪，并注入上述 8 项 `MINIO_*` 变量（默认 `minio:9000`、bucket `medtech-v2`）；本地/开发 `docker-compose.yml` 新增 `nginx` 服务（`nginx:1.27-alpine` 固定 digest，`network_mode: service:app` 共享 app 网络命名空间以复用 `upstream 127.0.0.1:3000` 模板，只读根文件系统 + tmpfs + cap_drop ALL + 最小 cap_add + mem_limit/pids_limit + 日志轮转；入口端口 `127.0.0.1:8443/18443/8080` 发布在 app 容器上；证书挂载 `./certs/medtech-v2.{crt,key}`，不入库，本地自签即可）。
- **本地/开发 compose 其他加固（M-3/M-4）**：postgres / redis / minio 全部 `security_opt: no-new-privileges:true`、`cap_drop: ALL` + 最小 `cap_add`、`pids_limit`、`mem_limit`、`json-file` 日志轮转；基础镜像全部固定 sha256 digest；postgres 本地 `POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256 --auth-local=scram-sha-256`；redis 以 `user: "999:1000"` 运行，`--requirepass ${REDIS_PASSWORD}` + `--appendonly yes` + `--maxmemory-policy noeviction`（登录锁定/限流键不被逐出），healthcheck 带 `REDISCLI_AUTH`，app 的 `REDIS_URL` 默认带密码（`.env.example` 新增 `REDIS_PASSWORD` 与带密码 `REDIS_URL` 示例）。

## 每日备份（2026-12-31 上线）

- **脚本**：部署机 `/opt/medtech-os-v2/deploy/scripts/backup-daily.sh`（仓库模板 `deploy/backup/backup.sh`，docker exec 版；宿主无 `pg_dump`/`mc`，统一经 `docker exec` 在容器内执行）。
- **定时**：`/etc/cron.d/medtech-v2-daily-backup` 每日 **03:30 CST** 执行。
  - **时区注意（2027-01-02 实测修正）**：.30 的 `/etc/cron.d` 守护进程按 **UTC** 排程（`/etc/localtime` 为 Asia/Shanghai 但 cron 进程启动时未切换），表达式写 `30 19 * * *`（19:30 UTC = 次日 03:30 CST）；原 `30 3 * * *` 实测在 11:30 CST 才触发，已改并留 `/etc/cron.d/medtech-v2-daily-backup.bak-20270102`，未重启 cron（不影响 v1）。修改 cron 文件后无需重启，cron 自动 RELOAD。
- **产物**（`/opt/medtech-os-v2/backups/`，目录 700，`umask 077`）：
  - `medtech_v2_daily_<UTC时间戳>.dump`：PG 逻辑备份（`pg_dump --format=custom --no-owner --no-privileges`，文件 600，`pg_restore` 可还原）；
  - `minio-<UTC时间戳>/`：MinIO 对象快照（容器内 `mc mirror` → `docker cp` 到宿主机，目录 700）；
  - `config-<UTC时间戳>/`：`deploy/.env`（600）+ `docker-compose.yml` + nginx 配置快照。
- **保留**：30 天（`RETENTION_DAYS` / `BACKUP_RETENTION_DAYS` 可覆盖），仅清理上述三类 v2 产物（`medtech_v2_*.dump` / `minio-*` / `config-*`），不触碰 v1。
- **恢复演练**：已通过（从每日备份恢复后 87 表 / 52 权限 / 136 角色映射与生产一致）；四类台账上线后 `pg_dump` 产物表数随 107 表增长，迁移前备份 `medtech_v2_pre_ledgers_0016_*`（444689 B）与 `medtech_v2_pre_fixed_assets_0019_*`（586259 B）均已留档。
- **PG 认证（M-4，2027-01-01）**：`pg_hba.conf` 收敛为 `scram-sha-256` 后，备份的 `pg_dump` 改为口令认证：`backup.sh` 优先使用调用方传入的 `PGPASSWORD` 环境变量，否则从 `DATABASE_URL_OWNER` 环境变量或 `${DEPLOY_DIR}/.env` 的 `DATABASE_URL_OWNER` 行解析口令（支持 URL `%xx` 转义，不 source `.env`、不打印口令），经 `docker exec -e PGPASSWORD`（只传变量名不带值）继承进容器，`pg_dump -h 127.0.0.1 -U <owner> -d medtech_v2 ...`；口令不出现在命令行参数、日志与备份产物中。cron 无需额外配置（读取 `deploy/.env`）；也可在 cron 环境显式提供 `PGPASSWORD`（权限 600 的单独 env 文件）。
- **本地/开发 compose**：`docker-compose.yml` 的 `minio` 服务带 healthcheck（`mc ready local`），`app` 通过 `depends_on minio: condition: service_healthy` 等待就绪，并注入上述 8 项 `MINIO_*` 变量（默认 `minio:9000`、bucket `medtech-v2`）。
