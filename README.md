# bianque-frontend

[扁鹊](https://github.com/yi-nology/bianque-service) 智能运维诊断台的**前端独立仓**
（批六四六拆仓：自 monorepo `web/` 剥离，历史经 `git subtree split` 完整保留）。
后端服务见 [bianque-service](https://github.com/yi-nology/bianque-service)，领域包
内容资产见 [bianque-hub](https://github.com/yi-nology/bianque-hub)，部署（docker
compose / Kubernetes）见 [bianque](https://github.com/yi-nology/bianque)。

React 19 + TypeScript + Vite + antd v6 + @ant-design/x：诊断会话时间线（流式/树形/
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
