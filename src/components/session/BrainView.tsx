// 「诊断大脑」会话级观测台（批次一百三十五一期；一百五十二二期细化，参考用户 evolve
// 观测台）：矢状面 SVG 脑图 9 脑区，纯前端从会话事件窗派生活跃度（填充色=解剖分组
// 身份、半径+光晕=活跃度量级）；二期新增=状态外环（红=异常/琥珀=待决，失败会话
// 一眼可辨）+调度通路族谱（宽度=流量）+脑区全量事件卡（点击跳回时间线）+聚合指标
// 条+scrubber 当前事件读出条+回放速度档与键盘逐帧+同类会话基线对比（本地样本）。
// 二百二十=盲区显形（未分区事件徽标+伪区详情卡，regionOf 漏网类型不再静默消失）
// +排障直达（详情卡「只看异常」+异常条目红字）+大列表文本过滤+空格播放暂停。
// 二百二十二=病灶链（失败链红线+话术+跳第一处异常）+截断显形+量纲层（token 代谢
// 面板/审批等待量化/工具时延 top-N/环节章回）。
// 二百二十四=AI 解读（服务端链节+LLM 润色）+token 量纲切换（环节触面分摊）+缩放平移。
// 二百三十一=故障时间线瀑布图（scrubber 上方墙钟轴：环节行/审批琥珀 span/链节红旗标
// +事件密度带，点击任意位置回放轴定位；判据与红线单源，模型在 runtime/projections/waterfall.ts）
// +连线治理（通路直线→贝塞尔+端点缩到圆缘+未点亮骨架默认隐藏；病灶链 polyline→平滑
// 曲线段+方向箭头+hop 序号）+代谢行/慢工具列表升级比例条。
// 易用性轮=过程读出人话化（playbackNarration 当前处境句进读出条：「第3环 · ask-ops ·
// 正在思考 · 工具×2 · 思考×4」，随回放帧实时变）+思考可展开（详情卡 reasoning/text
// 条目 ▸ 展开 payload.text 全文——eventCardText 只有 80 字摘要）+病灶链 chip 逐跳可点。
// 缩放平移（二百二十四用户拍板翻案原「禁缩放」纪律）：ctrl/cmd+滚轮缩放+背景拖拽
// 平移+双击复位——裸滚仍归页面滚动（原禁令的真实关切保持不放行）。
// 数据源=useSessionStore 事件窗（回放自水合，打开历史会话同样可看）。
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Empty, Input, message, Segmented, Slider, Switch, Tooltip } from 'antd';
import { AimOutlined, CaretRightFilled, CopyOutlined, DownloadOutlined, ExportOutlined, PauseOutlined, ReloadOutlined, RollbackOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { useSessionStore } from '../../store/sessionStore';
import { useAssetNav } from '../../store/assetNavStore';
import { useHotkeys } from '../../hooks/useHotkeys';
import { compareSessions, getBaselines, getNarrative, saveBaseline } from '../../api/brain';
import { copyText } from '../../utils/clipboard';
// task-4c2a：region 活动/状态面 + 工具/事件卡面 13 个被搬函数改读投影层；
// task-4c2b 收官：brain 全量（31 函数 + 9 常量 + 类型）已驻投影层，统一从 projections 取。
import {
  approvalWaits,
  BASELINE_MIN,
  baselineDelta,
  type BaselineSample,
  distributionFromHistogram,
  eventCardText,
  eventIsAnomaly,
  expandableText,
  failureChain,
  firstAnomalyIndex,
  GROUP_COLORS,
  loadBaselines,
  meanOfSamples,
  mergeBaselineSamples,
  metabolismByAgent,
  pathwayStates,
  playbackNarration,
  regionActivities,
  regionDistribution,
  regionEvents,
  regionOf,
  regionStates,
  regionStats,
  REGION_DEFS,
  recordSample,
  regionTokenBurn,
  STATUS_COLORS,
  stepSegments,
  toolLatencyTop,
  topRegionShare,
  TYPE_NOUN,
  unmappedEvents,
} from '../../runtime/projections/brain';
import { buildWaterfall, cutoffForTimeMs, fmtDur } from '../../runtime/projections/waterfall';
import { formatTokens } from '../../utils/usage';
import type { WireEvent } from '../../types/domain';

// 渲染层拆分件（M2b，行为逐字；常量/连线/瀑布/指标条各归其位，主组件只管状态与编排）
import {
  BRAIN_CEREBELLUM,
  BRAIN_CEREB_GROOVES,
  BRAIN_GROOVES,
  BRAIN_MAIN,
  BRAIN_STEM,
  GROUP_PAGE,
  PLAY_SPEEDS,
  statusColor,
} from './brain/anatomy';
import { BrainMap } from './brain/BrainMap';
import { BrainRegionPanel } from './brain/BrainRegionPanel';
import { StatsLine } from './brain/StatsLine';
import { TimelineWaterfall } from './brain/TimelineWaterfall';


export function BrainView({ onJump }: { onJump?: (ev: WireEvent) => void }) {
  const events = useSessionStore((s) => s.events);
  const session = useSessionStore((s) => s.session);
  const steps = useSessionStore((s) => s.steps);
  const sessions = useSessionStore((s) => s.sessions);
  const dropped = useSessionStore((s) => s.eventsDropped);
  const total = events.length;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [cutoff, setCutoff] = useState(total);
  const [playing, setPlaying] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [baselineOn, setBaselineOn] = useState(false);
  const [baseline, setBaseline] = useState<{ samples: number; mean: number[] | null }>(() => ({
    samples: 0,
    mean: null,
  }));
  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({});
  const [groupFull, setGroupFull] = useState<Record<string, boolean>>({});
  const [filterQ, setFilterQ] = useState('');
  const [anomalyOnly, setAnomalyOnly] = useState(false);
  // 思考展开（易用性轮）：reasoning/text 条目点 ▸ 展开 payload.text 全文（服务端
  // CapReasoning 16k 内完整），行点击仍=跳时间线（展开钮 stopPropagation 分流）
  const [expandedRows, setExpandedRows] = useState<Record<number, boolean>>({});
  const [showUnmapped, setShowUnmapped] = useState(false);
  // 量纲切换（二百二十四）：事件数（记账事实）| token（环节触面归属模型，图例明示口径）
  const [metric, setMetric] = useState<'events' | 'tokens'>('events');
  // 脑图缩放平移（二百二十四翻案原「禁缩放」纪律）：ctrl/cmd+滚轮缩放、背景拖拽平移、
  // 双击复位——滚轮裸滚仍让页面滚（原禁令的真实关切），不放行
  const [view, setView] = useState({ x: 0, y: 0, w: 720, h: 400 });
  const viewIdentity = view.x === 0 && view.y === 0 && view.w === 720 && view.h === 400;
  const panRef = useRef<{ px: number; py: number; vx: number; vy: number } | null>(null);
  // AI 解读（二百二十四）：链在才显按钮；组件态缓存（换会话由 destroyOnClose 重建）
  const [narrText, setNarrText] = useState('');
  const [narrLoading, setNarrLoading] = useState(false);
  const [narrErr, setNarrErr] = useState('');
  const [narrCached, setNarrCached] = useState(false); // 服务端终态缓存命中（观测徽标）
  // 同类失败对比（二百二十三）：按钮点开才取数（listSessions 缓存 + compare 端点）
  const [compareOpen, setCompareOpen] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [compareRows, setCompareRows] = useState<{ sid: string; title: string; label: string; share: number; sameFocus: boolean; bucket: string }[]>([]);

  // 事件流增长时跟随到最新（回放中不抢位）；换会话由 store 替换事件数组，cutoff 重钳。
  useEffect(() => {
    if (!playing) setCutoff(total);
  }, [total, playing]);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setCutoff((c) => {
        if (c >= total) {
          setPlaying(false);
          return c;
        }
        return c + 1;
      });
    }, PLAY_SPEEDS[speedIdx].ms);
    return () => clearInterval(t);
  }, [playing, total, speedIdx]);

  // ←/→ 键盘逐帧 + 空格播放/暂停（二百二十）。焦点在滑杆/输入框/按钮内时不劫持——
  // slider 自身吃方向键；按钮聚焦时空格会触发 click，不拦会双重切换。
  // 快捷键走 useHotkeys 注册中心（批二百九十九追一收编，WIP 清场后）：注册是 mount
  // 一次性闭包，total 走 ref 镜像（ChainDagEditor hotkeyStateRef 范式）；输入类让位
  // 由 skipInputs 单源，滑杆/按钮两类特有排除在 handler 内守住（不 preventDefault
  // 原生行为照旧）。带修饰键的组合不触发（注册中心单源语义，此前散点会误吃 Ctrl+空格）。
  const playbackTotalRef = useRef(total);
  playbackTotalRef.current = total;
  useHotkeys({
    id: 'BrainView',
    keys: ['ArrowLeft', 'ArrowRight', ' '],
    desc: '回放逐帧（←/→）与播放暂停（空格）',
    handler: (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('.ant-slider') || t.closest('button'))) return;
      e.preventDefault();
      if (e.key === ' ') {
        setPlaying((p) => !p);
        return;
      }
      setPlaying(false);
      const total = playbackTotalRef.current;
      setCutoff((c) => Math.max(1, Math.min(total, c + (e.key === 'ArrowRight' ? 1 : -1))));
    },
  });

  // 基线样本：终态会话整体分布按意图 target 分桶 upsert（本地 localStorage + 云桶
  // 双写，二百二十三；同会话重开抽屉不重复累积）。云桶失败静默——本地桶仍可用，
  // 服务端是增强不是依赖。
  const baselineLabel = useMemo(() => {
    const route = events.find((e) => e.type === 'intent_routed');
    const t = route?.payload?.target;
    return typeof t === 'string' && t ? t : 'general';
  }, [events]);
  const sid = session?.session_id ?? 'unknown';
  const terminal = !!session && ['succeeded', 'failed', 'cancelled'].includes(session.status);
  useEffect(() => {
    if (!terminal || total === 0) return;
    const dist = regionDistribution(events);
    setBaseline(recordSample(baselineLabel, sid, dist));
    void saveBaseline({ target: baselineLabel, session_id: sid, dist }).catch(() => {});
  }, [terminal, total, baselineLabel, sid, events]);
  // 已有样本直接带出（本地桶 ∪ 服务端桶按 session_id 合并——换浏览器不再归零）；
  // 未登录（分享页）getBaselines 空返回=本地桶行为不变。
  useEffect(() => {
    let alive = true;
    const local = (loadBaselines()[baselineLabel] ?? []) as BaselineSample[];
    getBaselines(baselineLabel)
      .then((server) => {
        if (!alive) return;
        const merged = mergeBaselineSamples(local, server);
        setBaseline({ samples: merged.length, mean: meanOfSamples(merged) });
      })
      .catch(() => {
        if (alive) setBaseline({ samples: local.length, mean: meanOfSamples(local) });
      });
    return () => {
      alive = false;
    };
  }, [baselineLabel]);

  const activities = useMemo(() => regionActivities(events, cutoff), [events, cutoff]);
  const pathways = useMemo(() => pathwayStates(events, cutoff), [events, cutoff]);
  const states = useMemo(() => regionStates(events, cutoff), [events, cutoff]);
  const selectedAct = activities.find((a) => a.region.key === selected) ?? null;

  // 详情卡数据源（批次二百二十）：选中脑区=该区窗内全量；未分区面板=regionOf 盲区
  // 事件（两者互斥——点徽标关选区、点选区关徽标）。过滤（文本+只看异常）作用于
  // 条目列表与统计行，窗内总数保留在头行对照（过滤掉多少一目了然）。
  const unmapped = useMemo(() => unmappedEvents(events, cutoff), [events, cutoff]);
  const panelList = useMemo(() => {
    if (showUnmapped) return unmapped;
    return selected ? regionEvents(events, cutoff, selected) : [];
  }, [showUnmapped, unmapped, selected, events, cutoff]);
  const q = filterQ.trim().toLowerCase();
  const filtering = anomalyOnly || q.length > 0;
  const panelFiltered = useMemo(
    () =>
      panelList.filter((ev) => {
        if (anomalyOnly && !eventIsAnomaly(ev)) return false;
        if (q && !eventCardText(ev).toLowerCase().includes(q)) return false;
        return true;
      }),
    [panelList, anomalyOnly, q],
  );
  const panelStats = useMemo(() => regionStats(panelFiltered), [panelFiltered]);
  const panelGroups = useMemo(() => {
    const byType = new Map<string, WireEvent[]>();
    for (const ev of panelFiltered) {
      const arr = byType.get(ev.type) ?? [];
      arr.push(ev);
      byType.set(ev.type, arr);
    }
    return panelStats.byType.map((t) => ({ type: t.type, items: byType.get(t.type) ?? [] }));
  }, [panelFiltered, panelStats]);
  // 盲区清零（换会话/截断点回拖）自动收起未分区面板，不留空壳
  useEffect(() => {
    if (showUnmapped && unmapped.length === 0) setShowUnmapped(false);
  }, [showUnmapped, unmapped.length]);

  // ── 二百二十二量纲面：病灶链/首异常/代谢/审批等待/工具时延/环节章回（全部窗内
  // 确定性派生，纯函数在 utils/brain.ts，组件只渲染）──────────────────────────
  const chain = useMemo(() => failureChain(events, cutoff), [events, cutoff]);
  // 基线偏差分母=窗内映射事件总数（对齐修复）：基线均值只含分区事件，分母若用
  // events.length 会被未分区事件稀释、且不随 cutoff——回放中途徽标系统性偏移。
  const mappedTotal = useMemo(() => activities.reduce((s, a) => s + a.count, 0), [activities]);
  // 「第一处异常」与病灶链同口径（对齐修复）：有链=跳链首（与脑图红线起点一致——warn 起头
  // 的链也出按钮、多轮会话不跳上一轮旧现场）；无链回落全窗首个条目异常（回放中/尚未失败）。
  const anomalyIdx = useMemo(
    () => (chain ? chain.firstIndex : firstAnomalyIndex(events, cutoff)),
    [chain, events, cutoff],
  );
  const metabAll = useMemo(() => metabolismByAgent(events, cutoff), [events, cutoff]);
  const metab = metabAll.slice(0, 3);
  const metabTotal = metabAll.reduce((s, r) => s + r.prompt + r.completion, 0);
  const waits = useMemo(() => approvalWaits(events, cutoff, Date.now()), [events, cutoff]);
  const latTop = useMemo(() => toolLatencyTop(events, cutoff, 5), [events, cutoff]);
  // stepMetas 步骤元数据单源（segments/waterfall/过程读出三处共用，不再各 map 一遍）
  const stepMetas = useMemo(
    () => steps.map((s) => ({ id: s.id, agent_slug: s.agent_slug, status: s.status })),
    [steps],
  );
  const segments = useMemo(() => stepSegments(events, cutoff, stepMetas), [events, cutoff, stepMetas]);
  // 过程读出（易用性轮）：当前帧处境一句话，随回放/拖动实时变
  const narration = useMemo(() => playbackNarration(events, cutoff, stepMetas), [events, cutoff, stepMetas]);
  const chainActive = !!chain && chain.regions.length >= 2; // 单点不成链（只有失败收尾时只出话术不出红线）
  const burn = useMemo(() => regionTokenBurn(events, cutoff), [events, cutoff]);
  const maxBurn = Math.max(1, ...burn);
  // 脑区半径单源（二百三十一）：连线/病灶链/圆盘三处同公式（r=12+18*mag，量纲切换同步）
  // ——连线端点要贴到圆缘，各处各自算会漂。
  const radii = useMemo(() => {
    const map = new Map<string, number>();
    activities.forEach((a, i) => {
      const mag = metric === 'tokens' ? Math.sqrt((burn[i] ?? 0) / maxBurn) : a.magnitude;
      map.set(a.region.key, 12 + 18 * mag);
    });
    return map;
  }, [activities, metric, burn, maxBurn]);
  // 故障时间线模型（二百三十一）：cutoff 联动（截断点右移=窗尾推进=图跟着长）
  const wf = useMemo(() => buildWaterfall(events, cutoff, stepMetas), [events, cutoff, stepMetas]);
  // AI 解读取数（有链=病灶归因；无链终态=过程解读，服务端分流；服务端空串给提示）
  const loadNarrative = () => {
    if (narrLoading) return;
    setNarrLoading(true);
    setNarrErr('');
    setNarrCached(false);
    getNarrative(sid)
      .then((r) => {
        if (!r || !r.narrative) setNarrErr('服务端未产出叙述（会话过短或未装配 LLM）');
        else {
          setNarrText(r.narrative);
          setNarrCached(!!r.cached);
        }
      })
      .catch(() => setNarrErr('AI 解读失败——稍后重试'))
      .finally(() => setNarrLoading(false));
  };
  // 缩放：ctrl/cmd+滚轮以光标为锚（非被动监听才能 preventDefault 拦浏览器缩放手势）
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return; // 裸滚让页面滚——原禁令的真实关切保持
      e.preventDefault();
      setView((v) => {
        const rect = svg.getBoundingClientRect();
        const px = v.x + ((e.clientX - rect.left) / rect.width) * v.w;
        const py = v.y + ((e.clientY - rect.top) / rect.height) * v.h;
        const factor = e.deltaY < 0 ? 0.88 : 1.14;
        const w = Math.min(1440, Math.max(180, v.w * factor));
        const scale = w / v.w;
        return { x: px - (px - v.x) * scale, y: py - (py - v.y) * scale, w, h: v.h * scale };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);
  // 平移：背景按下拖动（落在脑区 g[data-region] 上不劫持点击）
  const onPanStart = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest('[data-region]')) return;
    panRef.current = { px: e.clientX, py: e.clientY, vx: view.x, vy: view.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPanMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const p = panRef.current;
    if (!p) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setView((v) => ({
      ...v,
      x: p.vx - (e.clientX - p.px) * (v.w / rect.width),
      y: p.vy - (e.clientY - p.py) * (v.h / rect.height),
    }));
  };
  const onPanEnd = () => {
    panRef.current = null;
  };

  // 同类失败对比（二百二十三 P2 参照系）：近 5 个失败会话（除本会话）的事件直方图
  // → 脑区分布 → top 病灶区；「同病灶」=与本会话病灶首区相同（流行病学的一步：
  // 「这是第 3 次小脑超时」不再靠人脑翻会话）。
  const focusKey = chain?.regions[0] ?? topRegionShare(regionDistribution(events))?.key ?? null;
  const runCompare = () => {
    if (comparing) return;
    setCompareOpen(true);
    setComparing(true);
    // 同类分桶（二百二十七）：wire 无 intent target，用 cluster/host 做代理桶——
    // 同集群 > 同主机 > 跨目标；「同类失败」不再把 K8s 诊断和 GitLab CI 失败混排
    const bucketOf = (s: { cluster: string; host: string }): number =>
      session?.cluster && s.cluster === session.cluster ? 0 : session?.host && s.host === session.host ? 1 : 2;
    const BUCKET_LABEL = ['同集群', '同主机', '跨目标'];
    const failed = sessions
      .filter((s) => s.status === 'failed' && s.session_id !== sid)
      .sort((a, b) => bucketOf(a) - bucketOf(b))
      .slice(0, 5);
    const ids = [sid, ...failed.map((s) => s.session_id)];
    compareSessions(ids)
      .then((r) => {
        const byId = new Map(r.sessions.map((h) => [h.session_id, h.counts ?? {}]));
        setCompareRows(
          failed.map((s) => {
            const top = topRegionShare(distributionFromHistogram(byId.get(s.session_id) ?? {}));
            return {
              sid: s.session_id,
              title: s.title || s.case_id,
              label: top?.label ?? '—',
              share: top?.share ?? 0,
              sameFocus: !!focusKey && !!top && top.key === focusKey,
              bucket: BUCKET_LABEL[bucketOf(s)],
            };
          }),
        );
      })
      .catch(() => setCompareRows([]))
      .finally(() => setComparing(false));
  };

  // SVG 快照导出（二百二十三知识闭环；二百二十七修独立文件丢样式）：脑图元素用
  // var(--border) 等 CSS 变量描色，脱离应用样式表 var() 不解析=快照黑块。导出前在
  // 克隆上把 var() 属性解析为计算后的实际色值（克隆不渲染，取色须读原件）。
  const exportSnapshot = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    const src = svg.querySelectorAll('*');
    const dst = clone.querySelectorAll('*');
    src.forEach((el, i) => {
      const cs = getComputedStyle(el);
      for (const attr of ['stroke', 'fill'] as const) {
        const v = el.getAttribute(attr);
        if (v && v.includes('var(')) {
          const resolved = attr === 'stroke' ? cs.stroke : cs.fill;
          if (resolved && resolved !== 'none') dst[i].setAttribute(attr, resolved);
        }
      }
    });
    clone.setAttribute('style', `background:${getComputedStyle(svg).backgroundColor}`);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `brain-${sid}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // 回放读出条：当前事件（cutoff 处刚发生的一条）
  const current = cutoff > 0 ? events[cutoff - 1] : undefined;
  const currentRegion = current ? regionOf(current.type) : null;

  if (total === 0) {
    return <Empty description="暂无事件——会话跑起来脑区才会亮" style={{ padding: 48 }} />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, height: '100%' }}>
      {/* 图例：颜色=解剖分组（身份）——填充色唯一色彩语义；状态只上外环 */}
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', flex: 'none' }}>
        {Object.entries(GROUP_COLORS).map(([g, c]) => (
          <span key={g} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--text-secondary)' }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: c, display: 'inline-block' }} />
            {g}
          </span>
        ))}
        <Tooltip title="外环状态：红=窗内出现错误级事件/环节失败；琥珀=审批提请未决。呼吸=窗尾仍在活动。">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--text-secondary)', cursor: 'help' }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', border: `2px solid ${STATUS_COLORS.error}`, display: 'inline-block' }} />
            异常
            <span style={{ width: 9, height: 9, borderRadius: '50%', border: `2px solid ${STATUS_COLORS.waiting}`, display: 'inline-block', marginLeft: 4 }} />
            待决
          </span>
        </Tooltip>
        {unmapped.length > 0 && (
          <Tooltip title="盲区自检：窗内存在未映射到任何脑区的事件类型。点开逐条查看——新增事件类型在此显形，不再静默消失">
            <span
              onClick={() => {
                setShowUnmapped((v) => !v);
                setSelected(null);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontSize: 12,
                cursor: 'pointer',
                color: showUnmapped ? 'var(--fn-color-brand)' : 'var(--text-secondary)',
                borderBottom: showUnmapped ? '1px solid var(--fn-color-brand)' : '1px dashed var(--border)',
                paddingBottom: 1,
              }}
            >
              未分区 {unmapped.length} 条
            </span>
          </Tooltip>
        )}
        {dropped > 0 && (
          <Tooltip title={`事件窗容量上限（1000 条）：本会话累计 ${dropped} 条早期事件已被裁出窗外——脑图与回放只覆盖窗内。观测台诚实显形，不假装看过全部历史`}>
            <span style={{ fontSize: 12, color: STATUS_COLORS.waiting, cursor: 'help' }}>
              窗截断 · 更早 {dropped} 条不在脑内
            </span>
          </Tooltip>
        )}
        <span style={{ flex: 1 }} />
        <Tooltip title="同类失败对比：近 5 个失败会话的脑区分布 top 病灶与本会话对照（部署内直方图取数，越权会话不显形）">
          <Button size="small" onClick={runCompare} loading={comparing}>
            同类失败
          </Button>
        </Tooltip>
        <Tooltip title="导出当前脑图 SVG 快照（含病灶链红线）——复盘贴报告/归档用">
          <Button size="small" icon={<DownloadOutlined />} onClick={exportSnapshot} />
        </Tooltip>
        {!viewIdentity && (
          <Tooltip title="复位缩放平移（ctrl+滚轮缩放 · 背景拖拽平移 · 双击复位）">
            <Button size="small" icon={<RollbackOutlined />} onClick={() => setView({ x: 0, y: 0, w: 720, h: 400 })} />
          </Tooltip>
        )}
        {anomalyIdx >= 0 && (
          <Tooltip title="跳到病灶链首（有链时=红线起点，与 AI 叙述同口径；无链时=窗内第一处条目异常）——回放轴定位到根因现场">
            <Button
              size="small"
              danger
              ghost={anomalyIdx + 1 !== cutoff}
              type={anomalyIdx + 1 !== cutoff ? 'default' : 'primary'}
              icon={<AimOutlined />}
              onClick={() => {
                setPlaying(false);
                setCutoff(anomalyIdx + 1);
              }}
            >
              第一处异常
            </Button>
          </Tooltip>
        )}
        <Tooltip title="脑区量纲：事件数=记账事实；token=归属模型（某次 LLM 调用烧的 token 按其环节触面的**事件数加权**分摊到解剖位，无触面回落语言区）——切 token 看哪个解剖面在承载消耗，基线对比仍按事件分布">
          <Segmented
            size="small"
            value={metric}
            onChange={(v) => setMetric(v as 'events' | 'tokens')}
            options={[
              { label: '事件', value: 'events' },
              { label: 'token', value: 'tokens' },
            ]}
          />
        </Tooltip>
        <Tooltip title="与本地同类会话（按意图分桶）的脑区分布均值对比；≥3 个终态样本出基线，±20% 内不打标">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--text-secondary)' }}>
            <Switch size="small" checked={baselineOn} onChange={setBaselineOn} />
            基线({baseline.samples}
            {baseline.mean ? '样' : `/${BASELINE_MIN}样`})
          </span>
        </Tooltip>
        <Segmented
          size="small"
          value={speedIdx}
          onChange={(v) => setSpeedIdx(v as number)}
          options={PLAY_SPEEDS.map((s, i) => ({ label: s.label, value: i }))}
        />
        <Button
          size="small"
          icon={playing ? <PauseOutlined /> : <CaretRightFilled />}
          onClick={() => {
            if (!playing && cutoff >= total) setCutoff(1); // 从头回放
            setPlaying((p) => !p);
          }}
        >
          {playing ? '暂停' : '回放'}
        </Button>
        <Button size="small" icon={<ReloadOutlined />} onClick={() => { setPlaying(false); setCutoff(total); }}>
          最新
        </Button>
      </div>

      {/* 同类失败对比面板（二百二十三）：与本会话病灶首区同区=「同病灶」红标——
          跨会话流行病学的一步，「这是第 3 次小脑超时」不再靠人脑翻会话 */}
      {compareOpen && (
        <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '6px 10px', flex: 'none', background: 'var(--chart-bg)' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 3 }}>
            近期失败会话 · 病灶 top 脑区对照{compareRows.length === 0 && '（无失败会话可比或取数失败）'}
            {compareRows.length > 0 && <span style={{ fontWeight: 400, opacity: 0.8 }}> · 点行打开该会话</span>}
          </div>
          {compareRows.map((r) => (
            <div
              key={r.sid}
              className="mono"
              onClick={() => useAssetNav.getState().openSession(r.sid)}
              title="打开该会话（大脑抽屉随切会话关闭，新会话时间线直达）"
              style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'flex', gap: 8, alignItems: 'baseline', cursor: 'pointer' }}
            >
              <span style={{ flexShrink: 0, opacity: 0.75 }}>[{r.bucket}]</span>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.title}</span>
              <span>
                {r.label} {r.share}%
              </span>
              {r.sameFocus && <span style={{ color: STATUS_COLORS.error, fontWeight: 700 }}>同病灶</span>}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 12, minHeight: 0, flex: 1 }}>
        {/* 矢状面脑图：布局常量固定；缩放平移走 viewBox（二百二十四翻案，非禁缩放） */}
        <BrainMap
          svgRef={svgRef}
          view={view}
          setView={setView}
          panning={!!panRef.current}
          onPanStart={onPanStart}
          onPanMove={onPanMove}
          onPanEnd={onPanEnd}
          pathways={pathways}
          activities={activities}
          radii={radii}
          chain={chain}
          chainActive={chainActive}
          currentRegion={currentRegion}
          current={current}
          selected={selected}
          states={states}
          metric={metric}
          burn={burn}
          maxBurn={maxBurn}
          baselineOn={baselineOn}
          baselineMean={baseline.mean}
          mappedTotal={mappedTotal}
          onSelect={(key) => {
            setSelected(key);
            setShowUnmapped(false); // 选区与未分区面板互斥
          }}
        />

        {(selectedAct || showUnmapped) && (
          <BrainRegionPanel
            showUnmapped={showUnmapped}
            selected={selected}
            selectedAct={selectedAct}
            filtering={filtering}
            panelStats={panelStats}
            panelList={panelList}
            latTop={latTop}
            waits={waits}
            filterQ={filterQ}
            onFilterQ={setFilterQ}
            anomalyOnly={anomalyOnly}
            onToggleAnomaly={() => setAnomalyOnly((v) => !v)}
            panelGroups={panelGroups}
            groupOpen={groupOpen}
            setGroupOpen={setGroupOpen}
            groupFull={groupFull}
            setGroupFull={setGroupFull}
            expandedRows={expandedRows}
            setExpandedRows={setExpandedRows}
            onJump={onJump}
          />
        )}
      </div>

      {/* 故障时间线（批次二百三十一）：墙钟瀑布轴——环节=行/审批=琥珀 span/链节=红旗标/
          密度=背景带；取代并加厚章回条的「第 3 环在思考」（同一跳转语义，外加真实时长）。
          模型 null（全窗无有效时戳/零事件）回退纯章回条 */}
      {wf && wf.lanes.length >= 2 && <TimelineWaterfall model={wf} playMs={current ? Date.parse(current.occurred_at) : NaN} onSeekMs={(ms) => { setPlaying(false); setCutoff(cutoffForTimeMs(events, ms)); }} />}
      {(!wf || wf.lanes.length < 2) && segments.length >= 2 && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', flex: 'none' }}>
          {segments.length > 16 && (
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', padding: '1px 4px', alignSelf: 'center' }}>
              共 {segments.length} 章，显示前 15：
            </span>
          )}
          {segments.slice(0, 16).map((seg, i) => {
            const current = cutoff - 1 >= seg.startIndex && cutoff - 1 <= seg.endIndex;
            const color = statusColor(seg.status);
            return (
              <Tooltip key={`${seg.stepId}:${i}`} title={`环节 ${seg.stepId} · ${seg.slug}${seg.status ? ` · ${seg.status}` : ''}——点击回放轴跳到本章开头`}>
                <span
                  onClick={() => {
                    setPlaying(false);
                    setCutoff(seg.startIndex + 1);
                  }}
                  style={{
                    fontSize: 11,
                    padding: '1px 7px',
                    borderRadius: 9,
                    cursor: 'pointer',
                    userSelect: 'none',
                    whiteSpace: 'nowrap',
                    color: current ? 'var(--fn-color-on-brand)' : color,
                    background: current ? color : 'transparent',
                    border: `1px solid ${color}`,
                  }}
                  className="mono"
                >
                  {i + 1}·{seg.slug.split('/').pop()}
                </span>
              </Tooltip>
            );
          })}
        </div>
      )}

      {/* 回放 scrubber：evolve 没有的杀器——历史会话按事件轴逐帧回放 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 'none' }}>
        <Slider
          style={{ flex: 1 }}
          min={1}
          max={total}
          value={cutoff}
          onChange={(v) => { setPlaying(false); setCutoff(v); }}
          tooltip={{
            formatter: (v) => {
              // 拖动预览：落点事件摘要直接进 tooltip（二百二十），不用松手才知道拖到哪
              const ev = typeof v === 'number' ? events[v - 1] : undefined;
              return ev ? `事件 ${v}/${total} · ${eventCardText(ev).slice(0, 48)}` : `事件 ${v}/${total}`;
            },
          }}
        />
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', flexShrink: 0 }}>
          {cutoff}/{total}
        </span>
      </div>
      {/* 当前事件读出条：拖动/回放时知道每一帧是什么（时间·类型·摘要） */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none', minHeight: 18 }}>
        {currentRegion && (
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: GROUP_COLORS[currentRegion.group], flexShrink: 0 }} />
        )}
        {/* 过程读出（易用性轮）：人话处境句为主，原始事件文本为辅——回放时先读懂
            「它在干什么」，再看精确帧字面。处境句带环节时可点击跳回本章章首 */}
        {narration && (
          <span
            title={narration.jumpCutoff !== null ? '点击跳回本章开头' : undefined}
            onClick={() => {
              if (narration.jumpCutoff === null) return;
              setPlaying(false);
              setCutoff(narration.jumpCutoff);
            }}
            style={{
              fontSize: 12,
              fontWeight: 500,
              color: 'var(--text-primary)',
              flex: '0 1 auto',
              maxWidth: '60%',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              cursor: narration.jumpCutoff !== null ? 'pointer' : 'default',
              textDecoration: narration.jumpCutoff !== null ? 'underline' : 'none',
              textDecorationStyle: 'dotted',
              textUnderlineOffset: 3,
            }}
          >
            {narration.text}
          </span>
        )}
        <span
          className="mono"
          style={{ fontSize: 12, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 }}
        >
          {current ? `${narration ? '· ' : ''}${eventCardText(current)}` : '—'}
        </span>
        {waits.pendingCount > 0 && (
          <Tooltip title={`审批提请未决 ${waits.pendingCount} 单，最长已等待 ${fmtDur(waits.pendingMaxMs)}（approval_id 窗内配对；运行中实时计）——批 214「十九分钟无人批」这类卡死在这里直接变数字`}>
            <span style={{ fontSize: 11, color: STATUS_COLORS.waiting, whiteSpace: 'nowrap', flexShrink: 0, cursor: 'help' }}>
              ◌ 审批未决 {waits.pendingCount} · 最长 {fmtDur(waits.pendingMaxMs)}
            </span>
          </Tooltip>
        )}
      </div>
      {/* 病灶链话术（批次二百二十二模板 + 二百二十四 AI 解读翻案项）：模板一行保底，
          AI 解读按钮按需产 2~3 句白话归因（服务端提取链节+LLM 润色，终态缓存） */}
      {/* 病灶链 chip（模板+AI 解读翻案项）；无链但终态=过程解读入口（易用性轮）——
          「这次会话干了什么」的白话总结，服务端过程摘要+LLM 润色，终态缓存 */}
      {(chain || terminal) && (
        <div style={{ flex: 'none' }}>
          <div style={{ fontSize: 12, color: chain ? STATUS_COLORS.error : 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'baseline', gap: 8 }}>
            {chain ? (
              <Tooltip title="病灶链：窗内 error 级事件与环节失败按时序串成传导路径（脑图红线）——点任一跳直接把回放轴落到该节现场；「第一处异常」直达链首；AI 解读=服务端提取链节、LLM 润色成白话归因（不编造链外事实）">
                <span style={{ flexShrink: 0, cursor: 'help' }}>病灶链</span>
              </Tooltip>
            ) : (
              <Tooltip title="过程解读：服务端确定性提取过程摘要（输入/各环节动作与结果/收尾），LLM 润色成 2~3 句白话——「这次会话干了什么」；只用摘要事实不编造，终态缓存">
                <span style={{ flexShrink: 0, cursor: 'help' }}>过程解读</span>
              </Tooltip>
            )}
            {chain && (
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'baseline', gap: 4, minWidth: 0 }}>
                {chain.groups.map((g, i) => (
                  <span key={`${g.firstIndex}:${i}`} style={{ display: 'inline-flex', alignItems: 'baseline', gap: 4, minWidth: 0 }}>
                    {i > 0 && <span style={{ opacity: 0.55, flexShrink: 0 }}>→</span>}
                    <Tooltip title={`${g.time} 起 · ${g.count} 节——点击回放轴落到这一跳`}>
                      <span
                        onClick={() => {
                          setPlaying(false);
                          setCutoff(g.firstIndex + 1);
                        }}
                        style={{
                          cursor: 'pointer',
                          textDecoration: 'underline',
                          textDecorationStyle: 'dotted',
                          textUnderlineOffset: 3,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {g.short}
                        {g.count > 1 ? ` ×${g.count}` : ''}
                      </span>
                    </Tooltip>
                  </span>
                ))}
              </span>
            )}
            {narrCached && narrText && (
              <Tooltip title="终态缓存命中——本次未调用 LLM（叙述生成即入缓存，重启前恒命中）">
                <span
                  style={{
                    flexShrink: 0,
                    fontSize: 10,
                    color: 'var(--text-secondary)',
                    border: '1px solid var(--border)',
                    borderRadius: 8,
                    padding: '0 5px',
                  }}
                >
                  已缓存
                </span>
              </Tooltip>
            )}
            <Button
              size="small"
              icon={<ThunderboltOutlined />}
              loading={narrLoading}
              onClick={loadNarrative}
              style={{ flexShrink: 0 }}
            >
              AI 解读
            </Button>
          </div>
          {(narrText || narrErr) && (
            <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', marginTop: 3 }}>
              <div style={{ fontSize: 12, color: narrErr ? STATUS_COLORS.waiting : 'var(--text-secondary)', lineHeight: 1.6, whiteSpace: 'pre-wrap', flex: 1, minWidth: 0 }}>
                {narrText || narrErr}
              </div>
              {narrText && (
                <Tooltip title="复制解读正文（复盘贴报告/群里转发）">
                  <Button
                    size="small"
                    type="text"
                    icon={<CopyOutlined style={{ fontSize: 12 }} />}
                    onClick={() => {
                      void copyText(narrText).then(() => message.success('解读已复制'));
                    }}
                    style={{ flexShrink: 0, marginTop: 1 }}
                  />
                </Tooltip>
              )}
            </div>
          )}
        </div>
      )}
      {/* 代谢行（批次二百二十二；二百三十一升级比例条）：谁在烧 token——llm_usage
          按 agent 聚合 top3，条长=占首位比（「谁烧得多」不用心算数字） */}
      {metab.length > 0 && (
        <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', flex: 'none', lineHeight: 1.5 }}>
          <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>代谢 {formatTokens(metabTotal)} tok</div>
          {metab.map((r) => {
            const v = r.prompt + r.completion;
            const share = v / Math.max(1, metab[0].prompt + metab[0].completion);
            return (
              <div key={r.agent} style={{ display: 'flex', gap: 6, alignItems: 'center' }} title={`${r.agent} · ${r.model || '—'} · ${r.calls} 次`}>
                <span style={{ width: 90, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.agent.split('/').pop()}</span>
                <span style={{ flexShrink: 0 }}>
                  {formatTokens(v)}×{r.calls}
                </span>
                <div style={{ flex: 1, minWidth: 0, height: 5, background: 'var(--border)', borderRadius: 3, overflow: 'hidden' }}>
                  <div style={{ width: `${Math.round(share * 100)}%`, height: '100%', background: 'var(--fn-color-success)' }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div style={{ fontSize: 11, color: 'var(--text-secondary)', flex: 'none', opacity: 0.7 }}>
        ←/→ 逐帧 · 空格 播放/暂停 · ctrl+滚轮缩放 · 背景拖拽平移 · 双击复位 · 点脑区看全量 · 只看异常/过滤定位 · 病灶区红线相连 · 点处境句跳本章
      </div>
    </div>
  );
}
