// IconRail -- 56px 常驻业务导航列（M2a 两级壳，spec section 8.2：icon bar=业务导航
// +底部设置）。二级侧栏（SideNav）在 M2 过渡期保留全部现状导航（strangler 零行为
// 变化纪律），M2b+ 逐域收敛其内容为历史/上下文面；两级壳的本列不折叠不拖宽
// （56px 恒定，octop icon rail 口径）。审批徽标与 SideNav 共用 useApprovalBadge
// 单源轮询。
import { Badge, Tooltip } from 'antd';
import { SettingOutlined } from '@ant-design/icons';
import { HIDDEN_NAV, ROUTES } from '../../routes';
import type { RouteGroup } from '../../routes';
import { NAV_ICONS } from './navIcons';
import { useApprovalBadge } from '../../hooks/useApprovalBadge';
import { BianqueMark } from '../shared/BianqueMark';
import type { AssetView } from '../../store/assetNavStore';

const RAIL_GROUP: RouteGroup = 'workbench';

interface IconRailProps {
  view: AssetView;
  onNavigate: (v: AssetView) => void;
}

export function IconRail({ view, onNavigate }: IconRailProps) {
  const waitingCount = useApprovalBadge();
  const items = ROUTES.filter((r) => r.group === RAIL_GROUP && !HIDDEN_NAV.includes(r.key));
  return (
    <nav className="icon-rail" aria-label="业务导航">
      <div className="icon-rail-brand" aria-hidden>
        <BianqueMark size={24} plain />
      </div>
      {items.map((r) => {
        const active = view === r.key;
        const icon = r.key === 'approvals' ? (
          <Badge count={waitingCount} size="small" offset={[2, -2]}>
            {NAV_ICONS[r.key]}
          </Badge>
        ) : (
          NAV_ICONS[r.key]
        );
        return (
          <Tooltip key={r.key} title={r.label} placement="right">
            <button
              type="button"
              className={`icon-rail-item${active ? ' active' : ''}`}
              onClick={() => onNavigate(r.key)}
              aria-current={active ? 'page' : undefined}
              aria-label={r.label}
            >
              {icon}
            </button>
          </Tooltip>
        );
      })}
      <Tooltip title="设置" placement="right">
        <button
          type="button"
          className={`icon-rail-item icon-rail-settings${view === 'settings' ? ' active' : ''}`}
          onClick={() => onNavigate('settings')}
          aria-label="设置"
        >
          <SettingOutlined />
        </button>
      </Tooltip>
    </nav>
  );
}
