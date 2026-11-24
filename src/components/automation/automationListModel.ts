// 定时任务列表纯模型（批681）：搜索/排序/健康条/补跑判定/批量汇总。
// 全纯函数、无 React 依赖——列表页只做渲染与事件接线，口径集中在这里单测钉住。
import type { AutomationRunView, AutomationView } from '../../types/api';

export type AutomationSort = 'next' | 'recent' | 'created' | 'title';

/** 搜索标题与指令（大小写不敏感；空白查询=不过滤）。 */
export function filterAutomations(list: AutomationView[], query: string): AutomationView[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter(
    (a) => (a.title ?? '').toLowerCase().includes(q) || (a.input ?? '').toLowerCase().includes(q),
  );
}

function timeOf(s: string | undefined): number {
  if (!s) return 0;
  const t = Date.parse(s);
  return Number.isNaN(t) ? 0 : t;
}

/**
 * 排序：next=下次运行升序（空值排后，再按创建倒序）；recent=最近运行倒序；
 * created=创建倒序；title=本地化字典序。不修改入参。
 */
export function sortAutomations(list: AutomationView[], sort: AutomationSort): AutomationView[] {
  const out = [...list];
  switch (sort) {
    case 'next':
      out.sort((a, b) => {
        const an = a.next_run_at ? timeOf(a.next_run_at) : Number.POSITIVE_INFINITY;
        const bn = b.next_run_at ? timeOf(b.next_run_at) : Number.POSITIVE_INFINITY;
        if (an !== bn) return an - bn;
        return timeOf(b.created_at) - timeOf(a.created_at);
      });
      break;
    case 'recent':
      out.sort(
        (a, b) => timeOf(b.last_run_at) - timeOf(a.last_run_at) || timeOf(b.created_at) - timeOf(a.created_at),
      );
      break;
    case 'created':
      out.sort((a, b) => timeOf(b.created_at) - timeOf(a.created_at));
      break;
    case 'title':
      out.sort((a, b) => (a.title ?? '').localeCompare(b.title ?? '', 'zh-Hans-CN'));
      break;
  }
  return out;
}

/** 健康色点：ok 成功 / failed 失败 / review 待复核 / skipped 重叠跳过 / enqueue 建会话失败 / pending 进行中。 */
export type HealthDot = 'ok' | 'failed' | 'review' | 'skipped' | 'pending' | 'enqueue';

function dotOf(r: AutomationRunView): HealthDot {
  if (r.status === 'skipped_overlap') return 'skipped';
  if (r.status === 'failed_enqueue') return 'enqueue';
  if (r.outcome === 'failed') return 'failed';
  if (r.outcome === 'needs_review') return 'review';
  if (r.outcome === 'succeeded') return 'ok';
  return 'pending';
}

/** 最近运行色点（旧→新，最多 5 个）。后端 recent_runs 是 id DESC（新→旧）。 */
export function healthDots(a: AutomationView): HealthDot[] {
  const runs = a.recent_runs ?? [];
  return [...runs].reverse().slice(-5).map(dotOf);
}

/** 补跑判定：预约锚点与实际触发相差 >5min（手动拍无 fire_ts，不算补跑）。 */
export function isLateRun(r: AutomationRunView): boolean {
  if (!r.fire_ts) return false;
  const fire = Date.parse(r.fire_ts);
  const created = Date.parse(r.created_at);
  if (Number.isNaN(fire) || Number.isNaN(created)) return false;
  return created - fire > 5 * 60 * 1000;
}

export interface BulkResult {
  ok: number;
  failed: number;
}

/** 批量动作串行执行 + 汇总（不中断：单条失败不影响其余）。 */
export async function runBulk(ids: string[], fn: (id: string) => Promise<unknown>): Promise<BulkResult> {
  let ok = 0;
  let failed = 0;
  for (const id of ids) {
    try {
      await fn(id);
      ok += 1;
    } catch {
      failed += 1;
    }
  }
  return { ok, failed };
}