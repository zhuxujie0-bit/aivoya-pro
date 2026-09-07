# 多租户权限体系调研与开户操作指南（2026-09-03）

> Sonnet 只读调研 + 主控整理。结论先行：**隔离体系完整且在数据库层强制（RLS），坚鹏哥所言属实**；缺租户创建 UI/API，首个租户与管理员需脚本建立，其后成员全走 `/api/v1/members`。

## 1. 租户模型

- 一个客户公司 = 一条 `Tenant`（schema.prisma:439）。链：`Tenant 1—N Membership N—1 User`；`Membership N—N Role`（MembershipRole）；`Role N—N Permission`（RolePermission）。
- **隔离在 DB 层**：`20260721091500_runtime_roles_rls` 起对全部业务表施加 `tenant_isolation` RLS 策略（`current_setting('app.tenant_id')` + `FORCE ROW LEVEL SECURITY`）。业务代码漏写 WHERE 也穿不透租户。
- 三处抽样验证（products.service:118 / content-assets.service:78 / leads.service:31）都走 `withTenantTransaction`（tenant-transaction.ts:20 `SET LOCAL app.tenant_id`）。

## 2. 账号与角色

- 权限位固定 22 个（contracts/src/auth/permissions.ts）。
- **没有"销售/运营/采购"预制角色**——是功能勾选制：10 个功能位（leads/discovery/campaigns/inbox/content/analytics/integrations/billing/compliance/team），后 4 个仅管理员。`applyRole()`（members.service.ts:197）给每个非管理员成员现建专属角色 `member:<userId>`；管理员挂系统角色 `tenant_admin`。
- `SYSTEM_ROLE_KEYS` 里的 sales/reviewer 只存在于开发种子数据，生产流程不用。

### POST /api/v1/members（管理员 session 调用）

```json
{ "email": "sales@mingge.com", "displayName": "销售-李四", "password": "至少12位", "isAdmin": false, "functions": ["leads","campaigns","inbox"] }
```

- 岗位映射建议：销售 `leads+campaigns+inbox`；运营 `content+analytics`；采购 `content`（无精确采购语义）。
- `isAdmin:true` 会无视 functions 全量授权。
- PATCH /api/v1/members/:id 可改 functions/isAdmin/status。
- **前置**：写接口依赖 `MEMBER_PROVISIONING_DATABASE_URL` 或 `DATABASE_DIRECT_URL`（可 `SET LOCAL ROLE aivoya_owner` 的连接串），未配则 503 `MEMBER_PROVISIONING_UNAVAILABLE`。**需与坚鹏哥确认生产已配。**

## 3. 开「铭哥公司」操作序列

**第一步（一次性，无 UI/API，脚本仿 seed.ts:113-174）：**
1. 建 Tenant（slug/name/createdById）
2. 权限位通常全局已存在（ON CONFLICT DO NOTHING）
3. 建 `tenant_admin` 角色（systemManaged:true，key 必须精确叫这个，否则后续开管理员报 `TENANT_ADMIN_ROLE_MISSING`）+ 授全部 22 权限
4. 建管理员 User + PasswordCredential(argon2id) + Membership + MembershipRole

纯 SQL 参考（RLS 下需先 `SET ROLE aivoya_owner; SELECT set_config('app.tenant_id','<tid>',true);`）：

```sql
INSERT INTO tenants (id, slug, name, status, created_by_id) VALUES (gen_random_uuid(),'ming-ge-company','铭哥公司','ACTIVE','<admin_user_id>');
INSERT INTO roles (id, tenant_id, key, name, system_managed) VALUES (gen_random_uuid(),'<tenant_id>','tenant_admin','管理员',true);
INSERT INTO role_permissions (tenant_id, role_id, permission_key) SELECT '<tenant_id>','<role_id>',key FROM permissions;
-- users / password_credentials(argon2id 哈希需脚本算) / memberships / membership_roles 同理
```

**第二步：管理员登录后走 API 逐个开销售/运营/采购账号**（自动落在本租户、自动隔离）。

## 4. 缺口清单

1. 无租户创建 API/UI；`/register` 页面是 **localStorage 原型，未接后端**（account-registry.ts:1-7），不能开真实账号。
2. 无邀请流程——管理员代设密码直接开号。
3. 写接口依赖提权连接串配置（见上）。
4. 角色是功能勾选不是岗位角色。
5. `tenant_admin` 角色须预先存在（硬编码耦合点）。
6. `PresetAccountRegistration` 是"1 管理员+10 体验号"固定队列的演示工具（强制 length===11），不是通用开户流程，勿误用。
