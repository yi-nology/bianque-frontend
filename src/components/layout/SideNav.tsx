// 左侧图标栏（LoopForge 两级壳 P0「全面抄袭页面布局」）：56px 纯图标 rail——
// 品牌标 + 新会话 + 工作台导航图标 + 底部身份。标签/会话列表/宽度拖拽全部移出：
// 会话历史独立成第二列 HistoryColumn（「收到会话下面」的列化终态），导航仅图标 +
// Tooltip（aria-label 为无障碍与测试单源）。rail 形态下「会话」项右侧保留 ⇄ 展开
// 入口（列收起时唯一 reopen 通道；列头另有收起钮，双处不同时出现）。
// 批次一百二十五信息架构不变：侧栏只留运维日常工作台五项，管理面入口=底部身份菜单。
// 导航结构唯一事实源在 routes.ts。
import { Badge, Button, Tooltip } from 'antd';
import { PlusOutlined, SettingOutlined, SwapOutlined } from '@ant-design/icons';
import { Layout } from 'antd';
import { HIDDEN_NAV, ROUTES } from '../../routes';
import type { RouteGroup } from '../../routes';
import type { AssetView } from '../../store/assetNavStore';
import { useSessionStore } from '../../store/sessionStore';
import { BianqueMark } from '../shared/BianqueMark';
import { NAV_ICONS } from './navIcons';
import { UserMenu } from './UserMenu';
import { APP_BUILD, versionLabel } from '../../utils/version';
import { useApprovalBadge } from '../../hooks/useApprovalBadge';

export function SideNav(props: {
  view: AssetView;
  onNavigate: (v: AssetView) => void;
  onCreate: () => void;
  /** 会话历史列开合（列收起时 rail 的「会话」项右侧 ⇄ 是唯一展开入口）。 */
  railOpen?: boolean;
  onToggleRail?: () => void;
  /** 全宽页/管理面隐藏 ⇄（此刻第二列不挂载，开关无落点）。 */
  allowHistoryToggle?: boolean;
}) {
  const { view, onNavigate, onCreate, railOpen = false, onToggleRail, allowHistoryToggle = true } = props;
  const hasRunning = useSessionStore((s) => s.sessions.some((x) => x.status === 'running' || x.status === 'paused'));

  // 审批徽标：useApprovalBadge 单源轮询（待审批徽标，决策后即时归零）。
  const waitingCount = useApprovalBadge();

  // 组渲染：rail 形态恒为图标（Tooltip 右出），aria-label 承担无障碍名与测试锚点。
  const renderGroup = (group: RouteGroup) =>
    ROUTES.filter((r) => r.group === group && !HIDDEN_NAV.includes(r.key)).map((r) => {
      const active = view === r.key;
      const isSessions = r.key === 'sessions';
      const item = (
        <button
          key={r.key}
          type="button"
          className={`nav-item${active ? ' active' : ''}`}
          onClick={() => onNavigate(r.key)}
          aria-current={active ? 'page' : undefined}
          aria-label={r.label}
        >
          <span style={{ display: 'inline-flex', fontSize: 15 }}>
            {r.key === 'approvals' ? (
              <Badge count={waitingCount} size="small" offset={[2, -2]}>
                {NAV_ICONS[r.key]}
              </Badge>
            ) : (
              NAV_ICONS[r.key]
            )}
          </span>
        </button>
      );
      // 列收起时「会话」项右侧 ⇄ 展开入口（octop RailEdgeControl 同位语义）：
      // 列打开后该入口移入列头（HistoryColumn），rail 不再重复。
      if (isSessions && onToggleRail && allowHistoryToggle && !railOpen) {
        return (
          <div key={r.key} className="nav-item-collapsed-wrap">
            <Tooltip title={r.label} placement="right">
              {item}
            </Tooltip>
            <Tooltip title="展开会话历史栏" placement="right">
              <Button
                type="text"
                size="small"
                className="nav-rail-toggle nav-rail-toggle--collapsed"
                icon={<SwapOutlined />}
                onClick={onToggleRail}
                aria-label="展开会话历史栏"
              />
            </Tooltip>
          </div>
        );
      }
      return (
        <Tooltip key={r.key} title={r.label} placement="right">
          {item}
        </Tooltip>
      );
    });

  return (
    <Layout.Sider
      className="console-sider"
      width={56}
      collapsedWidth={56}
      collapsed
      collapsible
      trigger={null}
      style={{ overflow: 'hidden' }}
    >
      <div className="side-head">
        <BianqueMark size={22} live={hasRunning} />
      </div>

      <div style={{ padding: '0 8px' }}>
        <Tooltip title="新会话" placement="right">
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={onCreate}
            style={{ width: '100%' }}
            aria-label="新会话"
          />
        </Tooltip>
      </div>

      <div className="side-body">
        <div className="side-scroll">
          {renderGroup('workbench')}
        </div>
      </div>

      <div className="side-footer" style={{ alignItems: 'center' }}>
        {/* 设置入口（LF rail 底部齿轮对位）：直达设置管理面；用户菜单里仍保留同一入口。 */}
        <Tooltip title="设置" placement="right">
          <Button
            type="text"
            className={`nav-item nav-item-settings${view === 'settings' || view === 'schedules' ? ' active' : ''}`}
            icon={<SettingOutlined />}
            onClick={() => onNavigate('settings')}
            aria-label="设置"
            aria-current={view === 'settings' || view === 'schedules' ? 'page' : undefined}
          />
        </Tooltip>
        <UserMenu collapsed onOpenSettings={() => onNavigate('settings')} />
        <div
          className="side-version"
          title={APP_BUILD ? `构建提交 ${APP_BUILD}` : '本地开发构建（无发布版本注入）'}
        >
          {versionLabel()}
        </div>
      </div>
    </Layout.Sider>
  );
}
