// 管理操作审计页（批次二百七十一，admin-only；数据面=批266 bq_audit_log 哈希链）。
// 与「访问日志」（HTTP 行为面）互补：本页只收管理动作（设置/审批/凭证/角色/插件/
// 团队），链校验按钮给防篡改证明（genesis_anchored=完整链；false=保留清扫截断档）。
// 服务端分页（limit/offset；端点不回 total，按「满页即可能有下一页」翻页）。
import { Alert, AutoComplete, Button, DatePicker, Input, Space, Table, Tag, App as AntApp } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import type { Dayjs } from 'dayjs';
import { errMsg } from '../../api/client';
import { listAuditLogs, verifyAuditLog } from '../../api/audit';
import type { AuditLogItemView, VerifyAuditLogView } from '../../api/audit';
import { fmtDateTime } from '../../utils/datetime';
import { ErrorState } from '../shared/StateViews';

const PAGE = 50;

// 动作域 → Tag 色（域前缀即审计词表第一段；未知域默认灰）。
const ACTION_COLOR: Record<string, string> = {
  settings: 'purple',
  auth: 'blue',
  user: 'geekblue',
  credential: 'gold',
  approval: 'volcano',
  plugin: 'cyan',
  team: 'green',
};

// 已知动作族（ACTION_COLOR 键单源派生）→ 前缀筛选 AutoComplete 选项；其余前缀仍可自由输入。
const ACTION_PREFIX_OPTIONS = Object.keys(ACTION_COLOR).map((k) => ({ value: `${k}.`, label: `${k}.` }));

function prettyDetail(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function AuditLogsView() {
  const { message } = AntApp.useApp();
  const [items, setItems] = useState<AuditLogItemView[]>([]);
  const [loading, setLoading] = useState(false);
  const [actor, setActor] = useState('');
  const [actionPrefix, setActionPrefix] = useState('');
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [verify, setVerify] = useState<VerifyAuditLogView | null>(null);
  const [verifying, setVerifying] = useState(false);
  // 装载错误位（批 G2 错误态收敛）：此前 catch = setItems([]) + message.error——
  // toast 转瞬即逝且表体渲染成空态，失败与「还没有审计记录」不可分辨。现在失败
  // 落 loadError 渲染 ErrorState（错误面常驻可重试），成功装载清位。
  const [loadError, setLoadError] = useState('');

  const load = async (qOffset = offset, qActor = actor, qPrefix = actionPrefix, qRange = range) => {
    setLoading(true);
    try {
      const res = await listAuditLogs({
        actor: qActor,
        action_prefix: qPrefix,
        // 日期选择=自然日口径（与访问日志页同款）：from 起点 00:00 / to 终点 23:59:59.999
        from: qRange ? qRange[0].startOf('day').toISOString() : undefined,
        to: qRange ? qRange[1].endOf('day').toISOString() : undefined,
        limit: PAGE,
        offset: qOffset,
      });
      const rows = res.items ?? [];
      setItems(rows);
      setHasMore(rows.length === PAGE);
      setOffset(qOffset);
      setLoadError('');
    } catch (e) {
      setItems([]);
      setLoadError(errMsg(e, '审计日志加载失败'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runVerify = async () => {
    setVerifying(true);
    try {
      setVerify(await verifyAuditLog());
    } catch (e) {
      message.error(errMsg(e, '链校验失败'));
    } finally {
      setVerifying(false);
    }
  };

  const columns: ColumnsType<AuditLogItemView> = [
    { title: 'ID', dataIndex: 'id', width: 70 },
    { title: '时间', dataIndex: 'ts', width: 170, render: (v: string) => fmtDateTime(v) },
    { title: '操作者', dataIndex: 'actor', width: 130, ellipsis: true },
    {
      title: '动作',
      dataIndex: 'action',
      width: 210,
      render: (v: string) => <Tag color={ACTION_COLOR[v.split('.')[0]] ?? 'default'}>{v}</Tag>,
    },
    {
      // 列宽契约（批次四百七十二）：弹性列必须有显式 width，否则窄容器里被压成 0 宽。
      title: '资源',
      width: 220,
      ellipsis: true,
      render: (_, r) => (r.resource_type ? `${r.resource_type}:${r.resource_id}` : r.resource_id || '-'),
    },
    { title: 'IP', dataIndex: 'ip', width: 120, render: (v: string) => v || '-' },
  ];

  return (
    <div className="page">
      <Space style={{ marginBottom: 12 }} wrap>
        <Input
          allowClear
          placeholder="按操作者筛选"
          style={{ width: 180 }}
          onChange={(e) => setActor(e.target.value)}
          onPressEnter={() => void load(0)}
        />
        <AutoComplete
          allowClear
          options={ACTION_PREFIX_OPTIONS}
          filterOption
          placeholder="动作前缀（如 settings. / credential.）"
          style={{ width: 240 }}
          onChange={setActionPrefix}
        />
        <DatePicker.RangePicker
          value={range}
          onChange={(v) => {
            setRange(v as [Dayjs, Dayjs] | null);
            void load(0, actor, actionPrefix, (v as [Dayjs, Dayjs] | null) ?? null);
          }}
        />
        <Button type="primary" onClick={() => void load(0)}>
          查询
        </Button>
        <Button loading={verifying} onClick={() => void runVerify()}>
          链校验
        </Button>
      </Space>
      {verify && (
        <Alert
          style={{ marginBottom: 12 }}
          type={verify.ok ? 'success' : 'error'}
          showIcon
          message={
            verify.ok
              ? `链完整：${verify.checked} 行全数通过${verify.genesis_anchored ? '（含创世锚，完整证明）' : '（链头经保留清扫截断，自最早存活行起）'}`
              : `链断裂：首个断点 ID=${verify.first_broken_id}（已核 ${verify.checked} 行）——${verify.reason}`
          }
        />
      )}
      {loadError ? (
        /* 失败面独立成框（批 G2）：错误态替代空表——空态文案只属于真空列表 */
        <ErrorState title="审计日志加载失败" error={loadError} onRetry={() => void load(0)} />
      ) : (
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={items}
          pagination={false}
          scroll={{ x: 850 }}
          expandable={{
            expandedRowRender: (r) => (
              <div style={{ fontSize: 12 }}>
                <pre style={{ margin: '0 0 8px', whiteSpace: 'pre-wrap' }}>{prettyDetail(r.detail)}</pre>
                <div style={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>
                  prev_hash: {r.prev_hash}
                  <br />
                  hash: {r.hash}
                </div>
              </div>
            ),
          }}
          locale={{ emptyText: '暂无审计记录（管理动作发生后面开始积累）' }}
        />
      )}
      <Space style={{ marginTop: 12 }}>
        <Button disabled={offset === 0 || loading} onClick={() => void load(Math.max(0, offset - PAGE))}>
          上一页
        </Button>
        <span>
          第 {Math.floor(offset / PAGE) + 1} 页（offset {offset}）
        </span>
        <Button disabled={!hasMore || loading} onClick={() => void load(offset + PAGE)}>
          下一页
        </Button>
      </Space>
    </div>
  );
}
