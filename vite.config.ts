import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { chunkGateViolations, chunkGroups, chunkSummariesOf } from './src/utils/chunking.js';

// 构建期 chunk 闸：判**真实产物**——规则自洽由 chunking.test.ts 守，打包器的真实行为只有
// 产物上才验得出来。三条判据（落位 / 懒加载边界 / 无静态环）见 chunkGateViolations；
// 有违规就让构建失败：分包退化不能再靠人眼读构建日志发现。
// 输入抽取走 chunkSummariesOf（rolldown 的 chunk 没有 rollup 的 staticImports 字段，那边有判据守）。
function chunkGatePlugin(): Plugin {
  return {
    name: 'bq:chunk-gate',
    apply: 'build',
    generateBundle(_options, bundle) {
      const violations = chunkGateViolations(chunkSummariesOf(bundle));
      if (violations.length === 0) return;
      const shown = violations.slice(0, 20).map((v) => `  · [${v.kind}] ${v.message}`);
      if (violations.length > shown.length) shown.push(`  · …另有 ${violations.length - shown.length} 条`);
      this.error(`[chunk 闸] 构建产物的分包违反不变式（共 ${violations.length} 条）：\n${shown.join('\n')}`);
    },
  };
}

// root 钉死在本配置文件所在目录（= web/）：vite 的 root 缺省取 process.cwd() ⇒
// 从仓库根跑 vitest 时 root 会变成仓库根 ⇒ 测试范围被静默放大（批次五百五十六收官
// 实弹：扫到 .gomodcache-mavis/** 里第三方模块自带的 *.spec.js/*.test.js ⇒ 一堆假失败）。
// ⇒ 钉死 root 后，**从哪个目录跑**，测试范围都是 web/src。
// vite8（rolldown）下改用 import.meta.dirname：旧式 fileURLToPath(new URL('.', …))
// 产出带尾斜杠路径，rolldown 的入口解析不吃（UNRESOLVED_ENTRY index.html，升级实测）；
// chunking 导入补显式扩展名（vite8 native config loader 的硬要求，见其升级警告）。

// dev 代理：/api → bianque 服务（standalone 默认 8900；cluster 指向 leader 副本或 LB）
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), chunkGatePlugin()],
  test: {
    // ⚠️ **判定面钉死**（批次五百五十六收官实弹）：vitest 的 root 由「cwd 找到的配置文件」
    //   决定 ⇒ root 一旦不是 web/，默认 include 会变成**全仓扫描**，把仓库里第三方模块
    //   自带的 *.spec.js/*.test.js（.gomodcache-mavis/** 里 thrift/grpc-gateway 的那些，
    //   依赖 QUnit/tape/swagger-client ⇒ 必然失败）一并拉进来 ⇒ 一堆假失败 +
    //   node_modules 解析错根。⇒ 这里把 include 显式钉在 src/ 下（root 对不对都不会越界），
    //   exclude 兜住依赖目录。★ 判据面要显式，不能靠「谁 cd 到哪儿」。
    include: ['src/**/*.{test,spec}.?(c|m)[jt]s?(x)'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    // 批六五五：全局桩（ResizeObserver/matchMedia）——antd 6 挂载期无条件调
    // ResizeObserver，jsdom 无此 API。setupFiles 在**每个测试文件前**执行，局部桩
    // （测试内自写）在本桩之后加载仍可覆盖（vitestSetup 只在 API 缺失时落）。
    setupFiles: ['src/vitestSetup.ts'],
    // 全量并发负载假红治理（批一百四十四/一百六十九/二百四十八）：56 文件 jsdom 全开时
    // 慢渲染超 5s 缺省超时——失败清单逐轮漂移、隔离单跑全绿=纯时序假红。只放宽渲染
    // 等待窗口，断言失败语义不变（真实回归照样红）。
    testTimeout: 15000,
    // ⭐⭐ worker 上限**放配置里，不放 CLI**（批次四百六十实弹）：
    // Makefile 当时写的是 `pnpm test -- --maxWorkers 4`，但 **pnpm 不转发这个参数给
    // vitest**（实测：`pnpm test -- <文件路径>` 不过滤文件 ⇒ 参数根本没到 vitest）
    // ⇒ vitest 按缺省「每文件一个 worker」起 113 个 worker ⇒ 负载压垮 jsdom ⇒
    // 4 个文件渲染超时假红（而 `npx vitest run --maxWorkers 4` 全绿 113/834，110s）。
    //
    // ⇒ **这与批二百四十八「CLI 传参不达 vitest ⇒ testTimeout 挪进 vite.config」同源**：
    // 参数经 CLI 转发不可靠 ⇒ 判据必须落在**配置/代码**上，而不是命令行。
    // （批二百四十八只挪了 testTimeout，漏了 maxWorkers ⇒ 假红一直在。）
    maxWorkers: 4,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8900',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    // 依赖分包：单块 1.6MB+ 拆为可长缓存的 vendor 块（优化点：重复访问只拉业务代码；
    // antd 独立成块避免业务小改动导致整包失效）。
    //
    // ⭐ 分包规则与组优先级收口到 `src/utils/chunking.ts`（批次四百六十二；vite8 升级轮
    // 改按组优先级切）：那边是**普通模块** ⇒ 可被单测直接打（chunking.test.ts 用**真实
    // node_modules 依赖图**守「生态独占归位 / markdown-vendor 是汇 / 跨组边依赖组优先级
    // 严格更高」三条不变式）。
    //
    // ⚠️ rolldown 不是逐模块严格归属：组按优先级认领模块，**被认领模块的依赖会被一并
    // 吸进认领组**（同优先级时序号小者胜）⇒ 必须用 `codeSplitting.groups` + 显式
    // priority，不能沿用 rollup 式的 manualChunks 函数（vite8 实测：同优先级下 React /
    // @babel/runtime / dayjs 等 82 个模块被吸进 antd-vendor，react-vendor 整块消失）。
    // 产物上的真实落位由上面的 chunk 闸守。
    //
    // markdown 生态独立成块：经 ReportCard 等的动态 import 按需加载（首屏不下载）。
    // ⚠️ 勿把 @ant-design/x-markdown 及其 deps 再往 markdown-vendor 分流——x-markdown 随
    // antd-vendor 急加载，React.lazy 边界退化为无op，增量实测 ~24KB 可接受。
    rolldownOptions: {
      output: {
        codeSplitting: { groups: chunkGroups() },
      },
    },
  },
});
