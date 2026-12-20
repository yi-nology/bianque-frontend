// runTraceExport —— 运行轨迹导出纯函数单源（LoopForge downloadRunLogs 对齐）：
// 把轨迹行（时间/类型/级别/执行者/摘要）拼成可读文本，Blob 另存 .txt。
// 输入是**已投影的行模型**（投影函数 eventPreview/eventAgent 留在抽屉内——
// 它们是组件域的投影；本工具只管格式化与拼装）。
export interface TraceExportRow {
  at: string;
  type: string;
  level?: string;
  agent?: string;
  text: string;
}

export function buildTraceText(rows: TraceExportRow[]): string {
  const lines: string[] = [
    '# 扁鹊运行轨迹导出',
    `# 导出时间: ${new Date().toISOString()}`,
    `# 条目数: ${rows.length}`,
  ];
  for (const r of rows) {
    const lvl = r.level ? ` [${r.level}]` : '';
    const agent = r.agent ? ` ${r.agent}:` : '';
    const segs = r.text.split('\n');
    // 首行带行首前缀（可 grep），多行摘要的续行缩进挂后（保持行首格式不破）
    lines.push(`${r.at}${lvl} ${r.type}${agent} ${segs[0]}`);
    for (const cont of segs.slice(1)) lines.push(`    ${cont}`);
  }
  return lines.join('\n');
}

export function downloadTrace(rows: TraceExportRow[], filename: string): void {
  const blob = new Blob([buildTraceText(rows)], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
