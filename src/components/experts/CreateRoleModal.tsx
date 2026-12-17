// 专业角色弹窗（LoopForge「角色定义」对齐）：
// - 新建模式：场景预置库（运维现场 / 研发交付 / 产品与数据，或空白角色）→ 表单可改
//   名称、标识、职责、路由分组、关键词、技能与提示词 → POST /experts 落盘热生效。
// - 编辑模式（editingSlug）：读取既有 agent.yaml + 提示词 → 表单原位编辑 → 在
//   原 YAML 上更新可见字段（保留模型参数/工具授权等未展示字段）→ POST /experts/content
//   写回原文件并热生效（后端失败自动回滚）。
import { Alert, App as AntApp, Button, Checkbox, Empty, Input, InputNumber, Modal, Segmented, Select, Spin, Tag, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createExpert } from '../../api/assets';
import { errMsg } from '../../api/client';
import { deleteExpert, getExpertContent, getExpertRevisions, setExpertContent } from '../../api/experts';
import { listMcp } from '../../api/inventory';
import { listPlugins } from '../../api/plugins';
import { useExpertsStore } from '../../store/expertsStore';
import type { ExpertRevisionView, McpServerView } from '../../types/api';
import {
  ROLE_PRESETS,
  ROLE_SCENARIOS,
  applyRoleFormToYAML,
  buildRoleCloneYAML,
  buildRoleCreateReq,
  parseRoleKeywords,
  parseRoleYAMLForm,
  pickRouteGroup,
  type RolePreset,
  type RoleScenario,
  type RoleToolGrant,
} from '../../utils/rolePresets';
import { GROUP_NAMES } from './registry';

const DIR_RE = /^[a-z][a-z0-9-]{0,63}$/;
const PACK_SHARED = '_shared';

type ScenarioFilter = 'all' | RoleScenario;

function cloneDirOf(dir: string): string {
  const base = (dir || 'role')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'role';
  const suffix = '-copy';
  return `${base.slice(0, 64 - suffix.length)}${suffix}`;
}

export interface CreateRoleModalProps {
  open: boolean;
  onCancel: () => void;
  onCreated?: (slug: string) => void;
  /** 非空=编辑模式（角色 slug）；空/null=新建模式。 */
  editingSlug?: string | null;
  /** 非空=克隆模式（以源角色定义为模板新建平台级副本）。 */
  cloneFromSlug?: string | null;
}

export function CreateRoleModal({ open, onCancel, onCreated, editingSlug = null, cloneFromSlug = null }: CreateRoleModalProps) {
  const { message, modal } = AntApp.useApp();
  const groups = useExpertsStore((s) => s.groups);
  const allSkills = useExpertsStore((s) => s.allSkills);
  const experts = useExpertsStore((s) => s.experts);
  const loadExperts = useExpertsStore((s) => s.loadExperts);
  const editing = !!editingSlug;
  const cloning = !editing && !!cloneFromSlug;
  const sourceSlug = editingSlug ?? cloneFromSlug;

  const [scenario, setScenario] = useState<ScenarioFilter>('all');
  const [presetId, setPresetId] = useState<string>('');
  const [name, setName] = useState('');
  const [dir, setDir] = useState('');
  const [routeDesc, setRouteDesc] = useState('');
  const [routeGroup, setRouteGroup] = useState('consulting');
  const [keywordsText, setKeywordsText] = useState('');
  const [symptomsText, setSymptomsText] = useState('');
  const [skills, setSkills] = useState<string[]>([]);
  const [prompt, setPrompt] = useState('');
  const [targetScopeNone, setTargetScopeNone] = useState(false);
  const [approvalSubject, setApprovalSubject] = useState(false);
  const [dispatchAllow, setDispatchAllow] = useState<string[]>([]);
  const [spawnableBy, setSpawnableBy] = useState<string[]>([]);
  const [temperature, setTemperature] = useState(0.2);
  const [maxIterations, setMaxIterations] = useState(24);
  const [mcpServers, setMcpServers] = useState<McpServerView[]>([]);
  const [toolGrants, setToolGrants] = useState<RoleToolGrant[]>([]);
  const [pack, setPack] = useState(PACK_SHARED);
  const [packs, setPacks] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  // 编辑模式状态：原始 agent.yaml（原位更新用）、可编辑性、加载/错误态。
  const [rawContent, setRawContent] = useState('');
  const [editable, setEditable] = useState(true);
  const [editableReason, setEditableReason] = useState('');
  const [loadingContent, setLoadingContent] = useState(false);
  const [loadError, setLoadError] = useState('');
  // 版本历史（编辑模式）：打开时懒加载，点击「载入此版本」回填表单。
  const [historyOpen, setHistoryOpen] = useState(false);
  const [revisions, setRevisions] = useState<ExpertRevisionView[]>([]);
  const [revisionsLoading, setRevisionsLoading] = useState(false);

  const applyPreset = useCallback((p: RolePreset) => {
    setPresetId(p.id);
    setName(p.name);
    setDir(p.id);
    setRouteDesc(p.title);
    setRouteGroup(pickRouteGroup(p.routeGroup, useExpertsStore.getState().groups));
    setKeywordsText(p.keywords.join('、'));
    setSymptomsText(p.symptoms.join('、'));
    setSkills(p.skills ?? []);
    setPrompt(p.prompt);
    setTargetScopeNone(!!p.targetScopeNone);
    setApprovalSubject(false);
    setDispatchAllow([]);
    setSpawnableBy([]);
    setTemperature(0.2);
    setMaxIterations(24);
    setToolGrants([]);
  }, []);

  const applyBlank = useCallback(() => {
    setPresetId('');
    setName('');
    setDir('');
    setRouteDesc('');
    setRouteGroup(pickRouteGroup('consulting', useExpertsStore.getState().groups));
    setKeywordsText('');
    setSymptomsText('');
    setSkills([]);
    setPrompt('');
    setTargetScopeNone(true);
    setApprovalSubject(false);
    setDispatchAllow([]);
    setSpawnableBy([]);
    setTemperature(0.2);
    setMaxIterations(24);
    setToolGrants([]);
  }, []);

  // 打开：新建=回到第一张预置；编辑/克隆=拉取源角色定义并回填表单；同时拉发包清单。
  useEffect(() => {
    if (!open) return;
    setScenario('all');
    setPack(PACK_SHARED);
    setSubmitting(false);
    setLoadError('');
    listPlugins()
      .then((r) => setPacks((r.plugins ?? []).map((p) => p.name).filter((n) => n && n !== PACK_SHARED)))
      .catch(() => setPacks([]));
    listMcp()
      .then((r) => setMcpServers(r.servers ?? []))
      .catch(() => setMcpServers([]));

    if (!sourceSlug) {
      setLoadingContent(false);
      setEditable(true);
      setEditableReason('');
      setRawContent('');
      if (ROLE_PRESETS.length > 0) applyPreset(ROLE_PRESETS[0]);
      else applyBlank();
      return;
    }

    let cancelled = false;
    setLoadingContent(true);
    setEditable(true);
    setEditableReason('');
    setRawContent('');
    setPresetId('');
    getExpertContent(sourceSlug)
      .then((r) => {
        if (cancelled) return;
        setRawContent(r.content);
        const form = parseRoleYAMLForm(r.content);
        if (editingSlug) {
          setPack(r.pack);
          setDir(r.dir);
          setEditable(r.editable);
          setEditableReason(r.editable_reason);
          if (form) {
            setName(form.name || r.name);
            setRouteDesc(form.routeDesc);
            setRouteGroup(pickRouteGroup(form.routeGroup || 'consulting', useExpertsStore.getState().groups));
            setKeywordsText(form.keywords.join('、'));
            setSymptomsText(form.symptoms.join('、'));
            setSkills(form.skills);
            setTargetScopeNone(form.targetScopeNone);
            setApprovalSubject(form.approvalSubject);
            setDispatchAllow(form.dispatchAllow);
            setSpawnableBy(form.spawnableBy);
            setTemperature(form.temperature ?? 0.2);
            setMaxIterations(form.maxIterations ?? 24);
            setToolGrants(form.tools);
          } else {
            setName(r.name);
            setRouteDesc('');
            setRouteGroup(pickRouteGroup('consulting', useExpertsStore.getState().groups));
            setKeywordsText('');
            setSymptomsText('');
            setSkills([]);
            setTargetScopeNone(false);
            setApprovalSubject(false);
            setDispatchAllow([]);
            setSpawnableBy([]);
            setTemperature(0.2);
            setMaxIterations(24);
            setToolGrants([]);
          }
          setPrompt(r.prompt);
          return;
        }
        // 克隆模式：新角色落平台级 _shared；关键词清空（同优先级会与源角色冲突）。
        const canClone = r.editable && r.content.trim().length > 0;
        setPack(PACK_SHARED);
        setDir(cloneDirOf(r.dir));
        setEditable(canClone);
        setEditableReason(canClone ? '' : r.editable_reason || '该角色不可作为克隆源');
        if (form) {
          setName(`${form.name || r.name} 副本`);
          setRouteDesc(form.routeDesc);
          setRouteGroup(pickRouteGroup(form.routeGroup || 'consulting', useExpertsStore.getState().groups));
          setKeywordsText('');
          setSymptomsText('');
          setSkills(form.skills);
          setTargetScopeNone(form.targetScopeNone);
          setApprovalSubject(form.approvalSubject);
          setDispatchAllow(form.dispatchAllow);
          setSpawnableBy(form.spawnableBy);
          setTemperature(form.temperature ?? 0.2);
          setMaxIterations(form.maxIterations ?? 24);
          setToolGrants(form.tools);
        } else {
          setName(`${r.name} 副本`);
          setRouteDesc('');
          setRouteGroup(pickRouteGroup('consulting', useExpertsStore.getState().groups));
          setKeywordsText('');
          setSymptomsText('');
          setSkills([]);
          setTargetScopeNone(false);
          setApprovalSubject(false);
          setDispatchAllow([]);
          setSpawnableBy([]);
          setTemperature(0.2);
          setMaxIterations(24);
          setToolGrants([]);
        }
        setPrompt(r.prompt);
      })
      .catch((e) => {
        if (!cancelled) setLoadError(errMsg(e, '加载角色定义失败'));
      })
      .finally(() => {
        if (!cancelled) setLoadingContent(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, editingSlug, sourceSlug, applyPreset, applyBlank]);

  // 名册分组异步到达后，把预置/既有分组校正到合法清单内（后端 route_group 校验是整包级）。
  useEffect(() => {
    if (!open || groups.length === 0) return;
    if (!groups.includes(routeGroup)) setRouteGroup(pickRouteGroup(routeGroup, groups));
  }, [open, groups, routeGroup]);

  const filtered = useMemo(
    () => ROLE_PRESETS.filter((p) => scenario === 'all' || p.scenario === scenario),
    [scenario],
  );

  const keywords = useMemo(() => parseRoleKeywords(keywordsText), [keywordsText]);
  const symptoms = useMemo(() => parseRoleKeywords(symptomsText), [symptomsText]);

  const dirInvalid = dir.trim().length > 0 && !DIR_RE.test(dir.trim());
  const nameMissing = name.trim().length === 0;
  const dirMissing = dir.trim().length === 0;
  const promptMissing = prompt.trim().length === 0;
  const descMissing = routeDesc.trim().length === 0;
  const keywordsMissing = keywords.length === 0 && symptoms.length === 0;
  const dirOk = editing ? true : !dirMissing && !dirInvalid;
  const canSubmit =
    !loadingContent &&
    editable &&
    !nameMissing &&
    dirOk &&
    !promptMissing &&
    !descMissing &&
    !keywordsMissing &&
    !submitting;

  const groupOptions = useMemo(() => {
    const list = groups.length > 0 ? groups : [routeGroup];
    return list.map((g) => ({ value: g, label: GROUP_NAMES[g] ? `${GROUP_NAMES[g]}（${g}）` : g }));
  }, [groups, routeGroup]);

  const packOptions = useMemo(
    () => [
      { value: PACK_SHARED, label: '_shared（平台级）' },
      ...packs.map((p) => ({ value: p, label: p })),
    ],
    [packs],
  );

  const skillOptions = useMemo(
    () => allSkills.map((s) => ({ value: s.name, label: s.name })),
    [allSkills],
  );
  const mcpServerOptions = useMemo(() => {
    const names = new Set([...mcpServers.map((s) => s.name), ...toolGrants.map((t) => t.server)]);
    return Array.from(names).map((name) => {
      const srv = mcpServers.find((s) => s.name === name);
      return { value: name, label: srv && !srv.enabled ? `${name}（已禁用）` : name };
    });
  }, [mcpServers, toolGrants]);
  // 协作授权候选：既有专家 slug（含当前值，防已引用但已下线的 slug 被静默丢弃）。
  const expertOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of experts) map.set(e.slug, e.name ? `${e.name}（${e.slug}）` : e.slug);
    for (const s of [...dispatchAllow, ...spawnableBy]) if (s && !map.has(s)) map.set(s, s);
    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [experts, dispatchAllow, spawnableBy]);

  const submit = () => {
    if (!canSubmit) return;
    if (editingSlug) {
      let nextYAML: string;
      try {
        nextYAML = applyRoleFormToYAML(rawContent, {
          name: name.trim(),
          routeGroup,
          routeDesc: routeDesc.trim(),
          keywords,
          symptoms,
          skills,
          tools: toolGrants,
          targetScopeNone,
          approvalSubject,
          dispatchAllow,
          spawnableBy,
          temperature,
          maxIterations,
        });
      } catch (e) {
        message.error(errMsg(e, '角色定义解析失败'));
        return;
      }
      setSubmitting(true);
      void setExpertContent({ slug: editingSlug, content: nextYAML, prompt: prompt.trim() })
        .then((r) => {
          message.success(`角色「${name.trim()}」已保存并热生效（${r.slug}）`);
          void loadExperts();
          onCreated?.(r.slug);
          onCancel();
        })
        .catch((e) => message.error(errMsg(e, '保存角色失败')))
        .finally(() => setSubmitting(false));
      return;
    }
    if (cloning && cloneFromSlug) {
      let content: string;
      try {
        content = buildRoleCloneYAML(rawContent, {
          dir: dir.trim(),
          name: name.trim(),
          routeGroup,
          routeDesc: routeDesc.trim(),
          keywords,
          symptoms,
          skills,
          tools: toolGrants,
          targetScopeNone,
          approvalSubject,
          dispatchAllow,
          spawnableBy,
          temperature,
          maxIterations,
        });
      } catch (e) {
        message.error(errMsg(e, '角色定义解析失败'));
        return;
      }
      setSubmitting(true);
      void createExpert({ pack, dir: dir.trim(), content, prompt: prompt.trim() })
        .then((r) => {
          message.success(`角色「${name.trim()}」已克隆并热生效（${r.slug}）`);
          void loadExperts();
          onCreated?.(r.slug);
          onCancel();
        })
        .catch((e) => message.error(errMsg(e, '克隆角色失败')))
        .finally(() => setSubmitting(false));
      return;
    }
    setSubmitting(true);
    const req = buildRoleCreateReq({
      pack,
      dir: dir.trim(),
      name: name.trim(),
      routeGroup,
      routeDesc: routeDesc.trim(),
      keywords,
      symptoms,
      skills,
      tools: toolGrants,
      targetScopeNone,
      approvalSubject,
      dispatchAllow,
      spawnableBy,
      temperature,
      maxIterations,
      prompt: prompt.trim(),
    });
    void createExpert(req)
      .then((r) => {
        message.success(`角色「${name.trim()}」已创建并热生效（${r.slug}）`);
        void loadExperts();
        onCreated?.(r.slug);
        onCancel();
      })
      .catch((e) => message.error(errMsg(e, '创建角色失败')))
      .finally(() => setSubmitting(false));
  };

  const openHistory = () => {
    if (!editingSlug) return;
    setHistoryOpen(true);
    setRevisionsLoading(true);
    getExpertRevisions(editingSlug)
      .then((r) => setRevisions(r.revisions ?? []))
      .catch((e) => message.error(errMsg(e, '加载版本历史失败')))
      .finally(() => setRevisionsLoading(false));
  };

  const applyRevision = (rev: ExpertRevisionView) => {
    const form = parseRoleYAMLForm(rev.content);
    setRawContent(rev.content);
    if (form) {
      setName(form.name || name);
      setRouteDesc(form.routeDesc);
      setRouteGroup(pickRouteGroup(form.routeGroup || routeGroup, useExpertsStore.getState().groups));
      setKeywordsText(form.keywords.join('、'));
      setSymptomsText(form.symptoms.join('、'));
      setSkills(form.skills);
      setToolGrants(form.tools);
      setTargetScopeNone(form.targetScopeNone);
      setApprovalSubject(form.approvalSubject);
      setDispatchAllow(form.dispatchAllow);
      setSpawnableBy(form.spawnableBy);
      setTemperature(form.temperature ?? 0.2);
      setMaxIterations(form.maxIterations ?? 24);
    }
    setPrompt(rev.prompt);
    setHistoryOpen(false);
    message.info('已载入历史版本，点击「保存并热生效」应用');
  };

  const onDelete = () => {
    if (!editingSlug) return;
    modal.confirm({
      title: `删除角色「${name.trim() || editingSlug}」？`,
      content: '目录会移入 experts/_trash（可手工找回），并从名册与路由中移除，立即热生效。',
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => {
        void deleteExpert(editingSlug)
          .then(() => {
            message.success(`角色「${name.trim() || editingSlug}」已删除`);
            void loadExperts();
            onCancel();
          })
          .catch((e) => message.error(errMsg(e, '删除角色失败')));
      },
    });
  };

  const footer = (
    <div className="role-create-foot">
      {editing && pack === PACK_SHARED && editable && dir && (
        <Button danger onClick={onDelete}>
          删除角色
        </Button>
      )}
      {editing && <Button onClick={openHistory}>版本历史</Button>}
      <Button onClick={onCancel}>取消</Button>
      <Button type="primary" loading={submitting} disabled={!canSubmit} onClick={submit}>
        {editing ? '保存并热生效' : '创建并热生效'}
      </Button>
    </div>
  );

  return (
    <>
    <Modal
      open={open}
      onCancel={onCancel}
      footer={footer}
      width={980}
      destroyOnHidden
      title={editing ? '编辑专业角色' : cloning ? '克隆专业角色' : '新建专业角色'}
      className="role-create-modal"
    >
      {loadError && (
        <Alert type="error" showIcon title="角色定义加载失败" description={loadError} style={{ marginBottom: 12 }} />
      )}
      {loadingContent ? (
        <div className="role-loading">
          <Spin description="加载角色定义…" />
        </div>
      ) : (
        <div className="role-create-body">
          {editing && (
            <Alert
              type={editable ? 'info' : 'warning'}
              showIcon
              title={editable ? `正在编辑角色 ${editingSlug}` : '该角色不可在此编辑'}
              description={
                editable
                  ? '保存将重写 agent.yaml 与原文提示词文件并热生效；未在表单展示的字段（模型参数、工具授权等）保持原样，YAML 注释不保留。'
                  : editableReason || '该角色为平台治理定义或基座锁定角色。'
              }
            />
          )}
          {cloning && (
            <Alert
              type={editable ? 'info' : 'warning'}
              showIcon
              title={editable ? `从 ${cloneFromSlug} 克隆为新角色` : '该角色不可克隆'}
              description={
                editable
                  ? '为避免路由关键词同优先级冲突，触发关键词/症状词已清空，请填写新的触发词；其余定义与提示词已带入，可按需修改。'
                  : editableReason || '平台治理定义或缺少 agent.yaml 的角色不可克隆。'
              }
            />
          )}
          {!editing && !cloning && (
            <section className="role-preset-section" aria-label="场景预置">
              <div className="role-preset-head">
                <div>
                  <Typography.Text strong>从场景预置开始</Typography.Text>
                  <Typography.Text type="secondary" className="role-preset-sub">
                    运维、研发、产品数据都有现成起点；选好后仍可改名称、路由与提示词。
                  </Typography.Text>
                </div>
                <Segmented
                  size="small"
                  value={scenario}
                  onChange={(v) => setScenario(v as ScenarioFilter)}
                  options={[
                    { value: 'all', label: '全部' },
                    ...ROLE_SCENARIOS.map((s) => ({ value: s.id, label: s.label })),
                  ]}
                />
              </div>
              <div className="role-preset-grid" role="radiogroup" aria-label="角色预置">
                <button
                  type="button"
                  role="radio"
                  aria-checked={presetId === ''}
                  className={`role-preset-card role-preset-card--blank${presetId === '' ? ' active' : ''}`}
                  onClick={applyBlank}
                >
                  <span className="role-preset-name">空白角色</span>
                  <span className="role-preset-title">从零填写名称、路由与提示词</span>
                </button>
                {filtered.map((p) => {
                  const meta = ROLE_SCENARIOS.find((s) => s.id === p.scenario);
                  const active = presetId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`role-preset-card${active ? ' active' : ''}`}
                      onClick={() => applyPreset(p)}
                    >
                      <span className="role-preset-top">
                        <span className="role-preset-name">{p.name}</span>
                        {meta ? <Tag className="role-preset-tag">{meta.label}</Tag> : null}
                      </span>
                      <span className="role-preset-title">{p.title}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="role-form-section" aria-label="角色定义">
            <div className="role-form-grid">
              <label className="role-field">
                <span>角色名称 <em>*</em></span>
                <Input
                  value={name}
                  maxLength={60}
                  placeholder="例如：SRE 运维工程师"
                  onChange={(e) => setName(e.target.value)}
                  status={nameMissing ? 'error' : undefined}
                />
              </label>
              {editing ? (
                <label className="role-field">
                  <span>角色标识</span>
                  <Input value={editingSlug ?? ''} disabled />
                  <small className="role-field-hint">
                    标识创建后不可修改；落盘目录：{pack}/{dir || '—'}
                  </small>
                </label>
              ) : (
                <label className="role-field">
                  <span>标识目录 <em>*</em></span>
                  <Input
                    value={dir}
                    maxLength={64}
                    placeholder="sre-engineer"
                    prefix={<span className="role-slug-prefix">specialists/</span>}
                    status={dirInvalid || dirMissing ? 'error' : undefined}
                    onChange={(e) => setDir(e.target.value)}
                  />
                  <small className={dirInvalid ? 'role-field-error' : 'role-field-hint'}>
                    {dirInvalid ? '须匹配 ^[a-z][a-z0-9-]{0,63}$' : '落盘目录名，默认与预置标识一致；创建后不可修改'}
                  </small>
                </label>
              )}
              <label className="role-field role-field--wide">
                <span>职责（路由描述）<em>*</em></span>
                <Input
                  value={routeDesc}
                  maxLength={160}
                  showCount
                  placeholder="一句话说明这个角色负责什么"
                  status={descMissing ? 'error' : undefined}
                  onChange={(e) => setRouteDesc(e.target.value)}
                />
              </label>
              <label className="role-field">
                <span>路由分组 <em>*</em></span>
                <Select
                  value={routeGroup}
                  options={groupOptions}
                  onChange={(v) => setRouteGroup(String(v))}
                  showSearch
                  optionFilterProp="label"
                  style={{ width: '100%' }}
                />
              </label>
              <label className="role-field">
                <span>归属领域包</span>
                <Select
                  value={pack}
                  options={packOptions}
                  disabled={editing}
                  onChange={(v) => setPack(String(v))}
                  showSearch
                  optionFilterProp="label"
                  style={{ width: '100%' }}
                />
                <small className="role-field-hint">
                  {editing ? '归属包创建后不可修改' : '平台级专业角色推荐 _shared；也可归入既有领域包'}
                </small>
              </label>
              <label className="role-field">
                <span>温度（temperature）</span>
                <InputNumber
                  min={0}
                  max={2}
                  step={0.05}
                  value={temperature}
                  onChange={(v) => setTemperature(typeof v === 'number' ? v : 0.2)}
                  style={{ width: '100%' }}
                />
                <small className="role-field-hint">越低越稳定（运维 / 分析 / 评审建议 0.1–0.3）</small>
              </label>
              <label className="role-field">
                <span>最大迭代次数（max_iterations）</span>
                <InputNumber
                  min={1}
                  max={200}
                  step={1}
                  value={maxIterations}
                  onChange={(v) => setMaxIterations(typeof v === 'number' ? Math.round(v) : 24)}
                  style={{ width: '100%' }}
                />
                <small className="role-field-hint">计模型调用次数（含终稿轮）；挂工具时至少 2</small>
              </label>
              <label className="role-field role-field--wide">
                <span>触发关键词 <em>*</em></span>
                <Input
                  value={keywordsText}
                  placeholder="逗号或顿号分隔，例如：SRE 值班、故障根因排查"
                  status={keywordsMissing ? 'error' : undefined}
                  onChange={(e) => setKeywordsText(e.target.value)}
                />
                <small className={keywordsMissing ? 'role-field-error' : 'role-field-hint'}>
                  {keywordsMissing
                    ? '至少填一个触发关键词或症状词（否则路由无法命中）'
                    : `已解析 ${keywords.length} 个关键词；避免与既有专家同优先级重复`}
                </small>
              </label>
              <label className="role-field role-field--wide">
                <span>症状词（可选）</span>
                <Input
                  value={symptomsText}
                  placeholder="逗号或顿号分隔，用于用户口语化描述命中"
                  onChange={(e) => setSymptomsText(e.target.value)}
                />
              </label>
              <label className="role-field role-field--wide">
                <span>关联技能（可选）</span>
                <Select
                  mode="multiple"
                  value={skills}
                  options={skillOptions}
                  onChange={(v) => setSkills(v.map(String))}
                  showSearch
                  optionFilterProp="label"
                  maxTagCount="responsive"
                  placeholder="从既有技能库挂载，后续也可在专家页「技能挂摘」调整"
                  style={{ width: '100%' }}
                />
              </label>
              <div className="role-field role-field--wide">
                <span>MCP 工具授权（可选）</span>
                <Select
                  mode="multiple"
                  value={toolGrants.map((t) => t.server)}
                  options={mcpServerOptions}
                  onChange={(servers) =>
                    setToolGrants((prev) =>
                      servers.map((srv) => prev.find((p) => p.server === String(srv)) ?? { server: String(srv), allow: [] }),
                    )
                  }
                  showSearch
                  optionFilterProp="label"
                  maxTagCount="responsive"
                  placeholder="选择要授予该角色的 MCP server（不选=无工具授权）"
                  style={{ width: '100%' }}
                />
                {toolGrants.map((g) => {
                  const srv = mcpServers.find((s) => s.name === g.server);
                  const names = Array.from(
                    new Set([...(srv?.declared_tools ?? []), ...(srv?.tools ?? []), ...g.allow]),
                  );
                  return (
                    <div key={g.server} className="role-grant-row">
                      <Tag color="blue" style={{ margin: 0 }}>{g.server}</Tag>
                      <Select
                        mode="multiple"
                        size="small"
                        allowClear
                        value={g.allow}
                        options={names.map((t) => ({ value: t, label: t }))}
                        onChange={(v) =>
                          setToolGrants((prev) =>
                            prev.map((x) => (x.server === g.server ? { ...x, allow: v.map(String) } : x)),
                          )
                        }
                        placeholder="工具白名单（留空=该 server 全部工具）"
                        maxTagCount="responsive"
                        style={{ flex: 1, minWidth: 180 }}
                      />
                    </div>
                  );
                })}
                <small className="role-field-hint">
                  allow 留空=授予该 server 全部工具；写工具/破坏性工具受平台治理与审批闸门约束。
                </small>
              </div>
              <label className="role-field role-field--wide">
                <span>协作授权：可委派对象（dispatch_allow，可选）</span>
                <Select
                  mode="multiple"
                  value={dispatchAllow}
                  options={expertOptions}
                  onChange={(v) => setDispatchAllow(v.map(String))}
                  showSearch
                  optionFilterProp="label"
                  maxTagCount="responsive"
                  allowClear
                  placeholder="本角色持有 dispatch_agent 时允许派发给哪些专家（留空=禁止委派）"
                  style={{ width: '100%' }}
                />
                <small className="role-field-hint">
                  缺省全拒：未列出的专家不能被本角色派发，防越权委派。
                </small>
              </label>
              <label className="role-field role-field--wide">
                <span>协作授权：可被谁派发（spawnable_by，可选）</span>
                <Select
                  mode="multiple"
                  value={spawnableBy}
                  options={expertOptions}
                  onChange={(v) => setSpawnableBy(v.map(String))}
                  showSearch
                  optionFilterProp="label"
                  maxTagCount="responsive"
                  allowClear
                  placeholder="允许这些专家通过 dispatch_agent 派生本角色（留空=不可被 spawn）"
                  style={{ width: '100%' }}
                />
                <small className="role-field-hint">
                  权限即拓扑：只授予确需调用本角色的编排型专家（如平台调度主节点）。
                </small>
              </label>
              <div className="role-field role-field--wide">
                <Checkbox
                  checked={targetScopeNone}
                  onChange={(e) => setTargetScopeNone(e.target.checked)}
                >
                  不需要主机 / 集群目标（免目标确认反问，适合产品、数据、研发等非主机角色）
                </Checkbox>
                <Checkbox
                  checked={approvalSubject}
                  onChange={(e) => setApprovalSubject(e.target.checked)}
                >
                  人工介入：角色产出须进审批闸门（approval_subject，产出决定恒为待审批）
                </Checkbox>
              </div>
              <label className="role-field role-field--wide">
                <span>角色提示词 <em>*</em></span>
                <Input.TextArea
                  value={prompt}
                  rows={9}
                  placeholder="写明角色定位、工作方式与输出要求"
                  status={promptMissing ? 'error' : undefined}
                  onChange={(e) => setPrompt(e.target.value)}
                  className="role-prompt-input"
                />
              </label>
            </div>
          </section>
        </div>
      )}
    </Modal>
    <Modal
      open={historyOpen}
      onCancel={() => setHistoryOpen(false)}
      footer={null}
      width={720}
      destroyOnHidden
      title="角色版本历史"
    >
      {revisionsLoading ? (
        <div className="role-loading">
          <Spin description="加载版本历史…" />
        </div>
      ) : revisions.length === 0 ? (
        <Empty description="暂无历史版本（首次保存修改后会归档旧版本）" />
      ) : (
        <div className="role-rev-list">
          {revisions.map((rev) => (
            <div key={rev.id} className="role-rev-item">
              <div className="role-rev-meta">
                <b>{rev.created_at}</b>
                <code>{rev.id}</code>
              </div>
              <Typography.Paragraph type="secondary" ellipsis={{ rows: 2 }} style={{ marginBottom: 8, fontSize: 12 }}>
                {rev.prompt}
              </Typography.Paragraph>
              <Button size="small" onClick={() => applyRevision(rev)}>
                载入此版本
              </Button>
            </div>
          ))}
        </div>
      )}
    </Modal>
    </>
  );
}
