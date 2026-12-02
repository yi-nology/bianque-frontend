// PluginDetailDrawer 接线测试（批598E）：管理视图带 user_config_schema ⇒ 渲染「配置」
// 分节（表单可用）；未声明 ⇒ 分节不渲染（零噪声）。渲染门=admin.user_config_schema?.length，
// 配置数据由分节自拉（GET user-config）。
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { App as AntApp } from 'antd';
import type { PluginAdminView, PluginUserConfigOptionView, PluginView } from '../../types/api';
import { PluginDetailDrawer } from './PluginDetailDrawer';

const comp = (over: Partial<PluginView>): PluginView => ({
  name: 'demo',
  dir: 'experts/demo',
  version: '1.0.0',
  description: '演示包',
  api_version: 1,
  experts: [],
  skills: [],
  mcp_manifests: [],
  credential_types: [],
  requires_credentials: [],
  depends_skills: [],
  depends_mcp: [],
  provides_skills: [],
  provides_experts: [],
  changelog: '',
  chains: [],
  ...over,
});

const admin = (over: Partial<PluginAdminView>): PluginAdminView => ({
  name: 'demo',
  source: 'market',
  origin: '',
  version: '1.0.0',
  description: '演示包',
  disabled: false,
  experts: [],
  fingerprint: 'deadbeef',
  installed_at: '2026-11-18T00:00:00Z',
  dir_present: true,
  diagnostics: [],
  ...over,
});

const schema: PluginUserConfigOptionView[] = [
  { key: 'endpoint', label: '服务地址', type: 'string', required: true, sensitive: false, default: '' },
];

function mount(detail: PluginView | null, adminView: PluginAdminView | null) {
  return render(
    <AntApp>
      <PluginDetailDrawer detail={detail} admin={adminView} diagnostics={[]} onClose={() => {}} />
    </AntApp>,
  );
}

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent() { return false; },
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PluginDetailDrawer × 配置分节接线', () => {
  it('admin 带 user_config_schema ⇒ 渲染配置分节（schema 字段出表单）', async () => {
    vi.spyOn(await import('../../api/plugins'), 'getPluginUserConfig').mockResolvedValue({
      values: { endpoint: 'https://host' },
      schema,
      config_incomplete: false,
      missing_required: [],
    });
    mount(comp({}), admin({ user_config_schema: schema, user_config_values: { endpoint: 'https://host' } }));
    expect(await screen.findByText('服务地址')).toBeTruthy();
    // 配置表单在位（Drawer 经 portal 渲染到 body——查 document 而非 render container；
    // 抽屉内唯一的 ant-form 即配置表单）
    expect(document.querySelector('.ant-form')).not.toBeNull();
  });

  it('admin 未声明 user_config（无 schema）⇒ 配置分节不渲染（抽屉内无表单）', async () => {
    mount(comp({}), admin({}));
    // 抽屉本体（portal 在 body）照常渲染，仅配置分节缺席
    expect(await screen.findByText('装配图')).toBeTruthy();
    expect(document.querySelector('.ant-form')).toBeNull();
    expect(screen.queryByText('服务地址')).toBeNull();
  });

  it('detail 缺席（抽屉收起）⇒ 抽屉体不渲染', () => {
    mount(null, admin({ user_config_schema: schema }));
    expect(screen.queryByText('装配图')).toBeNull();
  });
});

// 批G1 暗色装配图修复闸：装配图 SVG 严禁再出现硬编码 hex（白底 #fff 即暗色 bug 本体），
// 全部经 var(--fn-*) token 引用（明暗由 octop-tokens.css 单源切换）。
describe('PluginDetailDrawer × 装配图色值 token 闸（批G1）', () => {
  it('装配图 DOM 无 hex 字面量，节点底/描边/文字均 token 引用', () => {
    mount(
      comp({
        experts: ['demo-expert'],
        skills: ['skill-a', 'skill-b'],
        mcp_manifests: ['mcp-x'],
        credential_types: ['cred-y'],
        requires_credentials: [{ type: 'cred-y', satisfied: false }],
        depends_mcp: [{ name: 'mcp-x', min_version: '' }],
      }),
      admin({}),
    );
    const svg = document.querySelector('svg[role="img"][aria-label^="demo"]');
    expect(svg).toBeTruthy();
    const html = svg!.innerHTML;
    // 无任何 hex 字面量（含 #fff 白底——暗色模式下白块 bug 本体）；{3,8} 与 docs/DONE_CHECKLIST
    // 色值闸同口径（3 位短写与 8 位 #RRGGBBAA 都拦）
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    // 白底 → elevated（暗色跟随）、品牌块文字 → on-brand、外链底 → elevated
    expect(html).toContain('var(--fn-bg-elevated)');
    expect(html).toContain('var(--fn-color-on-brand)');
    // 分类描边 → accent 族（cyan/purple/magenta + 品牌）
    expect(html).toContain('var(--fn-color-cyan)');
    expect(html).toContain('var(--fn-color-purple)');
    expect(html).toContain('var(--fn-color-magenta)');
    // 凭证缺失侧 → danger 语义（红），满足侧 → success 语义（绿）
    expect(html).toContain('var(--fn-color-danger)');
    expect(html).toContain('var(--fn-color-success)');
  });
});
