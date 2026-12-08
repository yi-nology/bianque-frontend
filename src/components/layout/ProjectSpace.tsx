// 项目空间 UI（0.23 LoopForge Project 对齐 MVP）：
// ProjectSelect —— 工作台 composer 的项目选择（ZCode composer 的 workspace 位）；
// ProjectEditModal —— 新建/改名/删除项目（侧栏组头与 composer 共用）。
// 管理动作统一走「先落库 → projectStore.refresh → 关心会话的父层自行 refresh」。
import { App as AntApp, Button, Divider, Form, Input, Modal, Select, Space, Tag, Tooltip, Typography } from 'antd';
import { DeleteOutlined, FolderOutlined, PlusOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { createProject, deleteProject, updateProject } from '../../api/projects';
import { myTeams } from '../../api/teams';
import { errMsg } from '../../api/client';
import { useAuthStore } from '../../store/authStore';
import { useProjectStore } from '../../store/projectStore';
import type { ProjectView } from '../../types/api';

const COLOR_PRESETS = [
  { value: '', label: '默认' },
  { value: '#e85d75', label: '玫瑰' },
  { value: '#526ce8', label: '蓝' },
  { value: '#10b981', label: '青' },
  { value: '#f59e0b', label: '琥珀' },
  { value: '#8a6aca', label: '紫' },
];

// ── composer 项目选择 ─────────────────────────────────────────────────────────

/** 工作台 composer 的项目选择：新会话归属（未归属/具体项目）；匿名不渲染。 */
export function ProjectSelect() {
  const role = useAuthStore((s) => s.role);
  const { items, activeId, setActive, load } = useProjectStore();
  const [createOpen, setCreateOpen] = useState(false);
  const anonymous = role === 'anonymous';

  useEffect(() => {
    if (!anonymous) void load();
  }, [anonymous, load]);

  if (anonymous) return null;

  // 'all' 是历史存储兼容态：对新建语义等同未归属。
  const value = activeId === 'all' ? 'none' : activeId;
  const options = [{ value: 'none', label: '未归属' }, ...items.map((p) => ({ value: p.id, label: p.name }))];

  return (
    <>
      <Tooltip title="新会话归属的项目">
        <Select
          size="small"
          variant="borderless"
          aria-label="项目"
          value={value}
          options={options}
          onChange={(v) => setActive(String(v))}
          optionFilterProp="label"
          showSearch
          popupMatchSelectWidth={false}
          suffixIcon={<FolderOutlined />}
          style={{ maxWidth: 170 }}
          dropdownRender={(menu) => (
            <>
              {menu}
              <Divider style={{ margin: '4px 0' }} />
              <Button
                type="text"
                size="small"
                block
                icon={<PlusOutlined />}
                style={{ textAlign: 'left' }}
                onClick={() => setCreateOpen(true)}
              >
                新建项目
              </Button>
            </>
          )}
        />
      </Tooltip>
      <ProjectEditModal
        open={createOpen}
        project={null}
        onClose={() => setCreateOpen(false)}
        onChanged={(row, created) => {
          if (created) setActive(row.id);
        }}
      />
    </>
  );
}

// ── 新建/编辑/删除 ───────────────────────────────────────────────────────────

/** 项目编辑弹窗：project=null 为新建；onChanged 在落库/删除成功后回调。 */
export function ProjectEditModal(props: {
  open: boolean;
  project: ProjectView | null;
  onClose: () => void;
  onChanged?: (row: ProjectView, created: boolean) => void;
  /** 删除项目会解绑会话：父层（会话列表）需要刷新。 */
  onDeleted?: () => void;
}) {
  const { message, modal } = AntApp.useApp();
  const refresh = useProjectStore((s) => s.refresh);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [teamSlugs, setTeamSlugs] = useState<string[]>([]);
  const [form] = Form.useForm();
  const { open, project, onClose, onChanged, onDeleted } = props;

  useEffect(() => {
    if (!open) return;
    form.setFieldsValue({
      name: project?.name ?? '',
      description: project?.description ?? '',
      color: project?.color ?? '',
      team_slug: project?.team_id ?? '',
    });
    if (!project) {
      void myTeams()
        .then((r) => setTeamSlugs(r.slugs ?? []))
        .catch(() => setTeamSlugs([]));
    }
  }, [open, project, form]);

  const submit = () => {
    void form
      .validateFields()
      .then((v) => {
        setSaving(true);
        const p = project
          ? updateProject(project.id, { name: v.name, description: v.description, color: v.color })
          : createProject({ name: v.name, description: v.description, color: v.color, team_slug: v.team_slug });
        p.then((row) => {
          message.success(project ? '项目已更新' : `已创建项目「${row.name}」`);
          void refresh();
          onChanged?.(row, !project);
          onClose();
        })
          .catch((e) => message.error(errMsg(e, project ? '更新项目失败' : '创建项目失败')))
          .finally(() => setSaving(false));
      })
      .catch(() => undefined); // 表单校验失败留在表单（不产生 unhandled）
  };

  const remove = () => {
    if (!project) return;
    modal.confirm({
      title: `删除项目「${project.name}」？`,
      content: '项目下的会话不会被删除，只会解除归属（变为「未归属」）。',
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => {
        setDeleting(true);
        return deleteProject(project.id)
          .then((r) => {
            message.success(`已删除项目（解绑 ${r.unassigned_sessions ?? 0} 个会话）`);
            void refresh();
            onDeleted?.();
            onClose();
          })
          .catch((e) => message.error(errMsg(e, '删除项目失败')))
          .finally(() => setDeleting(false));
      },
    });
  };

  return (
    <Modal
      title={project ? `项目设置 · ${project.name}` : '新建项目'}
      open={open}
      onCancel={onClose}
      onOk={submit}
      okText={project ? '保存' : '创建'}
      cancelText="取消"
      confirmLoading={saving || deleting}
      destroyOnClose
    >
      <Form form={form} layout="vertical" requiredMark={false} preserve={false}>
        <Form.Item name="name" label="项目名" rules={[{ required: true, message: '请填写项目名' }]}>
          <Input maxLength={64} placeholder="如：支付网关 / 618 大促保障" />
        </Form.Item>
        <Form.Item name="description" label="描述">
          <Input.TextArea maxLength={256} autoSize={{ minRows: 2, maxRows: 4 }} placeholder="这个项目负责什么、边界在哪（可选）" />
        </Form.Item>
        <Form.Item name="color" label="颜色">
          <Select options={COLOR_PRESETS} />
        </Form.Item>
        {project ? (
          <Form.Item label="团队">
            <Tag>{project.team_id || '个人项目'}</Tag>
            <Typography.Text type="secondary" style={{ fontSize: 11, marginLeft: 8 }}>
              团队归属创建后不可改
            </Typography.Text>
          </Form.Item>
        ) : (
          <Form.Item name="team_slug" label="团队（可选）" extra="挂团队后，团队成员都能看到并使用该项目">
            <Select allowClear placeholder="个人项目" options={teamSlugs.map((s) => ({ value: s, label: s }))} />
          </Form.Item>
        )}
      </Form>
      {project && (
        <Space>
          <Button danger size="small" icon={<DeleteOutlined />} onClick={remove} loading={deleting}>
            删除项目
          </Button>
        </Space>
      )}
    </Modal>
  );
}