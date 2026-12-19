// 设置页·个人段「AI 助手」Tab（LoopForge「AI 助手设置」对齐）：
// 消息发送（生成中排队/立即发送）、自定义规则（预填为会话设定，≤4000 字）、
// 新会话缺省档（思考档/执行策略档）。缺省档只影响新会话；steer_on_send 影响
// 会话内发送行为（立即发送=引导/接管语义，打断当前回复保留已输出内容）。
import { App as AntApp, Button, Input, Select, Space, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { getMyPreferences, updateMyPreferences } from '../../../api/auth';
import { errMsg } from '../../../api/client';
import type { UserPrefView } from '../../../types/api';
import { useAuthStore } from '../../../store/authStore';
import { useAssistantPrefStore } from '../../../store/assistantPrefStore';
import { POLICY_MODE_OPTIONS } from '../../../utils/vocab';
import { SettingCard } from '../ui';

const STEER_OPTIONS = [
  { value: 'queue', label: '排队（本轮结束后自动发送，缺省）' },
  { value: 'steer', label: '立即发送（引导：打断当前回复，立即处理这条消息）' },
];

const THINKING_OPTIONS = [
  { value: '', label: '跟随平台缺省（自动）' },
  { value: 'auto', label: '自动：按角色路由选档' },
  { value: 'on', label: '深思：优先深度档' },
  { value: 'off', label: '速答：优先快档' },
];

const POLICY_OPTIONS = [
  { value: '', label: '跟随平台缺省（执行前需我确认）' },
  ...POLICY_MODE_OPTIONS,
];

export function AssistantPane() {
  const { message } = AntApp.useApp();
  const role = useAuthStore((s) => s.role);
  const [pref, setPref] = useState<UserPrefView>({ custom_rules: '', thinking: '', policy_mode: '', steer_on_send: false });
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (role === 'anonymous') return;
    let alive = true;
    void getMyPreferences()
      .then((p) => {
        if (!alive) return;
        setPref(p);
        useAssistantPrefStore.getState().setPref(p);
        setLoaded(true);
      })
      .catch((e) => alive && message?.error?.(errMsg(e, '读取助手偏好失败')));
    return () => {
      alive = false;
    };
  }, [role]); // eslint-disable-line react-hooks/exhaustive-deps

  if (role === 'anonymous') {
    return (
      <SettingCard title="助手偏好" desc="登录后可设置新会话的缺省规则与档位。">
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          匿名身份不支持保存个人偏好；登录后再来设置。
        </Typography.Text>
      </SettingCard>
    );
  }

  const patch = (p: Partial<UserPrefView>) => {
    setPref((cur) => ({ ...cur, ...p }));
    setDirty(true);
  };

  const save = () => {
    setSaving(true);
    void updateMyPreferences({
      custom_rules: pref.custom_rules,
      thinking: pref.thinking,
      policy_mode: pref.policy_mode,
      steer_on_send: pref.steer_on_send,
    })
      .then((r) => {
        setPref(r.pref);
        useAssistantPrefStore.getState().setPref(r.pref);
        setDirty(false);
        message?.success?.('已保存；消息发送方式即时生效，缺省档仅影响之后新建的会话');
      })
      .catch((e) => message?.error?.(errMsg(e, '保存助手偏好失败')))
      .finally(() => setSaving(false));
  };

  return (
    <>
      <SettingCard
        title="消息发送"
        desc="生成中发送消息的方式：立即发送（引导）会打断当前回复、保留已输出内容并继续处理新消息；手动「接管并重启」随时可用。"
      >
        <Select
          aria-label="生成中发送消息"
          style={{ width: '100%' }}
          value={pref.steer_on_send ? 'steer' : 'queue'}
          options={STEER_OPTIONS}
          onChange={(v) => patch({ steer_on_send: v === 'steer' })}
          disabled={!loaded}
        />
      </SettingCard>

      <SettingCard
        title="自定义规则"
        desc="新会话创建时若未填写会话设定，则预填这段规则（会话内仍可修改）。规则只影响助手的表达与习惯，不会越过平台纪律与审批。"
      >
        <Input.TextArea
          value={pref.custom_rules}
          onChange={(e) => patch({ custom_rules: e.target.value })}
          placeholder="例如：回答用中文；先给结论再给依据；改配置前先说明影响面。"
          maxLength={4000}
          showCount
          autoSize={{ minRows: 3, maxRows: 8 }}
          disabled={!loaded}
        />
      </SettingCard>

      <SettingCard
        title="新会话缺省档"
        desc="只作为新建会话的起点；会话内仍可切换。执行策略档在审批分离开启时 auto/full 会被服务端钳回。"
      >
        <Space orientation="vertical" size={12} style={{ width: '100%' }}>
          <div>
            <Typography.Text style={{ fontSize: 13 }}>思考档</Typography.Text>
            <Select
              style={{ width: '100%', marginTop: 4 }}
              value={pref.thinking}
              options={THINKING_OPTIONS}
              onChange={(v) => patch({ thinking: v })}
              disabled={!loaded}
            />
          </div>
          <div>
            <Typography.Text style={{ fontSize: 13 }}>执行策略档</Typography.Text>
            <Select
              style={{ width: '100%', marginTop: 4 }}
              value={pref.policy_mode}
              options={POLICY_OPTIONS}
              onChange={(v) => patch({ policy_mode: v })}
              disabled={!loaded}
            />
          </div>
        </Space>
      </SettingCard>

      <div className="settings-pane-inline-actions">
        <Button type="primary" onClick={save} loading={saving} disabled={!loaded || !dirty}>
          保存偏好
        </Button>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          自定义规则与缺省档只对之后新建的会话生效；消息发送方式即时生效。
        </Typography.Text>
      </div>
    </>
  );
}