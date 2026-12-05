// 工作流版本抽屉（M4-B，spec §6.1）：修订清单 + 发布/回滚 + 漂移显形。
//
// 语义（后端 M4-A/B）：
//   - 草稿保存只写修订行（运行时不受影响）；发布才把目标修订写回 template.Spec。
//   - drifted = 线上 Spec 哈希 ≠ 已发布修订哈希（直接改模板/DB 手改都会显形）。
//   - 回滚=发布历史修订（被取代的发布归档）。
import { Alert, App as AntApp, Button, Divider, Drawer, Popconfirm, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { errMsg } from '../../api/client';
import { getChainVersions, publishChain, rollbackChain, type ChainRevisionView, type ChainVersionsView } from '../../api/chains';
import { EmptyState, ErrorState } from '../shared/StateViews';
import { fmtDateTime } from '../../utils/datetime';
import { diffLines } from '../../utils/lineDiff';

const STATE_META: Record<string, { label: string; color: string }> = {
  draft: { label: '草稿', color: 'default' },
  published: { label: '已发布', color: 'green' },
  archived: { label: '历史', color: 'orange' },
};

export function ChainVersionsDrawer(props: { chainID: string; open: boolean; onClose: () => void }) {
  const { chainID, open, onClose } = props;
  const { message } = AntApp.useApp();
  const [info, setInfo] = useState<ChainVersionsView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyRev, setBusyRev] = useState<number | null>(null);
  // #9 版本对比：基线/对照双选（默认已发布 ↔ 最新修订）；spec 全文由版本面透出。
  const [baseRev, setBaseRev] = useState<number | null>(null);
  const [cmpRev, setCmpRev] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!chainID) return;
    setLoading(true);
    try {
      const info = await getChainVersions(chainID);
      setInfo(info);
      setError('');
      const revs = [...info.revisions].sort((a, b) => a.rev - b.rev);
      setBaseRev((cur) => {
        if (cur != null && revs.some((r) => r.rev === cur)) return cur;
        return info.published_rev > 0 ? info.published_rev : (revs[0]?.rev ?? null);
      });
      setCmpRev((cur) => {
        if (cur != null && revs.some((r) => r.rev === cur)) return cur;
        return revs[revs.length - 1]?.rev ?? null;
      });
    } catch (e) {
      setError(errMsg(e, '版本信息加载失败'));
    } finally {
      setLoading(false);
    }
  }, [chainID]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const doPublish = async (rev: number) => {
    setBusyRev(rev);
    try {
      setInfo(await publishChain(chainID, rev));
      message.success(`已发布修订 r${rev}`);
    } catch (e) {
      message.error(errMsg(e, '发布失败'));
    } finally {
      setBusyRev(null);
    }
  };

  const doRollback = async (rev: number) => {
    setBusyRev(rev);
    try {
      setInfo(await rollbackChain(chainID, rev));
      message.success(`已回滚并发布修订 r${rev}`);
    } catch (e) {
      message.error(errMsg(e, '回滚失败'));
    } finally {
      setBusyRev(null);
    }
  };

  const columns: ColumnsType<ChainRevisionView> = [
    { title: '修订', dataIndex: 'rev', width: 70, render: (v: number) => <span className="mono">r{v}</span> },
    {
      title: '状态', dataIndex: 'state', width: 90,
      render: (s: string) => <Tag color={STATE_META[s]?.color}>{STATE_META[s]?.label ?? s}</Tag>,
    },
    {
      title: '说明', dataIndex: 'note', ellipsis: true,
      render: (v?: string) => v || <Typography.Text type="secondary">—</Typography.Text>,
    },
    {
      title: '创建', width: 170,
      render: (_, r) => (
        <span style={{ fontSize: 12 }}>
          {fmtDateTime(r.created_at)}
          {r.created_by ? <Typography.Text type="secondary"> · {r.created_by}</Typography.Text> : null}
        </span>
      ),
    },
    {
      title: '操作', width: 150,
      render: (_, r) => (
        <Space size={4}>
          {r.state !== 'published' ? (
            <Popconfirm
              title={`发布修订 r${r.rev}？`}
              description="发布会把该修订内容切换为线上运行版本（运行中会话不受影响）。"
              okText="发布"
              cancelText="取消"
              onConfirm={() => void doPublish(r.rev)}
            >
              <Button size="small" type="primary" ghost loading={busyRev === r.rev}>
                发布
              </Button>
            </Popconfirm>
          ) : (
            <Tag color="green">当前发布</Tag>
          )}
          {r.state === 'archived' ? (
            <Popconfirm
              title={`回滚到 r${r.rev}？`}
              description="回滚=发布该历史修订；当前发布修订会被归档。"
              okText="回滚"
              cancelText="取消"
              onConfirm={() => void doRollback(r.rev)}
            >
              <Button size="small" loading={busyRev === r.rev}>回滚</Button>
            </Popconfirm>
          ) : null}
        </Space>
      ),
    },
  ];

  const revOptions = useMemo(
    () =>
      [...(info?.revisions ?? [])]
        .sort((a, b) => a.rev - b.rev)
        .map((r) => ({
          value: r.rev,
          label: `r${r.rev} · ${STATE_META[r.state]?.label ?? r.state}${r.note ? ` · ${r.note}` : ''}`,
        })),
    [info],
  );
  const diff = useMemo(() => {
    if (baseRev == null || cmpRev == null) return null;
    const find = (rev: number) => info?.revisions.find((r) => r.rev === rev)?.spec_yaml ?? '';
    return diffLines(find(baseRev), find(cmpRev));
  }, [info, baseRev, cmpRev]);

  return (
    <Drawer title="工作流版本" width={720} open={open} onClose={onClose} destroyOnHidden>
      {error && !info ? (
        <ErrorState title="版本信息加载失败" error={error} onRetry={() => void load()} />
      ) : info && info.revisions.length === 0 ? (
        <EmptyState title="还没有修订" hint="在编辑器保存草稿后，这里会出现可发布的历史修订" />
      ) : (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {info?.drifted ? (
            <Alert
              type="warning"
              showIcon
              message="线上运行内容与已发布修订不一致（drifted）"
              description="模板内容被版本面之外的途径修改过。请确认变更后用「发布」把某个修订切回线上，避免线上与版本历史脱节。"
            />
          ) : null}
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {info
              ? `当前发布：${info.published_rev > 0 ? `r${info.published_rev}` : '从未发布'}；live ${info.live_hash.slice(0, 12)}…`
              : '加载中…'}
          </Typography.Text>
          <Table
            size="small"
            rowKey="rev"
            loading={loading}
            columns={columns}
            dataSource={info?.revisions ?? []}
            pagination={false}
            scroll={{ x: 680 }}
          />
          {(info?.revisions.length ?? 0) >= 2 && (
            <div>
              <Divider style={{ margin: '4px 0 10px' }} />
              <Space wrap size={8} style={{ marginBottom: 8 }}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  版本对比
                </Typography.Text>
                <Select
                  size="small"
                  style={{ minWidth: 200 }}
                  value={baseRev ?? undefined}
                  options={revOptions}
                  onChange={(v) => setBaseRev(v)}
                />
                <span>↔</span>
                <Select
                  size="small"
                  style={{ minWidth: 200 }}
                  value={cmpRev ?? undefined}
                  options={revOptions}
                  onChange={(v) => setCmpRev(v)}
                />
                {diff && (
                  <Space size={6}>
                    <Typography.Text type="success" style={{ fontSize: 12 }}>
                      +{diff.added}
                    </Typography.Text>
                    <Typography.Text type="danger" style={{ fontSize: 12 }}>
                      −{diff.removed}
                    </Typography.Text>
                    {diff.degraded && (
                      <Typography.Text type="warning" style={{ fontSize: 11 }}>
                        行数过多，按整段替换展示
                      </Typography.Text>
                    )}
                  </Space>
                )}
              </Space>
              {diff && diff.added === 0 && diff.removed === 0 ? (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  两个修订内容一致
                </Typography.Text>
              ) : (
                <pre
                  data-testid="revision-diff"
                  style={{
                    margin: 0,
                    maxHeight: 340,
                    overflow: 'auto',
                    border: '1px solid var(--fn-border-secondary)',
                    borderRadius: 8,
                    padding: '6px 0',
                    fontSize: 12,
                    lineHeight: '18px',
                    background: 'var(--fn-bg-tertiary, transparent)',
                  }}
                >
                  {(diff?.lines ?? []).map((ln, i) => (
                    <div
                      key={i}
                      style={{
                        whiteSpace: 'pre-wrap',
                        padding: '0 8px',
                        background:
                          ln.type === 'add'
                            ? 'rgba(82,196,26,0.12)'
                            : ln.type === 'del'
                              ? 'rgba(255,77,79,0.12)'
                              : undefined,
                      }}
                    >
                      <span style={{ color: 'var(--fn-text-quaternary)', userSelect: 'none' }}>
                        {String(ln.leftNo ?? '').padStart(4, ' ')} {String(ln.rightNo ?? '').padStart(4, ' ')}{' '}
                      </span>
                      {ln.type === 'add' ? '+' : ln.type === 'del' ? '−' : ' '} {ln.text}
                    </div>
                  ))}
                </pre>
              )}
            </div>
          )}
        </Space>
      )}
    </Drawer>
  );
}