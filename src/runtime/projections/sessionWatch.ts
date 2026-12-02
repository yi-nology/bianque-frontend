// 多会话只读投影分片（M2b 收官件；spec §8.5「另建多会话只读投影」）：会话域主
// store 是单会话单例——选中会话吃全量状态（事件流/审批/报告），跨会话场景（需求
// 详情的关联会话清单）不能为此切会话或复制整份 store。本投影按会话 ID 聚合两路
// 上游，只读、无事件流、不参与会话切换：
//   ① 会话列表摘要（全局轮询已含 status/title/expert_slug/updated_at——列表命中
//      即免详情请求，列表单源）；
//   ② 列表窗外的按 ID 详情回包（getSession，由 useSessionWatch 补拉并轮询）。
// 纪律：列表摘要优先于详情（列表更新频率更高且带 expert_slug/updated_at）；
// 详情失败且列表无该行 ⇒ known=false（状态未知），不冒充任何终态——「服务挂了」
// 与「会话失败」必须可分辨。纯函数，入参出参全量可测。
import type { SessionSummaryView } from '../../types/api';

// 单次观看上限：需求详情关联会话通常个位数；上限防一条脏数据把轮询面放大成 N 发。
export const WATCH_MAX = 20;

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'timed_out']);

export function isTerminalSessionStatus(status: string): boolean {
  return TERMINAL.has(status);
}

// 详情回包的最小面（SessionView 结构子集；结构化类型免拖全量 wire 类型进投影层）。
export interface SessionWatchDetail {
  session_id: string;
  status: string;
  title: string;
  case_id: string;
  host: string;
}

export interface SessionWatchFlags {
  loading: Record<string, boolean>;
  errors: Record<string, boolean>;
}

export interface SessionWatchView {
  session_id: string;
  // 空串=状态未知（列表无行且详情未到/失败）——展示层据此给「状态未知」，不猜终态。
  status: string;
  title: string;
  case_id: string;
  host: string;
  expert_slug: string;
  updated_at: string;
  running: boolean;
  terminal: boolean;
  known: boolean;
  loading: boolean;
  error: boolean;
}

// buildSessionWatch：ids → 只读视图表。重复 id 去重保序，超上限截断（调用侧同一
// 截断口径，避免「行在但无状态」与「轮询超限」两套判据）。
export function buildSessionWatch(
  ids: readonly string[],
  list: readonly SessionSummaryView[],
  details: Record<string, SessionWatchDetail | undefined>,
  flags: SessionWatchFlags,
): Record<string, SessionWatchView> {
  const byId = new Map(list.map((s) => [s.session_id, s]));
  const out: Record<string, SessionWatchView> = {};
  for (const id of [...new Set(ids)].slice(0, WATCH_MAX)) {
    if (!id) continue;
    const summary = byId.get(id);
    const detail = details[id];
    const status = summary?.status ?? detail?.status ?? '';
    const terminal = isTerminalSessionStatus(status);
    out[id] = {
      session_id: id,
      status,
      title: summary?.title || detail?.title || '',
      case_id: summary?.case_id || detail?.case_id || '',
      host: summary?.host || detail?.host || '',
      expert_slug: summary?.expert_slug ?? '',
      updated_at: summary?.updated_at ?? '',
      running: status !== '' && !terminal,
      terminal,
      known: status !== '',
      loading: !!flags.loading[id],
      // 失败旗标只在「两路都无行」时显形：列表后来补到行 ⇒ 失败面自动消位。
      error: !!flags.errors[id] && !summary && !detail,
    };
  }
  return out;
}