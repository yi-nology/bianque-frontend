// 设置二级侧栏（LoopForge「设置」管理导航对位）：
// 桌面端 ≥1000px 时取代会话历史列，304px 卡片 + 分组导航；窄屏隐藏，回落到
// SettingsView 内嵌菜单（同一份分组单源，见 settings/settingsNav.tsx）。
//
// 分组按 LF 的设置区语义重排，键仍是既有深链键（#/settings?tab=<key>）——
// 只改呈现顺序与组名，不破坏外链/书签/回链。定时任务是唯一独立路由（#/schedules）。
import { Button, Input, Tooltip } from 'antd';
import { MenuFoldOutlined, MenuUnfoldOutlined, SearchOutlined, SettingOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import type { AssetView } from '../../routes';
import { useAuthStore } from '../../store/authStore';
import { useAssetNav } from '../../store/assetNavStore';
import { useSettingsTab } from '../settings/useSettingsTab';
import { buildSettingsNavGroups } from '../settings/settingsNav';
import { lsGetString, lsSetString } from '../../utils/localStorage';

type NavKey = AssetView | 'settings';

const COLLAPSE_KEY = 'bq.settings.sidebar.collapsed';

export function SettingsSidebar({ view }: { view: NavKey }) {
  const role = useAuthStore((s) => s.role);
  const navigate = useAssetNav((s) => s.navigate);
  const { activeTab, switchTab } = useSettingsTab(role);
  const [collapsed, setCollapsed] = useState(() => lsGetString(COLLAPSE_KEY) === '1');
  const [query, setQuery] = useState('');

  // 窄屏由 CSS 隐藏；这里只持久化桌面折叠偏好。折叠态保留 44px 重开条，
  // 不再回落到 SettingsView 的内嵌菜单（桌面只保留一套导航模型）。
  useEffect(() => {
    lsSetString(COLLAPSE_KEY, collapsed ? '1' : '0');
  }, [collapsed]);

  const activeKey = view === 'schedules' ? 'schedules' : activeTab;
  const kw = query.trim().toLowerCase();
  const groups = buildSettingsNavGroups(role)
    .map((g) => ({ ...g, items: g.items.filter((i) => !kw || i.label.toLowerCase().includes(kw)) }))
    .filter((g) => g.items.length > 0);

  const go = (key: string) => {
    if (key === 'schedules') {
      navigate('schedules');
      return;
    }
    switchTab(key as Parameters<typeof switchTab>[0]);
  };

  if (collapsed) {
    return (
      <aside className="settings-sidebar is-collapsed" aria-label="设置导航">
        <Tooltip title="展开设置导航" placement="right">
          <Button
            type="text"
            className="settings-sidebar-toggle"
            icon={<MenuUnfoldOutlined />}
            onClick={() => setCollapsed(false)}
            aria-label="展开设置导航"
          />
        </Tooltip>
      </aside>
    );
  }

  return (
    <aside className="settings-sidebar" aria-label="设置导航">
      <header className="settings-sidebar-head">
        <span className="settings-sidebar-title">
          <SettingOutlined />
          设置
        </span>
        <Tooltip title="收起设置导航" placement="bottom">
          <Button
            type="text"
            size="small"
            className="settings-sidebar-toggle"
            icon={<MenuFoldOutlined />}
            onClick={() => setCollapsed(true)}
            aria-label="收起设置导航"
          />
        </Tooltip>
      </header>
      <div className="settings-sidebar-search">
        <Input
          allowClear
          size="small"
          prefix={<SearchOutlined />}
          placeholder="搜索设置"
          aria-label="搜索设置"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <nav className="settings-sidebar-nav">
        {groups.length ? groups.map((g) => (
          <section key={g.key} className="settings-sidebar-group" aria-label={g.label}>
            <div className="settings-sidebar-group-label">{g.label}</div>
            {g.items.map((item) => {
              const active = item.key === activeKey && (view !== 'schedules' || item.key === 'schedules');
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`settings-sidebar-item${active ? ' active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => go(item.key)}
                >
                  <span className="settings-sidebar-icon">{item.icon}</span>
                  <span className="settings-sidebar-label">{item.label}</span>
                </button>
              );
            })}
          </section>
        )) : (
          <div className="settings-sidebar-empty">没有匹配的设置项</div>
        )}
      </nav>
    </aside>
  );
}
