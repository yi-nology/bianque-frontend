// 设置页壳（spec 2026-09-20-console-settings-page；批次一百零五左 Tab 分层，一百二十五
// 收编侧栏平台/管理十二项为三段资产 Tab；批次六百一十五统一骨架）：
// Tab 聚合 + hash 深链/角色钳制（useSettingsTab）+ 左菜单 + 资产段视图 ASSET_PANES 全宽
// 嵌入；治理/通知两 Tab 共用的 form 实例、保存与**脏态**在本壳（跨 pane 共享留在壳）。
//
// 批次六百一十五（用户令「设置里面每一个页面都好好设计下，不那么粗制滥造」）：
//   - 基础五段统一 SettingsPane 内容列 + SettingCard 分组；菜单文案/标题副标题单源在
//     routes（SETTINGS_BASE_META + VIEW_SUBTITLES）。
//   - 治理/通知的两处「保存并生效」收成一条粘性保存条：脏态=表单值与加载/上次保存
//     快照不一致；「放弃修改」还原快照。治理页的「全部回落文件基座」批量操作经
//     onDirty 显式标脏（setFieldsValue 不触发 onValuesChange）。
import { App as AntApp, Form, Menu, Select } from 'antd';
import type { MenuProps } from 'antd';
import type { ComponentType } from 'react';
import { useEffect, useRef, useState } from 'react';
import { getGovernanceSettings, updateGovernanceSettings, type UpdateGovernanceSettingsReq } from '../../api/settings';
import type { GovernanceSettingsView } from '../../types/api';
import { errMsg } from '../../api/client';
import { useAuthStore } from '../../store/authStore';
import { useAssetNav } from '../../store/assetNavStore';
import type { AssetView } from '../../routes';
import { PANES } from '../../routesPanes';
import { PaneSuspense } from '../shared/PaneSuspense';
import { useSettingsTab } from './useSettingsTab';
import type { SettingsTab } from './useSettingsTab';
import { buildSettingsNavGroups } from './settingsNav';
import { AppearancePane } from './panes/AppearancePane';
import { AccountPane } from './panes/AccountPane';
import { AssistantPane } from './panes/AssistantPane';
import { LlmPane } from './panes/LlmPane';
import { GovernancePane } from './panes/GovernancePane';
import { NotifyPane } from './panes/NotifyPane';
import { TRI_FIELDS } from './panes/constants';
import { SettingsPane, SettingsSaveBar } from './ui';


function toGovPayload(v: Record<string, any>): UpdateGovernanceSettingsReq {
  const p: Record<string, unknown> = {};
  for (const k of TRI_FIELDS) {
    const val = v[k];
    if (val === null || val === undefined) continue; // 跟随基座 ⇒ 省略键
    p[k] = typeof val === 'string' ? val.trim() : val;
  }
  return p as UpdateGovernanceSettingsReq;
}

// 生效视图 → 表单三态值：被 DB 覆盖层钉住的字段取显式值，其余置「跟随基座」(null)，
// 控件 placeholder/extra 显示当前生效值。overridden_fields 由后端提供（单源）。
function toGovFormValues(g: GovernanceSettingsView): Record<string, any> {
  const ov = new Set(g.overridden_fields ?? []);
  const out: Record<string, any> = {};
  for (const k of TRI_FIELDS) out[k] = ov.has(k) ? (g as Record<string, any>)[k] : null;
  return out;
}

export function SettingsView() {
  const { message } = AntApp.useApp();
  const role = useAuthStore((s) => s.role);
  const isAdmin = role === 'admin';
  const navigate = useAssetNav((s) => s.navigate);
  const { activeTab, switchTab } = useSettingsTab(role);
  // 资产段当前 Tab 对应的视图组件（基础五键为 undefined → 走 SettingsPane 表单列）。
  const AssetPane: ComponentType | undefined = PANES[String(activeTab) as Exclude<AssetView, 'sessions'>];

  // 治理/通知两个 Tab 共用同一 form 实例（Form component={false} 无 DOM 包裹）：
  // 未挂载 Tab 的字段值仍在 form store，任一 Tab 保存都是整份治理载荷（语义与单页版一致）。
  const [govForm] = Form.useForm();
  const [gov, setGov] = useState<GovernanceSettingsView | null>(null);
  const [govSaving, setGovSaving] = useState(false);
  // 脏态与快照（批次六百一十五）：加载/保存后记录「已生效的表单值」，任一 Tab 的
  // 编辑都会让底栏出现「有未保存的修改」；「放弃修改」还原到该快照。
  const govSnapshot = useRef<Record<string, any>>({});
  const [govDirty, setGovDirty] = useState(false);

  const applyGov = (g: GovernanceSettingsView) => {
    const vals = toGovFormValues(g);
    setGov(g);
    govForm.setFieldsValue(vals);
    govSnapshot.current = vals;
    setGovDirty(false);
  };

  // 治理配置按角色门控拉取：非 admin 不发必然 403 的请求（bootstrap 异步恢复 admin 身份
  // 后本 effect 随 role 重跑补拉；后端 requireAdmin 兜底不变）。
  useEffect(() => {
    if (role !== 'admin') return;
    void getGovernanceSettings()
      .then(applyGov)
      .catch((e) => message.error(errMsg(e, '读取治理设置失败')));
  }, [role, govForm]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveGov = () => {
    setGovSaving(true);
    void updateGovernanceSettings(toGovPayload(govForm.getFieldsValue()))
      .then((r) => {
        applyGov(r.settings);
        message.success('已保存并热生效');
      })
      .catch((e) => message.error(errMsg(e, '保存失败')))
      .finally(() => setGovSaving(false));
  };

  const resetGov = () => {
    govForm.setFieldsValue(govSnapshot.current);
    setGovDirty(false);
  };

  // 设置菜单（桌面端由 SettingsSidebar 承担；窄屏回落到这里）：分组/文案/可见性
  // 与侧栏同源（settingsNav.buildSettingsNavGroups），避免两套导航语义打架。
  const navGroups = buildSettingsNavGroups(role);
  const menuItems: MenuProps['items'] = navGroups.map((g) => ({
    key: `g-${g.key}`,
    type: 'group' as const,
    label: g.label,
    children: g.items.map((item) => ({ key: item.key, icon: item.icon, label: item.label })),
  }));
  // ≤700px 手机：左菜单改为顶部 Select（188px 竖菜单会把内容压到不可读）。
  const mobileOptions = navGroups.map((g) => ({
    label: g.label,
    options: g.items.map((item) => ({ label: item.label, value: item.key })),
  }));
  const goMobile = (key: string) => {
    if (key === 'schedules') {
      navigate('schedules');
      return;
    }
    switchTab(key as SettingsTab);
  };

  // 治理/通知共用一份载荷 ⇒ 共用一条保存条（哪个 Tab 改的都从这条存）。
  const showGovBar = isAdmin && (activeTab === 'governance' || activeTab === 'notify');

  return (
    <Form
      form={govForm}
      layout="vertical"
      requiredMark={false}
      component={false}
      onValuesChange={() => setGovDirty(true)}
    >
      <div className="settings-shell">
        <div className="settings-menu">
          <Menu
            mode="inline"
            selectedKeys={[activeTab]}
            onClick={(e) => {
              if (e.key === 'schedules') {
                navigate('schedules');
                return;
              }
              switchTab(e.key as SettingsTab);
            }}
            items={menuItems}
            style={{ borderInlineEnd: 'none', background: 'transparent' }}
          />
        </div>
        <div className="settings-content">
          <div className="settings-mobile-nav">
            <Select
              showSearch
              optionFilterProp="label"
              value={activeTab}
              options={mobileOptions}
              onChange={goMobile}
              style={{ width: '100%' }}
              aria-label="设置导航"
            />
          </div>
          {AssetPane ? (
            /* 资产段（批次一百二十五）：全宽嵌入原视图——.page/flex 根在本壳内自适应，
               留白与内部滚动由各视图自带样式承担。标题/副标题由 TopBar 按 tab 渲染
               （批次六百一十五：每 Tab 一句话说明，不再是统一的「平台配置」）。 */
            <div className="settings-embed">
              <PaneSuspense><AssetPane /></PaneSuspense>
            </div>
          ) : (
            <SettingsPane wide={activeTab === 'model'}>
              {activeTab === 'appearance' && <AppearancePane />}
              {activeTab === 'account' && <AccountPane />}
              {activeTab === 'assistant' && <AssistantPane />}

              {isAdmin && activeTab === 'model' && <LlmPane />}

              {isAdmin && activeTab === 'governance' && <GovernancePane gov={gov} onDirty={() => setGovDirty(true)} />}

              {isAdmin && activeTab === 'notify' && <NotifyPane gov={gov} />}

              {showGovBar && (
                <SettingsSaveBar
                  dirty={govDirty}
                  saving={govSaving}
                  onSave={saveGov}
                  onReset={resetGov}
                  note="· 治理与通知共用一份载荷"
                />
              )}
            </SettingsPane>
          )}
        </div>
      </div>
    </Form>
  );
}