// 总览页展示工具（批次一百五十八，行业差距清偿）：同环比差值/时长人读/CSV 导出。
// CSV 为纯客户端产物（当前段已加载数据直出，零后端零依赖，批一百四十四打印导出同思路）。

// pctDelta 同环比百分比变化（cur vs prev）；prev 为 0/非数值时返回 null（无可比基线）。
export function pctDelta(cur: number, prev: number): number | null {
  if (!Number.isFinite(cur) || !Number.isFinite(prev) || prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

// fmtDurMin 分钟人读：<90min 显示「N 分」，否则「x.x 小时」。
export function fmtDurMin(min: number): string {
  if (!Number.isFinite(min) || min <= 0) return '—';
  if (min < 90) return `${Math.round(min)} 分`;
  return `${(min / 60).toFixed(1)} 小时`;
}

// toCSV 二维表转 CSV 文本（RFC 4180 引号转义 + CRLF；调用方负责加 BOM）。
export function toCSV(headers: string[], rows: (string | number)[][]): string {
  const esc = (v: string | number): string => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
}

// downloadCSV 触发浏览器下载（BOM 前缀保 Excel 打开中文不乱码）。
export function downloadCSV(filename: string, csv: string): void {
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ── HTML 用量报告导出（LoopForge exportObsReport/buildObsReportHTML 对齐，R7）──
// 自包含单文件 HTML（内联样式零依赖）：头部元信息 + 汇总 chips + 四张表（按日/
// 创建者/团队/模型）。可分发给无平台账号的人（邮件/归档），CSV 面向二次加工、
// HTML 面向人读——两种载体各管一边。
import type { UsageReportView } from '../types/api/overview';

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function buildUsageReportHTML(report: UsageReportView): string {
  const totalSessions = report.daily.reduce((acc, d) => acc + d.sessions, 0);
  const totalTokens = report.by_model.reduce((acc, m) => acc + m.prompt_tokens + m.completion_tokens, 0);
  const totalCost = report.by_model.reduce((acc, m) => acc + (m.cost_usd ?? 0), 0);
  const stamp = new Date().toISOString().slice(0, 10);
  const row = (cells: (string | number)[]): string =>
    `<tr>${cells.map((c) => `<td>${escHtml(String(c))}</td>`).join('')}</tr>`;
  const table = (title: string, head: string[], body: (string | number)[][]): string =>
    body.length === 0
      ? `<h2>${escHtml(title)}</h2><p class="muted">窗口内无数据</p>`
      : `<h2>${escHtml(title)}</h2><table><thead><tr>${head.map((h) => `<th>${escHtml(h)}</th>`).join('')}</tr></thead><tbody>${body.map(row).join('')}</tbody></table>`;
  return `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>扁鹊用量报告 ${stamp}</title>
<style>
 body{font-family:system-ui,-apple-system,'PingFang SC',sans-serif;margin:32px auto;max-width:860px;color:#1c1f23}
 h1{font-size:22px;margin:0 0 4px} h2{font-size:16px;margin:24px 0 8px}
 .meta{color:#6b7280;font-size:13px;margin-bottom:16px}
 .chips{display:flex;gap:12px;flex-wrap:wrap;margin:12px 0}
 .chip{background:#f3f4f6;border-radius:8px;padding:10px 14px;font-size:13px}
 .chip b{display:block;font-size:20px;margin-top:2px}
 table{border-collapse:collapse;width:100%;font-size:13px}
 th,td{border-bottom:1px solid #e5e7eb;padding:6px 8px;text-align:left}
 th{color:#6b7280;font-weight:500}
 .muted{color:#6b7280}
</style></head><body>
<h1>扁鹊 · 用量报告</h1>
<div class="meta">窗口 ${report.days} 天 · 生成于 ${escHtml(report.generated_at)} · 未配价调用 ${report.unpriced_calls} 次</div>
<div class="chips">
 <div class="chip">会话<b>${totalSessions}</b></div>
 <div class="chip">Tokens<b>${totalTokens.toLocaleString()}</b></div>
 <div class="chip">成本 USD<b>${totalCost.toFixed(2)}</b></div>
</div>
${table('按日', ['日期', '会话', '失败', '诊断时长(min)', 'Tokens', '成本 USD'], report.daily.map((d) => [d.date, d.sessions, d.failed ?? 0, Math.round(d.duration_min ?? 0), d.prompt_tokens + d.completion_tokens, d.cost_usd.toFixed(4)]))}
${table('按创建者', ['创建者', '会话', 'Tokens', '成本 USD'], report.by_creator.map((c) => [c.creator, c.sessions, c.prompt_tokens + c.completion_tokens, c.cost_usd.toFixed(4)]))}
${table('按团队', ['团队', '会话', 'Tokens', '成本 USD'], (report.by_team ?? []).map((t) => [t.team, t.sessions, t.prompt_tokens + t.completion_tokens, t.cost_usd.toFixed(4)]))}
${table('按模型', ['模型', '调用', '平均耗时 ms', 'Tokens', '成本 USD'], report.by_model.map((m) => [m.model, m.calls, m.avg_ms ?? 0, m.prompt_tokens + m.completion_tokens, (m.cost_usd ?? 0).toFixed(4)]))}
<p class="muted" style="margin-top:24px">本报告由扁鹊平台导出，数据口径与控制台总览一致。</p>
</body></html>`;
}
