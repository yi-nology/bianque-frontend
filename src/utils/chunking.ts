// 前端分包规则（批次四百六十一；批次四百六十二修正 markdown↔vendor 双向 chunk 环；
// vite8/rolldown 升级轮改按「组优先级」切）。
//
// ⭐ **为什么单独成文件**：分包规则是**构建期**代码，vitest 测不到 ⇒ 分包规则曾经可以在
// **没人察觉**的情况下退化。抽成普通模块后，「分包会不会成环 / 会不会错位」就有判据
// 可打了（见 `chunking.test.ts`：用**真实 node_modules 依赖图**算出闭包并断言不变式）。
//
// ⭐ **环的来龙去脉**（批次四百六十二实弹）：
//   markdown-vendor → vendor ：markdown 生态有一批**依赖名不自带生态特征**的包
//     （bail / ccount / devlop / extend / is-plain-obj / lowlight / highlight.js …），
//     它们不在原正则里 ⇒ 落进 vendor；
//   vendor → markdown-vendor ：`rehype-highlight`（在 vendor）import 了
//     `hast-util-to-text` / `unist-util-visit` / `vfile`（在 markdown-vendor）。
//   ⇒ 双向成环。批次一百六十六记过同族事故：**双向 chunk 环 ⇒ 模块初始化序断裂 ⇒
//   白屏**（当时是 x-markdown 落 markdown-vendor 引发的）。本批是同一族的新成员。
//
// ⭐ **修法**：把 markdown 生态的**闭包**整体放进 markdown-vendor —— 不是「补几个包名」
//   的补丁式修法，而是**按依赖闭包切**（`chunking.test.ts` 用真实依赖图守住这条不变式）。
//
// ⭐ **rolldown 不保证逐模块严格归属**（vite8 升级实弹）：rollup 的 `manualChunks` 是
//   逐模块严格归属；rolldown 的 `codeSplitting.groups` 按**优先级**认领——高优先级组先
//   认领模块并成块，**被认领模块的依赖会被一并吸进该组**（同优先级时序号小者胜）。
//   升级当天的产物：四组同优先级 ⇒ React / @babel/runtime / dayjs 等 82 个模块被吸进
//   antd-vendor，react-vendor 块整个消失、vendor 只剩 6 个模块。⇒ 规则之外还要有
//   **优先级**：每条跨组依赖边都必须是「依赖组优先级严格更高」（依赖越底层优先级越高），
//   判据见 `chunking.test.ts` ③。
//
// ⚠️ 本模块**不 import 任何 node 内建**（只用纯字符串/正则判定）⇒ 它既能被
// `vite.config.ts`（构建期、Node）用，也能被单测用，且**不会被误打进浏览器包**。
// 读 node_modules 的活儿在**测试文件**里做（那边才需要 node 内建与 @types/node）。

/**
 * markdown/unified 生态的**家族前缀**（按包名匹配，非按路径子串）。
 *
 * ⚠️ 按**包名**而不是按 id 子串：`extend` / `bail` / `debug` 这类短名按子串匹配会
 * 误伤别的包（`extend` 会命中任何含 "extend" 的路径）⇒ 统一抽包名再判。
 */
const MD_ECOSYSTEM_RE =
  /^(react-markdown|remark-.*|rehype-.*|unified|micromark.*|mdast.*|hast.*|unist.*|vfile.*|bail|trough|zwitch|character-entit.*|property-information|space-separated-tokens|comma-separated-tokens|html-url-attributes)$/;

/**
 * markdown 生态闭包里**名字不带生态特征**的成员（实测清单，非拍脑袋）。
 *
 * 它们都只被生态内部的包 import ⇒ 与 markdown 生态同进同出。
 * ⚠️ 这张表要靠 `chunking.test.ts` 守：真实依赖图里若多出新的「生态内依赖」而不在表里，
 * 那条用例会红并**点名是哪个包** ⇒ 加进本表即可（不必重跑构建才发现）。
 *
 * ⚠️ **共享工具包不进这张表**（vite8 升级实弹订正）：`style-to-object` /
 * `inline-style-parser` 曾被列在这里，但它们同时被闭包外的 `style-to-js`（cssinjs 依赖，
 * 首屏）和 `html-react-parser`（x-markdown 依赖）import ⇒ 造出 vendor → markdown-vendor
 * 的边 ⇒ markdown-vendor 被首屏 vendor 块拉起，懒加载边界失效。共享包归 vendor。
 */
export const MD_EXTRA_PACKAGES: ReadonlySet<string> = new Set([
  '@ungap/structured-clone',
  'ccount',
  'character-reference-invalid',
  'debug',
  'decode-named-character-reference',
  'dequal',
  'devlop',
  'escape-string-regexp',
  'estree-util-is-identifier-name',
  'extend',
  'highlight.js',
  'is-alphabetical',
  'is-alphanumerical',
  'is-decimal',
  'is-hexadecimal',
  'is-plain-obj',
  'longest-streak',
  'lowlight',
  'markdown-table',
  'ms',
  'parse-entities',
  'stringify-entities',
  'trim-lines',
]);

/**
 * 从模块 id 抽出**包名**。
 *
 * 处理 pnpm 隔离布局：`…/node_modules/.pnpm/<pkg>@<ver>/node_modules/<pkg>/file.js`
 * ⇒ 取**最后一个** `node_modules/` 之后的段（scoped 包取两段）。
 *
 * @param id vite 的模块 id（或绝对路径）
 */
export function packageNameOf(id: string): string {
  const normalized = id.split('?')[0].split('#')[0];
  const idx = normalized.lastIndexOf('node_modules/');
  if (idx < 0) return '';
  const rest = normalized.slice(idx + 'node_modules/'.length);
  const parts = rest.split('/');
  if (!parts[0]) return '';
  if (parts[0].startsWith('@')) return parts.length > 1 ? `${parts[0]}/${parts[1]}` : parts[0];
  return parts[0];
}

/** 该包是否属于 markdown 生态（⇒ 归 markdown-vendor）。 */
export function isMarkdownPackage(pkg: string): boolean {
  if (!pkg) return false;
  return MD_ECOSYSTEM_RE.test(pkg) || MD_EXTRA_PACKAGES.has(pkg);
}

/** 包名 → chunk 名（仅 node_modules 侧的四档；app 自身代码返回空串＝不归 chunk）。 */
export type ChunkName = 'antd-vendor' | 'markdown-vendor' | 'react-vendor' | 'vendor';

/**
 * 各组优先级（喂给 rolldown `codeSplitting.groups[].priority`）。
 *
 * ⭐ **依赖越底层，优先级越高**：rolldown 会把「被认领模块的依赖」吸进认领组（同优先级
 * 时序号小者胜），所以每条跨组依赖边都必须是「依赖组优先级 **严格** 高于 importer 组」
 * （`chunking.test.ts` ③ 用真实依赖图守）。真实图里的跨组边：
 *   antd-vendor → react-vendor / vendor；markdown-vendor → react-vendor / vendor；
 *   vendor → react-vendor。⇒ antd(10) < markdown(20) < vendor(30) < react(40)。
 * 数值本身无意义，只有**大小序**是判据；四组必须互不相同。
 */
export const CHUNK_PRIORITY: Readonly<Record<ChunkName, number>> = {
  'antd-vendor': 10,
  'markdown-vendor': 20,
  vendor: 30,
  'react-vendor': 40,
};

/** 供 vite.config.ts 直接喂给 rolldown `codeSplitting.groups` 的组清单（与 chunkOfPackage 同源）。 */
export function chunkGroups(): Array<{ name: ChunkName; priority: number; test: (id: string) => boolean }> {
  return (Object.keys(CHUNK_PRIORITY) as ChunkName[]).map((name) => ({
    name,
    priority: CHUNK_PRIORITY[name],
    test: (id) => chunkForModule(id) === name,
  }));
}

/** 不得进入入口 chunk **静态闭包**的组（懒加载边界：进了就意味着首屏要下载它）。 */
export const LAZY_CHUNKS: readonly ChunkName[] = ['markdown-vendor'];

/** 构建产物里的 chunk 摘要（vite.config.ts 从 rolldown 的 OutputChunk 抽出；纯数据，便于单测）。 */
export interface ChunkSummary {
  /** chunk 名：分组 chunk = 组名；入口 / 路由 chunk = rolldown 给的名。 */
  name: string;
  /** 产物文件名（静态 import 的边以它为端点）。 */
  fileName: string;
  /** 落在本 chunk 的模块 id。 */
  moduleIds: readonly string[];
  /** 本 chunk **静态** import 的 chunk 文件名（动态 import 不在内）。 */
  staticImports: readonly string[];
  isEntry: boolean;
}

export interface ChunkGateViolation {
  kind: 'misplaced' | 'first-screen-lazy' | 'static-cycle';
  message: string;
}

/** 打包器 OutputChunk / OutputAsset 里闸用到的最小子集（结构类型：不依赖打包器类型包，纯模块可单测）。 */
export interface BundlerChunkLike {
  type: 'chunk' | 'asset';
  name?: string;
  fileName: string;
  moduleIds?: readonly string[];
  /** 静态 import 的 chunk 文件名（动态 import 在各自的 dynamicImports 里，不在此）。 */
  imports?: readonly string[];
  isEntry?: boolean;
}

/**
 * 从 generateBundle 的 bundle 对象抽出闸的输入：只留 chunk，静态边取 `imports`。
 *
 * ⚠️ **rolldown 的 OutputChunk 没有 rollup 的 `staticImports` 字段**（只有 imports /
 * dynamicImports）。首版接线读 staticImports ⇒ undefined ⇒ 当成没有任何边 ⇒ 闸空转放行
 * （vite8 升级实弹：产物里 markdown-vendor 在首屏闭包里，闸却零违规）。
 */
export function chunkSummariesOf(bundle: Readonly<Record<string, BundlerChunkLike>>): ChunkSummary[] {
  const out: ChunkSummary[] = [];
  for (const c of Object.values(bundle)) {
    if (c.type !== 'chunk') continue;
    out.push({
      name: c.name ?? c.fileName,
      fileName: c.fileName,
      moduleIds: c.moduleIds ?? [],
      staticImports: c.imports ?? [],
      isEntry: c.isEntry === true,
    });
  }
  return out;
}

/**
 * 构建期 chunk 闸：判**真实产物**，包级判据（chunking.test.ts）守不到的三件事——
 *   ① 落位：每个归组模块确实落在自己的组 chunk（rolldown 吸收语义的回归闸）；
 *   ② 懒加载边界：LAZY_CHUNKS 不在入口 chunk 的静态闭包里；
 *   ③ 无静态环：chunk 间静态 import 无环（双向环 ⇒ 模块初始化序断裂 ⇒ 白屏）。
 * vite.config.ts 在 generateBundle 里调用，有违规即构建失败。
 */
export function chunkGateViolations(chunks: readonly ChunkSummary[]): ChunkGateViolation[] {
  const out: ChunkGateViolation[] = [];
  const byFile = new Map(chunks.map((c) => [c.fileName, c] as const));
  const nameOf = (fileName: string) => byFile.get(fileName)?.name ?? fileName;

  for (const c of chunks) {
    for (const id of c.moduleIds) {
      const want = chunkForModule(id);
      if (want && want !== c.name) {
        out.push({
          kind: 'misplaced',
          message: `${id} 落在 ${c.name}，按规则应归 ${want}（rolldown 把它吸进了 importer 的组 ⇒ 抬高 ${want} 的 CHUNK_PRIORITY，见 chunking.test.ts ③）`,
        });
      }
    }
  }

  for (const lazy of LAZY_CHUNKS) {
    for (const entry of chunks.filter((c) => c.isEntry)) {
      const path = findStaticPath(entry.fileName, lazy, byFile);
      if (path) {
        out.push({
          kind: 'first-screen-lazy',
          message: `${lazy} 在入口 ${entry.name} 的静态闭包里（首屏会下载它）：${path.map(nameOf).join(' → ')}。修法：把引入点改成 lazy(() => import(...))，或把被首屏共享的包移出该组`,
        });
      }
    }
  }

  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const visit = (fileName: string) => {
    state.set(fileName, 1);
    stack.push(fileName);
    for (const next of byFile.get(fileName)?.staticImports ?? []) {
      if (!byFile.has(next)) continue;
      const s = state.get(next) ?? 0;
      if (s === 1) {
        const cyc = [...stack.slice(stack.indexOf(next)), next].map(nameOf);
        out.push({ kind: 'static-cycle', message: `chunk 静态 import 成环：${cyc.join(' → ')}（模块初始化序断裂 ⇒ 白屏）` });
      } else if (s === 0) {
        visit(next);
      }
    }
    stack.pop();
    state.set(fileName, 2);
  };
  for (const c of chunks) if ((state.get(c.fileName) ?? 0) === 0) visit(c.fileName);

  return out;
}

/** 入口 → 目标组的最短静态路径（BFS 记父指针）；不可达返回 null。 */
function findStaticPath(
  from: string,
  targetName: string,
  byFile: ReadonlyMap<string, ChunkSummary>,
): string[] | null {
  const prev = new Map<string, string>();
  const seen = new Set<string>([from]);
  const queue = [from];
  while (queue.length > 0) {
    const cur = queue.shift() as string;
    for (const next of byFile.get(cur)?.staticImports ?? []) {
      if (seen.has(next) || !byFile.has(next)) continue;
      prev.set(next, cur);
      if (byFile.get(next)?.name === targetName) {
        const path = [next];
        let p = cur;
        while (p !== from) {
          path.unshift(p);
          p = prev.get(p) as string;
        }
        path.unshift(from);
        return path;
      }
      seen.add(next);
      queue.push(next);
    }
  }
  return null;
}

export function chunkOfPackage(pkg: string): ChunkName | '' {
  if (!pkg) return '';
  if (pkg === 'antd' || pkg.startsWith('@ant-design/')) return 'antd-vendor';
  if (pkg.startsWith('@rc-component/') || pkg.startsWith('rc-')) return 'antd-vendor';
  if (isMarkdownPackage(pkg)) return 'markdown-vendor';
  if (
    pkg === 'react' ||
    pkg === 'react-dom' ||
    pkg === 'react-is' ||
    pkg === 'scheduler' ||
    pkg === 'use-sync-external-store'
  ) {
    return 'react-vendor';
  }
  return 'vendor';
}

/** 供 vite.config.ts 直接使用的 chunk 归属判定。 */
export function chunkForModule(id: string): ChunkName | undefined {
  const pkg = packageNameOf(id);
  return chunkOfPackage(pkg) || undefined;
}
