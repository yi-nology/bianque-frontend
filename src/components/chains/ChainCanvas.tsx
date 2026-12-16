// 链画布只读渲染层（编辑器与会话页运行时拓扑共用）：视图变换（平移/缩放/适应）、
// 边几何（含侧弧与箭头）、节点/端点渲染、运行态叠加（states）、拖拽连线手柄。
// 结构编辑与属性面板归 ChainDagEditor；这里不持有业务状态，states 由调用方折叠注入。
// v3 图模型单模型（批621：v2 树布局 buildChainGraph 已删）。
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AimOutlined,
  ApartmentOutlined,
  BellOutlined,
  ForkOutlined,
  QuestionCircleOutlined,
  ThunderboltOutlined,
  UserSwitchOutlined,
} from '@ant-design/icons';
import { buildGraphDag, chainTypeMeta } from '../../utils/chainGraph';
import type { ChainSpecVM, DagEdgeVM, DagNodeVM } from '../../utils/chainGraph';
import type { ChainNodeRunState } from '../../utils/chainRuntime';

export interface ChainCanvasHandle {
  fit(): void;
  zoom(factor: number): void;
  getZoom(): number;
  /** 屏幕坐标 → 图坐标（palette 拖放落位用）。 */
  toWorld(clientX: number, clientY: number): { x: number; y: number };
}

export interface ChainCanvasProps {
  spec: ChainSpecVM;
  expertNames?: Record<string, string>;
  problems?: string[];
  states?: Record<string, ChainNodeRunState>;
  selected?: string | null;
  onSelect?: (path: string | null) => void;
  /** 图模型：选中边（边 id = e{下标}）；给了 onSelectEdge 画布上的边即可点选。 */
  selectedEdge?: string | null;
  onSelectEdge?: (edgeId: string | null) => void;
  /** 图模型：连线模式下的源节点 id（画布上高亮提示「下一步点目标节点」）。 */
  connecting?: string | null;
  /** 图模型：多选（框选）中的节点 id 集合——画布上高亮显示。 */
  multiSelected?: string[];
  /** 图模型：Shift+拖拽框选回调（给 ids = 命中的节点 id 集合）。 */
  onBoxSelect?: (ids: string[]) => void;
  /** 图模型编辑态：节点底部渲染连线手柄，按住拖到目标节点=连线（批620）。 */
  connectable?: boolean;
  /** 图模型编辑态：节点可拖拽改手工位置（LoopForge 节点拖拽对位）；缺省=只读/自动布局。 */
  onNodeMove?: (id: string, position: { x: number; y: number }) => void;
  onConnectDragStart?: (fromId: string, port?: string) => void;
  /** 松手时命中节点=目标 id；落在空白/自身=null（调用方取消连线）。 */
  onConnectDragEnd?: (toId: string | null) => void;
  fitKey?: string | number; // 变化时重新自动适应画布（打开/切换链）
  /** 节点右键菜单（LoopForge 节点上下文菜单对位）：id + 屏幕坐标。 */
  onNodeContextMenu?: (id: string, clientX: number, clientY: number) => void;
  /** 缩放变化回调（编辑器显示百分比）。 */
  onViewChange?: (zoom: number) => void;
  /** 容器尺寸变化时自动 fit（抽屉/全页切换；编辑态用）。 */
  refitOnResize?: boolean;
  /** 右下角小地图（LoopForge minimap 对位）。 */
  showMinimap?: boolean;
  emptyHint?: string;
}

interface View {
  x: number;
  y: number;
  k: number;
}

const K_MIN = 0.35;
const K_MAX = 1.6;
// 端口几何（LoopForge 节点卡对位）：输入在左缘 26px，成功/失败出口在底部两行。
const PORT_IN_Y = 26;
const OUT_OK_Y = (h: number): number => h - 38;
const OUT_RJ_Y = (h: number): number => h - 16;
// 节点卡 tile 图标（与属性面板 TYPE_ICONS 同语义；此处独立映射避免画布反向依赖面板）。
const NODE_TILE_ICON: Record<string, ReactNode> = {
  agent: <UserSwitchOutlined />,
  tool: <ThunderboltOutlined />,
  condition: <ForkOutlined />,
  approval: <QuestionCircleOutlined />,
  notify: <BellOutlined />,
  execute: <AimOutlined />,
  chain: <ApartmentOutlined />,
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

// nodeAtPoint 命中测试（纯，批620 拖拽连线）：点落在哪个**可编辑**节点矩形内
// （端点胶囊/分支列头不是可编辑节点，不参与——与框选同一判据）。
export function nodeAtPoint(nodes: DagNodeVM[], p: { x: number; y: number }): string | null {
  for (const n of nodes) {
    if (n.kind === 'start' || n.kind === 'end') continue;
    if (p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h) return n.id;
  }
  return null;
}

// 边类着色（与 chainGraph CHAIN_TYPE_META 同源语义；join 中性色固定，与箭头 marker 一致）。
// 批G1：色值收编 octop-tokens --fn-edge-*（明暗双套单源）。
const DAG_EDGE_COLORS: Record<string, string> = {
  flow: 'var(--fn-color-brand)',
  then: 'var(--fn-edge-then)',
  else: 'var(--fn-edge-else)',
  bypass: 'var(--fn-edge-else)',
  branch: 'var(--fn-edge-branch)',
  join: 'var(--fn-edge-join)',
};

// 运行态视觉：右上角状态点（颜色）+ 节点类名（边框/脉动/降透明）。
// 导出供拓扑抽屉迷你轨道灯同源取色。
// 批G1：成功/被拦与 chartShared STATUS_COLOR 同族单源（--fn-chart-ok/warn），终态红复用
// --fn-color-error，等待用 --fn-color-purple，未执行中性灰走 --fn-text-tertiary。
export const RUN_STATE_VISUAL: Record<string, { color: string; label: string }> = {
  running: { color: 'var(--fn-color-brand)', label: '执行中' },
  succeeded: { color: 'var(--fn-chart-ok)', label: '成功' },
  approved: { color: 'var(--fn-chart-ok)', label: '已批准' },
  failed: { color: 'var(--fn-color-error)', label: '失败' },
  rejected: { color: 'var(--fn-color-error)', label: '已驳回' },
  expired: { color: 'var(--fn-color-error)', label: '已超时' },
  blocked: { color: 'var(--fn-chart-warn)', label: '被拦降级' },
  waiting: { color: 'var(--fn-color-purple)', label: '等待审批' },
  skipped: { color: 'var(--fn-text-tertiary)', label: '未执行' },
};

function zoomAt(v: View, mx: number, my: number, factor: number): View {
  const k = clamp(v.k * factor, K_MIN, K_MAX);
  const r = k / v.k;
  return { k, x: mx - (mx - v.x) * r, y: my - (my - v.y) * r };
}

export const ChainCanvas = forwardRef<ChainCanvasHandle, ChainCanvasProps>(function ChainCanvas(
  { spec, expertNames, problems, states, selected, onSelect, selectedEdge, onSelectEdge, connecting, multiSelected, onBoxSelect, connectable, onNodeMove, onConnectDragStart, onConnectDragEnd, onNodeContextMenu, fitKey, onViewChange, refitOnResize, showMinimap, emptyHint },
  ref,
) {
  const [view, setView] = useState<View>({ x: 40, y: 24, k: 1 });
  // 容器可视尺寸（小地图视口矩形 / 点击居中）。
  const [boxSize, setBoxSize] = useState({ w: 0, h: 0 });
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<{ sx: number; sy: number; vx: number; vy: number } | null>(null);
  // 框选矩形（画布坐标）：起点 + 当前位置。
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const boxRef = useRef<{ x0: number; y0: number } | null>(null);
  // 拖拽连线（批620）：从节点底部手柄拖出，幽灵虚线跟手，松手命中节点=目标。
  const [dragConnect, setDragConnect] = useState<{ from: string; x1: number; y1: number; x2: number; y2: number } | null>(null);
  const dragRef = useRef<{ from: string } | null>(null);
  // 视图变换的 ref 镜像：window 级事件回调读现状（不随渲染重建闭包）。
  const viewRef = useRef<View>(view);
  viewRef.current = view;

  const graph = useMemo(
    () => buildGraphDag(spec.nodes ?? [], spec.edges ?? [], { expertNames, problems }),
    [spec, expertNames, problems],
  );
  const byId = useMemo(() => Object.fromEntries(graph.nodes.map((n) => [n.id, n])), [graph]);
  const multiSet = useMemo(() => new Set(multiSelected ?? []), [multiSelected]);
  // 节点几何的 ref 镜像：window 级 mouseup 回调只注册一次，必须读**当前**布局，
  // 否则框选命中的是首帧的节点位置（编辑后框选会选错/选空）。
  const nodesRef = useRef(graph.nodes);
  nodesRef.current = graph.nodes;

  const fit = (): void => {
    const el = containerRef.current;
    if (!el) return;
    const k = clamp(Math.min(el.clientWidth / (graph.width + 40), el.clientHeight / (graph.height + 40), 1.2), K_MIN, K_MAX);
    setView({ k, x: (el.clientWidth - graph.width * k) / 2, y: 16 });
  };

  useImperativeHandle(ref, () => ({
    fit,
    zoom: (factor: number): void => setView((v) => zoomAt(v, 0, 0, factor)),
    getZoom: (): number => viewRef.current.k,
    toWorld: (clientX: number, clientY: number): { x: number; y: number } => toGraphPoint(clientX, clientY),
  }));

  // 缩放百分比回传（编辑器页脚显示）与容器尺寸变化自动 fit。
  useEffect(() => {
    onViewChange?.(view.k);
  }, [view.k, onViewChange]);
  const fitRef = useRef(fit);
  fitRef.current = fit;
  useEffect(() => {
    if (!refitOnResize) return;
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => fitRef.current());
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [refitOnResize]);

  // 小地图容器尺寸（独立于 refit，纯展示）。
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = (): void => setBoxSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 滚轮缩放（原生绑定以 preventDefault，防外层容器滚动）
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      setView((v) => zoomAt(v, e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.12 : 1 / 1.12));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    const onMove = (e: MouseEvent): void => {
      if (panRef.current) {
        setView((v) => ({
          ...v,
          x: panRef.current!.vx + e.clientX - panRef.current!.sx,
          y: panRef.current!.vy + e.clientY - panRef.current!.sy,
        }));
        return;
      }
      if (boxRef.current) {
        const p = toGraphPoint(e.clientX, e.clientY);
        setBox({ x0: boxRef.current.x0, y0: boxRef.current.y0, x1: p.x, y1: p.y });
        return;
      }
      if (dragRef.current) {
        const p = toGraphPoint(e.clientX, e.clientY);
        setDragConnect((prev) => (prev ? { ...prev, x2: p.x, y2: p.y } : prev));
      }
    };
    const onUp = (e: MouseEvent): void => {
      panRef.current = null;
      if (dragRef.current) {
        // 拖拽连线收尾：命中可编辑节点=目标；空白/自身=null（调用方取消）。
        dragRef.current = null;
        setDragConnect(null);
        const p = toGraphPoint(e.clientX, e.clientY);
        const hit = nodeAtPoint(nodesRef.current, p);
        onConnectDragEnd?.(hit);
        return;
      }
      const start = boxRef.current;
      if (!start) return;
      boxRef.current = null;
      const p = toGraphPoint(e.clientX, e.clientY);
      const rect = { x0: start.x0, y0: start.y0, x1: p.x, y1: p.y };
      setBox(null);
      onBoxSelect?.(nodesInBox(rect));
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // fitKey 变化（打开/切换链）后自动适应；等容器完成布局再量尺寸
  useEffect(() => {
    if (fitKey === undefined) return;
    const t = setTimeout(fit, 80);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  // ── 边渲染几何（svg 与节点同处变换容器内，直接用图坐标）──
  // 横向边（LoopForge 对位）：源节点右缘出口 → 目标节点左缘入口。
  const edgePorts = (e: DagEdgeVM): { x1: number; y1: number; x2: number; y2: number } | null => {
    const a = byId[e.from];
    const b = byId[e.to];
    if (!a || !b) return null;
    const x1 = a.x + a.w;
    const y1 = a.kind === 'start' ? a.y + a.h / 2 : a.y + (e.port === 'fail' ? OUT_RJ_Y(a.h) : OUT_OK_Y(a.h));
    const x2 = b.x;
    const y2 = b.kind === 'end' ? b.y + b.h / 2 : b.y + PORT_IN_Y;
    return { x1, y1, x2, y2 };
  };
  // 正向短边（层间距 < 100）：控制点距离不得超过半程，否则 x1+dx > x2-dx
  // 会形成反向控制点 → 三次贝塞尔自交「打圈」。
  const curveDx = (x1: number, x2: number): number => {
    const dist = x2 - x1;
    if (dist > 0) return Math.min(Math.max(24, dist * 0.45), dist / 2);
    return Math.max(50, Math.abs(dist) * 0.45);
  };
  const edgePath = (e: DagEdgeVM): string => {
    const p = edgePorts(e);
    if (!p) return '';
    const { x1, y1, x2, y2 } = p;
    if (e.cls === 'bypass' && e.bend) {
      const bx = (x1 + x2) / 2;
      const by = (y1 + y2) / 2 + e.bend;
      return `M ${x1} ${y1} Q ${bx} ${by}, ${x2} ${y2}`;
    }
    const dx = curveDx(x1, x2);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  };
  const edgeMid = (e: DagEdgeVM): { x: number; y: number } | null => {
    const p = edgePorts(e);
    if (!p) return null;
    const { x1, y1, x2, y2 } = p;
    if (e.cls === 'bypass' && e.bend) {
      const bx = (x1 + x2) / 2;
      const by = (y1 + y2) / 2 + e.bend;
      return { x: 0.25 * x1 + 0.5 * bx + 0.25 * x2, y: 0.25 * y1 + 0.5 * by + 0.25 * y2 };
    }
    const dx = curveDx(x1, x2);
    const c1 = { x: x1 + dx, y: y1 };
    const c2 = { x: x2 - dx, y: y2 };
    return { x: (x1 + 3 * c1.x + 3 * c2.x + x2) / 8, y: (y1 + 3 * c1.y + 3 * c2.y + y2) / 8 };
  };

  // ── 框选（Shift+拖拽）：屏幕坐标 → 画布坐标 ──
  const toGraphPoint = (clientX: number, clientY: number): { x: number; y: number } => {
    const el = containerRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - rect.left - v.x) / v.k, y: (clientY - rect.top - v.y) / v.k };
  };

  // 落在框内的节点（**整块**在框内才算选中；端点胶囊/分支列头不是可编辑节点，不参与）。
  const nodesInBox = (rect: { x0: number; y0: number; x1: number; y1: number }): string[] => {
    const minX = Math.min(rect.x0, rect.x1);
    const maxX = Math.max(rect.x0, rect.x1);
    const minY = Math.min(rect.y0, rect.y1);
    const maxY = Math.max(rect.y0, rect.y1);
    return nodesRef.current
      .filter((n) => n.kind !== 'start' && n.kind !== 'end')
      .filter((n) => n.x >= minX && n.x + n.w <= maxX && n.y >= minY && n.y + n.h <= maxY)
      .map((n) => n.id);
  };

  return (
    <div
      ref={containerRef}
      className="dag-canvas"
      style={{ backgroundSize: `${18 * view.k}px ${18 * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        // Shift+拖拽 = 框选（多选）；普通拖拽 = 平移画布。
        if (e.shiftKey && onBoxSelect) {
          const p = toGraphPoint(e.clientX, e.clientY);
          boxRef.current = { x0: p.x, y0: p.y };
          setBox({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
          return;
        }
        panRef.current = { sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
        onSelect?.(null);
      }}
    >
      <div style={{ position: 'absolute', inset: 0, transformOrigin: '0 0', transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        <svg width={graph.width} height={graph.height} style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}>
          <defs>
            {Object.entries(DAG_EDGE_COLORS).map(([cls, color]) => (
              <marker key={cls} id={`dag-arrow-${cls}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                <path d="M0,0 L8,4 L0,8 z" fill={color} />
              </marker>
            ))}
          </defs>
          {graph.edges.map((e, i) => {
            const d = edgePath(e);
            if (!d) return null;
            const mid = edgeMid(e);
            const edgeId = e.id ?? `e${i}`;
            const isSel = selectedEdge === edgeId;
            // ⭐ 命中边高亮（批次四百二十一）：v3 的分支表达在**边上**（edge.port），
            // condition 节点命中哪个 case ⇒ 哪条出边被激活。此前画布只显示「节点绿了」，
            // **看不出走了哪条边** ⇒ v3 最有辨识度的能力在运行态不可见。
            // 判据：边的 (from, port) 命中某个 condition 节点的 states[].branch。
            const isHit = e.port
              ? Object.entries(states ?? {}).some(
                  ([nid, st]) => nid === e.from && st.branch === e.port,
                )
              : false;
            // 边状态用内联样式覆盖（CSS 类定常态色）：校验命中=红、选中=紫、**运行命中=绿**。
            // 不改 styles.css——那是并发会话的在途文件。批G1：色值 token 化。
            const stroke = e.invalid
              ? 'var(--fn-color-error)'
              : isSel
                ? 'var(--fn-color-purple)'
                : isHit
                  ? 'var(--fn-chart-ok)'
                  : undefined;
            return (
              <g
                key={i}
                className={`dag-edge dag-edge--${e.cls}`}
                style={onSelectEdge ? { pointerEvents: 'auto', cursor: 'pointer' } : undefined}
                onClick={
                  onSelectEdge
                    ? (ev) => {
                        ev.stopPropagation();
                        onSelectEdge(isSel ? null : edgeId);
                      }
                    : undefined
                }
              >
                <path d={d} markerEnd={`url(#dag-arrow-${e.cls})`} style={stroke ? { stroke, strokeWidth: 2.4 } : undefined} />
                {e.label && mid && (
                  <text x={mid.x} y={mid.y} textAnchor="middle">
                    {e.label}
                  </text>
                )}
              </g>
            );
          })}
          {dragConnect && (
            <line
              x1={dragConnect.x1}
              y1={dragConnect.y1}
              x2={dragConnect.x2}
              y2={dragConnect.y2}
              stroke="var(--fn-color-purple)"
              strokeWidth={1.6}
              strokeDasharray="4 4"
            />
          )}
        </svg>
        {box && (
          <div
            style={{
              position: 'absolute',
              left: Math.min(box.x0, box.x1),
              top: Math.min(box.y0, box.y1),
              width: Math.abs(box.x1 - box.x0),
              height: Math.abs(box.y1 - box.y0),
              border: '1px dashed var(--fn-color-brand)',
              background: 'rgba(91, 143, 246, 0.12)',
              pointerEvents: 'none',
            }}
          />
        )}
        {graph.nodes.map((n) => {
          if (n.kind === 'start' || n.kind === 'end') {
            return (
              <div key={n.id} className="dag-pill" style={{ left: n.x, top: n.y, width: n.w, height: n.h }}>
                {n.title}
              </div>
            );
          }
          const st = states?.[n.id];
          const vis = st ? RUN_STATE_VISUAL[st.status] : undefined;
          const isSel = selected === n.id || connecting === n.id || multiSet.has(n.id);
          return (
            <div
              key={n.id}
              className={[
                'dag-node',
                `dag-node--${n.kind}`,
                onNodeMove ? 'dag-node--movable' : '',
                n.invalid ? 'dag-node--invalid' : '',
                isSel ? 'dag-node--selected' : '',
                st ? `dag-node--st-${st.status}` : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ left: n.x, top: n.y, width: n.w, height: n.h, ['--dag-c' as string]: chainTypeMeta(n.kind)?.color }}
              onMouseDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => {
                if (!onNodeMove || e.button !== 0) return;
                if ((e.target as HTMLElement).closest('[data-no-drag]')) return;
                e.stopPropagation();
                e.preventDefault();
                const startX = e.clientX;
                const startY = e.clientY;
                const origin = { x: n.x, y: n.y };
                let moved = false;
                let latest = origin;
                let raf = 0;
                const flush = (): void => {
                  raf = 0;
                  onNodeMove(n.id, latest);
                };
                const move = (ev: PointerEvent): void => {
                  const dx = (ev.clientX - startX) / viewRef.current.k;
                  const dy = (ev.clientY - startY) / viewRef.current.k;
                  if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 3) return;
                  moved = true;
                  latest = { x: origin.x + dx, y: origin.y + dy };
                  if (!raf) raf = requestAnimationFrame(flush);
                };
                const up = (): void => {
                  window.removeEventListener('pointermove', move);
                  window.removeEventListener('pointerup', up);
                  window.removeEventListener('pointercancel', up);
                  if (raf) {
                    cancelAnimationFrame(raf);
                    raf = 0;
                  }
                  if (moved) onNodeMove(n.id, latest);
                };
                window.addEventListener('pointermove', move);
                window.addEventListener('pointerup', up);
                window.addEventListener('pointercancel', up);
              }}
              onClick={() => onSelect?.(n.id)}
              onContextMenu={(e) => {
                if (!onNodeContextMenu) return;
                e.preventDefault();
                e.stopPropagation();
                onSelect?.(n.id);
                onNodeContextMenu(n.id, e.clientX, e.clientY);
              }}
              title={connecting === n.id ? '已选为连线源节点——点击目标节点完成连线' : n.title}
            >
              {vis && (
                <span
                  className={`dag-run-dot${st?.status === 'running' || st?.status === 'waiting' ? ' dag-run-dot--pulse' : ''}`}
                  style={{ background: vis.color }}
                  title={st?.branch ? `${vis.label}（${st.branch === 'then' ? '命中' : '未命中'}）` : vis.label}
                />
              )}
              <span className="dag-port dag-port--in" data-no-drag="" aria-hidden="true" style={{ top: PORT_IN_Y - 6 }} />
              <div className="dag-node-head">
                <span className="dag-node-tile">{NODE_TILE_ICON[n.kind] ?? n.badge.slice(0, 1)}</span>
                <div className="dag-node-headtext">
                  <div className="dag-node-title" title={n.title}>
                    {n.title}
                  </div>
                  <div className="dag-node-sub" title={n.sub}>
                    {n.sub}
                  </div>
                </div>
              </div>
              <div className="dag-node-body">
                <span className="dag-node-badge">{n.badge}</span>
                {(n.tags ?? []).slice(0, 2).map((t) => (
                  <span key={t} className="dag-node-tag" title={t}>
                    {t}
                  </span>
                ))}
              </div>
              <div className="dag-node-outs">
                <div className="dag-node-out dag-node-out--ok">
                  <span>成功</span>
                  {connectable && onConnectDragStart && (
                    <span
                      className="dag-port dag-port--out"
                      role="button"
                      aria-label={`从 ${n.id} 拖拽连线`}
                      title="拖拽到目标节点完成连线"
                      data-no-drag=""
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        const y = n.y + OUT_OK_Y(n.h);
                        dragRef.current = { from: n.id };
                        setDragConnect({ from: n.id, x1: n.x + n.w, y1: y, x2: n.x + n.w, y2: y });
                        // condition 节点的出边端口是 case id（无 out），交给 beginConnect 取首个 case。
                        onConnectDragStart(n.id, n.kind === 'condition' ? undefined : 'out');
                      }}
                    />
                  )}
                </div>
                <div className="dag-node-out dag-node-out--rj">
                  <span>失败打回</span>
                  {connectable && onConnectDragStart && (
                    <span
                      className="dag-port dag-port--out dag-port--rj"
                      role="button"
                      aria-label={`从 ${n.id} 拖拽失败连线`}
                      title="拖拽到要打回的上游节点"
                      data-no-drag=""
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        const y = n.y + OUT_RJ_Y(n.h);
                        dragRef.current = { from: n.id };
                        setDragConnect({ from: n.id, x1: n.x + n.w, y1: y, x2: n.x + n.w, y2: y });
                        onConnectDragStart(n.id, 'fail');
                      }}
                    />
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {(spec.nodes ?? []).length === 0 && (
        <div className="dag-hint">{emptyHint ?? '空图：用左上「添加节点」放入第一个节点'}</div>
      )}
      {showMinimap && (
        <div
          className="dag-minimap"
          aria-label="小地图"
          onClick={(e) => {
            const svg = e.currentTarget.querySelector('svg');
            if (!svg || typeof svg.getScreenCTM !== 'function' || typeof svg.createSVGPoint !== 'function') return;
            const ctm = svg.getScreenCTM();
            if (!ctm) return;
            const pt = svg.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const p = pt.matrixTransform(ctm.inverse());
            const w = boxSize.w || containerRef.current?.clientWidth || 0;
            const h = boxSize.h || containerRef.current?.clientHeight || 0;
            setView((v) => ({ ...v, x: w / 2 - p.x * v.k, y: h / 2 - p.y * v.k }));
          }}
        >
          <svg viewBox={`0 0 ${Math.max(1, graph.width)} ${Math.max(1, graph.height)}`} preserveAspectRatio="xMidYMid meet">
            {graph.nodes.map((n) => (
              <rect key={n.id} className={`dag-mm-node dag-mm-node--${n.kind}`} x={n.x} y={n.y} width={n.w} height={n.h} rx={6} />
            ))}
            {boxSize.w > 0 && boxSize.h > 0 && (
              <rect
                className="dag-mm-view"
                x={-view.x / view.k}
                y={-view.y / view.k}
                width={boxSize.w / view.k}
                height={boxSize.h / view.k}
                rx={4}
              />
            )}
          </svg>
        </div>
      )}

    </div>
  );
});
