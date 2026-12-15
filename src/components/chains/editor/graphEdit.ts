// v3 图模型结构编辑（ChainDagEditor 拆分件，批611）：增删节点 / 连边 / 断边 / 改 id / 改 case /
// 框选批量删除 + 节点属性改写。全部由 useGraphEditing 收拢，主组件原逻辑逐字搬迁
//（失败即不改数据：半截写入比拒绝更坏——用户看到的是「连上了」但图是坏的）。
import { App as AntApp } from 'antd';

import {
  GRAPH_PORT_OUT,
  GRAPH_VERSION,
  cloneGraph,
  connectGraphEdge,
  disconnectGraphEdge,
  duplicateGraphNode,
  graphNodeType,
  nextGraphNodeId,
  newGraphNode,
  reconnectGraphEdge,
  removeGraphCase,
  removeGraphNode,
  renameGraphCase,
  renameGraphNode,
} from '../../../utils/chainGraph';
import type { ChainSpecVM, GraphEdgeVM, GraphNodeVM, GraphOpResult, GraphWhenVM } from '../../../utils/chainGraph';

// 与主组件 applySpec 同签名（提交进撤销栈；coalesceKey 相同且时间窗内合成一次撤销）。
export type ApplySpec = (next: ChainSpecVM | ((prev: ChainSpecVM) => ChainSpecVM), opts?: { coalesceKey?: string }) => void;

export interface GraphEditing {
  mutateGraph: (fn: (nodes: GraphNodeVM[], edges: GraphEdgeVM[]) => GraphOpResult | void) => GraphOpResult | void;
  addGraphNodeOfType: (type: string, at?: { x: number; y: number }, agent?: string) => void;
  removeGraphNodeById: (id: string) => void;
  removeSelectedEdge: () => void;
  // 边重连：改这条边的终点（源与端口不动）。防环判据在算子里（摘边后判）。
  reconnectEdgeTo: (newTo: string) => void;
  // 选中边的条件/兜底（edge.when / edge.default；两者互斥）。
  updateSelectedEdge: (patch: { when?: GraphWhenVM; default?: boolean }) => void;
  // 复制节点（不含连线；新 id 自动避撞）。
  duplicateGraphNodeById: (id: string) => void;
  // 改节点 id：id 是事件/续跑/变量引用的锚点，边上的 from/to 必须同步改。
  renameGraphNodeById: (oldId: string, newId: string) => void;
  // 改 case id：case id 即**出边端口名** ⇒ 改名必须**同步改边**（批次四百三十六）。
  renameGraphCaseById: (nodeId: string, oldCaseId: string, newCaseId: string) => void;
  // 删 case：连带摘掉指向它的边（留着就是悬空端口 ⇒ 保存被拒）。
  removeGraphCaseById: (nodeId: string, caseId: string) => void;
  // 图模型节点属性改写（v3）：只改选中节点，id 变更走 renameGraphNodeById（要同步边）。
  updateGraphNode: (patch: Partial<GraphNodeVM>) => void;
  // 画布手工位置（拖拽）：写 node.position（仅控制台视觉，后端忽略）；合并撤销。
  moveGraphNode: (id: string, position: { x: number; y: number }) => void;
  // 清掉全部手工位置，恢复拓扑自动布局（"自动整理"）。
  clearNodePositions: () => void;
  // 框选批量删除（v3）：一次编辑 ⇒ 一次撤销（整批一起回来）。
  removeMultiSelected: () => void;
}

export function useGraphEditing(opts: {
  spec: ChainSpecVM;
  applySpec: ApplySpec;
  selected: string | null;
  selectedEdgeIdx: number;
  multiSelected: string[];
  setSelected: (s: string | null) => void;
  setSelectedEdge: (s: string | null) => void;
  setMultiSelected: (ids: string[]) => void;
}): GraphEditing {
  const { spec, applySpec, selected, selectedEdgeIdx, multiSelected, setSelected, setSelectedEdge, setMultiSelected } = opts;
  const { message } = AntApp.useApp();

  const mutateGraph = (fn: (nodes: GraphNodeVM[], edges: GraphEdgeVM[]) => GraphOpResult | void): GraphOpResult | void => {
    const { nodes, edges } = cloneGraph(spec.nodes ?? [], spec.edges ?? []);
    const res = fn(nodes, edges);
    if (res === undefined || res.ok) {
      applySpec({ ...spec, version: spec.version ?? GRAPH_VERSION, nodes, edges });
    }
    return res;
  };

  const addGraphNodeOfType = (type: string, at?: { x: number; y: number }, agent?: string): void => {
    const id = nextGraphNodeId(spec.nodes ?? []);
    const node = newGraphNode(type, id);
    // palette 专家卡：拖入即绑定该叶子专家（LoopForge 角色节点手感）。
    if (type === 'agent' && agent) node.agent = agent;
    if (at) node.position = { x: Math.max(0, Math.round(at.x / 10) * 10), y: Math.max(0, Math.round(at.y / 10) * 10) };
    const from = selected && selected !== id ? selected : null;
    mutateGraph((nodes, edges) => {
      nodes.push(node);
      // 选中节点时默认接在它下游（与 v2「在此之后添加节点」同款手感）；
      // 源是 condition 节点时端口取它的首个 case（case id 即端口名）。
      if (from && nodes.some((n) => n.id === from)) {
        const src = nodes.find((n) => n.id === from);
        const port =
          src && graphNodeType(src) === 'condition'
            ? (src.cases ?? []).map((c) => c.id).find((c) => !!c) ?? GRAPH_PORT_OUT
            : GRAPH_PORT_OUT;
        connectGraphEdge(nodes, edges, from, id, port);
      }
    });
    setSelected(id);
    setSelectedEdge(null);
  };

  const removeGraphNodeById = (id: string): void => {
    mutateGraph((nodes, edges) => {
      removeGraphNode(nodes, edges, id);
    });
    if (selected === id) setSelected(null);
    setSelectedEdge(null);
  };

  const removeSelectedEdge = (): void => {
    if (selectedEdgeIdx < 0) return;
    mutateGraph((_nodes, edges) => {
      disconnectGraphEdge(edges, selectedEdgeIdx);
    });
    setSelectedEdge(null);
  };

  // 边条件/兜底二选一：设 when 清 default，设 default 清 when，传空=无条件。
  const updateSelectedEdge = (patch: { when?: GraphWhenVM; default?: boolean }): void => {
    if (selectedEdgeIdx < 0) return;
    applySpec(
      (prev) => {
        const edges = [...(prev.edges ?? [])];
        const edge = edges[selectedEdgeIdx];
        if (!edge) return prev;
        const next = { ...edge };
        if (patch.default === true) {
          next.default = true;
          delete next.when;
        } else if (patch.when !== undefined) {
          next.when = patch.when;
          delete next.default;
        } else {
          delete next.when;
          delete next.default;
        }
        edges[selectedEdgeIdx] = next;
        return { ...prev, edges };
      },
      { coalesceKey: `edge:${selectedEdgeIdx}` },
    );
  };

  const reconnectEdgeTo = (newTo: string): void => {
    if (selectedEdgeIdx < 0) return;
    const res = mutateGraph((nodes, edges) => reconnectGraphEdge(nodes, edges, selectedEdgeIdx, newTo));
    if (res && !res.ok) {
      message.warning(res.reason ?? '改终点失败');
      return;
    }
    message.success(`边终点已改为 ${newTo}`);
  };

  const duplicateGraphNodeById = (id: string): void => {
    const { nodes, edges } = cloneGraph(spec.nodes ?? [], spec.edges ?? []);
    const res = duplicateGraphNode(nodes, edges, id);
    if (!res.ok || !res.newId) {
      message.warning(res.reason ?? '复制节点失败');
      return;
    }
    applySpec({ ...spec, version: spec.version ?? GRAPH_VERSION, nodes, edges });
    setSelected(res.newId);
    setSelectedEdge(null);
  };

  const renameGraphNodeById = (oldId: string, newId: string): void => {
    const trimmed = newId.trim();
    if (!trimmed || trimmed === oldId) return;
    const res = mutateGraph((nodes, edges) => renameGraphNode(nodes, edges, oldId, trimmed));
    if (res && !res.ok) {
      message.warning(res.reason ?? '改 id 失败');
      return;
    }
    setSelected(trimmed);
  };

  const renameGraphCaseById = (nodeId: string, oldCaseId: string, newCaseId: string): void => {
    const trimmed = newCaseId.trim();
    if (!trimmed || trimmed === oldCaseId) return;
    const res = mutateGraph((nodes, edges) => renameGraphCase(nodes, edges, nodeId, oldCaseId, trimmed));
    if (res && !res.ok) {
      message.warning(res.reason ?? '改分支 id 失败');
    }
  };

  const removeGraphCaseById = (nodeId: string, caseId: string): void => {
    const res = mutateGraph((nodes, edges) => removeGraphCase(nodes, edges, nodeId, caseId));
    if (res && !res.ok) {
      message.warning(res.reason ?? '删除分支失败');
    }
  };

  const updateGraphNode = (patch: Partial<GraphNodeVM>): void => {
    if (!selected) return;
    const nodes = cloneGraph(spec.nodes ?? [], spec.edges ?? []).nodes;
    const node = nodes.find((n) => n.id === selected);
    if (!node) return;
    Object.assign(node, patch);
    applySpec({ ...spec, nodes }, { coalesceKey: `node:${selected}:${Object.keys(patch).join(',')}` });
  };

  const moveGraphNode = (id: string, position: { x: number; y: number }): void => {
    if (!spec.nodes?.some((n) => n.id === id)) return;
    const x = Math.max(0, Math.round(position.x / 10) * 10);
    const y = Math.max(0, Math.round(position.y / 10) * 10);
    applySpec(
      (prev) => ({
        ...prev,
        nodes: (prev.nodes ?? []).map((n) => (n.id === id ? { ...n, position: { x, y } } : n)),
      }),
      { coalesceKey: `move:${id}` },
    );
  };

  const clearNodePositions = (): void => {
    if (!(spec.nodes ?? []).some((n) => n.position)) return;
    applySpec((prev) => ({
      ...prev,
      nodes: (prev.nodes ?? []).map((n) => {
        const copy = { ...n };
        delete copy.position;
        return copy;
      }),
    }));
    message.success('已恢复自动布局（可撤销）');
  };

  const removeMultiSelected = (): void => {
    if (multiSelected.length === 0) return;
    const { nodes, edges } = cloneGraph(spec.nodes ?? [], spec.edges ?? []);
    let removed = 0;
    for (const id of multiSelected) {
      if (removeGraphNode(nodes, edges, id).ok) removed++;
    }
    if (removed === 0) {
      setMultiSelected([]);
      return;
    }
    applySpec({ ...spec, version: spec.version ?? GRAPH_VERSION, nodes, edges });
    setMultiSelected([]);
    setSelected(null);
    setSelectedEdge(null);
    message.success(`已删除 ${removed} 个节点（可撤销）`);
  };

  return {
    mutateGraph,
    addGraphNodeOfType,
    removeGraphNodeById,
    removeSelectedEdge,
    reconnectEdgeTo,
    updateSelectedEdge,
    duplicateGraphNodeById,
    renameGraphNodeById,
    renameGraphCaseById,
    removeGraphCaseById,
    updateGraphNode,
    moveGraphNode,
    clearNodePositions,
    removeMultiSelected,
  };
}
