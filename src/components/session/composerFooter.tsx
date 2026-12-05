// 输入卡动作行（批H3 自 Composer.tsx 拆出）：左=模式/策略圆形图标钮 + 当前档位文字
// + 会话级旋钮（思考档/模型档案），右=上下文窗口环 + 字数 + 暂停/继续/停止/接管。
// DOM/样式/文案逐字未动；档位表与 ModePicker 随迁（此前是 Composer 文件内常量与
// 局部组件）。回调由 Composer 注入。
import {
  PauseCircleOutlined, PauseOutlined, PlayCircleOutlined,
  BranchesOutlined, SafetyCertificateOutlined,
} from '@ant-design/icons';
import { Button, Popconfirm, Popover, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { ContextWindowRing } from './ContextWindowRing';
import { SessionTuners } from './SessionControls';
import { policyModePlain } from '../../utils/vocab';
import type { ConvMode } from './slashCommands';
import type { SessionView } from '../../types/api';
import type { PolicyMode } from '../../types/domain';

// 对话模式 / 执行策略的档位表（动作行选择器的数据源；文案与语义不变，只换承载形态）。
const CONV_MODE_OPTIONS: { value: ConvMode; label: string; hint: string }[] = [
  { value: 'auto', label: '智能分诊', hint: '词表+意图分类自动选流' },
  { value: 'quick', label: '快答', hint: '跳过分诊直派问答专家（秒级）' },
  { value: 'deep', label: '深诊', hint: '绑定链 > 绑定专家 > 强制故障链' },
  { value: 'general', label: '通用', hint: '锁只读通用顾问（配置/内容/评估）' },
  { value: 'explore', label: '探索', hint: '多域只读体检' },
];

const POLICY_MODE_OPTIONS: { value: PolicyMode; label: string; hint: string }[] = [
  { value: 'confirm', label: '确认', hint: '执行类方案出审批单等你批' },
  { value: 'auto', label: '自动', hint: '低风险系统代批，中高仍审批' },
  { value: 'plan', label: '计划', hint: '只出方案不执行（获批后可转执行）' },
  { value: 'full', label: '全放', hint: '仅高危需确认（L4 不豁免）' },
];

// 动作行的档位选择器（octop ChatInputActionsRow + .secondaryBtn:824-830 配方）：
// 36px 圆形图标钮 + 弹出单选列表；当前档位在动作行中段以文字给出（octop .modeHint），
// 取代此前两个占满半行的 Segmented（5+4 项文字按钮把输入卡撑成两排——最不像 octop 的一处）。
function ModePicker(props: {
  icon: ReactNode;
  label: string;
  value: string;
  options: { value: string; label: string; hint: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  const { icon, label, value, options, onChange, disabled } = props;
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger="click"
      placement="topLeft"
      content={
        <div className="composer-mode-menu">
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              className={`composer-mode-item${o.value === value ? ' active' : ''}`}
              onClick={() => {
                setOpen(false);
                onChange(o.value);
              }}
            >
              <span className="composer-mode-item-label">{o.label}</span>
              <span className="composer-mode-item-hint">{o.hint}</span>
            </button>
          ))}
        </div>
      }
    >
      <button type="button" className="composer-mode-btn" disabled={disabled} aria-label={label} title={label}>
        {icon}
      </button>
    </Popover>
  );
}

export function ComposerFooter(props: {
  convMode?: ConvMode;
  policyMode?: string;
  switching: boolean;
  policySwitching: boolean;
  session?: SessionView;
  value: string;
  paused?: boolean;
  running?: boolean;
  canPause?: boolean;
  onSwitchMode: (m: ConvMode) => void;
  onSwitchPolicy: (m: PolicyMode) => void;
  onStop?: () => void;
  onPause?: () => void;
  onResume?: () => void;
  takeoverSend: () => void;
}) {
  const {
    convMode, policyMode, switching, policySwitching, session, value,
    paused, running, canPause, onSwitchMode, onSwitchPolicy, onStop, onPause, onResume, takeoverSend,
  } = props;
  return (
    /* octop 动作行三段式（chatInputCore.partial.less:109-234）：左=圆形图标钮，
       中=当前档位文字（modeHint），右=计数/停止/接管。上方分隔线用品牌微光色。 */
    <div className="composer-actions">
      <div className="composer-actions-left">
        <ModePicker
          icon={<BranchesOutlined />}
          label="对话模式"
          value={convMode || 'auto'}
          options={CONV_MODE_OPTIONS}
          onChange={(v) => onSwitchMode(v as ConvMode)}
          disabled={switching}
        />
        <ModePicker
          icon={<SafetyCertificateOutlined />}
          label="执行策略"
          value={policyMode || 'confirm'}
          options={POLICY_MODE_OPTIONS}
          onChange={(v) => onSwitchPolicy(v as PolicyMode)}
          disabled={policySwitching}
        />
        {/* 思考档位/模型档案（批次623 从会话头下移）：与模式/策略同属「下一轮
            生效」的会话级旋钮，放同一行才不会在顶栏与输入台各占一套按钮位。 */}
        {session && <SessionTuners session={session} compact />}
        <span className="composer-mode-hint">
          {CONV_MODE_OPTIONS.find((o) => o.value === (convMode || 'auto'))?.label}
          {' · '}
          {policyModePlain(policyMode)?.label ?? policyMode}
        </span>
      </div>
      <div className="composer-actions-right">
        {/* 上下文窗口环（octop ContextWindowRing）：回答「还剩多少」；头部堆叠条
            回答「被什么吃了」⇒ 两个面各答一问，数据同源。 */}
        <ContextWindowRing />
        {/* 字数提示（批三百）：非空即显，长文临界不靠估 */}
        {value.length > 0 && (
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            {value.length} 字
          </Typography.Text>
        )}
        {paused && (
          <>
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              已暂停 · 波次边界让行
            </Typography.Text>
            <Tooltip title="继续同一轮（已完成节点的产物保留）">
              <Button size="small" type="primary" icon={<PlayCircleOutlined />} onClick={() => onResume?.()}>
                继续
              </Button>
            </Tooltip>
          </>
        )}
        {running && (
          <>
            {canPause && (
              <Tooltip title="当前节点跑完后在波次边界暂停（仅工作流）；已完成节点的产物保留，可继续">
                <Button size="small" icon={<PauseOutlined />} onClick={() => onPause?.()}>
                  暂停
                </Button>
              </Tooltip>
            )}
            <Popconfirm
              title="停止当前编排？"
              description="进行中的编排将被中断并落 cancelled 终态"
              okText="停止"
              cancelText="继续跑"
              onConfirm={() => onStop?.()}
            >
              {/* Esc 中断快捷键（批次六百三十九）的发现面：tooltip 注明守卫面——
                  输入为空时按 Esc 即停，输入非空不触发（误停守卫写进提示）。 */}
              <Tooltip title="Esc 也可中断（输入为空时）——中止在途轮并落 cancelled 终态">
                <Button size="small" danger icon={<PauseCircleOutlined />}>
                  停止
                </Button>
              </Tooltip>
            </Popconfirm>
            <Tooltip title={value.trim() ? '中断当前编排，立即以这条消息开新一轮（已完成环节的摘要会带入下一轮）' : '先输入内容，再接管并重启（用这条输入开新一轮）'}>
              <Button size="small" type="primary" ghost disabled={!value.trim()} onClick={takeoverSend}>
                接管并重启
              </Button>
            </Tooltip>
          </>
        )}
      </div>
    </div>
  );
}