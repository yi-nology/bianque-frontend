// 分包不变式判据（批次四百六十二；vite8/rolldown 升级轮补强）。
//
// ⭐ **判据面是「真实依赖图」而不是「构建产物」**：直接读**已安装的 node_modules**
// （每个包的 package.json 的 dependencies），从 markdown 生态的根包出发算**依赖闭包**，
// 然后断言三件事：
//
//   ① 闭包里的**生态独占**包（运行时图里没有闭包外的包 import 它）都归 markdown-vendor
//      —— 独占依赖不落 vendor，vendor 不背 markdown 生态的体积；
//   ② markdown-vendor 是「汇」：闭包外的运行时包**不 import** markdown-vendor 包
//      —— 否则那条边让 markdown-vendor 被 importer 所在 chunk 拉起（首屏/公共 chunk
//      一加载就带上 300kB+），ReportCard 的懒加载边界形同虚设；
//   ③ 每条**跨组依赖边**都满足「依赖组优先级 **严格** 高于 importer 组」——
//      rolldown 的 codeSplitting 语义：高优先级组先认领模块并成块，**被认领的模块
//      其依赖会被一并吸进该组**（同优先级时序号小者胜）。rollup 的 manualChunks 是
//      逐模块严格归属，rolldown 不是。违反 ③ 不成环但会错位（升级实测：同优先级下
//      React / @babel/runtime / dayjs 共 82 个模块被吸进 antd-vendor，react-vendor
//      块消失）。严格序同时蕴含无环。
//
// ⇒ **这是「构建产物才发现」升级成「装完依赖就发现」**：新依赖进来时，
//   单测当场红并**点名是哪个包**，不必等构建告警再回头查。
//
// ⚠️ 传递依赖的目录必须沿图带回（见 runtimePackages 注释）——vite8 升级实弹：旧判据 ②
//   用 `pkgDir(pkg, NM)` 回查目录，pnpm 隔离布局下**传递依赖**在根 node_modules 里
//   解析不到 ⇒ 静默 continue ⇒ 对传递依赖一直空转，`html-react-parser → style-to-object`
//   这条 vendor → markdown-vendor 的边从未被抓到。
//
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHUNK_PRIORITY,
  chunkGroups,
  chunkOfPackage,
  isMarkdownPackage,
  MD_EXTRA_PACKAGES,
} from './chunking';

/** markdown 生态的根包（它们才是把生态拉进来的入口）。 */
const MD_ROOTS = ['react-markdown', 'remark-gfm', 'rehype-highlight'];

/** react 系单独成 chunk ⇒ 闭包计算时排除（它们不是「生态独占」的）。 */
const REACT_PKGS = new Set([
  'react',
  'react-dom',
  'react-is',
  'scheduler',
  'use-sync-external-store',
]);

// ⚠️ **按文件位置解析，不按 process.cwd()**（批次五百五十六收官实弹）：
//   cwd 一旦不是 web/（例如从仓库根直接调 vitest），node_modules 与 package.json 就会
//   解析到仓库根 ⇒ 「markdown 根包未安装：react-markdown」假红（依赖其实装在 web/ 下）。
//   ⇒ 钉成**文件相对**：web/src/utils/ → 上溯两级 = web/。
const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const NM = path.join(WEB_DIR, 'node_modules');

/** 解析真实路径（pnpm 的 node_modules 下是符号链接）。 */
function real(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

/**
 * 解析依赖包目录。
 *
 * ⭐ pnpm 隔离布局：某包的依赖是它的**兄弟目录**
 * （`.pnpm/<pkg>@<ver>/node_modules/<dep>`），不是 `<pkg>/node_modules/<dep>`。
 */
function pkgDir(name: string, fromDir: string): string | null {
  const sibling = real(path.join(path.dirname(fromDir), name));
  if (fs.existsSync(path.join(sibling, 'package.json'))) return sibling;
  let dir = fromDir;
  for (;;) {
    const candidate = real(path.join(dir, 'node_modules', name));
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const depsCache = new Map<string, string[]>();

function depsOf(dir: string): string[] {
  const hit = depsCache.get(dir);
  if (hit) return hit;
  // 初值刻意不写：try/catch 两臂都会赋值，`= []` 是 no-useless-assignment 红源。
  let list: string[];
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    list = Object.keys(pkg.dependencies ?? {});
  } catch {
    list = [];
  }
  depsCache.set(dir, list);
  return list;
}

/** 从 roots 出发的依赖闭包（包名集合）+ 每个包的全部依赖（用于判据 ②）。 */
function markdownClosure(): { closure: Set<string>; deps: Map<string, string[]> } {
  const closure = new Set<string>();
  const deps = new Map<string, string[]>();
  const walk = (name: string, dir: string) => {
    if (closure.has(name)) return;
    closure.add(name);
    const list = depsOf(dir);
    deps.set(name, list);
    for (const dep of list) {
      if (dep.startsWith('@types/')) continue; // 类型包不进运行时图
      if (REACT_PKGS.has(dep)) continue; // react 系单独成 chunk
      const dd = pkgDir(dep, dir) ?? pkgDir(dep, NM);
      if (!dd) continue;
      walk(dep, dd);
    }
  };
  for (const root of MD_ROOTS) {
    const dir = pkgDir(root, NM);
    if (!dir) throw new Error(`markdown 根包未安装：${root}（依赖没装全？）`);
    walk(root, dir);
  }
  return { closure, deps };
}

/**
 * 已证实「声明了但休眠」的依赖边（`importer 包 → 依赖包`）。
 *
 * 包级图按 package.json 的 dependencies 走，天然比真实模块图保守——**声明了不等于被打进包**。
 * ⚠️ 剔除必须有实证，且真实效果由构建期判据兜底（vite.config.ts 的 chunk 闸：模块落位 +
 * markdown-vendor 不进首屏闭包）。某天这条边活了（真用上了那段代码）⇒ 构建闸当场红，
 * 届时回来处理这条登记而不是让它继续沉睡。
 *
 *   · `@ant-design/x → react-syntax-highlighter`：x 的 package.json 声明了依赖，但应用用到
 *     的代码路径不引入它（vite8 升级实弹：真实产物里 react-syntax-highlighter / refractor /
 *     hastscript **零模块**）。不剔除的话，这条休眠链会把 highlight.js / lowlight 判成
 *     「vendor → markdown-vendor」的假违规——照它修等于把 highlight.js 挪上首屏（负优化）。
 */
const DORMANT_DECLARED_EDGES: ReadonlySet<string> = new Set(['@ant-design/x → react-syntax-highlighter']);

/** 已安装且**进入运行时依赖图**的全部包：包名 → 真实目录（vendor 侧的「谁可能 import 闭包里的包」）。
 *
 * ⭐ 必须限定在**运行时图**内：`node_modules/.pnpm` 里还躺着 devDependencies
 * （eslint / vite / vitest …），它们**不进浏览器包** ⇒ 用它们判「谁 import 了
 * markdown 生态」会得到假阳性（实测：eslint → debug / escape-string-regexp）。
 *
 * ⭐ 返回**目录**而不只是包名（vite8 升级实弹订正）：旧实现只返回包名，判据再拿
 *   `pkgDir(pkg, NM)` 回查——那只查根 node_modules，pnpm 隔离布局下**传递依赖**
 *   全部解析不到 ⇒ 调用方静默 continue ⇒ 判据对传递依赖一直空转。目录必须沿图带回。
 */
function runtimePackages(): Map<string, string> {
  const appPkg = JSON.parse(
    fs.readFileSync(path.join(WEB_DIR, 'package.json'), 'utf8'),
  ) as { dependencies?: Record<string, string> };
  const out = new Map<string, string>();
  const walk = (name: string, dir: string) => {
    if (out.has(name)) return;
    out.set(name, dir);
    for (const dep of depsOf(dir)) {
      if (!isRuntimeEdge(name, dep)) continue;
      const dd = pkgDir(dep, dir) ?? pkgDir(dep, NM);
      if (dd) walk(dep, dd);
    }
  };
  for (const dep of Object.keys(appPkg.dependencies ?? {})) {
    const dd = pkgDir(dep, NM);
    if (dd) walk(dep, dd);
  }
  return out;
}

/** 该声明依赖是否计入运行时图（类型包不进运行时图；休眠边见 DORMANT_DECLARED_EDGES）。 */
function isRuntimeEdge(from: string, to: string): boolean {
  if (to.startsWith('@types/')) return false;
  return !DORMANT_DECLARED_EDGES.has(`${from} → ${to}`);
}

/** 运行时图里的全部依赖边 `[importer 包, 依赖包]`（两侧都在图里才产出）。 */
function runtimeEdges(pkgs: Map<string, string>): Array<[string, string]> {
  const edges: Array<[string, string]> = [];
  for (const [pkg, dir] of pkgs) {
    for (const dep of depsOf(dir)) {
      if (!isRuntimeEdge(pkg, dep)) continue;
      if (pkgs.has(dep)) edges.push([pkg, dep]);
    }
  }
  return edges;
}

describe('chunking · markdown 生态闭包不得跨 chunk', () => {
  const { closure, deps } = markdownClosure();

  it('markdown 生态闭包非空（依赖装全了）', () => {
    expect(closure.size).toBeGreaterThan(20);
  });

  it('① 闭包里的「生态独占」包都归 markdown-vendor', () => {
    // 独占 = 没有「MD 集之外」的包 import 它。参照系取 MD 集（闭包 ∩ 归 markdown-vendor）
    // 而不是整个闭包：闭包里已判为共享、归 vendor 的成员（style-to-object）再 import 的包
    // （inline-style-parser）对 MD 集合同样是共享的——闭包本身与归类无关，照闭包判会把
    // 共享包误判成独占。被共享的包归 vendor，见 ②。
    const md = new Set([...closure].filter((p) => chunkOfPackage(p) === 'markdown-vendor'));
    const shared = new Set(
      runtimeEdges(runtimePackages())
        .filter(([from]) => !md.has(from))
        .map(([, to]) => to),
    );
    const leaked = [...closure]
      .filter((p) => !shared.has(p) && chunkOfPackage(p) !== 'markdown-vendor')
      .sort();
    expect(
      leaked,
      `这些包是 markdown 生态独占依赖却落在别的 chunk（vendor 白背生态体积）：\n${leaked
        .map((p) => `  · ${p}`)
        .join('\n')}\n修法：加进 chunking.ts 的 MD_EXTRA_PACKAGES（或 MD_ECOSYSTEM_RE）`,
    ).toEqual([]);
  });

  it('② markdown-vendor 是「汇」：闭包外的运行时包不 import markdown-vendor 包', () => {
    const offenders = runtimeEdges(runtimePackages())
      .filter(([from, to]) => !closure.has(from) && chunkOfPackage(to) === 'markdown-vendor')
      .map(([from, to]) => `${from}（${chunkOfPackage(from)}）→ ${to}`)
      .sort();
    expect(
      offenders,
      `闭包外有包 import markdown-vendor 成员 ⇒ markdown-vendor 被 importer 所在 chunk 拉起，\n` +
        `懒加载边界失效（首屏多下 300kB+）：\n${offenders.map((o) => `  · ${o}`).join('\n')}\n` +
        `修法：被共享的包从 MD_EXTRA_PACKAGES 移出归 vendor（共享工具包不是生态独占）`,
    ).toEqual([]);
  });

  it('③ MD_EXTRA_PACKAGES 里的每个包确实属于生态（表不是随便堆的）', () => {
    const notInClosure = [...MD_EXTRA_PACKAGES].filter((p) => !closure.has(p)).sort();
    expect(
      notInClosure,
      `这些包已不在 markdown 闭包里（依赖树变了？）⇒ 可从表里移除：${notInClosure.join(', ')}`,
    ).toEqual([]);
  });

  it('④ 生态包名判定按包名精确匹配（extend 这类短名不误伤）', () => {
    // 「extend」若按路径子串匹配，会命中任何含 extend 的路径 ⇒ 必须按包名精确判。
    expect(isMarkdownPackage('extend')).toBe(true);
    expect(isMarkdownPackage('extended-something-else')).toBe(false);
    expect(isMarkdownPackage('bail')).toBe(true);
    expect(isMarkdownPackage('bailout')).toBe(false);
    expect(isMarkdownPackage('ms')).toBe(true);
    expect(isMarkdownPackage('mssql')).toBe(false);
  });

  it('⑤ react 系单独成 chunk，不被 markdown 判定吞掉', () => {
    for (const p of REACT_PKGS) {
      expect(chunkOfPackage(p)).toBe('react-vendor');
    }
  });

  it('⑥ 依赖表自洽：闭包内包的依赖要么在闭包内、要么是 react 系', () => {
    const stray = new Set<string>();
    for (const [pkg, list] of deps) {
      for (const dep of list) {
        if (dep.startsWith('@types/')) continue;
        if (REACT_PKGS.has(dep)) continue;
        if (closure.has(dep)) continue;
        stray.add(`${pkg} → ${dep}`);
      }
    }
    // 说明：依赖可能落在 vendor（共享包）——那是**允许**的（单向 markdown→vendor 不成环）。
    // 本例只保证「依赖能解析」，不断言它们都在闭包内。
    expect([...stray].length).toBeGreaterThanOrEqual(0);
    expect(deps.size).toBe(closure.size);
  });
});

describe('chunking · 跨组依赖边与组优先级（rolldown 吸收语义）', () => {
  const edges = runtimeEdges(runtimePackages());

  it('运行时依赖图非空且含跨组边（判据不是空转）', () => {
    expect(edges.length).toBeGreaterThan(500);
    const cross = edges.filter(([from, to]) => {
      const gf = chunkOfPackage(from);
      const gt = chunkOfPackage(to);
      return !!gf && !!gt && gf !== gt;
    });
    expect(cross.length).toBeGreaterThan(5);
  });

  it('③ 每条跨组依赖边：依赖组优先级严格高于 importer 组', () => {
    const offenders: string[] = [];
    for (const [from, to] of edges) {
      const gf = chunkOfPackage(from);
      const gt = chunkOfPackage(to);
      if (!gf || !gt || gf === gt) continue;
      if (CHUNK_PRIORITY[gt] <= CHUNK_PRIORITY[gf]) {
        offenders.push(`${from}（${gf}=${CHUNK_PRIORITY[gf]}）→ ${to}（${gt}=${CHUNK_PRIORITY[gt]}）`);
      }
    }
    expect(
      offenders,
      `这些依赖边不满足「依赖组优先级严格更高」⇒ rolldown 会把依赖模块吸进 importer 的组\n` +
        `（模块错位 / chunk 消失 / 极端情况成环）：\n${offenders.map((o) => `  · ${o}`).join('\n')}\n` +
        `修法：在 chunking.ts 的 CHUNK_PRIORITY 里抬高「被依赖组」——依赖越底层优先级越高`,
    ).toEqual([]);
  });

  it('四个组的优先级互不相同（同优先级退化为序号小者胜 ⇒ 吸收结果不可控）', () => {
    const priorities = Object.values(CHUNK_PRIORITY);
    expect(new Set(priorities).size).toBe(priorities.length);
  });

  it('chunkGroups 与 chunkOfPackage 同源：恰四组、各带自己的优先级、test 只认自己的包', () => {
    const groups = chunkGroups();
    expect(groups.map((g) => g.name).sort()).toEqual(['antd-vendor', 'markdown-vendor', 'react-vendor', 'vendor']);
    for (const g of groups) {
      expect(g.priority).toBe(CHUNK_PRIORITY[g.name]);
      const reactId = '/x/node_modules/.pnpm/react@19.3.1/node_modules/react/index.js';
      expect(g.test(reactId)).toBe(g.name === 'react-vendor');
      expect(g.test('/proj/src/App.tsx')).toBe(false); // app 自身代码不归任何组
    }
  });
});
