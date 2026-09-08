# Aivoya Lead Collector 发布手册

## 1. 发布范围

桌面客户端当前为 `0.1.x` MVP，支持 macOS arm64/x64 的 DMG、ZIP，以及 Windows x64 的 NSIS 安装包。开发快照文件名必须包含 `UNSIGNED-DEV`；只有 `desktop-v*` tag 的 CI 产物可作为正式发布候选。

生产构建固定连接 `https://aivoya.szyqai.com/api/v1` 与 `https://aivoya.szyqai.com`，不能通过客户端设置或环境变量改写。开发构建可使用 `AIVOYA_API_BASE_URL`、`AIVOYA_WEB_ORIGIN`，仅允许 HTTPS 或 localhost HTTP Web 地址。

0.1.1 优先使用正式桌面令牌接口。只有服务器明确返回 `Cannot POST /api/v1/auth/desktop/login` 的 404 时，才临时回退到现有 Web 会话登录；其他认证、限流、网络和服务器错误不得触发回退。正式桌面接口部署后，客户端会自动停止使用回退。

## 2. 发布凭证

在 GitHub Actions 环境配置：

- macOS：`MAC_CSC_LINK`、`MAC_CSC_KEY_PASSWORD`、`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`。
- Windows：`WIN_CSC_LINK`、`WIN_CSC_KEY_PASSWORD`。

正式 tag 缺少任一平台必需凭证时，工作流必须失败。每 90 天审查一次访问权限；人员离职、证书泄露或团队 ID 变更时立即轮换。不要把证书、密码、Apple 登录信息写入仓库、构建日志或本地 `.env` 提交。

## 3. 发布前健康检查

1. 确认 Aivoya API `/health/live`、`/health/ready` 正常，PostgreSQL、Redis、对象存储和 LLM 规划服务均可用。
2. 使用测试租户验证桌面登录、15 分钟 access token 刷新、权限不足返回和退出登录。
3. 输入“汽车冲压件”，依次确认企业角色、德国/Stuttgart、50 km、50 家、Google/Bing Search 与 Maps。
4. 验证可见浏览器、暂停/恢复、验证码进入 `needs_user`、人工接管期间无自动命令、归还控制后继续。
5. 验证官网联系方式带字段证据；超时公司仍保留；疑似重复必须人工处理后才能导入。
6. 导入前先预览，冲突默认“保留 Aivoya”；重复提交同一批次结果不变。导入后使用 `leadId` 深链在 Web 详情抽屉打开。
7. 断电/强制结束一次运行中任务，重启后确认任务变为“已暂停”且候选仍存在。

## 4. 自动验证

使用 Node 26、npm 11：

```bash
npm ci
npm run lint --workspace @aivoya/desktop
npm run typecheck --workspace @aivoya/desktop
npm run typecheck:e2e --workspace @aivoya/desktop
npm run test --workspace @aivoya/desktop
npm run test --workspace @aivoya/web
npm run test:integration --workspace @aivoya/api -- --run src/leads/leads.e2e.test.ts
npm run test:e2e --workspace @aivoya/desktop
```

E2E 要求登录/引导/审核/导入主路径通过，renderer 3 秒内可交互，进程 RSS 低于 700 MB，sandbox/contextIsolation 开启，登录视图无 serious/critical axe 违规。

## 5. 构建、签名与公证

开发快照：

```bash
npm run dist:mac --workspace @aivoya/desktop
npm run dist:win --workspace @aivoya/desktop
```

正式发布通过 `desktop-vX.Y.Z` tag 触发。CI 在 macOS 执行 `codesign --verify --deep --strict` 和 `spctl --assess`；在 Windows 执行 `Get-AuthenticodeSignature`。任一步失败不得手工绕过发布。两个平台都用已打包程序 `--version` 做启动烟雾检查。

## 6. 隐私与日志审查

桌面遥测只允许事件名、版本、task/channel/status、计数、耗时和错误码。发布前搜索 CI/E2E 日志与 trace，确认没有：提示词、关键词、查询 URL、公司名、邮箱、电话、地址、密码、token、证据摘录或页面 HTML。用户关闭“匿名使用数据”后不应输出遥测事件。

本地数据位置由 Electron `userData` 决定：SQLite 为 `lead-collector.sqlite`，图片在 `task-assets/`，加密刷新凭证在 `credentials/desktop-session.json`。设置页删除本地数据不会删除 Aivoya Web 已导入客户。

## 7. 校验和与发布

CI 对产物生成 `SHA256SUMS.txt`。运营人员下载一次产物，执行 `shasum -a 256 -c SHA256SUMS.txt`（Windows 可用 `Get-FileHash -Algorithm SHA256` 对照），再验证安装、启动、登录和退出。

## 8. 回滚

1. 停止发布并从下载页撤下问题版本，不删除校验和与审计记录。
2. 将上一个已签名版本重新标记为稳定下载；客户端当前不静默自动升级，因此无需远程强制降级。
3. 若问题涉及 API 兼容性，先恢复向后兼容 API，再通知用户安装上一版本。
4. 若涉及凭证或签名泄露，立即吊销/轮换证书，重新构建和签名；不要继续分发已泄露证书签名的包。
