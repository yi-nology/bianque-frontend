// 配置检查面板（LoopForge「画布 / 配置检查」视图对位）：
// 把右侧校验清单提升为可全宽浏览的独立视图——保存前阻断项、服务端校验结论
// 一屏可扫；每条可点击定位到画布节点/边（定位回调由编辑器注入）。
import { Alert, Badge, Button, Typography } from 'antd';
import { CheckCircleOutlined, SafetyCertificateOutlined, WarningOutlined } from '@ant-design/icons';

export interface ServerCheckView {
  ok: boolean;
  issues: string[];
  outline: string;
}

export interface ChainCheckPanelProps {
  problems: string[];
  serverCheck?: ServerCheckView | null;
  onLocate: (issue: string) => void;
  /** 返回画布（检查视图替换了画布工具栏，需显式出口）。 */
  onBack?: () => void;
}

export function ChainCheckPanel({ problems, serverCheck, onLocate, onBack }: ChainCheckPanelProps) {
  return (
    <div className="dag-check-main">
      <div className="dag-check-head">
        <span className="dag-check-title">
          <SafetyCertificateOutlined />
          配置检查
          {problems.length > 0 ? (
            <Badge count={problems.length} size="small" style={{ marginInlineStart: 6 }} />
          ) : (
            <span className="dag-check-ok"><CheckCircleOutlined /> 未发现问题</span>
          )}
        </span>
        <div className="dag-check-head-actions">
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            保存前预检；服务端仍会全量校验（含专家/工具/子链存在性）
          </Typography.Text>
          {onBack && (
            <Button size="small" onClick={onBack}>
              返回画布
            </Button>
          )}
        </div>
      </div>

      {problems.length === 0 ? (
        <div className="dag-check-empty">
          <CheckCircleOutlined />
          <b>结构校验通过</b>
          <span>没有阻止保存的问题；可继续编辑、导出 YAML 或保存。</span>
        </div>
      ) : (
        <div className="dag-check-grid">
          {problems.map((p, i) => (
            <button
              key={i}
              type="button"
              className="dag-check-item"
              onClick={() => onLocate(p)}
              title="点击定位到画布"
            >
              <WarningOutlined className="dag-check-item-icon" />
              <span>{p}</span>
            </button>
          ))}
        </div>
      )}

      {serverCheck &&
        (serverCheck.ok ? (
          <Alert
            type="success"
            showIcon
            className="dag-check-server"
            title="服务端校验通过，链结构如下"
            description={
              <pre className="mono" style={{ margin: 0, fontSize: 12, whiteSpace: 'pre-wrap' }}>
                {serverCheck.outline}
              </pre>
            }
          />
        ) : (
          <Alert
            type="error"
            showIcon
            className="dag-check-server"
            title="服务端校验未通过/有提示"
            description={
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {serverCheck.issues.map((iss, k) => (
                  <li key={k} style={{ fontSize: 12, cursor: 'pointer' }} onClick={() => onLocate(iss)}>
                    {iss}
                  </li>
                ))}
              </ul>
            }
          />
        ))}
    </div>
  );
}
