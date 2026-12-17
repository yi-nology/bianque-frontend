// 复制工作流弹窗（LoopForge cloneWorkflow 对齐）：以现有工作流定义为模板创建副本。
// 只复制工作流定义（节点/连线/路由声明）；定时触发器与告警路由不随副本复制。
import { Alert, App as AntApp, Button, Input, Modal, Select, Spin, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import * as chainsApi from '../../api/chains';
import { errMsg } from '../../api/client';
import { toTeamOptions, useTeamInfos } from '../../hooks/useTeamInfos';
import { useAuthStore } from '../../store/authStore';
import type { ChainTemplateView } from '../../types/api';
import { parseChainSpec } from '../../utils/chainGraph';
import { cloneChainYAML, suggestCloneSlug } from '../../utils/chainClone';
import { CUSTOM_SLUG_RE } from './editor/constants';

export interface CloneChainModalProps {
  open: boolean;
  source: ChainTemplateView | null;
  existingSlugs: string[];
  onCancel: () => void;
  onCreated?: (slug: string) => void;
}

export function CloneChainModal({ open, source, existingSlugs, onCancel, onCreated }: CloneChainModalProps) {
  const { message } = AntApp.useApp();
  const isAdmin = useAuthStore((s) => s.role) === 'admin';
  const teamInfos = useTeamInfos(open);
  const teamOptions = useMemo(() => toTeamOptions(teamInfos), [teamInfos]);

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [teamId, setTeamId] = useState('');
  const [specYaml, setSpecYaml] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // 每次打开重置表单；从列表行带入默认值，再拉取最新定义（列表可能陈旧）。
  useEffect(() => {
    if (!open || !source) return;
    setName(`${source.name} 副本`);
    setSlug(suggestCloneSlug(source.slug, existingSlugs));
    setDescription(source.description ?? '');
    setTeamId(source.team_id ?? '');
    setSpecYaml('');
    setLoadError('');
    setSubmitting(false);
    // 包链无 DB 行（id=slug，Get 查不到）：列表行已带完整 spec_yaml，直接使用。
    if ((source.created_by ?? '').startsWith('pack:')) {
      setSpecYaml(source.spec_yaml ?? '');
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    void chainsApi
      .getChain(source.id)
      .then((r) => {
        if (!alive) return;
        setSpecYaml(r.spec_yaml ?? '');
      })
      .catch((e) => {
        if (alive) setLoadError(errMsg(e, '读取源工作流失败'));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // existingSlugs 由父组件 useMemo 稳定；只在打开/源切换时重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, source?.id]);

  // 非管理员必须挂本队：候选到达后把默认团队校正到本人可选项内。
  useEffect(() => {
    if (!open || isAdmin || teamOptions.length === 0) return;
    if (!teamOptions.some((o) => o.value === teamId)) setTeamId(teamOptions[0].value);
  }, [open, isAdmin, teamOptions, teamId]);

  const specError = useMemo(() => {
    if (!specYaml) return '';
    try {
      parseChainSpec(specYaml);
      return '';
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return msg.includes('v2 旧模型')
        ? '源工作流是 v2 旧模型（已退役），不能复制——请按 v3 重新创建'
        : `源工作流 YAML 解析失败：${msg}`;
    }
  }, [specYaml]);

  const slugTrim = slug.trim();
  const nameTrim = name.trim();
  const slugInvalid = !CUSTOM_SLUG_RE.test(slugTrim);
  const slugTaken = existingSlugs.includes(slugTrim);
  const teamMissing = !isAdmin && !teamId;
  const canSubmit =
    !loading && !loadError && !specError && !!specYaml && nameTrim.length > 0 && !slugInvalid && !slugTaken && !teamMissing && !submitting;

  const submit = () => {
    if (!canSubmit || !source) return;
    let nextYAML: string;
    try {
      nextYAML = cloneChainYAML(specYaml, { slug: slugTrim, name: nameTrim, description: description.trim() });
    } catch (e) {
      message.error(errMsg(e, '复制工作流失败'));
      return;
    }
    setSubmitting(true);
    void chainsApi
      .createChain({
        slug: slugTrim,
        name: nameTrim,
        description: description.trim(),
        spec_yaml: nextYAML,
        team_id: teamId,
      })
      .then(async (created) => {
        try {
          await chainsApi.saveChainDraft(created.chain.id, nextYAML, `复制自 ${source.slug}`);
        } catch (e) {
          message.warning(errMsg(e, '版本历史记录失败（工作流已创建）'));
        }
        message.success(`已复制为「${nameTrim}」（默认停用，可在列表启用）`);
        onCreated?.(created.chain.slug || slugTrim);
        onCancel();
      })
      .catch((e) => message.error(errMsg(e, '复制工作流失败')))
      .finally(() => setSubmitting(false));
  };

  const teamSelectOptions = useMemo(
    () => (isAdmin ? [{ value: '', label: '全局（平台级，仅管理员可用）' }, ...teamOptions] : teamOptions),
    [isAdmin, teamOptions],
  );

  return (
    <Modal
      open={open}
      onCancel={onCancel}
      title="复制工作流"
      width={640}
      destroyOnHidden
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button onClick={onCancel}>取消</Button>
          <Button type="primary" loading={submitting} disabled={!canSubmit} onClick={submit}>
            复制并创建
          </Button>
        </div>
      }
    >
      {source ? (
        <Spaceish>
          <Alert
            type="info"
            showIcon
            title={`复制自「${source.name}」`}
            description="将复制全部节点、连线与路由声明为新工作流；定时触发器与告警路由不随副本复制，需要在新工作流上重新配置。新工作流默认停用。"
          />
          {loading ? (
            <div style={{ padding: '24px 0', textAlign: 'center' }}>
              <Spin description="读取源工作流定义…" />
            </div>
          ) : loadError ? (
            <Alert type="error" showIcon title="读取源工作流失败" description={loadError} />
          ) : specError ? (
            <Alert type="error" showIcon title="无法复制该工作流" description={specError} />
          ) : (
            <div className="role-form-grid" style={{ display: 'grid', gap: 12 }}>
              <label className="role-field" style={{ display: 'grid', gap: 4 }}>
                <span>新名称 <em>*</em></span>
                <Input
                  value={name}
                  maxLength={80}
                  placeholder="复制后的工作流名称"
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="role-field" style={{ display: 'grid', gap: 4 }}>
                <span>新 slug <em>*</em></span>
                <Input
                  value={slug}
                  placeholder="workflow/custom/example-copy"
                  status={slugInvalid || slugTaken ? 'error' : undefined}
                  onChange={(e) => setSlug(e.target.value)}
                />
                <Typography.Text
                  type={slugInvalid || slugTaken ? 'danger' : 'secondary'}
                  style={{ fontSize: 12 }}
                >
                  {slugInvalid
                    ? '格式须匹配 workflow/custom/[a-z0-9-]+'
                    : slugTaken
                      ? '该 slug 已被现有工作流占用，请换一个'
                      : '创建后不可修改；副本 slug 全局唯一'}
                </Typography.Text>
              </label>
              <label className="role-field" style={{ display: 'grid', gap: 4 }}>
                <span>描述</span>
                <Input.TextArea
                  value={description}
                  rows={3}
                  maxLength={400}
                  showCount
                  placeholder="适用范围与预期产出"
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              <label className="role-field" style={{ display: 'grid', gap: 4 }}>
                <span>归属团队{!isAdmin ? <em> *</em> : null}</span>
                <Select
                  value={teamId}
                  options={teamSelectOptions}
                  placeholder="选择归属团队"
                  showSearch
                  optionFilterProp="label"
                  status={teamMissing ? 'error' : undefined}
                  onChange={(v) => setTeamId(String(v))}
                  style={{ width: '100%' }}
                />
                <Typography.Text type={teamMissing ? 'danger' : 'secondary'} style={{ fontSize: 12 }}>
                  {teamMissing
                    ? '成员复制工作流须挂本队'
                    : isAdmin
                      ? '空=平台全局（仅管理员可见）；选团队则归该团队'
                      : '副本归本队所有'}
                </Typography.Text>
              </label>
            </div>
          )}
        </Spaceish>
      ) : null}
    </Modal>
  );
}

// 轻量纵向布局：避免把弹窗样式耦合进全局 class（keep simple inline）。
function Spaceish({ children }: { children: ReactNode }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div>;
}
