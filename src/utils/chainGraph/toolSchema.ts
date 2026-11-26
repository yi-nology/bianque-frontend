// 工具入参 schema 解析单源（批702）：链编辑器工具节点的参数提示数据源。
// 数据来自 /mcp/probe 的 McpToolDetailView.input_schema（JSON Schema 原文）——
// 此前链编辑器参数行全盲打（参数名拼错只在运行期静默失败/落空）。
// 解析失败/空 schema 一律 null（提示是渐进增强，不阻塞编辑）。

export interface ToolSchemaProp {
  name: string;
  /** JSON Schema type（string/number/boolean/array/object；缺省=any） */
  type: string;
  description: string;
}

export interface ToolSchemaHint {
  /** required 名单（schema.required；未声明=空） */
  required: string[];
  /** properties 按声明序 */
  props: ToolSchemaProp[];
}

export function parseToolSchema(raw: string | undefined | null): ToolSchemaHint | null {
  if (!raw || !raw.trim()) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const root = obj as Record<string, unknown>;
  const required = Array.isArray(root.required) ? root.required.filter((r): r is string => typeof r === 'string') : [];
  const propsRaw = root.properties;
  if (!propsRaw || typeof propsRaw !== 'object' || Array.isArray(propsRaw)) {
    return required.length ? { required, props: [] } : null;
  }
  const props: ToolSchemaProp[] = Object.entries(propsRaw as Record<string, unknown>).map(([name, def]) => {
    const d = (def && typeof def === 'object' && !Array.isArray(def) ? def : {}) as Record<string, unknown>;
    return {
      name,
      type: typeof d.type === 'string' ? d.type : 'any',
      description: typeof d.description === 'string' ? d.description : '',
    };
  });
  if (!required.length && !props.length) return null;
  return { required, props };
}

// schemaHintText 参数行人话摘要（AutoComplete 选项副标签 / 必填提示行共用）：
//   host（string，必填）· 目标主机
export function schemaPropLabel(p: ToolSchemaProp, required: string[]): string {
  const parts = [`${p.name}（${p.type}${required.includes(p.name) ? '，必填' : ''}）`];
  if (p.description) parts.push(p.description);
  return parts.join(' · ');
}
