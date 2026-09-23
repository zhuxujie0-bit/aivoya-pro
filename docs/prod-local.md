# 本机云端同构环境（prod-local）

目的：加载、缓存、Cookie、代理路由这类「本地开发模式下遇不到、只有线上才出现」的问题，
在本机就能复现和验证，不必每改一次都部署到云端再等十几分钟。

入口：`npm run prod-local -- <命令>`（即 `scripts/prod-local/prod-local.sh`）。

## 一、日常用法

```bash
npm run prod-local -- init              # 第一次：证书、克隆数据库、生成配置、开通运营账号
npm run prod-local -- deploy --takeover # 构建当前工作区（含未提交改动）并启动；--takeover 会停掉本仓库的开发服务器
npm run prod-local -- status            # 进程与健康状态
npm run prod-local -- logs web          # 跟踪日志：api | web | worker | nginx
npm run prod-local -- down              # 停止
```

| 入口 | 地址 |
|---|---|
| 客户工作台 | https://aivoya.localhost:8443/system/#/login |
| 运营后台 | https://aivoya.localhost:8443/system/internal/#/login |
| 账号 | `admin@szyqai.com`，密码在 `.prod-local/shared/operator-account.txt`（仅本人可读）。它是运营账号，两个入口都能登 |
| 收到的邮件 | http://127.0.0.1:8025（Mailpit） |

第一次使用前执行一次 `mkcert -install`，让浏览器信任本机证书（会弹出系统授权）。
没做这一步也能用，只是浏览器会提示证书不受信任，需要手动点「继续访问」。

**Safari 注意**：系统代理的例外列表里只有 `localhost`，没有 `*.localhost`。Safari 可能把
`aivoya.localhost` 发给代理而打不开，此时在代理软件的「绕过」里加上 `*.localhost`，或者用 Chrome
（Chrome 对 `*.localhost` 自带直连）。

本机开发服务器（`scripts/dev-local.sh`）与同构环境**不能同时运行**：API 端口被代码固定为 3355。
切回开发模式时先执行 `down`。

## 二、哪些与云端相同

| 层 | 云端 | 本机同构环境 |
|---|---|---|
| 构建 | CI 在干净环境里 `npm ci` + `npm run build`，不读任何 `.env` | 同样的命令、同样的环境变量，在快照目录里构建 |
| 布局 | `/opt/aivoya/releases/<id>`、`current`、`shared/.env` | `.prod-local/releases/<id>`、`current`、`shared/.env` |
| 边缘 | Cloudflare → nginx（HTTPS），`/system/` 静态托管 | nginx（HTTPS + HTTP/2），同样的 location 规则 |
| `/api/` 路由 | 先进 web 运行时 :3344，它不认得的再转 API :3355 | 相同（部署时安装的 `aivoya-unibox` 片段也相同） |
| 进程 | `vite preview`、`node apps/api/dist/main.js`、worker 启动脚本 | 相同的命令，worker 用同一个启动脚本 |
| 运行模式 | `NODE_ENV` / `APP_ENV` = production，信任一层代理 | 相同，所以 Cookie 同样是 `__Host-` / `__Secure-` 前缀 |
| 数据库权限 | 运行时用最小权限角色，行级安全（RLS）生效 | 相同：API 用 `aivoya_app`，worker 用 `aivoya_worker`，Web 运行时用只有增删改查权限的独立角色 |
| 迁移 | 激活新版本前先跑迁移 | 每次 `up` 先跑 canonical 与 Web 两套迁移 |
| 静态资源缓存 | HTML 不带缓存头；其余静态资源由 Cloudflare 加 `max-age=14400` | 由 nginx 按同样规则加 |

2026-09-23 逐条对照过：`/system`、`/system/`、`/system/internal/`、`/system/logo.svg`、`/api/v1/me`、
`/api/v1/leads`、`/api/v1/customer-groups`、`/api/v1/campaigns`、不存在的 GET/POST 路径、`/health/ready`，
本机与云端的状态码、响应体、缓存头、是否到达 API（看 `x-request-id`）全部一致；客户工作台首页 HTML
大小为本机 3,371,810 字节，云端 3,371,946 字节。

## 三、哪些与云端不同（刻意的，或拿不到的）

| 项 | 差异 | 原因 |
|---|---|---|
| 数据 | 克隆自本机开发库（`aivoya` → `aivoya_prodlocal`，`aivoya_web` → `aivoya_prodlocal_web`），不是云端数据 | 云端数据库只在服务器本机监听，没有访问途径。开发库本身不受影响 |
| 第三方凭据 | 沿用本机 `.env` 里的 OpenAI 等密钥 | 服务器的 `shared/.env` 拿不到 |
| 邮件 | 发到本机 Mailpit，不会真的寄出 | 避免在测试环境给真实客户发信 |
| Cloudflare | 没有这一层：没有 Rocket Loader、边缘缓存、br 压缩（本机用 gzip） | 只有经过 Cloudflare 才会有 |
| 网络 | 本机请求几乎零延迟；云端首页 HTML 从国内访问要十几秒 | 看加载性能时，用 Chrome 开发者工具的网络限速（Network → Throttling） |
| 端口 | 8443，云端是 443 | macOS 不允许普通用户在回环地址上绑 1024 以下的端口；绑通配地址又会和 Tailscale 占用的 443 冲突 |
| 对象存储 | 浏览器直接访问本机 MinIO（`127.0.0.1:9000`） | 云端经 HTTPS 公网地址访问。生产配置要求该地址是公网域名，本机满足不了；浏览器把 `127.0.0.1` 视为安全来源，不影响加载 |
| 官网 `/` | 一个占位页 | 官网在独立仓库，本机没有访问权限 |
| Web 迁移 | 迁到 Web 库本身 | 见下一节第 1 条 |

克隆时会清理开发库里违反外键的「孤儿行」（2026-09-23 共 94 条，例如指向已删除资产的版本记录）。
这类数据是历次本地实验留下的，照搬过来会导致约束建不上，库结构就和云端不一致了。

## 四、搭建过程中发现的云端问题（待处理）

1. **部署脚本把 Web 库的迁移执行到了主库上。** `scripts/deploy-remote.sh` 运行 `db:deploy:web` 时用的是
   `DATABASE_DIRECT_URL`，也就是主库的迁移连接串，而 Web 运行时读的是 `WEB_DATABASE_URL`。于是 Web 库收不到新表，
   过去「客户组」「邮箱账号归属」两次缺表都是靠一次性运维脚本手工补上的。要从根上修，需要先确认服务器上
   Web 库的迁移历史：手工补过的表没有迁移记录，直接切换连接串会让下一次部署在迁移阶段失败。
2. **仓库里的 nginx 主配置与线上不符**，本次已修正 `deploy/nginx/aivoya.nginx.conf`。线上 `/api/` 指向 web 运行时 3344，
   仓库原来写的是 3355。部署脚本只安装 `aivoya-unibox` 片段，不安装主配置，所以这份文件之前一直没人发现不对。
3. **桌面端的导入接口被 web 运行时接走了。** `/api/v1/leads/imports/preview` 在云端和本机都由 web 运行时应答，
   而 `scripts/aivoya-nginx.test.mjs` 的本意是让它走 apps/api。该测试只检查了片段里的正则，没有覆盖主配置的
   `/api/` 去向，所以一直是通过的。需要和桌面端确认导入是否受影响。
4. **未登录访问 `/api/v1/campaigns` 返回 500（「营销活动服务暂时不可用」），应为 401。** 云端与本机表现一致；
   登录后正常。
