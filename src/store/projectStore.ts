// 项目空间前端状态（0.23）：侧栏项目手风琴 + 工作台 composer 项目选择的事实源。
// activeId = 新建会话的缺省项目（'none'=未归属；'proj-*'=具体项目；'all' 仅作历史
// 存储值的兼容态，按未归属处理）。持久化到 localStorage（本机偏好，与置顶组同款；
// 换设备不跟随）。侧栏列表本身不再按项目切片——手风琴一次展示全部项目分组。
import { create } from 'zustand';
import { listProjects } from '../api/projects';
import type { ProjectView } from '../types/api';
import { lsGetString, lsRemove, lsSetString } from '../utils/localStorage';

const ACTIVE_KEY = 'bianque_active_project';

export type ProjectFilter = 'all' | 'none' | string;

interface ProjectState {
  items: ProjectView[];
  activeId: ProjectFilter;
  loaded: boolean;
  /** load 首次拉取（挂载即调；失败静默——项目分组退化为「未归属」+「其他项目」）。 */
  load: () => Promise<void>;
  /** refresh 重新拉取并校正失联的 activeId。 */
  refresh: () => Promise<void>;
  setActive: (id: ProjectFilter) => void;
}

function initialActive(): ProjectFilter {
  const saved = lsGetString(ACTIVE_KEY);
  return saved && saved.trim() ? saved : 'none';
}

// 并发保护：侧栏与 composer 同时挂载时只发一发；完成后放行 refresh。
let loading = false;

export const useProjectStore = create<ProjectState>((set, get) => ({
  items: [],
  activeId: initialActive(),
  loaded: false,
  load: async () => {
    if (loading) return;
    loading = true;
    try {
      const r = await listProjects();
      const items = r.items ?? [];
      const active = get().activeId;
      // 项目被删/不可见：回落实体过滤，避免 composer 选着一个不存在的项目。
      const valid = active === 'all' || active === 'none' || items.some((p) => p.id === active);
      set({ items, loaded: true, ...(valid ? {} : { activeId: 'none' as ProjectFilter }) });
      if (!valid) lsRemove(ACTIVE_KEY);
    } catch {
      set({ loaded: true });
    } finally {
      loading = false;
    }
  },
  refresh: async () => {
    const r = await listProjects();
    const items = r.items ?? [];
    const active = get().activeId;
    const valid = active === 'all' || active === 'none' || items.some((p) => p.id === active);
    set({ items, loaded: true, ...(valid ? {} : { activeId: 'none' }) });
    if (!valid) lsRemove(ACTIVE_KEY);
  },
  setActive: (id) => {
    if (id === 'all' || id === 'none') lsRemove(ACTIVE_KEY);
    else lsSetString(ACTIVE_KEY, id);
    set({ activeId: id });
  },
}));

/** 新会话归属：all/none 都视为未归属（不传 project_id）。 */
export function projectIdForCreate(active: ProjectFilter): string | undefined {
  return active === 'all' || active === 'none' ? undefined : active;
}