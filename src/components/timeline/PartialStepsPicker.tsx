// 部分放行步骤子集选择器（批F2 fix I-2 单源提取）：操作类审批卡（ApprovalCard）与
// 计划卡（PlanApprovalCard）共用同一交互与文案——勾选=仅放行所选步骤（其余执行期
// 确定性 SKIPPED 并在报告如实标注，引擎判据单源=审批行 approved_steps）；全选/全不选
// =全量放行（归一回落 undefined=wire 缺省，见 utils/approvedSteps.stepsToSubmit）。
// 调用方以 steps.length >= 2 门控显示（单步勾选无意义）；≥2 步但解析失败=区域隐藏。
import { Button, Checkbox, Typography } from 'antd';
import { stripStepOrdinal } from '../../utils/planReport';

export function PartialStepsPicker({ steps, selected, onChange }: { steps: string[]; selected: number[]; onChange: (next: number[]) => void }) {
  const partialMode = selected.length > 0;
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ marginBottom: 4 }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          部分放行（可选）：勾选=仅放行所选步骤（其余确定性跳过并在报告如实标注）；全不勾=批准全部步骤。
        </Typography.Text>
        <Button
          type="link"
          size="small"
          onClick={() => onChange(selected.length === steps.length ? [] : steps.map((_, i) => i + 1))}
          style={{ padding: '0 4px', fontSize: 12 }}
        >
          {selected.length === steps.length ? '清空' : '全选'}
        </Button>
      </div>
      <Checkbox.Group
        value={selected}
        onChange={(vs) => onChange(vs.map((v) => Number(v)).sort((x, y) => x - y))}
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 2 }}
      >
        {steps.map((stepText, i) => (
          <Checkbox key={i} value={i + 1} style={{ fontSize: 12, marginLeft: 0 }}>
            <span style={{ color: 'var(--fn-text-tertiary)' }}>{i + 1}.</span> {stripStepOrdinal(stepText)}
          </Checkbox>
        ))}
      </Checkbox.Group>
      {/* 批C5 fix（M-1）：全选经归一回落 undefined=全量放行，文案不得再称「部分放行」 */}
      {partialMode &&
        (selected.length === steps.length ? (
          <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 2 }}>
            已全选：等同批准全部步骤（全量放行，不按子集上报）。
          </Typography.Text>
        ) : (
          <Typography.Text type="warning" style={{ fontSize: 12, display: 'block', marginTop: 2 }}>
            部分放行模式：将只执行第 {selected.join('、')} 步。
          </Typography.Text>
        ))}
    </div>
  );
}
