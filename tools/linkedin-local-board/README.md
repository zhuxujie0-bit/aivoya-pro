# LinkedIn Local Board

一个与 Aivoya Electron/Web **完全解耦**的本机只读任务看板，用于快速展示：

- LinkedIn 本地验证平台的建设进度；
- 任务队列、运行阶段、错误与阻断状态；
- 规范化结果与证据摘要。

当前数据是 `SYNTHETIC_REPLAY`，真实 LinkedIn 访问为 `LIVE_DISABLED`。它不会访问 LinkedIn、不会读取 `.env`、不会调用外部服务。

## 启动

需要 Node.js 24，无 npm 依赖：

```bash
cd tools/linkedin-local-board
node server.mjs
```

打开：

```text
http://127.0.0.1:3377
```

服务只绑定 `127.0.0.1`，只接受 `GET` / `HEAD`。

## 测试

```bash
cd tools/linkedin-local-board
node --test
node --check server.mjs
node --check public/app.js
```

## 数据合同

页面每秒读取：

```text
GET /api/state
```

服务端每次请求重新读取：

- `data/project-state.json`：平台建设里程碑；
- `data/runtime-snapshot.json`：任务、连接、结果、证据与事件。

未来真实采集器只需要**原子替换** `runtime-snapshot.json`（先写临时文件，再 rename），无需依赖本看板代码。看板永远只读。

## 真实性边界

- `UNKNOWN ≠ FALSE`；
- `PRESENT` 只能显示为“资料声明当前任职”；
- 合成数据必须保留 `SYNTHETIC_REPLAY`；
- 未经铭哥确认，不得把 `liveAccess` 改为启用；
- 禁止向快照写入密码、Cookie、CSRF Token、验证码、完整浏览器存储或不必要的完整 Profile。

## 当前状态

这是暂停点交接快照：核心 server、数据合同、HTML、JS、CSS 和 Node 内置测试已存在。实际 LinkedIn 登录、采集、验证算法和云端同步均未开始。

- 完整边界：[`CODEX_HANDOFF.md`](./CODEX_HANDOFF.md)
- 可直接粘贴给 Codex 主控的提示词：[`CODEX_PROMPT.md`](./CODEX_PROMPT.md)
