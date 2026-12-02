// 候选面板 UI（批H2 自 Composer.tsx 拆出）：@ 资源候选与斜杠命令两个 listbox。
// DOM/aria/样式/事件逐字未动——数据组装与匹配在 atResources / slashCommands 单源，
// 面板只管渲染，选中与执行经 props 回 Composer（onPick=资源注入/钉扎分派，
// onExec=斜杠执行体，onCompactBlocked=running 灰显点击的拦截提示）。
import { Fragment } from 'react';
import type { ReactNode } from 'react';
import {
  CompressOutlined, DownloadOutlined, EditOutlined, ForkOutlined, RobotOutlined,
  SafetyCertificateOutlined, ShareAltOutlined, ApartmentOutlined,
} from '@ant-design/icons';
import { Tag, Typography } from 'antd';
import type { AtGroup, AtRef } from './atResources';
import { slashGroupLabel, type SlashAction, type SlashCmdDef } from './slashCommands';

// SlashCmd 白名单命令表的 UI 面：动作项图标（执行体 runSlashAction 在 Composer，需
// 组件上下文）。原 Composer.tsx 模块常量原样迁入。
const SLASH_ACTION_ICON: Record<SlashAction, ReactNode> = {
  compact: <CompressOutlined />,
  model: <ApartmentOutlined />,
  expert: <RobotOutlined />,
  policy: <SafetyCertificateOutlined />,
  share: <ShareAltOutlined />,
  fork: <ForkOutlined />,
  rename: <EditOutlined />,
  export: <DownloadOutlined />,
};

// @ 资源候选面板（批D2 六组资源 listbox）：组头不占 option 位，option 下标对齐
// atFlat（键盘导航序=视觉分组序，组序在 atResources）。
export function AtPanel(props: {
  groups: AtGroup[];
  cursor: number;
  onPick: (ref: AtRef) => void;
}) {
  const { groups, cursor, onPick } = props;
  return (
    <div
      className="composer-at-menu"
      role="listbox"
      aria-label="资源候选"
      aria-activedescendant={`composer-at-opt-${cursor}`}
    >
      {groups.map((g, gi) => {
        const offset = groups.slice(0, gi).reduce((n, x) => n + x.items.length, 0);
        return (
          <Fragment key={g.type}>
            <div className="composer-at-group" role="presentation">{g.label}</div>
            {g.items.map((r, i) => {
              const idx = offset + i;
              return (
                <div
                  key={`${g.type}:${r.name}`}
                  id={`composer-at-opt-${idx}`}
                  role="option"
                  aria-selected={idx === cursor}
                  className={`composer-at-opt${idx === cursor ? ' active' : ''}`}
                  onMouseDown={(ev) => ev.preventDefault()}
                  onClick={() => onPick(r)}
                >
                  <span className="composer-at-chip mono">@{g.type}</span>
                  <span className="composer-at-opt-name">{r.name}</span>
                  <span className="composer-at-opt-label">{r.label}</span>
                  {r.hint && <span className="composer-at-opt-hint">{r.hint}</span>}
                </div>
              );
            })}
          </Fragment>
        );
      })}
    </div>
  );
}

// 斜杠命令候选面板（批次254，批D1 按 kind 分组渲染）：组头插在每组首项前，option
// 序号仍对齐 matches 下标（组头不占位）——键盘导航序=视觉分组序；compact 在 running
// 中灰显（aria-disabled + 降透明），点击只提示不打 API（既有闸前置提示）。
export function SlashPanel(props: {
  matches: SlashCmdDef[];
  cursor: number;
  running?: boolean;
  onExec: (c: SlashCmdDef) => void;
  onCompactBlocked: () => void;
}) {
  const { matches, cursor, running, onExec, onCompactBlocked } = props;
  return (
    <div
      role="listbox"
      aria-label="斜杠命令"
      aria-activedescendant={`composer-slash-opt-${cursor}`}
      style={{ padding: '4px 6px', display: 'flex', flexDirection: 'column', gap: 2 }}
    >
      {matches.map((c, i) => {
        const newGroup = i === 0 || slashGroupLabel(matches[i - 1]) !== slashGroupLabel(c);
        const compactGrey = c.action === 'compact' && running; // running 中压缩灰显（既有闸前置提示）
        return (
          <Fragment key={c.key}>
            {newGroup && (
              <div
                role="presentation"
                style={{ padding: '4px 8px 1px', fontSize: 11, color: 'var(--text-secondary)', userSelect: 'none' }}
              >
                {slashGroupLabel(c)}
              </div>
            )}
            <div
              id={`composer-slash-opt-${i}`}
              role="option"
              aria-selected={i === cursor}
              aria-disabled={compactGrey || undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => (compactGrey ? onCompactBlocked() : onExec(c))}
              style={{
                display: 'flex', alignItems: 'center', gap: 8, padding: '3px 8px', borderRadius: 6,
                cursor: 'pointer', fontSize: 12,
                background: i === cursor ? 'rgba(22,119,255,0.10)' : undefined,
                opacity: compactGrey ? 0.45 : undefined,
              }}
            >
              {c.kind === 'action' && c.action && (
                <span style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--text-secondary)' }}>
                  {SLASH_ACTION_ICON[c.action]}
                </span>
              )}
              <Tag
                className="mono"
                style={{ marginInlineEnd: 0 }}
                color={c.kind === 'mode' ? 'blue' : c.kind === 'policy' ? 'purple' : c.kind === 'action' ? 'gold' : 'default'}
              >
                {c.key}
              </Tag>
              <span>{c.label}</span>
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>{c.desc}</Typography.Text>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
