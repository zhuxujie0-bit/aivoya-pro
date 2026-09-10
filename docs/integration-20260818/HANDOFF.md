# 交接 — `local/integration-20260817`，2026-08-18

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

八条 Agent 分支已全部融合进这一条线。这份文档回答三件事：**哪一段是真的、哪一段是假的、谁欠着什么。**

环境：node **v24.16.0**（`export PATH="/opt/homebrew/opt/node@24/bin:$PATH"`，机器默认是 v26，用错了结论不成立）。

---

## 一、怎么验（每条结论都能自己跑一遍）

```bash
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"

# 我们的包，按依赖顺序。取退出码不要接管道。
npm run build --workspace @aivoya/config                    ; echo "RC=$?"   # 0
npm run build --workspace @aivoya/contracts                 ; echo "RC=$?"   # 0
npm run build --workspace @aivoya/agent-portable-runtime    ; echo "RC=$?"   # 0
npm run build --workspace @aivoya/outreach-execution-core   ; echo "RC=$?"   # 0
npm run build --workspace @aivoya/buyer-qualification       ; echo "RC=$?"   # 0

npm run test --workspace @aivoya/contracts                  ; echo "RC=$?"   # 0，687/687
npm run test --workspace @aivoya/outreach-execution-core    ; echo "RC=$?"   # 0，49/49

# 八个 Agent 逐个用真 CLI 调起来（77 次运行）
python3 docs/integration-20260818/run-all-agents.py

# 真实 SMTP 投递
npm run outreach:send-mailpit                               ; echo "RC=$?"   # 0
curl -fsS http://127.0.0.1:8025/api/v1/messages
```

`@aivoya/agent-contracts` **没有 `build` 脚本**（只有 `validate` / `test`），所以它不在上面这份构建清单里：

```bash
npm run test     --workspace @aivoya/agent-contracts   ; echo "RC=$?"   # 1，41 个用例 39 过 2 挂
npm run validate --workspace @aivoya/agent-contracts   ; echo "RC=$?"   # 1，INCOMPLETE_FORWARD_LOOP
```

那 2 个失败**都是 owner 底座上就有的**，见 §3.4 / §3.5。

---

## 二、真 / 假分界

| 环节 | 状态 | 依据 |
|---|---|---|
| 八个 Agent 能被真 CLI 调起 | **真** | 77 次运行，`module_missing` 0 次，8/8 |
| 持节 → Mailpit 的 SMTP 投递 | **真**，零外发 | 本地容器、真实协议；消息数 2→3，MessageID 与适配器返回值一致 |
| 非环回主机的拦截 | **真** | 适配器内硬拦，`127.0.0.1.attacker.example` 一类前缀伪装也拒，2ms 内返回且不开 socket |
| PostgreSQL 16 / Redis / MinIO / Mailpit 容器 | **真** | 四个容器 healthy（`docker compose ps`） |
| 发出去那封信的**内容** | **假** | 收件人、正文、审批证据都是脚本里的字面量 |
| 内容/受众指纹的绑定校验 | **假**（自洽但闭环） | 两个指纹函数是这次新写的，上游没有任何生产者产出它们，所以校验目前只跟自己对 |
| 二十四段各自能跑 | **真** | 77 次运行、0 次 module_missing、0 处名实不符 |
| 端到端数据流（第 1 段产物喂给第 2 段） | **不存在** | 24 段各跑各的夹具；仓库里没有编排器 |
| LinkedIn 买家发现 | **假**（mock） | 无登录态，属 R3，未接 |
| 贸易数据 ImportYeti | **假**（mock） | 无 key，属 R3，未接 |
| WhatsApp | **未接** | 要扫码，属 R3 |
| 产出落进 owner 的 47 个 Prisma 模型 | **没有** | 产出留在文件产物里 |

「跑通」只指本表标**真**的部分。

---

## 三、owner 欠的

### 3.1 `@aivoya/database` 构建不过：**72 个 TS 错误**

```
npm run db:generate                            # RC=0
npm run build --workspace @aivoya/database     # RC=2，72 个 error TS
```

分布：`TS2339` 40 个（属性不存在）、`TS7006` 7 个、`TS2345` 5 个、`TS2367` 4 个、`TS2353` 4 个、其余零散。
文件集中在 `src/agents/{agent-run-store,guanlan-market-runtime,lieying-verification-runtime,xiwei-profile-runtime}.ts`
和 `src/market/guanlan-market-artifact-store.ts`。

**这是他自己底座 `07ab6cc` 上就有的**（在隔离工作树上单独验证过，那时是 75 个；
我们合并进来的 contracts 恰好补上了其中 3 个）。**我们没有修，只是隔离**——
我们那五个包各自构建 rc 0，不依赖 `@aivoya/database`。

修它大概要两三个小时，而且属于产品层的 schema 漂移，方向该由他定。

### 3.2 Skill 交接图断在 stage 4：`INCOMPLETE_FORWARD_LOOP`

```
npm run validate --workspace @aivoya/agent-contracts    # RC=1
INCOMPLETE_FORWARD_LOOP: stage 1 cannot reach stage 7 or the Shouheng pending review gate
```

`zhiyin/form-value-hypothesis` 的 SKILL.md 里 `handoffs: []`。整条链在这里断掉，
stage 1 出发到不了 stage 7，下游 14 个 Skill 在图上全部不可达。

**这个空值从最初定义 Skill 那一版（`c5715ab`）就是空的，在 `07ab6cc` 上也是空的**，
而这条校验同样在 `07ab6cc` 上就存在。也就是说他的底座自己也过不了这条校验。

**没有补那条边。** 补它等于替他决定「形成价值假设之后该交给谁」——
从领域上看多半是 `zhibi/draft-outreach-message`，但这是产品设计，不是合并冲突。

### 3.3 猎影有两套完整实现，必须选一套

两套实现的契约导出重叠 18 个名字，而**互不包含**（owner 独有 28、我方独有 32），
所以没有任何一个 barrel 能同时服务两边：并集是 TS2308 重复导出，选 owner 那侧我们的消费方 11 处编译不过，
选我方那侧他的消费方 21 处编译不过。

我方这套留下了，理由是可验证的两条：装配点 `scripts/run-agent-file.mjs` 引用的是
`createLieyingPortableModule`（我方），全仓库没有任何地方引用
`createLieyingDiscoverEnrichPortableModule`（owner）；且编译器指出他那版形状更旧
（`DiscoverBuyersInput` 没有 `providerResponses`/`binding`/`queryFamilies`/`exclusions`，
budget 还多要一个 `maxCandidates`）。

**他那套一行没删**，移到了 `packages/buyer-qualification/owner-parallel-lieying/`，
连同 README 说明怎么反过来选。这是一次隔离，不是一次决定。
它的公共契约测试 `lieying-discover-enrich-public-contracts.test.mjs`（12 个用例）
也一并移了过去 —— 它测的是被搁置的那套实现，留在 `agent-contracts/test/` 里会让
整个套件长期泛红，把以后真正的回归盖掉。

### 3.4 `validate-agent-contracts.test.mjs` 在底座上就加载不了

```
SyntaxError: The requested module '../scripts/validate-agent-contracts.mjs'
does not provide an export named 'validateLieyingDiscoverEnrichInputSemantics'
```

测试文件 import 了这个名字，而校验器脚本**从来没有导出过它**——在 `07ab6cc` 上就是
测试 import 2 次、脚本导出 0 次。也就是说这个文件在他的底座上同样跑不起来，
里面那句 `assert.deepEqual(result, { agentCount: 8, skillCount: 24, fixtureCount: 52,
sharedSchemaCount: 20 })` 从来没有真正校验过。

### 3.5 `fromAgentSkillResultManifest` 不拒绝缺溯源的清单

`runtime-parity.test.mjs:322` 断言它应当抛异常，实际它接受并原样放行
（喂 `fupan/classify-outcome/fixtures/success.json` 验证过）。
它没有伪造溯源，但也没有拒绝。

`packages/contracts/src/agent-runtime.ts` 相对 `07ab6cc` 只差 5 行——就是我们加的
幂等键脱敏，函数本体一字未动；`agent-runtime.js` 在他底座的 barrel 里本来就在。
所以这个行为就是他底座的行为。

---

## 四、我们欠的

| 事项 | 现状 | 影响 |
|---|---|---|
| 装配点的审批信任根 | 只有一个夹具密钥，且默认关闭 | 真实运行必须自带信任根，否则执笔一律拒发 |
| 内容/受众指纹的上游生产者 | 没有，指纹函数只跟自己对 | 任何真实调用方必须改用这两个函数，否则一律 `content_binding_mismatch` |
| 持节的幂等 | 没有 | 重复执行会重复发信；卡在 `PortableReadPorts` 只给读端口 |
| 编排器 | 没有 | 没有端到端数据流 |
| 中文语料的风险分类 | 两条分支给同一句话标了不同类别 | 见下 |

### 语料分歧（需要有人裁一次）

执笔和融合线对同一批中文句子标了不同的期望风险类别：

| 句子 | 融合线原有 | 执笔分支 | 现取 |
|---|---|---|---|
| 能不能提供合同？ | 凭证 | 法律 | 法律 |
| 可不可以开发票？ | 凭证 | 付款 | 付款 |
| 有没有账号？ | 身份存疑 | 凭证 | 凭证 |
| 不提供合同原件，但可以发扫描件 | 凭证 | 敏感附件 | 敏感附件 |

取了执笔那版，理由是实现和语料同源。**但语料就是规格**，两份规格意味着这个风险分类法
还没被定下来。这是产品判断，不是合并判断。

### 夹具体系有个洞

`case.json` 里**没有任何期望状态字段**（`output` 只有 `identity` 和 `idempotencyFingerprint`）。
所以一个叫 `outreach-completed` 的用例跑出 `stopped`，夹具体系自己发现不了。
上面那 9 条断点是靠「用例名 vs 实际 runStatus」比对出来的。

建议给 `case.json` 加一个 `expectedRunStatus`。不加的话，这一类偏移永远只能靠人眼。

---

## 五、这条线上做了什么（供 owner 逐个挑）

```
f24bda5  feat(chijie)  持节的真实 SMTP 出站端口 + 环回硬拦 + 幂等键脱敏修复
9b2e6dd  merge         执笔（zhibi-schema-count-fix）
9bde16b  merge         析微（xiwei-owner-first）
3c12587  fix(contracts) 猎影的文件组织选边（第一刀，后被 9bde16b 里的量化结果推翻并改正）
930a775  merge         持节（yida-evidence-refusal）
44117d0  merge         猎影（lieying-discover-capability）
6acb0e2  merge         观澜（guanlan-search-plan-gaps）
ac413d3  merge         守衡（shouheng-crosscheck）
9801b61  merge         知音（zhiyin-scoring-derivation）
a102cba  merge         复盘（fupan-attribution-confidence）
07ab6cc  ← owner 的底座
```

八条源分支都还在，可以单独 cherry-pick：

| Agent | 分支 |
|---|---|
| 析微 | `codex/xiwei-owner-first-20260817` |
| 观澜 | `codex/guanlan-search-plan-gaps-20260817` |
| 猎影 | `codex/lieying-discover-capability-20260817` |
| 知音 | `codex/zhiyin-scoring-derivation-20260817` |
| 执笔 | `codex/zhibi-schema-count-fix-20260817` |
| 守衡 | `codex/shouheng-crosscheck-20260817` |
| 持节 | `codex/yida-evidence-refusal-20260817` |
| 复盘 | `codex/fupan-attribution-confidence-20260817` |

单独挑的话要知道：**析微和执笔的夹具必须整套取**，因为每个 `case.json` 声明了对应
`input.json` 的指纹，混搭两边会破坏指纹校验，而且报出来的错跟真正的原因毫无关系。

### 我自己制造又修掉的一处回归（记下来，因为它教了一件事）

执笔那次合并把 `validate-agent-contracts.mjs` 里 479 行**逐字复制了一份**，
`validate-agent-contracts.test.mjs` 也一样。原因是：冲突块我判断「取 HEAD」是对的
（HEAD 累积了六条分支的检查，执笔那侧只有自己的），但 git 在**没有报冲突的区段**
又自动合入了同一批内容，两者叠加就成了重复声明。

`tsc` 完全看不见它——那是 `.mjs`，不在类型检查范围内。表现是
`SyntaxError: Identifier 'hasDuplicateValues' has already been declared`，
整个测试文件**加载失败**，于是 `node --test` 只发现了 30 个用例。
修完之后发现的是 53 个。**一份「30 个用例 15 个通过」的报告，
和一份「53 个用例 39 个通过」的报告，前者看起来更糟，实际是更危险
——因为 23 个用例根本没被跑到，而没有任何东西会说这件事。**

修法不是原地做手术（我试过，切到了不平衡的区段，`export` 跑到了函数体里）。
正确做法是先量：执笔那版脚本 989 行、测试 42 个用例，**没有任何一个顶层声明或用例
是合并前那版所缺的**——严格子集。所以整份回到合并前那版即可。

教训：**合并 `.mjs` / `.json` 这类不进类型检查的文件时，构建通过不算数，必须跑它自己的加载。**

### 融合过程中另外修掉的三处既有缺陷

1. **`evaluateCountryExclusions` 在全仓库任何分支上都没有定义过** —— 观澜的
   `guanlan-core.ts` 从第一天起就 import 一个不存在的函数，说明那条分支从没对
   `buyer-qualification` 做过类型检查。按它三处调用点的契约补齐，遇到解析不出国家身份的名字
   一律失败关闭（不让它悄悄当成「未被排除」通过）。
2. **取析微整套时丢了 owner 后加的 6 个符号**（completed-profile artifact payload 那一簇，
   观澜用来读析微产物的）。已从他那条血统搬回。
3. **`sanitizeAgentErrorMessage` 不脱敏幂等键** —— `authorization`、`api_key` 等 14 个名字都脱，
   唯独 `idempotencyKey=` 原样打进日志。已补进消息文本的脱敏名单
   （对象键名单没动，`idempotencyKeyHash` 是合法字段）。
