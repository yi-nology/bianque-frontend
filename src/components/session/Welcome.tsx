// 欢迎台（LoopForge AI 工作台首页对齐，0.22 深度版）：
// 品牌入场 + 大标题 + 输入卡（附件/@ 资源/思考/策略/专家）+「可以这样开始」starter 卡。
//
// 与 LoopForge composer 同构：附件先传后绑、@ 资源候选（主机/集群/链/知识/技能/自动化）、
// 思考档/执行策略/执行专家三个内联选择器；starter 卡在输入卡下方、卡面=图标/标题/描述/三步流程。
// 保留本仓直发语义：点卡即按样例描述建会话；描述仍可在会话内补充。
// 偏好（0.20）作为缺省：策略、思考档在用户未显式选择时由 /me/preferences 提供。
import { App as AntApp, Button, Select, Tooltip, Upload } from 'antd';
import { Attachments, Sender } from '@ant-design/x';
import {
  BugOutlined,
  DeleteOutlined,
  PaperClipOutlined,
  QuestionCircleOutlined,
  SafetyCertificateOutlined,
  ScanOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent } from 'react';
import { createSession } from '../../api/sessions';
import { getMyPreferences } from '../../api/auth';
import { listExperts } from '../../api/experts';
import { errMsg } from '../../api/client';
import { useAuthStore } from '../../store/authStore';
import { useProjectStore, projectIdForCreate } from '../../store/projectStore';
import { ProjectSelect } from '../layout/ProjectSpace';
import { POLICY_MODE_PLAIN } from '../../utils/vocab';
import { useHostOptions } from '../../hooks/useHostOptions';
import type { ExpertView } from '../../types/api';
import { BianqueEmpty } from '../shared/BianqueEmpty';
import { useComposerUploads } from './useComposerUploads';
import { AtPanel } from './composerPanels';
import { buildAtGroups, ensureAtResources, injectAtToken, type AtRef } from './atResources';
import { resolveComposerKey } from './composerKeyboard';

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

// 输入卡内的策略选择用短标签（人话主标签），长说明留在「更多选项」/会话内 Tooltip。
const POLICY_SHORT_OPTIONS = Object.entries(POLICY_MODE_PLAIN).map(([value, v]) => ({
  value,
  label: v.label,
}));

// 思考档（LoopForge effort picker 对齐）：空=跟随个人偏好/平台缺省。
const THINKING_OPTIONS = [
  { value: '', label: '思考：跟随偏好' },
  { value: 'auto', label: '思考：自动' },
  { value: 'on', label: '思考：深思' },
  { value: 'off', label: '思考：速答' },
];

// 目标选择值 → 创建参数（纯函数，测试钉）：空=自动识别（不传 host/cluster，
// 让意图路由/反问接手）；local=本机；host:/cluster: 显式目标（跳过反问）。
export function resolveTarget(target: string): { host: string; cluster: string } {
  if (target === 'local') return { host: 'localhost', cluster: '' };
  if (target.startsWith('host:')) return { host: target.slice(5), cluster: '' };
  if (target.startsWith('cluster:')) return { host: '', cluster: target.slice(8) };
  return { host: '', cluster: '' };
}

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
  const setLoginOpen = useAuthStore((s) => s.setLoginOpen);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  // 输入卡 footer 的内联选择（LoopForge composer picker 对齐）：
  // 策略/思考缺省取个人偏好；专家缺省空=自动路由。
  const [policyMode, setPolicyMode] = useState('confirm');
  const [thinking, setThinking] = useState('');
  const [expertSlug, setExpertSlug] = useState('');
  const [target, setTarget] = useState('');
  const [experts, setExperts] = useState<ExpertView[]>([]);
  // 目标选择（LoopForge sandbox/machine picker 对齐）：空=自动识别（仍走目标反问）；
  // local=本机；host:/cluster: 前缀显式跳过目标反问。
  const { hosts, clusters } = useHostOptions(role !== 'anonymous');
  const { pendingFiles, uploading, dragOver, pickOne, removeFile, clearPendingFiles, onDragOver, onDragLeave, onDrop, onPaste } =
    useComposerUploads();
  // @ 资源候选（与活动会话 Composer 同一数据/注入单源）：惰性加载、失败静默降级。
  const atMatch = /(?:^|\s)@([^\s@]*)$/.exec(value);
  const atActive = !!atMatch;
  const atQuery = atMatch ? atMatch[1] : '';
  const [atLoaded, setAtLoaded] = useState(0);
  const [atLoading, setAtLoading] = useState(false);
  const [atIdx, setAtIdx] = useState(0);
  const [atSuppressed, setAtSuppressed] = useState(false);
  const suppressSubmit = useRef(false);
  useEffect(() => {
    if (!atActive) return;
    setAtLoading(true);
    void ensureAtResources()
      .catch(() => undefined)
      .then(() => {
        setAtLoading(false);
        setAtLoaded((n) => n + 1);
      });
  }, [atActive]);
  const atGroups = useMemo(
    () => (atActive ? buildAtGroups(atQuery) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [atActive, atQuery, atLoaded],
  );
  const atFlat = useMemo(() => atGroups.flatMap((g) => g.items), [atGroups]);
  const atOpen = atActive && atFlat.length > 0 && !atSuppressed;
  const atCur = Math.min(atIdx, Math.max(atFlat.length - 1, 0));
  useEffect(() => {
    setAtIdx(0);
  }, [atQuery]);

  useEffect(() => {
    if (role === 'anonymous') return;
    let alive = true;
    void getMyPreferences()
      .then((p) => {
        if (!alive) return;
        if (p.policy_mode) setPolicyMode(p.policy_mode);
        if (p.thinking) setThinking(p.thinking);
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

  // @ 选择：专家=设专家下拉并剥掉输入里的 @query；其余=注入 [@type:name] 纯文本标记。
  const pickAtRef = (ref: AtRef) => {
    if (ref.type === 'expert') {
      setExpertSlug(ref.name);
      setValue((cur) => cur.replace(/(?:^|\s)@([^\s@]*)$/, '').trimEnd());
      return;
    }
    setValue((cur) => injectAtToken(cur, ref));
  };

  const submit = (textArg?: string) => {
    const text = (textArg ?? value).trim();
    if (!text || busy) return;
    // 目标解析：空=自动识别；local=本机；host:/cluster: 显式目标（跳过反问）。
    const { host, cluster } = resolveTarget(target);
    setBusy(true);
    void createSession(
      text,
      host,
      '',
      expertSlug || undefined,
      policyMode,
      cluster || undefined,
      pendingFiles.map((f) => f.file_id),
      undefined,
      thinking || undefined,
      projectIdForCreate(useProjectStore.getState().activeId),
    )
      .then((r) => {
        setValue('');
        clearPendingFiles();
        onCreated(r.session_id);
      })
      .catch((e) => message.error(errMsg(e, '创建失败')))
      .finally(() => setBusy(false));
  };

  // 问候在挂载时读一次钟（欢迎台随视图频繁重挂，无需 ticker——重挂即刷新）；日期行已按 loopforge 对齐去除。
  const now = new Date();
  const hour = now.getHours();
  const expertOptions = [
    { value: '', label: '自动路由专家' },
    ...experts.map((e) => ({ value: e.slug, label: e.name || e.slug })),
  ];
  const targetOptions = [
    { value: '', label: '目标：自动识别' },
    { value: 'local', label: '目标：本机' },
    ...clusters.map((c) => ({ value: `cluster:${c}`, label: `集群 ${c}` })),
    ...hosts.map((h) => ({ value: `host:${h.host}`, label: `主机 ${h.host}` })),
  ];

  return (
    <div className="welcome">
      {/* 品牌入场（LoopForge 首页 P1 居中形态）：logo 上、定位四层下、整体水平居中；
          入场只做遮罩淡入+上移，不逐字改 DOM、不产生宽度跳动；reduced-motion 直达
          最终态。主题切换/输入/悬停不重播（动画只在挂载时跑）。 */}
      <div className="welcome-brand">
        <div className="welcome-logo welcome-enter welcome-enter--logo">
          <BianqueEmpty />
        </div>
        <div className="welcome-brand-text">
          {/* 定位四层（loopforge hero 同构）：品类标签 → 主标语 → 怎么做到的 → 能力短签。
              分时问候降级并入 sub 开头（greetingOf 词表与测试不动），首屏第一眼是定位。 */}
          <div className="welcome-eyebrow welcome-enter">扁鹊 多智能体</div>
          <h1 className="welcome-title welcome-enter welcome-enter--title">
            把运维专家的经验，变成 Agent 可执行的诊断。
          </h1>
          <p className="welcome-sub welcome-enter welcome-enter--sub">
            {greetingOf(hour)} · 描述问题，意图路由自动分诊；多智能体采集证据、合议结论，处置建议经审批闸门把关，诊断经验沉淀进知识飞轮。可自主部署。
          </p>
          <div className="welcome-caps welcome-enter" aria-label="产品能力">
            <span>自动意图路由</span>
            <span>多专家证据会诊</span>
            <span>审批闸门全程生效</span>
          </div>
        </div>
      </div>
      {/* 引导条（LF「连接一个执行器即可开始对话」黄条位）：匿名态给登录直达；
          登录后不渲染（LF 同款——就绪后引导消失）。 */}
      {role === 'anonymous' && (
        <div className="welcome-hint" role="status">
          <span>匿名浏览中——登录后可提问、管理与审批</span>
          <Button size="small" type="primary" onClick={() => setLoginOpen(true)}>
            登录
          </Button>
        </div>
      )}
      <div
        className="welcome-box"
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        onPaste={onPaste as (e: ClipboardEvent<HTMLDivElement>) => void}
      >
        <Sender
          value={value}
          onChange={(v) => {
            setValue(v);
            setAtSuppressed(false);
          }}
          onSubmit={() => {
            if (suppressSubmit.current) {
              suppressSubmit.current = false;
              return;
            }
            submit();
          }}
          onKeyDown={(e) => {
            const action = resolveComposerKey(e.key, {
              atActive,
              atOpen,
              atLoading,
              atLen: atFlat.length,
              atCur,
              slashOpen: false,
              slashLen: 0,
              slashCur: 0,
              running: false,
              value,
              histIdx: -1,
              histLen: 0,
            });
            if (!action) return;
            const stop = () => {
              e.preventDefault();
              e.stopPropagation();
            };
            const guardSubmit = () => {
              suppressSubmit.current = true;
              window.setTimeout(() => {
                suppressSubmit.current = false;
              }, 200);
            };
            switch (action.type) {
              case 'at-loading-guard':
                stop();
                guardSubmit();
                return;
              case 'at-move':
                stop();
                setAtIdx(action.index);
                return;
              case 'at-pick': {
                stop();
                guardSubmit();
                const picked = atFlat[atCur];
                if (picked) pickAtRef(picked);
                return;
              }
              case 'close-at':
                stop();
                setAtSuppressed(true);
                return;
              default:
                return;
            }
          }}
          loading={busy}
          placeholder="描述问题即可，如：web-01 负载飙到 8，接口超时；输入 @ 可引用主机/知识/技能"
          prefix={
            <Upload
              multiple
              showUploadList={false}
              beforeUpload={(file) => {
                void pickOne(file);
                return Upload.LIST_IGNORE; // 手动接管：进度走待发芯片
              }}
            >
              <Tooltip title="附日志 / 配置 / 截图（文本类内容会随本轮诊断一并分析）">
                <Button size="small" type="text" loading={uploading} icon={<PaperClipOutlined />} aria-label="上传附件" />
              </Tooltip>
            </Upload>
          }
          header={
            pendingFiles.length > 0 ? (
              <Attachments
                className="composer-attachments"
                overflow="scrollX"
                items={pendingFiles.map((f) => ({
                  uid: f.file_id,
                  name: f.filename,
                  size: f.size,
                  status: 'done' as const,
                  mask: (
                    <Button
                      size="small"
                      shape="circle"
                      icon={<DeleteOutlined />}
                      onClick={() => removeFile(f.file_id)}
                    />
                  ),
                }))}
              />
            ) : undefined
          }
          footer={
            <div className="welcome-chips">
              <ProjectSelect />
              <Select
                size="small"
                variant="borderless"
                aria-label="诊断目标"
                value={target}
                options={targetOptions}
                onChange={(v) => setTarget(String(v))}
                showSearch
                optionFilterProp="label"
                popupMatchSelectWidth={false}
                style={{ maxWidth: 170 }}
                disabled={role === 'anonymous'}
              />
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
                aria-label="思考档"
                value={thinking}
                options={THINKING_OPTIONS}
                onChange={(v) => setThinking(String(v))}
                popupMatchSelectWidth={false}
                style={{ maxWidth: 150 }}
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
        {atOpen && (
          <div className="welcome-at-menu">
            <AtPanel groups={atGroups} cursor={atCur} onPick={pickAtRef} />
          </div>
        )}
        {dragOver && <div className="composer-drop-mask">松开上传文件</div>}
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