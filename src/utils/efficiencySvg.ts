// 效能报告 SVG 生成（M5-B2）：自包含（无外链/无脚本）单文件 SVG，供导出留档。
// 口径与页面一致（success_rate 仅已结算分母；取消独立列；耗时仅终态）。
import type { EfficiencyReportView } from '../types/api';

const esc = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

// 档位分布摘要（issue #5）：三套正交档位各自「值·计数」串，空列表省略。
const modeSummary = (list?: { value: string; sessions: number }[]): string =>
  (list ?? []).map((m) => `${m.value} ${m.sessions}`).join(' / ');

export function efficiencySVG(rep: EfficiencyReportView): string {
  const W = 960, H = 560, pad = 36;
  const buckets = rep.buckets ?? [];
  const chartTop = 150, chartH = 280;
  const maxSessions = Math.max(1, ...buckets.map((b) => b.sessions));
  const n = Math.max(1, buckets.length);
  const slot = (W - pad * 2) / n;
  const barW = Math.max(10, Math.min(56, slot * 0.56));
  const t = rep.totals;
  const bars = buckets
    .map((b, i) => {
      const h = Math.round((chartH * b.sessions) / maxSessions);
      const x = pad + slot * i + (slot - barW) / 2;
      const y = chartTop + chartH - h;
      return [
        `<rect x="${x.toFixed(1)}" y="${y}" width="${barW.toFixed(1)}" height="${Math.max(h, 1)}" fill="#1677ff" rx="4"/>`,
        `<text x="${(x + barW / 2).toFixed(1)}" y="${y - 6}" font-size="11" text-anchor="middle" fill="#333">${b.sessions}</text>`,
        `<text x="${(x + barW / 2).toFixed(1)}" y="${chartTop + chartH + 18}" font-size="10" text-anchor="middle" fill="#666">${esc(b.bucket)}</text>`,
        `<text x="${(x + barW / 2).toFixed(1)}" y="${chartTop + chartH + 32}" font-size="10" text-anchor="middle" fill="#8c8c8c">成功率 ${b.success_rate.toFixed(1)}%</text>`,
      ].join('');
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
<rect width="${W}" height="${H}" fill="#ffffff"/>
<text x="${pad}" y="52" font-size="22" font-weight="600" fill="#1f1f1f">效能报告 · 近 ${rep.days} 天（${esc(rep.bucket_unit)}）</text>
<text x="${pad}" y="76" font-size="12" fill="#8c8c8c">生成于 ${esc(rep.generated_at)} · success_rate 分母=已结算（成功+失败）；取消独立列；耗时仅终态会话</text>
<text x="${pad}" y="112" font-size="13" fill="#333">会话 ${t.sessions} · 成功 ${t.succeeded} · 失败 ${t.failed} · 取消 ${t.cancelled} · 成功率 ${t.success_rate.toFixed(1)}% · 人工决策 ${t.manual_decisions} · Token ${t.tokens} · 成本 $${t.cost_usd.toFixed(4)} · 均耗时 ${t.avg_duration_min}min</text>
<line x1="${pad}" y1="${chartTop + chartH + 2}" x2="${W - pad}" y2="${chartTop + chartH + 2}" stroke="#e8e8e8"/>
${bars}
<text x="${pad}" y="${H - 44}" font-size="11" fill="#666">档位分布（三套正交）：对话 ${esc(modeSummary(rep.conv_modes) || '—')} · 放行 ${esc(modeSummary(rep.policy_modes) || '—')} · 推理 ${esc(modeSummary(rep.thinking_modes) || '—')}</text>
<text x="${pad}" y="${H - 22}" font-size="11" fill="#8c8c8c">扁鹊 智能 · 效能报表（自包含 SVG，无外链依赖）</text>
</svg>`;
}