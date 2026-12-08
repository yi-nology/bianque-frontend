// 欢迎台（LoopForge AI 工作台首页对齐，0.21）：品牌入场 + 大标题 + 输入卡 + 「可以这样开始」starter 卡。
//
// 与 LoopForge 的同构点：starter 卡在输入卡**下方**、卡面=图标/标题/描述/三步流程；
// 输入卡 footer 内联执行策略与专家选择（对应 LoopForge 的 permission/model picker）。
// 保留本仓的直发语义：点卡即按样例描述建会话（不等二次确认），描述仍可在会话内补充。
// 策略缺省优先取个人偏好（0.20 /me/preferences），偏好不可用时回落平台缺省 confirm。
import { App as AntApp, Button, Select } from 'antd';
import { Sender } from '@ant-design/x';
import {
  BugOutlined,
  QuestionCircleOutlined,
  SafetyCertificateOutlined,
  ScanOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { createSession } from '../../api/sessions';
import { getMyPreferences } from '../../api/auth';
import { listExperts } from '../../api/experts';
import { errMsg } from '../../api/client';
import { useAuthStore } from '../../store/authStore';
import { POLICY_MODE_PLAIN } from '../../utils/vocab';
import type { ExpertView } from '../../types/api';
import { BianqueEmpty } from '../shared/BianqueEmpty';

// 分时问候（批次六百三十九，ZCode ConversationDraftEmptyState 对标）：六档时段问候——
// 空态标题不再是恒定「我能帮你做什么」，打开控制台像一句招呼而不是一条机器文案。
// 边界=5/9/12/14/18/23（ZCode 同款分档）；导出供测试钉词表（纯函数，挂钟只读一次）。
export function greetingOf(hour: number): string {
  if (hour >= 5 && hour < 9) return '早上好';
  if (hour >= 9 && hour < 12) return '上午好';
  if (hour >= 12 && hour < 14) return '中午好';
  if (hour >= 14 && hour < 18) return '下午好';
  if (hour >= 18 && hour < 23) return '晚上好';
  return '夜深了';
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

// 输入卡内的策略选择用短标签（人话主标签），长说明留在「更多选项」/会话内 Tooltip。
const POLICY_SHORT_OPTIONS = Object.entries(POLICY_MODE_PLAIN).map(([value, v]) => ({
  value,
  label: v.label,
}));

// starter 卡（LoopForge homeStarters 形态：icon/tone/title/description/steps）：
// 描述与 e2e/评测用例同源的表达习惯——点卡等同于一次真实提问；steps 只做流程提示。
const START_CARDS = [
  {
    key: 'incident',
    tone: 'blue',
    icon: <BugOutlined />,
    title: '排查线上故障',
    description: 'web-01 负载飙到 8，接口大量超时，帮忙排查',
    steps: ['描述现象', '识别目标', '开始诊断'],
  },
  {
    key: 'patrol',
    tone: 'green',
    icon: <ScanOutlined />,
    title: '变更前巡检',
    description: '变更前巡检，检查系统健康状态并输出风险清单',
    steps: ['全面巡检', '风险清单', '处置建议'],
  },
  {
    key: 'security',
    tone: 'amber',
    icon: <SafetyCertificateOutlined />,
    title: '安全基线审计',
    description: '帮我审计一下这台机器的安全配置',
    steps: ['基线核查', '差距清单', '加固建议'],
  },
  {
    key: 'qa',
    tone: 'violet',
    icon: <QuestionCircleOutlined />,
    title: '运维问答',
    description: 'K8s Pod 频繁重启一般是什么原因？',
    steps: ['问题澄清', '知识检索', '结论建议'],
  },
];

export function Welcome(props: {
  onCreated: (sessionId: string) => void;
  onAdvanced: () => void;
}) {
  const { onCreated, onAdvanced } = props;
  const { message } = AntApp.useApp();
  const role = useAuthStore((s) => s.role);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  // 输入卡 footer 的内联选择（LoopForge composer picker 对齐）：
  // 策略缺省取个人偏好；专家缺省空=自动路由。
  const [policyMode, setPolicyMode] = useState('confirm');
  const [expertSlug, setExpertSlug] = useState('');
  const [experts, setExperts] = useState<ExpertView[]>([]);

  useEffect(() => {
    if (role === 'anonymous') return;
    let alive = true;
    void getMyPreferences()
      .then((p) => {
        if (alive && p.policy_mode) setPolicyMode(p.policy_mode);
      })
      .catch(() => {});
    void listExperts()
      .then((r) => {
        if (alive) setExperts((r.experts ?? []).filter((e) => e.enabled));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [role]);

  const submit = (textArg?: string) => {
    const text = (textArg ?? value).trim();
    if (!text || busy) return;
    setBusy(true);
    void createSession(text, '', '', expertSlug || undefined, policyMode)
      .then((r) => {
        setValue('');
        onCreated(r.session_id);
      })
      .catch((e) => message.error(errMsg(e, '创建失败')))
      .finally(() => setBusy(false));
  };

  // 问候与日期在挂载时读一次钟（欢迎台随视图频繁重挂，无需 ticker——重挂即刷新）。
  const now = new Date();
  const hour = now.getHours();
  const dateLabel = `${now.getMonth() + 1}月${now.getDate()}日 星期${WEEKDAYS[now.getDay()]}`;
  const expertOptions = [
    { value: '', label: '自动路由专家' },
    ...experts.map((e) => ({ value: e.slug, label: e.name || e.slug })),
  ];

  return (
    <div className="welcome">
      {/* 品牌入场（LoopForge 首页）：左 Logo、右标题/副标题；文字宽度首帧预留，
          入场只做遮罩淡入+上移，不逐字改 DOM、不产生宽度跳动；reduced-motion 直达
          最终态。主题切换/输入/悬停不重播（动画只在挂载时跑）。 */}
      <div className="welcome-brand">
        <div className="welcome-logo welcome-enter welcome-enter--logo">
          <BianqueEmpty />
        </div>
        <div className="welcome-brand-text">
          <div className="welcome-eyebrow welcome-enter">AI 工作台</div>
          <h1 className="welcome-title welcome-enter welcome-enter--title">
            {greetingOf(hour)}。今天排查什么？
          </h1>
          <p className="welcome-sub welcome-enter welcome-enter--sub">
            今天是 {dateLabel} · 描述问题即可，目标与业务类型由平台识别
          </p>
        </div>
      </div>
      <div className="welcome-box">
        <Sender
          value={value}
          onChange={setValue}
          onSubmit={() => submit()}
          loading={busy}
          placeholder="描述问题即可，如：web-01 负载飙到 8，接口超时"
          footer={
            <div className="welcome-chips">
              <Select
                size="small"
                variant="borderless"
                aria-label="执行策略"
                value={policyMode}
                options={POLICY_SHORT_OPTIONS}
                onChange={(v) => setPolicyMode(String(v))}
                popupMatchSelectWidth={false}
                style={{ maxWidth: 180 }}
              />
              <Select
                size="small"
                variant="borderless"
                aria-label="执行专家"
                value={expertSlug}
                options={expertOptions}
                onChange={(v) => setExpertSlug(String(v))}
                showSearch
                optionFilterProp="label"
                popupMatchSelectWidth={false}
                style={{ maxWidth: 180 }}
                disabled={role === 'anonymous'}
              />
              <span style={{ flex: 1 }} />
              <Button type="link" size="small" onClick={onAdvanced}>
                更多选项
              </Button>
            </div>
          }
        />
      </div>
      {/* 「可以这样开始」starter 卡（LoopForge 首页卡语言）：放在输入卡下方，
          点卡即按样例直发；步骤条只做流程提示，不参与交互。 */}
      <section className="home-starters" aria-label="可以这样开始">
        <div className="home-starter-grid">
          {START_CARDS.map((card) => (
            <button
              key={card.key}
              type="button"
              className={`home-starter home-starter-${card.tone}`}
              onClick={() => submit(card.description)}
              disabled={busy}
            >
              <span className="home-starter-top">
                <span className="home-starter-icon">{card.icon}</span>
                <ThunderboltOutlined className="home-starter-arrow" />
              </span>
              <strong>{card.title}</strong>
              <span className="home-starter-description">{card.description}</span>
              <span className="home-starter-flow" aria-hidden="true">
                {card.steps.map((step) => (
                  <span key={step}>
                    <i />
                    {step}
                  </span>
                ))}
              </span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}