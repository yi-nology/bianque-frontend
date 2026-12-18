// 运行详情 · 工作区页签（LoopForge run detail「工作区」对位）：
// 两个只读子视图（复用既有 workspace 端点，零新增 IDL）：
//   ① 目标机改动——terminalx 写前落盘归档的旧内容 × 现读新内容 → diff；
//   ② 文件浏览——目标主机只读目录树/文件预览（listWorkspaceFiles / readWorkspaceFile）。
// 工作区 = 目标主机文件系统视图，与平台侧「产物」分域；权限 console.workspace（admin|user）。
import { Alert, Button, Modal, Segmented, Space, Spin, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { FileOutlined, FolderOutlined, LinkOutlined, ReloadOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useState } from 'react';
import { errMsg } from '../../api/client';
import {
  listWorkspaceChanges,
  listWorkspaceFiles,
  readWorkspaceChange,
  readWorkspaceFile,
  type ReadWorkspaceFileView,
  type WorkspaceChangeView,
  type WorkspaceEntry,
} from '../../api/workspace';
import { humanSize } from '../../api/artifacts';
import { diffLines, type DiffResult } from '../workbench/diff/diffLines';

type WorkspaceMode = 'changes' | 'files';

function toDateTime(unixSec: number): string {
  if (!Number.isFinite(unixSec) || unixSec <= 0) return '—';
  const d = new Date(unixSec * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function parentPath(p: string): string {
  const cur = (p || '/').replace(/\/+$/, '') || '/';
  if (cur === '/') return '/';
  const idx = cur.lastIndexOf('/');
  return idx <= 0 ? '/' : cur.slice(0, idx);
}

function DiffBody({ diff }: { diff: DiffResult }) {
  return (
    <div className="changes-diff">
      {diff.degraded && (
        <div className="changes-degraded">
          <Tooltip title="两侧行数超过差异算法阈值，已降级为整块替换（粗但正确）">
            <Tag color="orange">已降级</Tag>
          </Tooltip>
        </div>
      )}
      {diff.lines.map((l, i) => (
        <div key={i} className={`changes-line changes-line-${l.type}`}>
          <span className="changes-no mono">{l.oldNo ?? ''}</span>
          <span className="changes-no mono">{l.newNo ?? ''}</span>
          <span className="changes-sign mono">
            {l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '}
          </span>
          <span className="changes-text mono">{l.text}</span>
        </div>
      ))}
    </div>
  );
}

export function RunWorkspaceTab({ sessionId }: { sessionId: string }) {
  const [mode, setMode] = useState<WorkspaceMode>('changes');

  // ── 目标机改动 ──
  const [changes, setChanges] = useState<WorkspaceChangeView[]>([]);
  const [archiveOn, setArchiveOn] = useState(true);
  const [changesLoading, setChangesLoading] = useState(false);
  const [changesErr, setChangesErr] = useState('');
  const [selRef, setSelRef] = useState<string | null>(null);
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffErr, setDiffErr] = useState('');

  // ── 文件浏览 ──
  const [path, setPath] = useState('/');
  const [entries, setEntries] = useState<WorkspaceEntry[]>([]);
  const [wsHost, setWsHost] = useState('');
  const [wsNote, setWsNote] = useState('');
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesErr, setFilesErr] = useState('');
  const [preview, setPreview] = useState<{ entry: WorkspaceEntry; data: ReadWorkspaceFileView | null } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewErr, setPreviewErr] = useState('');

  useEffect(() => {
    setChanges([]);
    setSelRef(null);
    setDiff(null);
    setChangesErr('');
    setPath('/');
    setEntries([]);
    setFilesErr('');
    setPreview(null);
  }, [sessionId]);

  const loadChanges = useCallback(async () => {
    if (!sessionId) return;
    setChangesLoading(true);
    setChangesErr('');
    try {
      const r = await listWorkspaceChanges(sessionId);
      setChanges(r.changes ?? []);
      setArchiveOn(r.enabled !== false);
      setSelRef((prev) => {
        if (prev && (r.changes ?? []).some((c) => c.ref === prev)) return prev;
        return (r.changes ?? [])[0]?.ref ?? null;
      });
    } catch (e) {
      setChangesErr(errMsg(e, '目标机改动加载失败'));
    } finally {
      setChangesLoading(false);
    }
  }, [sessionId]);

  const loadFiles = useCallback(async (dir: string) => {
    if (!sessionId) return;
    setFilesLoading(true);
    setFilesErr('');
    try {
      const r = await listWorkspaceFiles(sessionId, dir);
      setEntries(r.entries ?? []);
      setWsHost(r.host ?? '');
      setWsNote(r.note ?? '');
    } catch (e) {
      setEntries([]);
      setFilesErr(errMsg(e, '目标机目录加载失败'));
    } finally {
      setFilesLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    if (sessionId && mode === 'changes') void loadChanges();
  }, [sessionId, mode, loadChanges]);

  useEffect(() => {
    if (sessionId && mode === 'files') void loadFiles(path);
  }, [sessionId, mode, path, loadFiles]);

  // 选中一条改动 → 取归档旧内容 + 现读新内容 → 算 diff。
  useEffect(() => {
    if (!sessionId || !selRef) {
      setDiff(null);
      setDiffErr('');
      return;
    }
    const ch = changes.find((c) => c.ref === selRef);
    if (!ch) return;
    let alive = true;
    setDiffLoading(true);
    setDiffErr('');
    Promise.all([readWorkspaceChange(sessionId, selRef), readWorkspaceFile(sessionId, ch.path)])
      .then(([oldR, newR]) => {
        if (!alive) return;
        if (oldR.truncated || newR.binary) {
          setDiff(null);
          setDiffErr(
            oldR.truncated
              ? '改前内容过大未留全文（仅留标记）——无法计算差异'
              : '目标文件是二进制——不做文本差异',
          );
          return;
        }
        setDiff(diffLines(oldR.content ?? '', newR.content ?? ''));
      })
      .catch((e) => {
        if (!alive) return;
        setDiff(null);
        setDiffErr(errMsg(e, '差异读取失败（目标文件可能已删除或主机不可达）'));
      })
      .finally(() => {
        if (alive) setDiffLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [sessionId, selRef, changes]);

  const openFile = async (entry: WorkspaceEntry) => {
    setPreview({ entry, data: null });
    setPreviewErr('');
    setPreviewLoading(true);
    try {
      const r = await readWorkspaceFile(sessionId, entry.path);
      setPreview({ entry, data: r });
    } catch (e) {
      setPreviewErr(errMsg(e, '目标机文件读取失败'));
    } finally {
      setPreviewLoading(false);
    }
  };

  const changeColumns: ColumnsType<WorkspaceChangeView> = [
    {
      title: '文件路径',
      dataIndex: 'path',
      ellipsis: true,
      render: (v: string, r) => (
        <Space size={6}>
          <span className="mono">{v}</span>
          {r.truncated ? <Tag color="orange" style={{ marginInlineEnd: 0 }}>改前过大</Tag> : null}
        </Space>
      ),
    },
    { title: '主机', dataIndex: 'host', width: 120, ellipsis: true, render: (v: string) => v || '本机' },
    { title: '改动时刻', dataIndex: 'changed_at', width: 150, render: (v: number) => toDateTime(v) },
    { title: '改前大小', dataIndex: 'size', width: 100, render: (v: number) => humanSize(v || 0) },
    {
      title: '操作',
      width: 100,
      render: (_, r) => (
        <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setSelRef(r.ref)}>
          查看差异
        </Button>
      ),
    },
  ];

  const fileColumns: ColumnsType<WorkspaceEntry> = [
    {
      title: '名称',
      dataIndex: 'name',
      ellipsis: true,
      render: (v: string, e) => {
        const icon = e.type === 'dir' ? <FolderOutlined /> : e.type === 'link' ? <LinkOutlined /> : <FileOutlined />;
        return (
          <Button
            size="small"
            type="link"
            style={{ padding: 0, height: 'auto' }}
            onClick={() => (e.type === 'dir' ? setPath(e.path) : void openFile(e))}
          >
            <Space size={4}>
              {icon}
              <span className={e.type === 'dir' ? undefined : 'mono'}>{v}</span>
            </Space>
          </Button>
        );
      },
    },
    { title: '类型', dataIndex: 'type', width: 80 },
    { title: '大小', dataIndex: 'size', width: 90, render: (v: number, e) => (e.type === 'dir' ? '—' : humanSize(v || 0)) },
    { title: '权限', dataIndex: 'mode', width: 110, render: (v: string) => <span className="mono">{v}</span> },
    { title: '属主', dataIndex: 'owner', width: 100, ellipsis: true, render: (v: string) => v || '—' },
    { title: '修改时间', dataIndex: 'modified_at', width: 150, ellipsis: true, render: (v: string) => v || '—' },
  ];

  const selectedChange = changes.find((c) => c.ref === selRef) ?? null;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <Segmented
          size="small"
          value={mode}
          onChange={(v) => setMode(v as WorkspaceMode)}
          options={[
            { value: 'changes', label: '目标机改动' },
            { value: 'files', label: '文件浏览' },
          ]}
        />
        <Space size={6} wrap>
          {mode === 'files' ? (
            <>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {wsHost || '本机'} · <span className="mono">{path}</span>
              </Typography.Text>
              <Button size="small" disabled={path === '/'} onClick={() => setPath(parentPath(path))}>
                上一级
              </Button>
            </>
          ) : null}
          <Button
            size="small"
            icon={<ReloadOutlined />}
            loading={mode === 'changes' ? changesLoading : filesLoading}
            onClick={() => (mode === 'changes' ? void loadChanges() : void loadFiles(path))}
          >
            刷新
          </Button>
        </Space>
      </div>
      <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
        {mode === 'changes'
          ? '目标机改动 = Agent 在目标主机改写文件前的旧内容归档 × 现读新内容差异（改前内容不进 LLM 上下文）。'
          : '文件浏览 = 目标主机文件系统只读视图（写操作仍走受审命令通道/审批闸门）。'}
      </Typography.Text>

      {mode === 'changes' ? (
        changesLoading && changes.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center' }}><Spin /></div>
        ) : changesErr ? (
          <Alert type="error" showIcon title={changesErr} action={<Button size="small" onClick={() => void loadChanges()}>重试</Button>} />
        ) : !archiveOn ? (
          <Alert
            type="info"
            showIcon
            title="目标机改动归档未开启"
            description="服务端配置 mcp.workspace_archive_dir 后，Agent 改写目标机文件前的旧内容会落盘存档，这里可查看改动前后差异。"
          />
        ) : changes.length === 0 ? (
          <Alert type="info" showIcon title="本运行暂无目标机文件改动记录" />
        ) : (
          <>
            <Table
              size="small"
              rowKey="ref"
              columns={changeColumns}
              dataSource={changes}
              pagination={false}
              scroll={{ x: 720 }}
            />
            <div style={{ marginTop: 10 }}>
              <Typography.Text strong style={{ fontSize: 13 }}>
                差异{selectedChange ? ` · ${selectedChange.path}` : ''}
              </Typography.Text>
              {diff ? (
                <span className="changes-stat mono" style={{ marginLeft: 8 }}>
                  <span className="changes-add">+{diff.added}</span>
                  <span className="changes-del">-{diff.removed}</span>
                </span>
              ) : null}
              <div style={{ marginTop: 6 }}>
                {diffLoading ? (
                  <div style={{ padding: 16, textAlign: 'center' }}><Spin size="small" /></div>
                ) : diffErr ? (
                  <Alert type="warning" showIcon title={diffErr} />
                ) : diff ? (
                  <DiffBody diff={diff} />
                ) : (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    选一条改动查看差异。
                  </Typography.Text>
                )}
              </div>
            </div>
          </>
        )
      ) : filesLoading && entries.length === 0 ? (
        <div style={{ padding: 24, textAlign: 'center' }}><Spin /></div>
      ) : filesErr ? (
        <Alert type="error" showIcon title={filesErr} action={<Button size="small" onClick={() => void loadFiles(path)}>重试</Button>} />
      ) : entries.length === 0 ? (
        <Alert type="info" showIcon title="目录为空" description={wsNote || '目标主机目录不可读或没有条目。'} />
      ) : (
        <>
          {wsNote ? <Alert type="info" showIcon title={wsNote} style={{ marginBottom: 8 }} /> : null}
          <Table
            size="small"
            rowKey="path"
            loading={filesLoading}
            columns={fileColumns}
            dataSource={entries}
            pagination={false}
            scroll={{ x: 760 }}
          />
        </>
      )}

      <Modal
        title={preview ? `文件预览 · ${preview.entry.path}` : '文件预览'}
        open={!!preview}
        onCancel={() => setPreview(null)}
        footer={<Button onClick={() => setPreview(null)}>关闭</Button>}
        destroyOnHidden
        width={760}
      >
        {previewLoading ? (
          <div style={{ padding: 24, textAlign: 'center' }}><Spin /></div>
        ) : previewErr ? (
          <Alert type="error" showIcon title="文件读取失败" description={previewErr} />
        ) : preview?.data ? (
          <>
            <Space size={8} wrap style={{ marginBottom: 8 }}>
              <Tag>{preview.data.mime || '未知类型'}</Tag>
              <Tag>{humanSize(preview.data.size || 0)}</Tag>
              {preview.data.truncated ? <Tag color="orange">内容超出上限已截断</Tag> : null}
              {preview.data.binary ? <Tag color="orange">二进制</Tag> : null}
            </Space>
            {preview.data.binary ? (
              <Alert type="warning" showIcon title="二进制文件，不做文本预览" />
            ) : (
              <pre
                className="mono"
                style={{
                  margin: 0, padding: 12, maxHeight: 480, overflow: 'auto', fontSize: 12,
                  background: 'var(--fn-bg-secondary)', borderRadius: 6, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                }}
              >
                {preview.data.content || '（空文件）'}
              </pre>
            )}
          </>
        ) : null}
      </Modal>
    </div>
  );
}
