// 逐行 diff（#9 工作流版本对比）：LCS 最小编辑脚本，输出 same/add/del 三态行。
//
// 只服务版本抽屉的双修订 YAML 对比（文本量小），不做字符级 diff/词级高亮；
// 行数超上限时退回「整段替换」两段展示（避免 O(n*m) 内存失控）。

export type DiffLineType = 'same' | 'add' | 'del';

export interface DiffLine {
  type: DiffLineType;
  text: string;
  /** 左（基线）行号，add 行为空 */
  leftNo?: number;
  /** 右（对照）行号，del 行为空 */
  rightNo?: number;
}

export interface DiffResult {
  lines: DiffLine[];
  added: number;
  removed: number;
  /** true=行数超上限，退回整段替换（非最小编辑脚本） */
  degraded: boolean;
}

const MAX_DIFF_LINES = 2000;

function splitLines(s: string): string[] {
  if (s === '') return [];
  return s.replace(/\r\n/g, '\n').split('\n');
}

export function diffLines(leftText: string, rightText: string): DiffResult {
  const a = splitLines(leftText);
  const b = splitLines(rightText);
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) {
    const lines: DiffLine[] = [];
    a.forEach((t, i) => lines.push({ type: 'del', text: t, leftNo: i + 1 }));
    b.forEach((t, i) => lines.push({ type: 'add', text: t, rightNo: i + 1 }));
    return { lines, added: b.length, removed: a.length, degraded: true };
  }
  // LCS 长度表（(n+1)*(m+1)）。
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let added = 0;
  let removed = 0;
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({ type: 'same', text: a[i], leftNo: i + 1, rightNo: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'del', text: a[i], leftNo: i + 1 });
      removed++;
      i++;
    } else {
      lines.push({ type: 'add', text: b[j], rightNo: j + 1 });
      added++;
      j++;
    }
  }
  while (i < n) {
    lines.push({ type: 'del', text: a[i], leftNo: i + 1 });
    removed++;
    i++;
  }
  while (j < m) {
    lines.push({ type: 'add', text: b[j], rightNo: j + 1 });
    added++;
    j++;
  }
  return { lines, added, removed, degraded: false };
}