// 设置导航分组单源（LF 设置区六组语义）：桌面二级侧栏与窄屏内嵌菜单共用。
// 键仍是 ROUTES / SETTINGS_BASE_META 的既有深链键（#/settings?tab=<key>），
// 只改呈现分组与顺序；定时任务是唯一独立路由（#/schedules）。
import type { ReactNode } from 'react';
import {
  ApiOutlined,
  NotificationOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SkinOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { NAV_ICONS } from '../layout/navIcons';
import { routeLabel, SETTINGS_BASE_META, settingsTabVisible } from '../../routes';
import type { AssetView } from '../../routes';
import type { Role } from '../../store/authStore';

export type SettingsNavItem = { key: string; label: string; icon: ReactNode };
export type SettingsNavGroup = { key: string; label: string; items: SettingsNavItem[] };

const BASE_ICONS: Record<'appearance' | 'account' | 'assistant' | 'model' | 'governance' | 'notify', ReactNode> = {
  appearance: <SkinOutlined />,
  account: <UserOutlined />,
  assistant: <RobotOutlined />,
  model: <ApiOutlined />,
  governance: <SafetyCertificateOutlined />,
  notify: <NotificationOutlined />,
};

// 键 → LF 语义分组（6 组；新增设置页时只改这里，桌面侧栏与窄屏菜单同时生效）。
// 2026-12-13 合并孤组：流程与任务 + 运行环境 →「运行与任务」；质量与评测并入「平台」。
export const SETTINGS_NAV_GROUPS: { key: string; label: string; keys: string[] }[] = [
  { key: 'personal', label: '个人', keys: ['appearance', 'account', 'assistant'] },
  { key: 'platform', label: '平台', keys: ['model', 'governance', 'notify', 'evals', 'feedback'] },
  { key: 'agent', label: 'Agent 能力', keys: ['experts', 'plugins', 'myplugins', 'memory', 'rsi'] },
  { key: 'flow', label: '运行与任务', keys: ['schedules', 'runners', 'sandbox'] },
  { key: 'project', label: '项目与团队', keys: ['credentials', 'teams', 'users', 'invites'] },
  {
    key: 'open',
    label: '开放与平台',
    keys: ['access', 'im', 'webhooks', 'tickets', 'extapi', 'accesslogs', 'auditlogs', 'diagnostics'],
  },
];

export function settingsNavLabel(key: string): string {
  if (key === 'schedules') return '定时任务';
  // LF 把设置页的 assistant 叫「AI 助手」，与「通道管理」里的 Bot 区分。
  if (key === 'assistant') return 'AI 助手';
  if (key in SETTINGS_BASE_META) return SETTINGS_BASE_META[key as keyof typeof SETTINGS_BASE_META].label;
  return routeLabel(key as AssetView);
}

export function settingsNavIcon(key: string): ReactNode {
  if (key in BASE_ICONS) return BASE_ICONS[key as keyof typeof BASE_ICONS];
  return NAV_ICONS[key as AssetView];
}

/** 当前角色可见的分组（空组剔除；匿名不展示定时任务——必然 401 的入口不展示）。 */
export function buildSettingsNavGroups(role: Role): SettingsNavGroup[] {
  return SETTINGS_NAV_GROUPS.map((g) => ({
    key: g.key,
    label: g.label,
    items: g.keys
      .filter((key) => (key === 'schedules' ? role !== 'anonymous' : settingsTabVisible(key, role)))
      .map((key) => ({ key, label: settingsNavLabel(key), icon: settingsNavIcon(key) })),
  })).filter((g) => g.items.length > 0);
}
