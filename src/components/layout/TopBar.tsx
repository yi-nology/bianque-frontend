// 页面标题行（octop PageShell 标题行契约，PageShell.tsx:77-92 / :139-172）：
// 桌面端**没有全局顶栏**——页头是每个页面自己的标题行：主标题 20px/600 + 副标题
// 13px 次级色（距标题 4px），右侧是动作槽（身份徽标 / 退出 / 登录）。
// 会话选中态不渲染本行——SessionHeader 即该视图的页头（标题+元信息一体，不重复占行），
// SSE 断连指示随选中会话挂在 SessionHeader；此处只在无选中场景兜底展示资产页断连。
import { Button, Tag, Tooltip } from 'antd';
import { useEffect, useState } from 'react';
import {
  routeLabel, settingsTabLabel, settingsTabSubtitle, settingsTabVisible, SETTINGS_TAB_ALIAS, VIEW_SUBTITLES, ROUTES,
} from '../../routes';
import { useAuthStore } from '../../store/authStore';
import { usePageHeaderStore } from '../../store/pageHeaderStore';
import { useConnectionGrace } from '../../hooks/useConnectionGrace';
import { ConnectionChip } from '../shared/ConnectionChip';
import { ChangePasswordModal } from './ChangePasswordModal';
import { ProjectSelect } from './ProjectSpace';
import type { AssetView } from '../../store/assetNavStore';

// 设置页 Tab 键（批次一百二十五，批次六百一十五扩到基础五段）：Tab 只变 hash 不变
// view（assetNav 停在 settings），标题/副标题要跟随 tab——本组件自听 hashchange
// 读 ?tab= 键。标签与副标题文案单源在 routes（settingsTabLabel/settingsTabSubtitle）。
// HIDDEN_NAV 深链别名：与 useSettingsTab 同源（routes.ts 的 SETTINGS_TAB_ALIAS），
// skills/mcp 深链渲染插件页标题——不别名的话标题会显示「设置 · 技能」而内容区是插件页。
function readSettingsTabKey(): string | null {
  const m = window.location.hash.match(/[?&]tab=([a-z]+)/);
  const key = m?.[1] ?? null;
  return key ? (SETTINGS_TAB_ALIAS[key] ?? key) : null;
}

export function TopBar({ view, showDisconnect }: { view: AssetView; showDisconnect: boolean }) {
  const connChipVisible = useConnectionGrace();
  const role = useAuthStore((s) => s.role);
  const remaining = useAuthStore((s) => s.remaining);
  const defaultPassword = useAuthStore((s) => s.defaultPassword);
  const setLoginOpen = useAuthStore((s) => s.setLoginOpen);
  const loggedIn = role === 'admin' || role === 'user';
  const headerActions = usePageHeaderStore((s) => s.actions);
  const [rawTab, setRawTab] = useState<string | null>(readSettingsTabKey);
  // 改密弹窗（批次四百四十三）：初始口令治理的前端出口——服务端强制改密时，**没有这个
  // 弹窗就等于把用户锁在门外**（除改密面外一律 403）。
  const [pwdOpen, setPwdOpen] = useState(false);
  useEffect(() => {
    const onHash = () => setRawTab(readSettingsTabKey());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  // 角色钳制与 useSettingsTab 同源（settingsTabVisible）：深链到当前角色**不可见**的
  // Tab 时，设置页内容会回落「外观」，而标题若照 hash 写就会与内容打架
  // （标题「设置 · 记忆档案」/ 内容「外观」——实弹）。
  // 缺省/被钳制时也回落「外观」——内容落哪、标题就写哪（此前回落态标题只剩「设置」，
  // 与内容「外观」仍不一致；批次六百一十五补齐）。
  const settingsTab = view !== 'settings'
    ? null
    : rawTab && settingsTabVisible(rawTab, role)
      ? rawTab
      : 'appearance';
  const title =
    view === 'sessions'
      ? '会话'
      : view === 'settings' && settingsTab
        ? `设置 · ${settingsTabLabel(settingsTab)}`
        : routeLabel(view);
  // 副标题 = 该 Tab 的一句话职能说明（批次六百一十五：此前 21 个 Tab 共用「平台配置」
  // 一句，等于没有导航信息；现在与菜单/VIEW_SUBTITLES 单源）。
  const subtitle = view === 'settings' && settingsTab
    ? settingsTabSubtitle(settingsTab)
    : VIEW_SUBTITLES[view];

  // 声明式 header 门（M2a，G37：spec section 8.6「顶栏隐藏用声明字段，不做 DOM 探测」）：
  // ROUTES 项 header=false 的视图自带 H1，标题/副标题块隐藏（动作槽/断连/默认口令照挂）。
  const routeMeta = ROUTES.find((r) => r.key === view);
  const showTitleBlock = !routeMeta || !('header' in routeMeta) || (routeMeta.header as boolean);
  // 个人/平台基础段与项目无关：隐藏顶栏项目选择器，避免「在个人设置里切项目」的错觉。
  const hideProjectSelect =
    view === 'settings' &&
    !!settingsTab &&
    ['appearance', 'account', 'assistant', 'model', 'governance', 'notify'].includes(settingsTab);

  return (
    <div className="page-title-row">
      {showTitleBlock && (
      <div className="page-title-block">
        <div className="page-title-head">
          <h1 className="page-title">{title}</h1>
          {showDisconnect && connChipVisible && <ConnectionChip />}
        </div>
        {subtitle && <div className="page-subtitle">{subtitle}</div>}
      </div>
      )}
      <div className="page-title-actions">
        {/* 视图发布的标题行动作（octop PageShell 的 pathTabs/actions 槽）：工作流页的
            Tab 切换器等在这里渲染——octop 桌面端的页头就是「标题 + 右侧动作」一行。 */}
        {headerActions}
        {/* 项目切换位（LF 顶栏「LOOP · LoopForge 切换项目」对位）：单源复用 composer
            同款 ProjectSelect；会话视图由 SessionHeader 自管页头不渲染本行（本组件）。 */}
        {!hideProjectSelect && <ProjectSelect />}
        {loggedIn ? (
          // 登录态：身份/角色/改密/退出**全部收进侧栏底部用户菜单**（批次四百四十九：
          // 顶栏那组与侧栏菜单功能重复 ⇒ 整块删除；改密入口随之迁到菜单里）。
          // 这里只留「默认口令」红标——初始口令治理的**强制**提示与服务端强制改密的
          // 紧急出口（服务端对除改密面外的 API 一律 403 ⇒ 这个红标不能删）。
          defaultPassword && (
            <Tooltip title="当前为初始口令，服务端已强制改密（其余 API 暂不可用）——点这里改">
              <Tag color="red" style={{ cursor: 'pointer' }} onClick={() => setPwdOpen(true)}>
                默认口令
              </Tag>
            </Tooltip>
          )
        ) : (
          <>
            <Tooltip title="匿名身份按浏览器锚定，会话仅自己可见；每日提问有额度限制，登录后不限">
              <Tag color={remaining === 0 ? 'red' : 'default'}>
                匿名{remaining >= 0 ? `·还可问 ${remaining} 次` : ''}
              </Tag>
            </Tooltip>
            <Button size="small" type="primary" onClick={() => setLoginOpen(true)}>
              登录 / 注册
            </Button>
          </>
        )}
      </div>
      {/* 改密弹窗（批次四百四十三）：初始口令治理的前端出口。 */}
      <ChangePasswordModal open={pwdOpen} onClose={() => setPwdOpen(false)} />
    </div>
  );
}
