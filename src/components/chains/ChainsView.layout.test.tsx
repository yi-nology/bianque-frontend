// 工作流卡片布局契约（P2 卡片化，LF sops 资产列表图对位）。
//
// 演进：原「表格列宽契约」（批次四百六十九）钉的是 rc-table 列宽缺陷族
// （table-layout:fixed / colgroup 宽度 / scroll.x 下限）——P2 表格整体退役换
// 两列卡片后该缺陷族随表消失，契约改为钉**卡片形态的同类前提**：
//   ① 统计五卡 + 卡片网格真实渲染（结构不回退成表格）；
//   ② 描述两行钳制（-webkit-line-clamp:2，原「描述竖排 8 行」缺陷的卡片等价物）；
//   ③ 破坏性操作（删除）仍收在「更多」菜单 + 无独立删除按钮（原契约精神保留）；
//   ④ 筛选行（搜索+状态分段）在位。
// ⚠️ jsdom 无布局引擎 ⇒ 样式判据走 CSSOM 解析后的声明值（同 styles.*.test 手法），
//    不做像素断言；DOM 判据全部「该有则有」正向断言。
//
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { App as AntApp } from 'antd';
import { ChainsView } from './ChainsView';
import type { ChainTemplateView } from '../../types/api';

vi.mock('../../api/chains', () => ({
  listChains: vi.fn().mockResolvedValue({ chains: [] }),
  getChainAlertRoutes: vi.fn().mockResolvedValue({ routes: [] }),
  getChainRuns: vi.fn().mockResolvedValue({ runs: [] }),
  listStaleChainImpacts: vi.fn().mockResolvedValue({ impacts: [] }),
  setChainEnabled: vi.fn(),
  deleteChain: vi.fn(),
  runChain: vi.fn(),
}));
vi.mock('../../api/automations', () => ({
  listAutomations: vi.fn().mockResolvedValue({ automations: [] }),
  listAutomationRuns: vi.fn().mockResolvedValue({ runs: [] }),
}));

const chain = (over: Partial<ChainTemplateView> = {}): ChainTemplateView =>
  ({
    id: 'c1',
    name: '主机快查链',
    slug: 'workflow/host-quick-audit',
    description: '单主机轻量两步快查（安全基线 + 内存进程事实），不产出全域巡检报告',
    enabled: true,
    node_count: 2,
    created_by: 'pack:os-basics',
    ...over,
  }) as unknown as ChainTemplateView;

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  vi.resetModules();
});

async function renderChains() {
  const { listChains } = await import('../../api/chains');
  vi.mocked(listChains).mockResolvedValue({ chains: [chain()] } as never);
  render(
    <AntApp>
      <ChainsView />
    </AntApp>,
  );
  await screen.findByText('主机快查链');
}

// CSSOM 解析（同 styles.*.test 手法）：选择器 → 声明表（同选择器多条按层叠合并）。
const cssText = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'styles.css'),
  'utf8',
);
let parsed: Map<string, Map<string, string>> | null = null;
function rules(): Map<string, Map<string, string>> {
  if (parsed) return parsed;
  const style = document.createElement('style');
  style.textContent = cssText;
  document.head.appendChild(style);
  const out = new Map<string, Map<string, string>>();
  for (const r of Array.from(style.sheet?.cssRules ?? [])) {
    if (!('selectorText' in r) || !('style' in r)) continue;
    const decl = (r as CSSStyleRule).style;
    const selector = (r as CSSStyleRule).selectorText.trim();
    let merged = out.get(selector);
    if (!merged) {
      merged = new Map<string, string>();
      out.set(selector, merged);
    }
    for (let i = 0; i < decl.length; i += 1) {
      const prop = decl.item(i);
      merged.set(prop, decl.getPropertyValue(prop));
    }
  }
  style.remove();
  parsed = out;
  return out;
}

describe('工作流卡片布局契约（P2，LF sops 图对位）', () => {
  it('统计五卡 + 卡片网格真实渲染（表格不回退）', async () => {
    await renderChains();
    await waitFor(() => {
      const stats = document.querySelectorAll('.chain-stat');
      expect(stats.length).toBe(5);
      // 统计值与清单同源：总数卡显示 1（本用例一条链）。
      expect(stats[0].querySelector('.chain-stat-value')?.textContent).toBe('1');
      expect(stats[0].querySelector('.chain-stat-label')?.textContent).toBe('工作流总数');
      const grid = document.querySelector('.chain-card-grid');
      expect(grid).toBeTruthy();
      expect(grid?.querySelectorAll('.chain-card').length).toBe(1);
      // 列表位不再渲染表格（运行记录表在弹窗里，未打开不应出现）。
      expect(document.querySelector('.ant-table')).toBeNull();
    });
  });

  it('描述两行钳制（原「描述竖排 8 行」缺陷的卡片等价物）', () => {
    const d = rules().get('.chain-card-desc');
    expect(d, '.chain-card-desc 规则必须存在于 styles.css').toBeTruthy();
    // jsdom31 的 CSSOM 把 -webkit-line-clamp 展开为标准 longhand 组（枚举只见 longhand，
    // vendor 名读不出值）；断言面三兼容（vendored/标准/展开 longhand）——
    // 浏览器侧 styles.css 双写不受影响，jsdom30 枚举原名同样通过。
    const clamp = d?.get('-webkit-line-clamp') || d?.get('line-clamp') || d?.get('max-lines');
    expect(clamp).toBe('2');
    const ov = d?.get('overflow') || d?.get('overflow-x');
    expect(ov).toBe('hidden');
  });

  it('破坏性操作（删除）收在「更多」菜单里，且无独立删除按钮', async () => {
    await renderChains();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /更多操作/ })).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: '删除' })).toBeNull();
    // 主操作常驻卡底（运行/记录）——卡片化不得丢操作面。
    expect(screen.getByRole('button', { name: /运行/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /记录/ })).toBeTruthy();
  });

  it('筛选行在位（搜索 + 全部/启用/停用状态分段）', async () => {
    await renderChains();
    await waitFor(() => {
      expect(screen.getByPlaceholderText('搜索名称 / slug / 描述')).toBeTruthy();
      expect(screen.getByText('全部')).toBeTruthy();
      expect(screen.getByText('启用')).toBeTruthy();
      expect(screen.getByText('停用')).toBeTruthy();
    });
  });
});
