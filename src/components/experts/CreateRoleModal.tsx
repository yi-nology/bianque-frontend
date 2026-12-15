// 新建专业角色弹窗（LoopForge 角色定义对齐）：
// 左/上「场景预置库」挑选起点（运维现场 / 研发交付 / 产品与数据，或空白角色）→
// 表单可改名称、标识、职责、路由分组、关键词、技能与提示词 → 创建走既有 POST /experts
// （落 agent.yaml + prompt.md 并热重载）。预置只提供起点，落盘前全部可编辑。
import { App as AntApp, Button, Checkbox, Input, Modal, Segmented, Select, Tag, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createExpert } from '../../api/assets';
import { errMsg } from '../../api/client';
import { listPlugins } from '../../api/plugins';
import { useExpertsStore } from '../../store/expertsStore';
import {
  ROLE_PRESETS,
  ROLE_SCENARIOS,
  buildRoleCreateReq,
  parseRoleKeywords,
  pickRouteGroup,
  type RolePreset,
  type RoleScenario,
} from '../../utils/rolePresets';
import { GROUP_NAMES } from './registry';

const DIR_RE = /^[a-z][a-z0-9-]{0,63}$/;
const PACK_SHARED = '_shared';

type ScenarioFilter = 'all' | RoleScenario;

export interface CreateRoleModalProps {
  open: boolean;
  onCancel: () => void;
  onCreated?: (slug: string) => void;
}

export function CreateRoleModal({ open, onCancel, onCreated }: CreateRoleModalProps) {
  const { message } = AntApp.useApp();
  const groups = useExpertsStore((s) => s.groups);
  const allSkills = useExpertsStore((s) => s.allSkills);
  const loadExperts = useExpertsStore((s) => s.loadExperts);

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
  const [pack, setPack] = useState(PACK_SHARED);
  const [packs, setPacks] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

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
  }, []);

  // 每次打开回到第一张预置（与上一次输入无关），并拉发包清单。
  useEffect(() => {
    if (!open) return;
    setScenario('all');
    setPack(PACK_SHARED);
    setSubmitting(false);
    if (ROLE_PRESETS.length > 0) applyPreset(ROLE_PRESETS[0]);
    else applyBlank();
    listPlugins()
      .then((r) => setPacks((r.plugins ?? []).map((p) => p.name).filter((n) => n && n !== PACK_SHARED)))
      .catch(() => setPacks([]));
  }, [open, applyPreset, applyBlank]);

  // 名册分组异步到达后，把预置首选分组校正到合法清单内（后端 route_group 校验是整包级）。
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
  const canSubmit =
    !nameMissing && !dirMissing && !dirInvalid && !promptMissing && !descMissing && !keywordsMissing && !submitting;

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

  const submit = () => {
    if (!canSubmit) return;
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
      targetScopeNone,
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

  const footer = (
    <div className="role-create-foot">
      <Button onClick={onCancel}>取消</Button>
      <Button type="primary" loading={submitting} disabled={!canSubmit} onClick={submit}>
        创建并热生效
      </Button>
    </div>
  );

  return (
    <Modal
      open={open}
      onCancel={onCancel}
      footer={footer}
      width={980}
      destroyOnHidden
      title="新建专业角色"
      className="role-create-modal"
    >
      <div className="role-create-body">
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
                onChange={(v) => setPack(String(v))}
                showSearch
                optionFilterProp="label"
                style={{ width: '100%' }}
              />
              <small className="role-field-hint">平台级专业角色推荐 _shared；也可归入既有领域包</small>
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
              <Checkbox
                checked={targetScopeNone}
                onChange={(e) => setTargetScopeNone(e.target.checked)}
              >
                不需要主机 / 集群目标（免目标确认反问，适合产品、数据、研发等非主机角色）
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
    </Modal>
  );
}
