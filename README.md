# bianque-frontend

[扁鹊 智能](https://github.com/yi-nology/bianque-service) 的**前端独立仓**
（批六四六拆仓：自 monorepo `web/` 剥离，历史经 `git subtree split` 完整保留）。
后端服务见 [bianque-service](https://github.com/yi-nology/bianque-service)，领域包
内容资产见 [bianque-hub](https://github.com/yi-nology/bianque-hub)，部署（docker
compose / Kubernetes）见 [bianque](https://github.com/yi-nology/bianque)。

## 定位

**把专业经验，变成 Agent 可执行的工作流。**

描述任务，意图路由自动分派专业角色；多智能体协作、证据与产物留痕，关键动作经
审批闸门把关，经验沉淀进知识飞轮。可自主部署。

能力短签：自动意图路由 · 专业角色协作 · 审批闸门全程生效

内置**专业角色预置**覆盖运维现场（SRE / DBA / 安全 / 网络 / Kubernetes）、研发交付
（代码评审 / 后端 / 前端 / 测试）与产品数据（产品 / 数据 / 文档 / 调研）：在「专家」页
「新建专业角色」里选场景预置、改名称/路由/提示词后一键创建并热生效；创建后可从角色卡
「编辑」继续修改角色定义与提示词（含温度/最大迭代、技能与 MCP 工具授权白名单；写回原
agent.yaml / 提示词文件并热生效，失败自动回滚）、「复制」按源角色克隆新角色（清空触发关键词
避免冲突），「删除」仅限平台级自定义角色（移入 `_trash` 可找回）；编辑弹窗「版本历史」可查看历次保存
自动归档的旧版本并载入回滚；名册支持搜索与启用/停用筛选；
也可按领域包契约自定义角色与技能，平台代码无需改动。

### 为什么需要扁鹊

**能人不少，*同类问题为什么还是反复从头来*？**

1. **经验锁在个人脑子里** —— 判断手法与处理经验口口相传，人一走，同类问题就从头再探。
2. **复杂任务缺固定流程** —— 每次做法靠临场发挥，漏步骤、漏验证，交付质量忽高忽低。
3. **关键动作缺硬把关** —— 建议直接进入执行，改没改对、敢不敢做全凭个人手感。
4. **重复劳动反复消耗** —— 上次花两小时得结论的问题，下次换个环境照样重演。
5. **过程不可审计** —— 怎么判的、依据什么，事后无从回放，复盘只能靠回忆。

把专业经验，沉淀为可复用的智能体能力。

React 19 + TypeScript + Vite + antd v6 + @ant-design/x：协作会话时间线（流式/树形/
思维流三视图）、插件/专家/技能/凭证/工作流等资产管理面、设置中心。与后端的唯一
契约面 = **IDL 生成件**（`src/types/api/`，由 bianque-service 仓 `make ts-gen
--out` 指向本仓生成，禁手编）。

## 仓库拓扑（三仓 + hub）

| 仓 | 职责 |
|---|---|
| **[bianque](https://github.com/yi-nology/bianque)** | docker compose / Kubernetes 部署、镜像发布与部署文档 |
| **[bianque-service](https://github.com/yi-nology/bianque-service)** | Go 后端（引擎/服务/工具面；控制台 embed 兜底） |
| **bianque-frontend**（本仓） | Web 控制台前端 |
| **[bianque-hub](https://github.com/yi-nology/bianque-hub)** | 领域包内容资产（生态/模板） |

## 本地开发

```bash
pnpm install
pnpm dev        # vite :5173，/api 代理到 127.0.0.1:8900（本地 bianque-service）
```

## 构建

```bash
pnpm build      # 产物 dist/（index.html + assets/*）
```

产物三个消费面：

1. **前端容器**（主交付形态，批六百一十三起）：`docker build -f docker/Dockerfile.frontend
   -t bianque-web:<ver> .`（openresty 静态站 + /api 反代，见 docker/nginx.conf）；
2. **后端内嵌兜底**（直连后端端口可用控制台）：把 `dist/` 拷到 bianque-service
   的 `web/dist` 再 `-tags embedded_console` 构建（可选能力，非默认）；
3. 本地 dev 直连 vite（代理后端）。

## 门禁

```bash
pnpm lint       # eslint
pnpm test       # vitest 全量（run-web-test.sh 等价物：落文件 + 看门狗 + 并发拒启）
pnpm build && node scripts/check-api-body-types.mjs
```

ts 契约漂移拦截：`src/types/api/` 由 IDL 生成；后端改 IDL 后在 bianque-service
跑 `make ts-gen`（出口=本仓路径），本仓 CI 的契约测试拦截漂移。

## 纪律

- `src/types/api/`（除 envelope.ts）**禁手编**——IDL 生成件；
- 全量测试走 `pnpm test`（输出落文件不过管道，超时看门狗内建）；
- HTTP 只经 `src/api` 客户端（SSE 流式两文件豁免面：useSessionEvents/useOverviewActivity）。

## 前端单源消费契约（2026-12-20 R1-R15 轮新增）

| 单源 | 用途 | 关键契约 |
|---|---|---|
| `hooks/usePersistedState` | 视图/筛选 localStorage 持久化 | key 约定 `bq.<域>.<名>`；取值域校验兜底 fallback；**消费它的测试文件必须模块级 `beforeEach(() => localStorage.clear())`**（jsdom 同文件共享，describe 内清只救一个块） |
| `components/overview/CardExpandModal` | 统计卡「放大查看」 | 放 Card `extra` 位；render 工厂重渲染自身；可点卡的 extra 按钮 onClick 必须 `stopPropagation` |
| `components/overview/LazyMount` | 重卡懒挂载 | 内置 `ErrorBoundary(scope=timeline)`——单卡崩溃降级本卡；IO 缺席自动降级全量挂载；minHeight 按卡高估 |
| `hooks/useHotkeys` | 键盘注册制快捷键 | `mod+x` 组合（Mod=⌘/Ctrl）；`skipInputs:false` 才在输入框聚焦时触发；注册走 ref 镜像不重挂（ChainDagEditor hotkeyStateRef 范式） |
| `utils/runTraceExport` | 运行轨迹 .txt 导出 | 输入=已投影行模型（TraceExportRow）；多行摘要自动缩进续行 |
| `utils/overview.ts buildUsageReportHTML` | 用量 HTML 报告 | 自包含单文件；内容经 escHtml 转义，新增列**必须走 cells 数组**不裸拼 |

命令面板「数据」段（⌘K）：需求/工作流/定时任务三实体，**有搜索词才参战**（空查询不灌数据行）；取数静默失败=隐藏该段。
