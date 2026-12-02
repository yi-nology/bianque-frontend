// 会话域唯一 store 入口（批H2 拆分装配点）：REST 拉取与 SSE 事件在此汇流，视图组件
// 只订阅自己需要的切片。实现按域拆入同目录分域文件——详情域（./detail：详情落库/
// 报告联动/选中切换/快照水合）、事件域（./events：applyEvent 唯一"事件→状态"翻译器
// 单源 + 事件窗/增量桶/补页/中断回填）、排队域（./queue：E1 排队面三端点接线），
// 本文件只做装配，并内联两块跨会话小域：会话列表（keyset 分页 + 轮询合并）与连接态
//（connected/reconnectTick，归 useSessionEvents 独占驱动）。对外仍由
// store/sessionStore 路径 re-export（import 面零改动）。
import { create } from 'zustand';
import * as sessionsApi from '../../api/sessions';
import { deltaKey } from '../../runtime/projections/thought';
import { detailDomain } from './detail';
import { eventsDomain } from './events';
import { queueDomain } from './queue';
import type { SessionState } from './types';

// deltaKey/DeltaBucket/ThinkSpan 的定义已迁入 runtime/projections/thought
//（批次五百五十六 P3-b task-4b：思维流投影消费这三个符号，定义与消费同层后投影
// 不再反向 import store ⇒ store⇄投影环解除）。此处 re-export 保持 store 对外导出
// 不变（sessionStore.deltas.test 等 import 面不动）；语义注释见投影层原定义。
export { deltaKey };
export type { DeltaBucket, ThinkSpan } from '../../runtime/projections/thought';

// 会话列表续页宽（批B3 keyset 分页）：与服务端缺省 50 同值显式传（上限 200），
// 首页与续页同宽，「加载更多」步进可预期。
const SESSIONS_PAGE_SIZE = 50;

export const useSessionStore = create<SessionState>((set, get): SessionState => {
  const listDomain = {
    sessions: [],
    listFailCount: 0,
    sessionsNextCursor: '',
    sessionsLoadingMore: false,

    refreshSessions: () => {
      sessionsApi
        .listSessions()
        .then((r) => {
          // 轮询合并不回缩（批B3）：首页=最新窗口（keyset 新→旧），此前「加载更多」
          // 补出的更早行保留在尾部（session_id 去重）——整表替换会让用户刚翻出的
          // 历史在下一个 10s 轮询里蒸发。已判尽态（游标空且已有数据）维持判尽：
          // 首页游标只说明「首页之后服务端还有」，本地已是全集时不复活按钮。
          const prev = get().sessions;
          const head = new Set(r.items.map((x) => x.session_id));
          const exhausted = prev.length > 0 && get().sessionsNextCursor === '';
          set({
            sessions: [...r.items, ...prev.filter((x) => !head.has(x.session_id))],
            sessionsNextCursor: exhausted ? '' : r.next_cursor,
            listFailCount: 0,
          });
        })
        .catch(() => {
          // 401 由全局回调处理；轮询失败静默——但失败计数显形（批次三百二十六）：
          // 主机高载/网络抖动期间静默吞错会让侧栏停在误导性的「暂无会话」空态。
          set({ listFailCount: get().listFailCount + 1 });
        });
    },

    // 「加载更多」续页（批B3 keyset 分页）：以 sessionsNextCursor 向后翻一页，按
    // session_id 去重追加（服务端窗口漂移出的重叠行不双列）。判尽只认 next_cursor
    // ===''（M-3：team/可见性过滤下「items:[] + 非空游标」是合法形态，按 items 长度
    // 判尽会把分页掐死在空页上）。失败不判尽：游标原地保留，按钮可再点（与「加载
    // 更早」同语义）；进行中并发调用短路不发第二发。
    loadMoreSessions: async () => {
      const cursor = get().sessionsNextCursor;
      if (cursor === '' || get().sessionsLoadingMore) return;
      set({ sessionsLoadingMore: true });
      try {
        const r = await sessionsApi.listSessions({ cursor, limit: SESSIONS_PAGE_SIZE });
        const prev = get().sessions;
        const seen = new Set(prev.map((x) => x.session_id));
        set({
          sessions: [...prev, ...r.items.filter((x) => !seen.has(x.session_id))],
          sessionsNextCursor: r.next_cursor,
          sessionsLoadingMore: false,
        });
      } catch {
        set({ sessionsLoadingMore: false });
      }
    },
  } satisfies Pick<
    SessionState,
    'sessions' | 'listFailCount' | 'sessionsNextCursor' | 'sessionsLoadingMore' | 'refreshSessions' | 'loadMoreSessions'
  >;

  const connectionDomain = {
    connected: false,
    reconnectCount: 0,
    reconnectTick: 0,
    setConnected: (connected: boolean) => set({ connected }),
    setReconnectCount: (n: number) => set({ reconnectCount: n }),
    bumpReconnect: () => set((s) => ({ reconnectTick: s.reconnectTick + 1 })),
  } satisfies Pick<
    SessionState,
    'connected' | 'reconnectCount' | 'reconnectTick' | 'setConnected' | 'setReconnectCount' | 'bumpReconnect'
  >;

  return {
    ...listDomain,
    ...connectionDomain,
    ...detailDomain(set, get),
    ...eventsDomain(set, get),
    ...queueDomain(set, get),
  };
});

// 实况报告增量归并（展示层选择器）单源在 ./detail，此处 re-export 保持对外导出不变。
export { liveReportText } from './detail';
