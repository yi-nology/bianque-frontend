// 助手个人偏好前端缓存（LoopForge「AI 助手设置」对齐）：设置页保存后写入，
// 会话发送路径读 steer_on_send —— 生成中按偏好决定「排队」还是「立即发送（引导/接管）」，
// 避免每次发送都拉接口；身份切换/登出自动失效并重取。
import { create } from 'zustand';
import { getMyPreferences } from '../api/auth';
import type { UserPrefView } from '../types/api';

interface AssistantPrefState {
  pref: UserPrefView | null;
  identity: string;
  loaded: boolean;
  loading: boolean;
  /** 按登录身份加载偏好；同身份已加载/加载中不重复请求，身份变化强制重取。 */
  load: (identity: string) => Promise<void>;
  /** 设置页保存成功后即时回写（无需重新加载）。 */
  setPref: (pref: UserPrefView) => void;
  reset: () => void;
}

export const useAssistantPrefStore = create<AssistantPrefState>((set, get) => ({
  pref: null,
  identity: '',
  loaded: false,
  loading: false,
  load: async (identity) => {
    if (!identity) return;
    const cur = get();
    if (cur.identity === identity && (cur.loaded || cur.loading)) return;
    set({ identity, pref: null, loaded: false, loading: true });
    try {
      const pref = await getMyPreferences();
      if (get().identity !== identity) return; // 已切身份：丢弃过期响应
      set({ pref, loaded: true, loading: false });
    } catch {
      // 偏好是可选增强面：读失败不阻塞会话/发送；不标 loaded，下次 load 重试。
      if (get().identity === identity) set({ loading: false });
    }
  },
  setPref: (pref) => set({ pref, loaded: true, loading: false }),
  reset: () => set({ pref: null, identity: '', loaded: false, loading: false }),
}));
