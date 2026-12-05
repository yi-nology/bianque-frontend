// 排队域切片（批E1）：运行中注入的 admitted 输入管理面前端面——queue API 早已在
// api/sessions（P2-3），此前 store 零消费、时间线零气泡，本切片是接线不是新建。
// 批H2 自 sessionStore.ts 按域迁入：函数体逐字未动，仅以工厂参数闭合 set/get。
import * as sessionsApi from '../../api/sessions';
import type { SessionGet, SessionSet, SessionState } from './types';

// ── 排队域内部件（批E1 fix）──
//
// ⚠️ 不做前端自动 promote（E1 首版做过，评审 C-1 撤销，裁定已入 ledger）：后端
// PromoteSessionInput repo 层守卫 status='running'（repo_session_input.go:206-209），
// 终态 promote 必回 4090/CONFLICT；且「终态+队列滞留」稳态在后端不存在（failed/
// timed_out 走 AbandonQueue、取消走 SettleSessionInputs、成功续跑回 created 不落
// 终态）——首版的 1.5s 定时器要么连发都不发、要么在过期状态竞态窗口（他端注入重开）
// 误杀刚开的新轮。排队的自动消费是**后端合同**（认领下一轮时 ConsumeSessionInputs
// 消费全队列），前端只做可见面：turn_ended 即刷排队面 + 手动「提前执行」（running
// 下真实可用）。

export function queueDomain(
  set: SessionSet,
  get: SessionGet,
): Pick<SessionState, 'queueItems' | 'queueLoading' | 'queueError' | 'loadQueue' | 'promoteQueue' | 'removeQueue' | 'editQueue'> {
  return {
    queueItems: [],
    queueLoading: false,
    queueError: false,

    // ── 排队域动作（批E1）──
    // 接线既有 api/sessions 排队三端点（P2-3）；loadQueue 失败落 queueError 显式降级
    // 不打崩调用方；promote/remove 成功即重载（回刷判据单源），失败原样上抛——无自动
    // 续跑路径（E1 fix 已撤销前端自动 promote，见上方排队域内部件注释），气泡按钮
    // 路径由 QueueCard 按机器码分派提示（store 不持 toast）。
    loadQueue: async (sid) => {
      set({ queueLoading: true });
      try {
        const r = await sessionsApi.listSessionQueue(sid);
        if (get().selectedId !== sid) return; // 切会话守卫：回包迟到不串台
        set({ queueItems: r.items ?? [], queueLoading: false, queueError: false });
      } catch {
        if (get().selectedId === sid) set({ queueLoading: false, queueError: true });
      }
    },

    promoteQueue: async (sid, inputID) => {
      await sessionsApi.promoteQueueItem(sid, inputID);
      await get().loadQueue(sid);
    },

    removeQueue: async (sid, inputID) => {
      await sessionsApi.deleteQueueItem(sid, inputID);
      await get().loadQueue(sid);
    },

    // 编辑/引导（#10）：先落新文本；steer=true 服务端同一行接管 + ErrSteered 中止当前轮。
    editQueue: async (sid, inputID, text, steer) => {
      await sessionsApi.updateQueueItem(sid, inputID, text, steer);
      await get().loadQueue(sid);
    },
  };
}
