# Demo 客户租户开户手册（2026-09-03）

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已于 2026-09-19 移除，不要按旧 PATH 强制切回24。

> 目标：在 localhost 建立一个客户 Tenant、一名管理员和三名成员，然后用正式 session API 验证租户归属与隔离。密码不打印到终端，只保存在已被 Git 忽略的根目录 `.demo-tenant-credentials.json`。

## 1. 硬前置：区分迁移连接和 API 运行时连接

- `scripts/provision-demo-tenant.mts` 必须使用 `.env` 里的 `DATABASE_DIRECT_URL`（本地为 `aivoya_migrator`），因为它需要 `SET LOCAL ROLE aivoya_owner`完成首个租户和账号写入。
- 3355 API 必须使用 least-privilege `aivoya_app` 运行时连接；不能把 `DATABASE_URL` 设成 `DATABASE_DIRECT_URL`。否则依赖 RLS 的查询可能看到其他租户数据。
- 成员写 API 另外需要 `MEMBER_PROVISIONING_DATABASE_URL="$DATABASE_DIRECT_URL"`；它只用于受控的成员开户事务。

本地启动 API 的参考命令：

```bash
cd apps/api
set -a
source ../../.env
set +a
export DATABASE_URL="postgresql://aivoya_app:${AIVOYA_APP_PASSWORD}@127.0.0.1:5432/aivoya"
export MEMBER_PROVISIONING_DATABASE_URL="$DATABASE_DIRECT_URL"
../../scripts/use-node26 npm run dev
```

健康检查应返回 `200`：

```bash
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3355/health/ready
```

## 2. 开默认 demo-mingge 租户

从仓库根目录执行：

```bash
cd packages/database
set -a
source ../../.env
set +a
DATABASE_URL="$DATABASE_DIRECT_URL" \
  ../../scripts/use-node26 npx tsx ../../scripts/provision-demo-tenant.mts \
  --slug demo-mingge \
  --name '体验租户 demo-mingge'
cd ../..
```

成功时 stdout 只包含非敏感摘要：`ok`、`tenantId`、`slug`、`memberCount: 4`、`adminPermissionCount: 22` 和凭据文件名。账号与随机密码位于：

```text
<repo>/.demo-tenant-credentials.json
```

文件权限为 `0600`，已被根目录 `.gitignore` 忽略。不要 `cat`、不要提交、不要把内容粘贴进 Issue/聊天记录。

脚本默认建立：

- 管理员 `admin@demo-mingge.local`，挂 `tenant_admin`，授全部 22 权限。
- 销售 `sales@demo-mingge.local`：`leads + campaigns + inbox`。
- 运营 `ops@demo-mingge.local`：`content + analytics`。
- 采购 `buyer@demo-mingge.local`：`content`。

重跑同一 slug 会复用凭据文件中的 tenant ID，重建角色授权并轮换这四个账号的密码。因此不要在重跑前删除凭据文件，重跑后只使用新文件中的密码。

## 3. 登录与验证

下面命令只把密码读入 shell 变量，响应头和 cookie 保存在临时目录：

```bash
VERIFY_DIR=$(mktemp -d /tmp/aivoya-demo-verify.XXXXXX)
ADMIN_EMAIL=$(jq -r '.accounts[] | select(.isAdmin == true) | .email' .demo-tenant-credentials.json)
ADMIN_PASSWORD=$(jq -r '.accounts[] | select(.isAdmin == true) | .password' .demo-tenant-credentials.json)
LOGIN_BODY=$(jq -cn \
  --arg email "$ADMIN_EMAIL" \
  --arg password "$ADMIN_PASSWORD" \
  '{email:$email,password:$password,remember:true,tenantSlug:"demo-mingge"}')

curl -sS \
  -D "$VERIFY_DIR/login.headers" \
  -o "$VERIFY_DIR/login.body" \
  -c "$VERIFY_DIR/cookies.txt" \
  -w 'login=%{http_code}\n' \
  -H 'Content-Type: application/json' \
  --data "$LOGIN_BODY" \
  http://127.0.0.1:3355/api/v1/auth/login
```

正常结果是 `login=204`，`login.headers` 内有 `Set-Cookie: aivoya_session=...`。不要把 header/cookie 文件内容打印或对外发送。

如返回 `428 AUTH_HUMAN_VERIFICATION_REQUIRED`，development 的完成路径不需要固定验证码：

1. `POST /api/v1/auth/login-intent` 传 `{email, remember:true}`，取 `challengeId`。
2. `POST /api/v1/auth/human-verification` 传 `{email, challengeId}`，取 `proof`。
3. 在原 login body 增加 `humanVerificationProof: proof` 并重试登录。

用 cookie 验证成员、产品隔离和当前租户：

```bash
curl -sS -b "$VERIFY_DIR/cookies.txt" \
  -o "$VERIFY_DIR/members.json" -w 'members=%{http_code}\n' \
  http://127.0.0.1:3355/api/v1/members

curl -sS -b "$VERIFY_DIR/cookies.txt" \
  -o "$VERIFY_DIR/products.json" -w 'products=%{http_code}\n' \
  http://127.0.0.1:3355/api/v1/products

curl -sS -b "$VERIFY_DIR/cookies.txt" \
  -o "$VERIFY_DIR/me.json" -w 'me=%{http_code}\n' \
  http://127.0.0.1:3355/api/v1/me

jq '{count:(.members|length),emails:[.members[].email]}' "$VERIFY_DIR/members.json"
jq '{count:((.items // .products // [])|length)}' "$VERIFY_DIR/products.json"
jq '{tenantId:.tenant.id,tenantSlug:.tenant.slug,roles:.membership.roles,permissionCount:(.permissions|length)}' "$VERIFY_DIR/me.json"
```

验收值：

- `members=200`，`count=4`，且只有 `@demo-mingge.local` 四个账号。
- `products=200`，`count=0`。
- `me=200`，`tenantSlug=demo-mingge`，`roles=["tenant_admin"]`，`permissionCount=22`；`tenantId` 应与开户脚本摘要一致。

> 当前契约中 `analytics` 和管理专属的 `billing` 都映射到 `usage.read`。因此 `/members` 对 ops 的反解回显可能额外出现 `billing`；脚本的输入授权仍是 `content + analytics`，普通成员创建接口也会丢弃直接传入的管理专属功能。

## 4. 给客户朋友加账号

前置：已按上节登录，`$VERIFY_DIR/cookies.txt` 仍有效。新密码在变量中生成，请立即存入受控密码管理器，不要 echo：

```bash
FRIEND_EMAIL='friend@example.com'
FRIEND_NAME='客户销售-张三'
FRIEND_PASSWORD=$(openssl rand -base64 24 | tr -d '\n')
FRIEND_BODY=$(jq -cn \
  --arg email "$FRIEND_EMAIL" \
  --arg displayName "$FRIEND_NAME" \
  --arg password "$FRIEND_PASSWORD" \
  '{email:$email,displayName:$displayName,password:$password,isAdmin:false,functions:["leads","campaigns","inbox"]}')

curl -sS \
  -b "$VERIFY_DIR/cookies.txt" \
  -o "$VERIFY_DIR/friend-create.json" \
  -w 'create-member=%{http_code}\n' \
  -H 'Content-Type: application/json' \
  --data "$FRIEND_BODY" \
  http://127.0.0.1:3355/api/v1/members
```

成功返回 `201`。可选功能位是 `leads` / `discovery` / `campaigns` / `inbox` / `content` / `analytics`；`integrations` / `billing` / `compliance` / `team` 仅管理员可持有。`isAdmin:true` 时必须挂预建的 `tenant_admin` 角色，并自动获得全部功能。
