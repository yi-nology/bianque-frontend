// 工作区面板（批次四百五十五，spec docs/CONSOLE_WORKBENCH_DESIGN.md §7）。
//
// 两个子视图（用户拍板「远端树 + 产物区两个子视图」）：
//   · 远端文件树：目标主机的目录树（懒加载）+ 文件内容预览（只读）；
//   · 产物区：会话产物 artifact 列表（复用已有 artifact 端点，零新增 IDL）。
//
// 2026-12 对标 LoopForge ArtifactPanel：产物区从「只读清单」升级为 master-detail——
// 搜索 / 选中 / 版本切换 / 正文预览（Markdown 或等宽文本）/ 复制 / 下载。
// 子视图状态上提到 workbenchStore（workspaceView）：会话头「产物」入口与新产物
// 自动展开可以直接把面板打到产物区，不再只能手动点 Segmented。
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { App as AntApp, Button, Input, Segmented, Select, Spin, Tag, Tooltip } from 'antd';
import {
  CopyOutlined,
  DownloadOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { downloadArtifact, fetchArtifactContent, humanSize, listSessionArtifacts } from '../../../api/artifacts';
import type { ArtifactItemView } from '../../../api/artifacts';
import { readWorkspaceFile } from '../../../api/workspace';
import type { WorkspaceEntry } from '../../../api/workspace';
import { errMsg } from '../../../api/client';
import { useWorkbenchStore } from '../../../store/workbenchStore';
import { copyText } from '../../../utils/clipboard';
import { RemoteFileTree } from '../workspace/RemoteFileTree';

// Markdown 生态经懒加载边界隔离（与时间线 Markdown 同一组件，不重复引依赖）。
const Markdown = lazy(() => import('../../timeline/Markdown'));

const KIND_LABEL: Record<string, { label: string; color: string }> = {
  script: { label: '脚本', color: 'geekblue' },
  report: { label: '报告', color: 'blue' },
  data: { label: '数据件', color: 'cyan' },
  file: { label: '文件', color: 'default' },
};

function isMarkdownArtifact(a: ArtifactItemView, mime: string): boolean {
  return a.kind === 'report' || mime.includes('markdown') || /\.(md|markdown)$/i.test(a.title);
}

export function WorkspaceTab({ sessionId }: { sessionId: string }) {
  const { message } = AntApp.useApp();
  const view = useWorkbenchStore((s) => s.workspaceView);
  const setView = useWorkbenchStore((s) => s.setWorkspaceView);

  const [items, setItems] = useState<ArtifactItemView[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [content, setContent] = useState('');
  const [contentLoading, setContentLoading] = useState(false);
  const [contentErr, setContentErr] = useState<string | null>(null);

  // 远端文件预览状态。
  const [preview, setPreview] = useState<{
    entry: WorkspaceEntry;
    content: string;
    truncated: boolean;
    binary: boolean;
    mime: string;
  } | null>(null);
  const [previewing, setPreviewing] = useState(false);

  // 会话切换：清选中与旧产物，避免串会话串内容。
  useEffect(() => {
    setItems([]);
    setSelectedId(null);
    setVersion(0);
    setContent('');
    setContentErr(null);
    setQuery('');
  }, [sessionId]);

  // 产物区可见时拉取（切回产物区/点刷新都会重拉；远端树视图不请求产物端点）。
  useEffect(() => {
    if (view !== 'artifacts' || !sessionId) return;
    let alive = true;
    setLoading(true);
    setErr(null);
    listSessionArtifacts(sessionId)
      .then((r) => {
        if (alive) setItems(r.items ?? []);
      })
      .catch(() => {
        if (alive) setErr('产物列表加载失败');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [view, sessionId, reloadTick]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((a) => `${a.title} ${a.kind}`.toLowerCase().includes(q));
  }, [items, query]);

  // 选中项：筛选后不在列表里时回落到首条（不丢详情面板）。
  const selected = useMemo(
    () => filtered.find((a) => a.artifact_id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );
  const selectedArtifactId = selected?.artifact_id ?? '';
  // 切换产物的一帧里 version 仍是上一产物的版本号：不存在则不发请求（避免 404 噪声），
  // 由版本复位 effect 落到新产物 latest_seq 后再拉。
  const versionExists = selected?.versions.some((v) => v.seq === version) ?? false;

  // 选中产物变化：版本回到最新一版。
  useEffect(() => {
    if (selected) setVersion(selected.latest_seq);
    else setVersion(0);
  }, [selectedArtifactId]); // eslint-disable-line react-hooks/exhaustive-deps -- 版本由用户另控，只跟产物身份走

  // 内容拉取：仅文本预览（getBlob→text，与下载同一端点，不弹保存框）。
  useEffect(() => {
    if (!selectedArtifactId || !version || !versionExists) {
      setContent('');
      return;
    }
    let alive = true;
    setContentLoading(true);
    setContentErr(null);
    fetchArtifactContent(selectedArtifactId, version)
      .then((text) => {
        if (alive) setContent(text);
      })
      .catch((e) => {
        if (alive) setContentErr(errMsg(e, '内容读取失败'));
      })
      .finally(() => {
        if (alive) setContentLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedArtifactId, version, versionExists]);

  const openFile = (entry: WorkspaceEntry) => {
    setPreviewing(true);
    readWorkspaceFile(sessionId, entry.path)
      .then((r) => {
        setPreview({
          entry,
          content: r.content ?? '',
          truncated: r.truncated,
          binary: r.binary,
          mime: r.mime,
        });
      })
      .catch(() => setPreview(null))
      .finally(() => setPreviewing(false));
  };

  const doCopy = () => {
    if (!content) return;
    void copyText(content)
      .then(() => message.success('已复制产物内容'))
      .catch(() => message.error('复制失败'));
  };

  const doDownload = () => {
    if (!selected || !version) return;
    void downloadArtifact(selected.artifact_id, `${selected.title}.v${version}`, version)
      .then(() => message.success(`已下载：${selected.title} v${version}`))
      .catch((e) => message.error(errMsg(e, '下载失败')));
  };

  const selectedVersion = selected?.versions.find((v) => v.seq === version);
  const mime = selectedVersion?.mime_type ?? '';
  const size = selectedVersion?.size ?? 0;
  const markdown = selected ? isMarkdownArtifact(selected, mime) : false;
  const binary = content.includes('\u0000');

  return (
    <div className="ws-pane">
      <div className="ws-head">
        <Segmented
          size="small"
          value={view}
          onChange={(v) => setView(v as 'remote' | 'artifacts')}
          options={[
            { label: '远端文件树', value: 'remote' },
            { label: '产物区', value: 'artifacts' },
          ]}
        />
        {view === 'remote' && sessionId ? (
          <span className="ws-head-hint mono">目标主机 · 只读</span>
        ) : null}
      </div>

      {view === 'remote' ? (
        <div className="ws-remote">
          <div className="ws-remote-tree">
            <RemoteFileTree sessionId={sessionId} onOpenFile={openFile} />
          </div>
          <div className="ws-remote-preview">
            {previewing ? (
              <div className="traj-empty">
                <Spin size="small" />
              </div>
            ) : !preview ? (
              <div className="traj-empty mono">选一个文件查看内容。</div>
            ) : (
              <>
                <div className="ws-preview-head">
                  <FolderOpenOutlined />
                  <span className="ws-preview-path mono">{preview.entry.path}</span>
                  {preview.truncated ? (
                    <Tooltip title="内容超过读取上限，已截断">
                      <Tag color="orange">已截断</Tag>
                    </Tooltip>
                  ) : null}
                  {preview.binary ? <Tag color="orange">二进制</Tag> : null}
                  <span className="ws-preview-meta mono">
                    {preview.entry.mode} {preview.entry.owner}:{preview.entry.group} ·{' '}
                    {preview.entry.modified_at}
                  </span>
                </div>
                <pre className="ws-preview-body mono">
                  {preview.binary ? '（二进制内容不展示）' : preview.content}
                </pre>
              </>
            )}
          </div>
        </div>
      ) : loading ? (
        <div className="traj-empty">
          <Spin size="small" />
        </div>
      ) : err ? (
        <div className="traj-empty mono">
          {err}{' '}
          <Button size="small" type="link" onClick={() => setReloadTick((n) => n + 1)}>
            重试
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="traj-empty mono">本会话暂无产物。</div>
      ) : (
        <div className="ws-artifacts">
          <div className="ws-artifacts-list">
            <div className="ws-artifacts-toolbar">
              <Input
                size="small"
                allowClear
                prefix={<SearchOutlined />}
                placeholder="搜索产物标题 / 类型"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <Tooltip title="刷新产物列表">
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  aria-label="刷新产物列表"
                  onClick={() => setReloadTick((n) => n + 1)}
                />
              </Tooltip>
            </div>
            {filtered.length === 0 ? (
              <div className="traj-empty mono">没有匹配的产物。</div>
            ) : (
              filtered.map((a) => {
                const meta = KIND_LABEL[a.kind] ?? KIND_LABEL.file;
                return (
                  <button
                    key={a.artifact_id}
                    type="button"
                    className={`ws-artifact-row${selected?.artifact_id === a.artifact_id ? ' is-active' : ''}`}
                    onClick={() => setSelectedId(a.artifact_id)}
                  >
                    <FileTextOutlined />
                    <span className="ws-artifact-title" title={a.title}>
                      {a.title}
                    </span>
                    <Tag color={meta.color} className="ws-artifact-kind">
                      {meta.label}
                    </Tag>
                    <span className="ws-artifact-meta mono">
                      v{a.latest_seq} · {a.versions.length} 版本
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="ws-artifact-detail">
            {!selected ? (
              <div className="traj-empty mono">选一个产物查看内容。</div>
            ) : (
              <>
                <div className="ws-detail-head">
                  <span className="ws-detail-title" title={selected.title}>
                    {selected.title}
                  </span>
                  <Tag color={(KIND_LABEL[selected.kind] ?? KIND_LABEL.file).color} className="ws-artifact-kind">
                    {(KIND_LABEL[selected.kind] ?? KIND_LABEL.file).label}
                  </Tag>
                  <Select
                    size="small"
                    value={version || undefined}
                    style={{ minWidth: 150 }}
                    onChange={(v) => setVersion(v)}
                    options={[...selected.versions]
                      .sort((x, y) => y.seq - x.seq)
                      .map((v) => ({
                        value: v.seq,
                        label: `v${v.seq} · ${humanSize(v.size)}${v.reason ? ` · ${v.reason}` : ''}`,
                      }))}
                  />
                  <Tooltip title="复制当前版本全文">
                    <Button size="small" icon={<CopyOutlined />} aria-label="复制产物内容" onClick={doCopy} />
                  </Tooltip>
                  <Tooltip title="下载当前版本">
                    <Button size="small" icon={<DownloadOutlined />} aria-label="下载产物" onClick={doDownload} />
                  </Tooltip>
                </div>
                <div className="ws-detail-meta mono">
                  {mime || 'text/plain'} · {humanSize(size)} ·{' '}
                  {selectedVersion?.created_at ?? selected.created_at} · {selected.created_by || '—'}
                </div>
                <div className="ws-detail-body">
                  {contentLoading ? (
                    <div className="traj-empty">
                      <Spin size="small" />
                    </div>
                  ) : contentErr ? (
                    <div className="traj-empty mono">{contentErr}</div>
                  ) : binary ? (
                    <div className="traj-empty mono">（二进制内容不展示，可下载查看）</div>
                  ) : markdown ? (
                    <div className="ws-detail-markdown">
                      <Suspense fallback={<Spin size="small" />}>
                        <Markdown text={content} />
                      </Suspense>
                    </div>
                  ) : (
                    <pre className="ws-detail-pre mono">{content}</pre>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}