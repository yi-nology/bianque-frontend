// 评测案例 TSV 客户端预检单源（批702）：导入前在浏览器侧先做结构校验——
// 此前盲传后端，格式错误只在导入失败时报「导入失败」无行号，排障全靠猜。
// 列契约与 eval-golden/cases.tsv 同构（六列表，第 6 列可缺省）：
//   id / entry / host / input / hint / expect_routes
export interface EvalTsvCheck {
  ok: boolean;
  /** rows 非空数据行数（不含空行） */
  rows: number;
  /** ok=false 时的首个问题（带 1-based 行号）；ok=true 为空串 */
  error: string;
}

export function validateEvalTsv(tsv: string): EvalTsvCheck {
  const lines = tsv.split(/\r?\n/);
  let rows = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    if (!line.trim()) continue;
    rows++;
    const cols = line.split('\t');
    if (cols.length < 5 || cols.length > 6) {
      return { ok: false, rows, error: `第 ${i + 1} 行是 ${cols.length} 列（应为 5 或 6 列，tab 分隔）` };
    }
    if (!cols[0].trim()) {
      return { ok: false, rows, error: `第 ${i + 1} 行 id（第 1 列）为空` };
    }
    if (!cols[3].trim()) {
      return { ok: false, rows, error: `第 ${i + 1} 行 input（第 4 列）为空` };
    }
    if (cols.length === 6 && cols[5].trim() && !/^[A-Za-z0-9/_.-]+(;\s*[A-Za-z0-9/_.-]+)*$/.test(cols[5].trim())) {
      return { ok: false, rows, error: `第 ${i + 1} 行 expect_routes（第 6 列）应为路由 slug 或分号分隔的 slug 列表` };
    }
  }
  if (rows === 0) {
    return { ok: false, rows: 0, error: '内容为空：请粘贴或导入至少一行数据' };
  }
  return { ok: true, rows, error: '' };
}
