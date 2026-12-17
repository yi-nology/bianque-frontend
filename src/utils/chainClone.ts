// 工作流复制（LoopForge cloneWorkflow 对齐）：复制整份图定义为新 slug/名称，
// 以及导出 YAML 文件。纯前端复刻，复用既有 createChain / saveChainDraft。
import { dumpChainSpec, parseChainSpec } from './chainGraph';
import { CUSTOM_SLUG_RE } from '../components/chains/editor/constants';

export interface ChainClonePatch {
  slug: string;
  name: string;
  description: string;
}

/** 生成不冲突的副本 slug：`<源 slug>-copy`，已占用则追加 `-2`、`-3`…。 */
export function suggestCloneSlug(sourceSlug: string, existing: Iterable<string>): string {
  const taken = new Set(existing);
  const prefix = 'workflow/custom/';
  let base = sourceSlug.trim();
  if (!CUSTOM_SLUG_RE.test(base)) {
    const tail = base.split('/').filter(Boolean).pop() ?? 'workflow';
    const clean =
      tail
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48)
        .replace(/-+$/g, '') || 'workflow';
    base = `${prefix}${clean}`;
  }
  const first = `${base}-copy`;
  if (!taken.has(first)) return first;
  for (let i = 2; i < 1000; i += 1) {
    const next = `${base}-copy-${i}`;
    if (!taken.has(next)) return next;
  }
  return `${base}-copy-${Date.now()}`;
}

/** 在源工作流 YAML 上改写 slug/name/description（节点、连线与路由字段原样保留）。 */
export function cloneChainYAML(sourceYAML: string, patch: ChainClonePatch): string {
  const spec = parseChainSpec(sourceYAML);
  return dumpChainSpec({
    ...spec,
    slug: patch.slug.trim(),
    name: patch.name.trim(),
    description: patch.description.trim(),
  });
}

/** 导出文件名：slug 的非字母数字压成 '-'，例如 workflow/custom/a → workflow-custom-a.yaml。 */
export function chainExportFileName(slug: string): string {
  const clean = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${clean || 'workflow'}.yaml`;
}

/** 触发浏览器下载 YAML 文本（overview.ts downloadCSV 同款 Blob 通道，无 BOM）。 */
export function downloadChainYAML(slug: string, yaml: string): void {
  const blob = new Blob([yaml], { type: 'text/yaml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = chainExportFileName(slug);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
