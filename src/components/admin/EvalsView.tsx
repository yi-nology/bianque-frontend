// 评测页（admin-only，批次九十七 G5）：案例集导入（TSV 粘贴）→ 跑批 → 运行矩阵
// （逐案状态/路由/成本）→ 两运行对比。数据面 /api/v1/evals（域模块 api/evals.ts）；
// 真实 LLM 额度面（admin）。装载/轮询走 useListResource/usePolling 单源（2026-10-04
// 收敛：此前手写 load+setInterval 是全项目孤例，401 不静默会重复轰 toast）。
import { App as AntApp, Button, Form, Input, Modal, Select, Space, Table, Tag, Typography, Upload } from 'antd';
import { UploadOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { useState } from 'react';
import { errMsg } from '../../api/client';
import { cancelEvalRun, getEvalRun, importEvalSet, listEvalRuns, listEvalSets, startEvalRun } from '../../api/evals';
import type { CreateEvalSetReq, EvalRunDetail } from '../../api/evals';
import { toTeamOptions, useTeamInfos } from '../../hooks/useTeamInfos';
import { useListResource } from '../../hooks/useListResource';
import { usePolling } from '../../hooks/usePolling';
import type { EvalCaseView, EvalRunView, EvalSetView } from '../../types/api';
import { fmtDateTime } from '../../utils/datetime';
import { validateEvalTsv } from '../../utils/evalTsv';

const statusTag = (s: string) => (
  <Tag color={s === 'succeeded' ? 'green' : s === 'running' ? 'blue' : s === 'failed' ? 'red' : 'default'}>{s}</Tag>
);

// 逐案差异（回归复盘）：两次运行的案例按 case_id 对齐，只列「变了」的案例。
// 路由修复/回归优先于状态变化（同一案例两者都变时只归一类，避免同一行重复）。
export type EvalCaseDiffKind = 'added' | 'removed' | 'route_fixed' | 'route_regressed' | 'status_changed';
export interface EvalCaseDiffRow {
  case_id: string;
  kind: EvalCaseDiffKind;
  aStatus?: string;
  bStatus?: string;
  aRoute?: boolean;
  bRoute?: boolean;
  dTokens: number;
  dCost: number;
}
export function diffEvalCases(a: EvalCaseView[], b: EvalCaseView[]): EvalCaseDiffRow[] {
  const am = new Map(a.map((c) => [c.case_id, c]));
  const bm = new Map(b.map((c) => [c.case_id, c]));
  const out: EvalCaseDiffRow[] = [];
  for (const c of a) {
    if (!bm.has(c.case_id)) out.push({ case_id: c.case_id, kind: 'removed', aStatus: c.status, aRoute: c.route_hit, dTokens: 0, dCost: 0 });
  }
  for (const c of b) {
    const prev = am.get(c.case_id);
    if (!prev) {
      out.push({ case_id: c.case_id, kind: 'added', bStatus: c.status, bRoute: c.route_hit, dTokens: c.prompt_tokens + c.completion_tokens, dCost: c.cost_usd || 0 });
      continue;
    }
    const dTokens = (c.prompt_tokens + c.completion_tokens) - (prev.prompt_tokens + prev.completion_tokens);
    const dCost = (c.cost_usd || 0) - (prev.cost_usd || 0);
    let kind: EvalCaseDiffKind | null = null;
    if (prev.route_hit !== c.route_hit) kind = c.route_hit ? 'route_fixed' : 'route_regressed';
    else if (prev.status !== c.status) kind = 'status_changed';
    if (kind) {
      out.push({ case_id: c.case_id, kind, aStatus: prev.status, bStatus: c.status, aRoute: prev.route_hit, bRoute: c.route_hit, dTokens, dCost });
    }
  }
  return out.sort((x, y) => x.case_id.localeCompare(y.case_id));
}

const DIFF_META: Record<EvalCaseDiffKind, { label: string; color: string }> = {
  added: { label: '新增案例', color: 'blue' },
  removed: { label: '移除案例', color: 'default' },
  route_fixed: { label: '路由修复', color: 'green' },
  route_regressed: { label: '路由回归', color: 'red' },
  status_changed: { label: '状态变化', color: 'gold' },
};

export function EvalsView() {
  const { message, modal } = AntApp.useApp();
  const setsRes = useListResource<EvalSetView>(listEvalSets, '评测面加载失败');
  const runsRes = useListResource<EvalRunView>(listEvalRuns, '评测面加载失败');
  const sets = setsRes.rows;
  const runs = runsRes.rows;
  const [importOpen, setImportOpen] = useState(false);
  const [importForm] = Form.useForm<{ name: string; tsv: string; team_id?: string }>();
  const [detail, setDetail] = useState<EvalRunDetail | null>(null);
  const [cmp, setCmp] = useState<{ a: number; b: number } | null>(null);
  const [cmpBody, setCmpBody] = useState<string>('');
  const [cmpDiff, setCmpDiff] = useState<EvalCaseDiffRow[]>([]);
  const [diffOpen, setDiffOpen] = useState(false);
  const teamOptions = toTeamOptions(useTeamInfos(importOpen)); // 弹窗开着才拉名册

  // 有运行在跑才轮询（usePolling mount 即拍一拍：此刻 runs 尚空，自然空转）。
  usePolling(() => {
    if (runs.some((r) => r.status === 'running')) {
      setsRes.refetch();
      runsRes.refetch();
    }
  }, 3000);

  const refreshAll = () => {
    setsRes.refetch();
    runsRes.refetch();
  };

  const doImport = async () => {
    const v = await importForm.validateFields();
    // 客户端预检（批702）：结构错误带行号就地拦下，不再盲传后端吃「导入失败」。
    const check = validateEvalTsv(v.tsv);
    if (!check.ok) {
      message.error(`TSV 预检未过：${check.error}`);
      return;
    }
    try {
      // CreateEvalSetReq 全键形状：cases_json 空=仅按 TSV 五列导入（wire 缺省等价）。
      const body: CreateEvalSetReq = {
        name: v.name.trim(),
        tsv: v.tsv,
        cases_json: '',
        team_id: v.team_id || '',
      };
      await importEvalSet(body);
      message.success(`案例集已导入（${check.rows} 行）`);
      setImportOpen(false);
      importForm.resetFields();
      refreshAll();
    } catch (e) {
      message.error(errMsg(e, '导入失败'));
    }
  };

  const startRun = async (set: EvalSetView) => {
    try {
      await startEvalRun(set.id);
      message.success('运行已发起（真实 LLM 额度面，逐案回放）');
      runsRes.refetch();
    } catch (e) {
      message.error(errMsg(e, '发起失败'));
    }
  };

  // 停止在途运行（批次五百五十六 B）：后端语义=当前案例跑完即停，非立即中止，
  // 故确认框与成功文案都如实措辞，不写「立即终止/立刻中断」。
  const doStop = (run: EvalRunView) => {
    modal.confirm({
      title: '停止本次运行？',
      content: '停止后当前案例跑完即停，剩余案例不再执行。',
      onOk: async () => {
        try {
          await cancelEvalRun(run.id);
          message.success('已请求停止（当前案例跑完即停）');
          runsRes.refetch();
        } catch (e) {
          message.error(errMsg(e, '停止失败'));
        }
      },
    });
  };

  const openDetail = async (run: EvalRunView) => {
    try {
      setDetail(await getEvalRun(run.id));
    } catch (e) {
      message.error(errMsg(e, '详情加载失败'));
    }
  };

  const compare = async (a: number, b: number) => {
    try {
      const [da, db_] = await Promise.all([getEvalRun(a), getEvalRun(b)]);
      const sum = (cs: EvalCaseView[]) => ({
        cost: cs.reduce((s, c) => s + (c.cost_usd || 0), 0).toFixed(4),
        ptok: cs.reduce((s, c) => s + (c.prompt_tokens || 0), 0),
        ctok: cs.reduce((s, c) => s + (c.completion_tokens || 0), 0),
        hits: cs.filter((c) => c.route_hit).length,
      });
      const sa = sum(da.cases ?? []);
      const sb = sum(db_.cases ?? []);
      setCmp({ a, b });
      setCmpBody(
        `路由命中 ${sa.hits} vs ${sb.hits}｜cost $${sa.cost} vs $${sb.cost}｜tokens ${sa.ptok}+${sa.ctok} vs ${sb.ptok}+${sb.ctok}`,
      );
      setCmpDiff(diffEvalCases(da.cases ?? [], db_.cases ?? []));
      setDiffOpen(true);
    } catch (e) {
      message.error(errMsg(e, '对比失败'));
    }
  };

  const runColumns: ColumnsType<EvalRunView> = [
    { title: '运行', dataIndex: 'id', width: 70 },
    { title: '案例集', dataIndex: 'set_name', width: 140 },
    { title: '状态', dataIndex: 'status', width: 100, render: statusTag },
    { title: '进度', width: 90, render: (_, r) => `${r.done}/${r.total}` },
    { title: '路由命中', dataIndex: 'route_hits', width: 90 },
    // 列宽契约（批次四百七十二）：弹性列必须有显式 width，否则窄容器里被压成 0 宽。
    { title: '备注', dataIndex: 'note', width: 240, ellipsis: true },
    { title: '更新', dataIndex: 'updated_at', width: 150, render: (t: string) => fmtDateTime(t) },
    {
      title: '操作',
      width: 240,
      render: (_, r) => (
        <Space size={4}>
          <Button size="small" onClick={() => void openDetail(r)}>
            逐案
          </Button>
          {r.status === 'running' && (
            // stopPropagation：表格行整体可点（打开逐案详情），停止按钮不该顺带打开详情。
            <Button
              size="small"
              onClick={(e) => {
                e.stopPropagation();
                doStop(r);
              }}
            >
              停止
            </Button>
          )}
          {cmp && cmp.a !== r.id && cmp.b !== r.id && (
            <Button size="small" onClick={() => void compare(cmp.a, r.id)}>
              与 #{cmp.a} 对比
            </Button>
          )}
          {!cmp && (
            <Button size="small" onClick={() => setCmp({ a: r.id, b: 0 })}>
              对比基准
            </Button>
          )}
        </Space>
      ),
    },
  ];

  const diffColumns: ColumnsType<EvalCaseDiffRow> = [
    { title: '案例', dataIndex: 'case_id', width: 150 },
    {
      title: '类别', dataIndex: 'kind', width: 100,
      render: (k: EvalCaseDiffKind) => <Tag color={DIFF_META[k].color}>{DIFF_META[k].label}</Tag>,
    },
    {
      title: '基准运行', width: 180,
      render: (_, r) => (
        <span style={{ fontSize: 12 }}>
          {r.aStatus ? statusTag(r.aStatus) : '—'}
          {r.aRoute !== undefined ? <Tag style={{ marginLeft: 4 }}>{r.aRoute ? '命中' : '未中'}</Tag> : null}
        </span>
      ),
    },
    {
      title: '对照运行', width: 180,
      render: (_, r) => (
        <span style={{ fontSize: 12 }}>
          {r.bStatus ? statusTag(r.bStatus) : '—'}
          {r.bRoute !== undefined ? <Tag style={{ marginLeft: 4 }}>{r.bRoute ? '命中' : '未中'}</Tag> : null}
        </span>
      ),
    },
    {
      title: 'Δtokens', width: 100,
      render: (_, r) => (
        <Typography.Text type={r.dTokens > 0 ? 'danger' : r.dTokens < 0 ? 'success' : 'secondary'}>
          {r.dTokens > 0 ? `+${r.dTokens}` : String(r.dTokens)}
        </Typography.Text>
      ),
    },
    {
      title: 'Δcost', width: 100,
      render: (_, r) => (
        <Typography.Text type={r.dCost > 0 ? 'danger' : r.dCost < 0 ? 'success' : 'secondary'}>
          {r.dCost === 0 ? '$0' : `${r.dCost > 0 ? '+' : ''}$${r.dCost.toFixed(4)}`}
        </Typography.Text>
      ),
    },
  ];

  const caseColumns: ColumnsType<EvalCaseView> = [
    { title: '案例', dataIndex: 'case_id', width: 130 },
    { title: 'entry', dataIndex: 'entry', width: 80 },
    { title: '会话状态', dataIndex: 'status', width: 100, render: statusTag },
    { title: '路由', dataIndex: 'route_hit', width: 80, render: (h: boolean) => (h ? <Tag color="green">命中</Tag> : <Tag>未中</Tag>) },
    { title: 'tokens(P/C)', width: 120, render: (_, c) => `${c.prompt_tokens}/${c.completion_tokens}` },
    { title: 'LLM 次数', dataIndex: 'llm_calls', width: 90 },
    { title: 'cost', dataIndex: 'cost_usd', width: 90, render: (v: number) => `$${(v || 0).toFixed(4)}` },
    { title: '备注', dataIndex: 'error', width: 240, ellipsis: true },
  ];

  return (
    <div className="page">
      <Space style={{ marginBottom: 12 }}>
        <Button type="primary" onClick={() => setImportOpen(true)}>
          导入案例集（TSV）
        </Button>
        <Button onClick={refreshAll}>刷新</Button>
        {cmp && <Tag closable onClose={() => setCmp(null)}>对比基准 #{cmp.a}</Tag>}
        {cmpBody && <Tag color="blue">{cmpBody}</Tag>}
        {cmp && (
          <Button size="small" onClick={() => setDiffOpen(true)}>
            逐案差异 {cmpDiff.length}
          </Button>
        )}
      </Space>
      <Table<EvalSetView>
        rowKey="id"
        size="small"
        style={{ marginBottom: 20 }}
        scroll={{ x: 700 }}
        footer={() => `共 ${sets.length} 个案例集`}
        dataSource={sets}
        pagination={false}
        columns={[
          { title: '名称', dataIndex: 'name' },
          { title: '案例数', dataIndex: 'case_count', width: 90 },
          { title: '创建者', dataIndex: 'created_by', width: 120 },
          { title: '创建时间', dataIndex: 'created_at', width: 150, render: (t: string) => fmtDateTime(t) },
          {
            title: '操作',
            width: 100,
            render: (_, r) => (
              <Button size="small" type="primary" onClick={() => void startRun(r)}>
                跑批
              </Button>
            ),
          },
        ]}
      />
      <Table<EvalRunView>
        scroll={{ x: 1000 }}
        rowKey="id"
        size="small"
        loading={runsRes.loading}
        dataSource={runs}
        pagination={false}
        columns={runColumns}
        onRow={(r) => ({ onClick: () => void openDetail(r), style: { cursor: 'pointer' } })}
      />
      <Modal
        title="导入案例集（TSV，与 eval-golden/cases.tsv 同构）"
        open={importOpen}
        onOk={() => void doImport()}
        onCancel={() => setImportOpen(false)}
        width={640}
        destroyOnHidden
      >
        <Form form={importForm} layout="vertical">
          <Form.Item name="name" rules={[{ required: true, message: '请输入名称' }]}>
            <Input placeholder="案例集名称" />
          </Form.Item>
          <Form.Item name="team_id" label="所属团队" extra="留空=全局案例集（仅管理员）；挂团队后本队成员可见（批次一百一十六）">
            <Select allowClear placeholder="留空=全局" options={teamOptions} />
          </Form.Item>
          <Form.Item
            name="tsv"
            rules={[{ required: true, message: '请粘贴 TSV 或导入文件' }]}
            extra="六列表（tab 分隔）：id / entry / host / input / hint / expect_routes；第 6 列可缺省=金标准 id 自动回填期望路由，显式声明用分号分隔路由 slug（如 specialists/memory-analysis）。提交前客户端先做结构预检（列数/id/input/路由 slug 形态，带行号）"
          >
            <Input.TextArea rows={10} placeholder={'id\tentry\thost\tinput\thint\ncpu-load\tincident\tlocalhost\t服务器负载…\tos-basics 负载'} />
          </Form.Item>
          {/* 文件导入（批702）：.tsv/.txt 读文本进 TextArea（内容走同一 JSON 端点）； */}
          {/* 名称为空时用文件名回填（去扩展名）。阻断自动上传——不走 multipart。 */}
          <Upload accept=".tsv,.txt,text/tab-separated-values,text/plain" maxCount={1} showUploadList={false} beforeUpload={async (file) => {
            try {
              const text = await file.text();
              importForm.setFieldsValue({ tsv: text });
              const cur = importForm.getFieldValue('name');
              if (!cur?.trim()) importForm.setFieldsValue({ name: file.name.replace(/\.(tsv|txt)$/i, '') });
              message.info(`已读入 ${file.name}，请确认后提交`);
            } catch {
              message.error('文件读取失败');
            }
            return false;
          }}>
            <Button icon={<UploadOutlined />}>从 .tsv 文件导入</Button>
          </Upload>
        </Form>
      </Modal>
      <Modal title={`运行 #${detail?.run.id ?? ''} 逐案`} open={detail != null} footer={null} onCancel={() => setDetail(null)} width={900}>
        {detail && (
          <Table<EvalCaseView> rowKey="case_id" size="small" dataSource={detail.cases} pagination={false} columns={caseColumns} />
        )}
      </Modal>
      <Modal
        title={`运行 #${cmp?.a ?? ''} ↔ #${cmp?.b ?? ''} 逐案差异（${cmpDiff.length}）`}
        open={diffOpen}
        footer={null}
        onCancel={() => setDiffOpen(false)}
        width={900}
      >
        {cmpDiff.length === 0 ? (
          <Typography.Text type="secondary">两次运行逐案无差异（状态与路由均未变化）</Typography.Text>
        ) : (
          <Table<EvalCaseDiffRow>
            rowKey="case_id"
            size="small"
            dataSource={cmpDiff}
            pagination={false}
            columns={diffColumns}
            scroll={{ y: 420 }}
          />
        )}
      </Modal>
    </div>
  );
}
