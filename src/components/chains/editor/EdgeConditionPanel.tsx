// 选中边的条件编辑（edge.when / edge.default；模型与引擎早已支持，此前只有 YAML 面）。
//
// 语义：when 与 default 互斥——条件边只在判定命中时激活；兜底边在同端口所有
// 条件边都未命中时才激活。无条件边（两者皆空）是普通控制流。
import { AutoComplete, Input, Segmented, Select, Space, Typography } from 'antd';
import { whenValueFromText, whenValueToText } from '../../../utils/chainGraph';
import type { GraphEdgeVM, GraphNodeVM, GraphWhenVM } from '../../../utils/chainGraph';
import { useVarKeys } from '../../../utils/chainGraph/varKeysContext';
import { whenFieldOptions } from './whenOptions';

export type EdgeConditionMode = 'none' | 'when' | 'default';

export interface EdgeConditionPanelProps {
  edge: GraphEdgeVM;
  source?: GraphNodeVM | null;
  onChange: (patch: { when?: GraphWhenVM; default?: boolean }) => void;
}

const OP_OPTIONS = [
  { value: 'eq', label: '等于 eq' },
  { value: 'ne', label: '不等于 ne' },
  { value: 'in', label: '属于 in（逗号分隔）' },
  { value: 'contains', label: '包含 contains（逗号分隔）' },
];

export function edgeMode(edge: GraphEdgeVM): EdgeConditionMode {
  if (edge.default === true) return 'default';
  if (edge.when) return 'when';
  return 'none';
}

export function EdgeConditionPanel({ edge, source, onChange }: EdgeConditionPanelProps) {
  const varKeys = useVarKeys();
  const mode = edgeMode(edge);
  const when = edge.when;
  const fieldOptions = whenFieldOptions(source ? [source] : [], varKeys);

  const setMode = (m: EdgeConditionMode): void => {
    if (m === 'none') return onChange({});
    if (m === 'default') return onChange({ default: true });
    return onChange({ when: { field: '', op: 'eq', value: '' } });
  };
  const patch = (next: Partial<GraphWhenVM>): void => {
    onChange({ when: { field: when?.field ?? '', op: when?.op ?? 'eq', value: when?.value ?? '', ...next } });
  };

  return (
    <div className="edge-cond">
      <Typography.Text strong style={{ fontSize: 12 }}>
        激活条件
      </Typography.Text>
      <Segmented
        size="small"
        block
        value={mode}
        onChange={(v) => setMode(v as EdgeConditionMode)}
        options={[
          { value: 'none', label: '无条件' },
          { value: 'when', label: '条件' },
          { value: 'default', label: '兜底' },
        ]}
      />
      {mode === 'when' && (
        <Space orientation="vertical" size={6} style={{ width: '100%' }}>
          <AutoComplete
            size="small"
            style={{ width: '100%' }}
            value={when?.field ?? ''}
            options={fieldOptions}
            placeholder="判定域，如 n1.output.confidence"
            onChange={(v) => patch({ field: v })}
          />
          <Space.Compact style={{ width: '100%' }}>
            <Select
              size="small"
              style={{ width: 170 }}
              value={when?.op ?? 'eq'}
              options={OP_OPTIONS}
              onChange={(op) => patch({ op, value: whenValueFromText(op, whenValueToText(when?.value)) })}
            />
            <Input
              size="small"
              value={whenValueToText(when?.value)}
              placeholder={when?.op === 'in' || when?.op === 'contains' ? 'a, b, c' : '比较值'}
              onChange={(e) => patch({ value: whenValueFromText(when?.op ?? 'eq', e.target.value) })}
            />
          </Space.Compact>
          <Input
            size="small"
            value={when?.pointer ?? ''}
            placeholder="JSON Pointer（可选，如 /severity；以 / 开头）"
            onChange={(e) => patch({ pointer: e.target.value })}
          />
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            判定域取本边上游节点产物（如 n1.output.confidence）；命中才激活该边。
          </Typography.Text>
        </Space>
      )}
      {mode === 'default' && (
        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          同端口所有条件边都未命中时才激活（兜底）；与条件互斥。
        </Typography.Text>
      )}
      {mode === 'none' && (
        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          普通控制流：上游成功后即激活，不判定。
        </Typography.Text>
      )}
    </div>
  );
}
