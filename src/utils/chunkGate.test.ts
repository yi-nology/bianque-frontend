// chunk 闸判据（vite8/rolldown 升级轮）：判的是**构建产物**，不是包级依赖图。
//
// ⭐ 为什么需要这一层：`chunking.test.ts` 按各包 package.json 的 dependencies 算图，天然
//   比真实模块图保守（声明了不等于被打进包，见那边的 DORMANT_DECLARED_EDGES），而且它
//   只守「规则自洽」，守不到打包器的**真实行为**。rolldown 的 codeSplitting 按优先级
//   认领模块并把依赖吸进认领组——这条行为只有在产物上才验得出来（升级实测：规则函数
//   对全部 1844 个模块都返回了正确归属，产物里 react-vendor 却整个消失）。
//
// 闸本身是纯函数 `chunkGateViolations(chunks)`：vite.config.ts 在 generateBundle 里把
// rolldown 的 OutputChunk 抽成 ChunkSummary 喂进来，有违规就让构建失败。本文件用最小
// 构造的 chunk 图打它的三条判据。
//
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { chunkGateViolations, chunkSummariesOf, type ChunkSummary } from './chunking';

const REACT_ID = '/x/node_modules/.pnpm/react@19.3.1/node_modules/react/index.js';
const ANTd_ID = '/x/node_modules/.pnpm/antd@6.7.3/node_modules/antd/es/button/index.js';
const MD_ID = '/x/node_modules/.pnpm/react-markdown@10.1.0/node_modules/react-markdown/index.js';
const APP_ID = '/x/src/App.tsx';

function chunk(name: string, overrides: Partial<ChunkSummary> = {}): ChunkSummary {
  return { name, fileName: `${name}-H.js`, moduleIds: [], staticImports: [], isEntry: false, ...overrides };
}

const kinds = (chunks: ChunkSummary[]) => chunkGateViolations(chunks).map((v) => v.kind);

describe('chunk 闸 · 落位：归组模块必须落在自己的组 chunk', () => {
  it('各就各位 ⇒ 零违规', () => {
    expect(
      chunkGateViolations([
        chunk('index', { isEntry: true, moduleIds: [APP_ID], staticImports: ['antd-vendor-H.js', 'react-vendor-H.js'] }),
        chunk('antd-vendor', { moduleIds: [ANTd_ID], staticImports: ['react-vendor-H.js'] }),
        chunk('react-vendor', { moduleIds: [REACT_ID] }),
        chunk('markdown-vendor', { moduleIds: [MD_ID], staticImports: ['react-vendor-H.js'] }),
      ]),
    ).toEqual([]);
  });

  it('React 模块出现在 antd-vendor 里 ⇒ 违规并点名模块与期望块', () => {
    const violations = chunkGateViolations([
      chunk('index', { isEntry: true, moduleIds: [APP_ID] }),
      chunk('antd-vendor', { moduleIds: [ANTd_ID, REACT_ID] }),
    ]);
    expect(violations.map((v) => v.kind)).toEqual(['misplaced']);
    expect(violations[0].message).toContain('antd-vendor');
    expect(violations[0].message).toContain('react-vendor');
    expect(violations[0].message).toContain('react/index.js');
  });

  it('app 自身代码与运行时辅助模块不归任何组 ⇒ 不判', () => {
    expect(
      chunkGateViolations([
        chunk('index', { isEntry: true, moduleIds: [APP_ID, '\0rolldown-runtime', '/x/src/main.tsx'] }),
      ]),
    ).toEqual([]);
  });
});

describe('chunk 闸 · 懒加载边界：markdown-vendor 不得进入入口的静态闭包', () => {
  it('入口静态依赖 vendor、vendor 静态依赖 markdown-vendor ⇒ 违规并给出路径', () => {
    const violations = chunkGateViolations([
      chunk('index', { isEntry: true, staticImports: ['vendor-H.js'] }),
      chunk('vendor', { moduleIds: ['/x/node_modules/.pnpm/js-yaml@4/node_modules/js-yaml/index.js'], staticImports: ['markdown-vendor-H.js'] }),
      chunk('markdown-vendor', { moduleIds: [MD_ID] }),
    ]);
    expect(violations.map((v) => v.kind)).toEqual(['first-screen-lazy']);
    expect(violations[0].message).toContain('index');
    expect(violations[0].message).toContain('vendor');
    expect(violations[0].message).toContain('markdown-vendor');
  });

  it('入口只**动态** import markdown-vendor（ReportCard 的按需加载）⇒ 不违规', () => {
    // 动态 import 不体现在 staticImports 里 ⇒ 不在静态闭包内。
    expect(
      chunkGateViolations([
        chunk('index', { isEntry: true, staticImports: ['react-vendor-H.js'] }),
        chunk('react-vendor', { moduleIds: [REACT_ID] }),
        chunk('markdown-vendor', { moduleIds: [MD_ID], staticImports: ['react-vendor-H.js'] }),
      ]),
    ).toEqual([]);
  });

  it('入口经多层静态依赖间接拉起 markdown-vendor 同样判违规', () => {
    const violations = chunkGateViolations([
      chunk('index', { isEntry: true, staticImports: ['assetNavStore-H.js'] }),
      chunk('assetNavStore', { staticImports: ['vendor-H.js'] }),
      chunk('vendor', { staticImports: ['markdown-vendor-H.js'] }),
      chunk('markdown-vendor', { moduleIds: [MD_ID] }),
    ]);
    expect(violations.map((v) => v.kind)).toEqual(['first-screen-lazy']);
  });
});

describe('chunk 闸 · 无静态环：chunk 间静态 import 不得成环', () => {
  it('a → b → a ⇒ 违规（双向环 ⇒ 模块初始化序断裂 ⇒ 白屏）', () => {
    const violations = chunkGateViolations([
      chunk('index', { isEntry: true, staticImports: ['vendor-H.js'] }),
      chunk('vendor', { staticImports: ['markdown-vendor-H.js'] }),
      chunk('markdown-vendor', { moduleIds: [MD_ID], staticImports: ['vendor-H.js'] }),
    ]);
    expect(violations.map((v) => v.kind)).toContain('static-cycle');
  });

  it('自环（chunk 静态 import 自己）⇒ 违规', () => {
    expect(kinds([chunk('vendor', { staticImports: ['vendor-H.js'] })])).toEqual(['static-cycle']);
  });

  it('单向依赖链 ⇒ 不违规', () => {
    expect(
      kinds([
        chunk('index', { isEntry: true, staticImports: ['a-H.js'] }),
        chunk('a', { staticImports: ['b-H.js'] }),
        chunk('b', { staticImports: ['c-H.js'] }),
        chunk('c'),
      ]),
    ).toEqual([]);
  });

  it('菱形依赖（a→b、a→c、b→d、c→d）不是环', () => {
    expect(
      kinds([
        chunk('index', { isEntry: true, staticImports: ['b-H.js', 'c-H.js'] }),
        chunk('b', { staticImports: ['d-H.js'] }),
        chunk('c', { staticImports: ['d-H.js'] }),
        chunk('d'),
      ]),
    ).toEqual([]);
  });
});

describe('chunk 闸 · 接线：从 generateBundle 的 bundle 对象抽输入', () => {
  // ⭐ 这组用例守的是「闸本身空转」这一类缺陷（vite8 升级实弹）：首版接线读的是 rollup 的
  //   `staticImports` 字段，而 rolldown 的 OutputChunk **没有**这个字段（只有 imports /
  //   dynamicImports）⇒ 读到 undefined ⇒ 当成没有任何边 ⇒ 产物里 markdown-vendor 明明
  //   在首屏闭包里，闸却零违规放行。判据函数的单测对象是手搓的（带该字段），抓不到接线错。
  it('rolldown 的 OutputChunk 没有 staticImports 字段——静态边必须取 imports', () => {
    const bundle = {
      'assets/index-H.js': {
        type: 'chunk', name: 'index', fileName: 'assets/index-H.js', moduleIds: [APP_ID],
        imports: ['assets/vendor-H.js'], dynamicImports: ['assets/markdown-vendor-H.js'], isEntry: true,
      },
      'assets/vendor-H.js': {
        type: 'chunk', name: 'vendor', fileName: 'assets/vendor-H.js',
        moduleIds: ['/x/node_modules/.pnpm/js-yaml@4/node_modules/js-yaml/index.js'],
        imports: ['assets/markdown-vendor-H.js'], dynamicImports: [],
      },
      'assets/markdown-vendor-H.js': {
        type: 'chunk', name: 'markdown-vendor', fileName: 'assets/markdown-vendor-H.js',
        moduleIds: [MD_ID], imports: [], dynamicImports: [],
      },
    } as const;
    const summaries = chunkSummariesOf(bundle);
    const index = summaries.find((c) => c.name === 'index');
    expect(index?.staticImports).toEqual(['assets/vendor-H.js']); // 取自 imports
    expect(index?.staticImports).not.toContain('assets/markdown-vendor-H.js'); // 动态 import 不算静态边
    expect(chunkGateViolations(summaries).map((v) => v.kind)).toEqual(['first-screen-lazy']);
  });

  it('资产（html / css）不是 chunk，跳过', () => {
    const summaries = chunkSummariesOf({
      'index.html': { type: 'asset', fileName: 'index.html' },
      'assets/index-H.js': { type: 'chunk', name: 'index', fileName: 'assets/index-H.js', moduleIds: [APP_ID], imports: [], isEntry: true },
    } as const);
    expect(summaries.map((c) => c.name)).toEqual(['index']);
  });
});
