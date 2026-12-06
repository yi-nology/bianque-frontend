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
import { getChain, getChainVersions, publishChain, rollbackChain, type ChainRevisionView, type ChainVersionsView } from '../../api/chains';
import { EmptyState, ErrorState } from '../shared/StateViews';
import { fmtDateTime } from '../../utils/datetime';
import { diffLines } from '../../utils/lineDiff';
import { chainSpecDiffEmpty, diffChainSpec } from '../../utils/chainSpecDiff';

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
  // 漂移时线上内容（drifted ⇒ 取当前模板 spec 与已发布修订对比，不只显示一个布尔）。
  const [liveSpec, setLiveSpec] = useState('');

  const load = useCallback(async () => {
    if (!chainID) return;
    setLoading(true);
    try {
      const info = await getChainVersions(chainID);
      setInfo(info);
      setError('');
      if (info.drifted) {
        // 漂移详情是增强面：取不到不影响版本清单/发布回滚主流程。
        void getChain(chainID).then((t) => setLiveSpec(t.spec_yaml ?? '')).catch(() => setLiveSpec(''));
      } else {
        setLiveSpec('');
      }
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
  // #9 图结构语义摘要：节点/连线按 id 对齐的增删改（解析失败降级为仅文本 diff）。
  const specDiff = useMemo(() => {
    if (baseRev == null || cmpRev == null) return null;
    const find = (rev: number) => info?.revisions.find((r) => r.rev === rev)?.spec_yaml ?? '';
    return diffChainSpec(find(baseRev), find(cmpRev));
  }, [info, baseRev, cmpRev]);
  // 漂移对比：线上 spec ↔ 当前已发布修订（published_rev 缺省回落 baseRev）。
  const drift = useMemo(() => {
    if (!info?.drifted || !liveSpec) return null;
    const pubRev = info.published_rev > 0 ? info.published_rev : baseRev;
    if (pubRev == null) return null;
    const pub = info.revisions.find((r) => r.rev === pubRev)?.spec_yaml ?? '';
    return { spec: diffChainSpec(pub, liveSpec), lines: diffLines(pub, liveSpec) };
  }, [info, liveSpec, baseRev]);

  return (
    <Drawer title="工作流版本" width={720} open={open} onClose={onClose} destroyOnHidden>
      {error && !info ? (
        <ErrorState title="版本信息加载失败" error={error} onRetry={() => void load()} />
      ) : info && info.revisions.length === 0 ? (
        <EmptyState title="还没有修订" hint="在编辑器保存草稿后，这里会出现可发布的历史修订" />
      ) : (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {info?.drifted ? (
            <>
              <Alert
                type="warning"
                showIcon
                message="线上运行内容与已发布修订不一致（drifted）"
                description={
                  <div>
                    模板内容被版本面之外的途径修改过。请确认变更后用「发布」把某个修订切回线上，避免线上与版本历史脱节。
                    {drift && !drift.spec.parseError ? (
                      <Space wrap size={[6, 6]} style={{ marginTop: 6 }}>
                        {drift.spec.nodesAdded.length > 0 && <Tag color="green">线上节点 +{drift.spec.nodesAdded.length}</Tag>}
                        {drift.spec.nodesRemoved.length > 0 && <Tag color="red">线上节点 −{drift.spec.nodesRemoved.length}</Tag>}
                        {drift.spec.nodesChanged.length > 0 && <Tag color="gold">线上节点 ~{drift.spec.nodesChanged.length}</Tag>}
                        {drift.spec.edgesAdded.length > 0 && <Tag color="green">线上连线 +{drift.spec.edgesAdded.length}</Tag>}
                        {drift.spec.edgesRemoved.length > 0 && <Tag color="red">线上连线 −{drift.spec.edgesRemoved.length}</Tag>}
                        {drift.spec.edgesChanged.length > 0 && <Tag color="gold">线上连线 ~{drift.spec.edgesChanged.length}</Tag>}
                        {chainSpecDiffEmpty(drift.spec) && <Tag>图结构一致（仅字段差异）</Tag>}
                      </Space>
                    ) : null}
                  </div>
                }
              />
              {drift ? (
                <div data-testid="drift-diff">
                  {drift.spec.parseError ? (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      线上/已发布内容解析失败，仅可查看发布状态（{drift.spec.parseError.slice(0, 80)}）
                    </Typography.Text>
                  ) : (
                    <details>
                      <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--fn-text-secondary)' }}>
                        线上 ↔ 已发布逐行差异（+{drift.lines.added} / −{drift.lines.removed}）
                      </summary>
                      <pre
                        style={{
                          margin: '6px 0 0', maxHeight: 220, overflow: 'auto',
                          border: '1px solid var(--fn-border-secondary)', borderRadius: 8,
                          padding: '6px 0', fontSize: 12, lineHeight: '18px',
                        }}
                      >
                        {drift.lines.lines.map((ln, i) => (
                          <div
                            key={i}
                            style={{
                              whiteSpace: 'pre-wrap', padding: '0 8px',
                              background: ln.type === 'add' ? 'rgba(82,196,26,0.12)' : ln.type === 'del' ? 'rgba(255,77,79,0.12)' : undefined,
                            }}
                          >
                            <span style={{ color: 'var(--fn-text-quaternary)', userSelect: 'none' }}>
                              {String(ln.leftNo ?? '').padStart(4, ' ')} {String(ln.rightNo ?? '').padStart(4, ' ')}{' '}
                            </span>
                            {ln.type === 'add' ? '+' : ln.type === 'del' ? '−' : ' '} {ln.text}
                          </div>
                        ))}
                      </pre>
                    </details>
                  )}
                </div>
              ) : null}
            </>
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
              {specDiff && !specDiff.parseError ? (
                <Space wrap size={[6, 6]} style={{ marginBottom: 8 }} data-testid="spec-diff-summary">
                  {specDiff.nodesAdded.length > 0 && (
                    <Tag color="green" title={specDiff.nodesAdded.join('\n')}>节点 +{specDiff.nodesAdded.length}</Tag>
                  )}
                  {specDiff.nodesRemoved.length > 0 && (
                    <Tag color="red" title={specDiff.nodesRemoved.join('\n')}>节点 −{specDiff.nodesRemoved.length}</Tag>
                  )}
                  {specDiff.nodesChanged.length > 0 && (
                    <Tag color="gold" title={specDiff.nodesChanged.join('\n')}>节点 ~{specDiff.nodesChanged.length}</Tag>
                  )}
                  {specDiff.edgesAdded.length > 0 && (
                    <Tag color="green" title={specDiff.edgesAdded.join('\n')}>连线 +{specDiff.edgesAdded.length}</Tag>
                  )}
                  {specDiff.edgesRemoved.length > 0 && (
                    <Tag color="red" title={specDiff.edgesRemoved.join('\n')}>连线 −{specDiff.edgesRemoved.length}</Tag>
                  )}
                  {specDiff.edgesChanged.length > 0 && (
                    <Tag color="gold" title={specDiff.edgesChanged.join('\n')}>连线 ~{specDiff.edgesChanged.length}</Tag>
                  )}
                  {chainSpecDiffEmpty(specDiff) && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      图结构无增删改
                    </Typography.Text>
                  )}
                </Space>
              ) : null}
              {specDiff?.parseError ? (
                <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
                  节点/连线摘要不可用（{specDiff.parseError.slice(0, 80)}）；以下为逐行文本差异
                </Typography.Text>
              ) : null}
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