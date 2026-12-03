// 定时任务运行历史（批681 从 AutomationEditView 提取）：编辑页 History tab 与列表页
// 「运行历史」Drawer 共用。5s 静默刷新（新拍/outcome 回写自己出现，不闪 loading）；
// 批681 追加「补跑」标记（预约锚点与实际触发相差 >5min，纯前端派生）。
import { App as AntApp, Button, Space, Spin, Table, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { errMsg } from '../../api/client';
import { useWorkflowsStore } from '../../store/workflowsStore';
import { fmtDateTime } from '../../utils/datetime';
import { AUTOMATION_OUTCOME_TAG, RUN_STATUS_TAG } from '../../utils/vocab';
import type { AutomationRunView } from '../../types/api';
import { isLateRun } from './automationListModel';

export function AutomationRunHistory({
  automationId,
  onOpenSession,
}: {
  automationId: string;
  onOpenSession: (sessionId: string) => void;
}) {
  const { message } = AntApp.useApp();
  const loadRuns = useWorkflowsStore((s) => s.loadRuns);
  const [runs, setRuns] = useState<AutomationRunView[]>([]);
  const [loading, setLoading] = useState(true);

  // 批622：停留本 tab 时每 5s 静默刷新（新拍/outcome 回写自己出现，不闪 loading）。
  useEffect(() => {
    let alive = true;
    const load = (silent: boolean) => {
      if (!silent) setLoading(true);
      void loadRuns(automationId)
        .then((r) => {
          if (alive) setRuns(r);
        })
        .catch((e) => {
          if (alive) message.error(errMsg(e, '运行历史加载失败'));
        })
        .finally(() => {
          if (alive && !silent) setLoading(false);
        });
    };
    load(false);
    const t = setInterval(() => load(true), 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [automationId, loadRuns, message]);

  return (
    <Spin spinning={loading}>
      <Table<AutomationRunView>
        size="small"
        rowKey="id"
        dataSource={runs}
        pagination={{ pageSize: 15 }}
        columns={[
          { title: '登记时间', dataIndex: 'created_at', width: 165, render: (v: string) => fmtDateTime(v) },
          {
            title: '拍',
            dataIndex: 'fire_ts',
            width: 170,
            render: (v: string, r) => (
              <Space size={4}>
                {r.manual ? <Tag color="geekblue">手动</Tag> : fmtDateTime(v)}
                {isLateRun(r) && <Tag>补跑</Tag>}
              </Space>
            ),
          },
          {
            title: '状态',
            dataIndex: 'status',
            width: 110,
            render: (v: string) => {
              const m = RUN_STATUS_TAG[v];
              return m ? <Tag color={m.color}>{m.label}</Tag> : <Tag>{v}</Tag>;
            },
          },
          {
            // 会话终态回写（批608 FR-12）：空=未回写，不显形误导。
            title: '结果',
            dataIndex: 'outcome',
            width: 100,
            render: (v: string) => {
              const m = AUTOMATION_OUTCOME_TAG[v];
              return m ? (
                <Tag color={m.color}>{m.label}</Tag>
              ) : (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  未回写
                </Typography.Text>
              );
            },
          },
          {
            title: '会话',
            dataIndex: 'session_id',
            render: (v: string) =>
              v ? (
                <Button size="small" type="link" style={{ padding: 0 }} onClick={() => onOpenSession(v)}>
                  {v}
                </Button>
              ) : (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  -
                </Typography.Text>
              ),
          },
          {
            // 拍级排障链路 ID（M6）：run→会话→日志同值；一键复制（截断展示+完整拷贝）。
            title: 'Trace',
            dataIndex: 'trace_id',
            width: 140,
            render: (v?: string) =>
              v ? (
                <Typography.Text
                  className="mono"
                  style={{ fontSize: 12 }}
                  title={v}
                  copyable={{ text: v, tooltips: ['复制 Trace', '已复制'] }}
                >
                  {v.slice(0, 10)}…
                </Typography.Text>
              ) : (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  -
                </Typography.Text>
              ),
          },
          { title: '说明', dataIndex: 'error', ellipsis: true, render: (v: string) => v || '-' },
        ]}
      />
    </Spin>
  );
}