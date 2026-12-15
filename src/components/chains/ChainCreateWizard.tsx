// 新建工作流向导（LoopForge SOP 三步向导对位：流程信息 → 选择起点 → 确认创建）。
//
// 设计取舍：
//   - 向导只收集元数据与起始模板，**不写服务端**——创建动作仍由画布编辑器的
//     「保存」完成（与既有 creating 流程零语义变化：关掉不保存=没创建）。
//   - 起点模板全部是保存前零问题的 v3 最小图（blank 除外，刻意保留「无入口」
//     校验提示）；「AI 一句话」复用分析模板并让编辑器聚焦自然语言输入条。
//   - 模板卡片用原生 button + role=radio 实现，键盘可达；不引入额外组件。
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Button, Input, Modal, Steps, Typography } from 'antd';
import {
  ApartmentOutlined,
  BranchesOutlined,
  EditOutlined,
  FileSearchOutlined,
  PlusOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import { CUSTOM_SLUG_RE } from './editor/constants';
import { slugHintOf } from './editor/helpers';
import { STARTER_TEMPLATES, starterGraphSpec } from '../../utils/chainGraph';
import type { ChainSpecVM, StarterTemplateId } from '../../utils/chainGraph';

export interface ChainCreateDraft {
  spec: ChainSpecVM;
  autoFocusNl: boolean;
}

export interface ChainCreateWizardProps {
  open: boolean;
  onCancel: () => void;
  onCreate: (draft: ChainCreateDraft) => void;
}

const TEMPLATE_ICONS: Record<StarterTemplateId, ReactNode> = {
  analysis: <ApartmentOutlined />,
  triage: <BranchesOutlined />,
  patrol: <SafetyCertificateOutlined />,
  disposal: <ToolOutlined />,
  research: <FileSearchOutlined />,
  review: <EditOutlined />,
  ai: <ThunderboltOutlined />,
  blank: <PlusOutlined />,
};

const STEP_ITEMS = [{ title: '流程信息' }, { title: '选择起点' }, { title: '确认创建' }];

export function ChainCreateWizard({ open, onCancel, onCreate }: ChainCreateWizardProps) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('workflow/custom/');
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [templateId, setTemplateId] = useState<StarterTemplateId>('analysis');

  // 每次打开重置（关掉再开不带上次输入）。
  useEffect(() => {
    if (!open) return;
    setStep(0);
    setName('');
    setSlug('workflow/custom/');
    setSlugTouched(false);
    setDescription('');
    setTemplateId('analysis');
  }, [open]);

  const slugInvalid = !CUSTOM_SLUG_RE.test(slug);
  const showSlugError = slugInvalid && (name.trim().length > 0 || slugTouched);
  const infoValid = name.trim().length > 0 && !slugInvalid;
  const picked = useMemo(
    () => STARTER_TEMPLATES.find((t) => t.id === templateId) ?? STARTER_TEMPLATES[0],
    [templateId],
  );

  const onName = (v: string) => {
    setName(v);
    if (slugTouched) return;
    const hint = slugHintOf(v);
    if (hint) setSlug(`workflow/custom/${hint}`);
  };

  const next = () => {
    if (step === 0 && !infoValid) return;
    setStep((s) => Math.min(2, s + 1));
  };
  const finish = () => {
    const spec = starterGraphSpec(templateId, slug, name.trim(), description.trim());
    onCreate({ spec, autoFocusNl: templateId === 'ai' });
  };

  const footer = (
    <div className="chain-create-foot">
      <Button onClick={onCancel}>取消</Button>
      <span className="chain-create-foot-gap" />
      {step > 0 && <Button onClick={() => setStep((s) => s - 1)}>上一步</Button>}
      {step < 2 ? (
        <Button type="primary" disabled={step === 0 && !infoValid} onClick={next}>
          下一步
        </Button>
      ) : (
        <Button type="primary" onClick={finish}>
          创建并进入画布
        </Button>
      )}
    </div>
  );

  return (
    <Modal
      open={open}
      onCancel={onCancel}
      footer={footer}
      width={780}
      destroyOnHidden
      title="新建工作流"
      className="chain-create-modal"
    >
      <Steps current={step} items={STEP_ITEMS} size="small" className="chain-create-steps" />
      {step === 0 && (
        <div className="chain-create-pane">
          <div className="chain-create-intro">
            <b>这条工作流解决什么问题？</b>
            <span>名称与 slug 用于列表检索；描述写清入口条件与预期产出。</span>
          </div>
          <label className="chain-create-field">
            <span>名称 <em>*</em></span>
            <Input
              autoFocus
              value={name}
              maxLength={80}
              placeholder="例如：主机磁盘告警分诊"
              onChange={(e) => onName(e.target.value)}
              onPressEnter={() => infoValid && next()}
            />
          </label>
          <label className="chain-create-field">
            <span>slug <em>*</em></span>
            <Input
              value={slug}
              placeholder="workflow/custom/disk-triage"
              status={showSlugError ? 'error' : undefined}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value);
              }}
            />
            <small className={showSlugError ? 'chain-create-error' : ''}>
              {showSlugError ? '格式须匹配 workflow/custom/[a-z0-9-]+' : '保存后不可修改；名称填写后自动派生'}
            </small>
          </label>
          <label className="chain-create-field">
            <span>描述</span>
            <Input.TextArea
              value={description}
              rows={3}
              maxLength={400}
              showCount
              placeholder="适用范围、入口条件和预期交付"
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
        </div>
      )}

      {step === 1 && (
        <div className="chain-create-pane">
          <div className="chain-create-intro">
            <b>选择一个起点</b>
            <span>模板只决定初始节点与连线，进入画布后仍可自由增删改。</span>
          </div>
          <div className="chain-create-grid" role="radiogroup" aria-label="起始模板">
            {STARTER_TEMPLATES.map((t) => {
              const active = t.id === templateId;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`chain-create-card${active ? ' active' : ''}`}
                  onClick={() => setTemplateId(t.id)}
                >
                  <span className={`chain-create-card-icon t-${t.id}`}>{TEMPLATE_ICONS[t.id]}</span>
                  <span className="chain-create-card-text">
                    <b>{t.name}</b>
                    <small>{t.desc}</small>
                    <em>
                      {t.nodeCount === 0 ? '空图' : `${t.nodeCount} 节点 · ${t.edgeCount} 条连线`}
                    </em>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="chain-create-pane">
          <div className="chain-create-intro">
            <b>准备创建</b>
            <span>确认后进入可视化画布；点右上角「保存」才写入服务端。</span>
          </div>
          <div className="chain-create-summary">
            <div><span>名称</span><b>{name.trim()}</b></div>
            <div><span>slug</span><code>{slug}</code></div>
            <div><span>描述</span><b>{description.trim() || '—'}</b></div>
            <div><span>起始模板</span><b>{picked.name}</b></div>
            <div><span>初始结构</span><b>{picked.nodeCount} 节点 · {picked.edgeCount} 条连线</b></div>
          </div>
          {templateId === 'blank' && (
            <Typography.Text type="warning" className="chain-create-hint">
              空白画布没有任何节点，进入后校验会提示「图无入口节点」；先添加节点再保存。
            </Typography.Text>
          )}
          {templateId === 'ai' && (
            <Typography.Text type="secondary" className="chain-create-hint">
              进入画布后会自动聚焦「用一句话创建」输入框；生成的草稿仍需人工审阅后保存。
            </Typography.Text>
          )}
        </div>
      )}
    </Modal>
  );
}
