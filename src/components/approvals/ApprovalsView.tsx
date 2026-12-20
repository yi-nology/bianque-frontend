// 审批中心页（对标 OpenOcta approvals view）：跨会话审批单集中浏览 + 行展开复用
// ApprovalCard 做决策（L4 双确认/倒计时/方案详情全在卡内，不重复实现）。
// 10s 轮询兜住卡内决策后的列表状态收敛；行点会话列跳会话时间线。
// 批六五十深化（用户令「继续优化其他页面…丰富功能」）：
//   ① 搜索框——按单号/case_id/决策人/方案文本客户端过滤（listApprovals 无服务端
//      搜索参数，纯客户端 AND 匹配，命中与 Cmd+K 同款多词口径）；
//   ② 风险速滤——只看高危（risk_level≥3），pending 多时先处置最险的；
//   ③ 「方案」列——pending 行原占位文案「展开行进行批准/驳回」是纯浪费（点开前
//      不知道要批的是什么操作）⇒ 换成 plan_report 的方案动作摘要（recommendation.
//      action 优先，截断+Tooltip 全文），点开前可判读。
import { Alert, App as AntApp, Button, Input, Modal, Pagination, Segmented, Space, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import { fmtDateTime } from '../../utils/datetime';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useMemo, useState, useRef } from 'react';
import { usePersistedState } from '../../hooks/usePersistedState';
import { decide, listApprovals } from '../../api/approvals';
import { cancelSession } from '../../api/sessions';
import type { ApprovalView } from '../../types/api';
import { useAssetNav } from '../../store/assetNavStore';
import { ApprovalCard } from '../timeline/ApprovalCard';
import { RiskTag } from '../shared/RiskTag';
import { EmptyState, ErrorState } from '../shared/StateViews';
import { errMsg, isAuthError } from '../../api/client';
import { ApprovalStatusTag } from '../shared/StatusTag';
import { usePolling } from '../../hooks/usePolling';
import { requestTypePlain } from '../../utils/vocab';
import { parsePlanReport } from '../../utils/planReport';
import { parseApprovedSteps } from '../../utils/approvedSteps';
import { expiryUrgency } from '../../utils/approvalUrgency';

const POLL_MS = 10_000;

// 卡片视图每页卡数（扫描面节奏：12 张 ≈ 3 屏内可扫完）
const CARD_PAGE_SIZE = 12;

// 审批单号短码：真实全串 appr-{caseID}-{rand4}（appr-0920-abcdef12-1a2b3c4d 形态）
// 偏长，列表只给前 3 段；全串留 Tooltip 与复制（copyable.text 指定原文）。
function approvalShort(id: string): string {
  const parts = id.split('-');
  return parts.length > 3 ? parts.slice(0, 3).join('-') : id;
}

const TABS: { key: string; label: string }[] = [
  { key: 'pending', label: '待审批' },
  { key: 'approved', label: '已批准' },
  { key: 'rejected', label: '已驳回' },
  { key: 'expired', label: '已超时' },
  { key: 'cancelled', label: '已取消' },
  { key: '', label: '全部' },
];

// 方案动作摘要：plan_report 的 recommendation.action 优先（一步说清要干什么），
// 回退 conclusion/summary；都没有=null（渲染层回落占位文案）。
// 解析走单源 parsePlanReport（与 ApprovalCard 同一解析器，两行不各写一份）。
export function planActionSummary(planReport: string): string | null {
  const parsed = parsePlanReport(planReport);
  if (!parsed) return null;
  const action = parsed.recommendation?.action?.trim();
  if (action) return action;
  const conclusion = (parsed.conclusion || parsed.summary || '').trim();
  return conclusion || null;
}


// 批量批准资格（前端护栏，最终仍逐单过服务端 decide 全链校验）：L4 高危须逐单
// 双确认；方案单（request_type=plan）须逐单选择「批准并执行/仅认可」，不可批量代决。
// 批量驳回是 deny 方向，不限资格（仍逐单走 decide，过期/已决自然失败）。
export function batchApproveEligible(r: ApprovalView): boolean {
  return r.risk_level < 4 && r.request_type !== 'plan';
}

export function ApprovalsView() {
  const { message, modal } = AntApp.useApp();
  const openSession = useAssetNav((s) => s.openSession);
  // 页签/视图/风险滤落 localStorage（LoopForge obsTab 持久化对齐）——重载保持。
  const [tab, setTab] = usePersistedState<string>('bq.approvals.tab', 'pending', TABS.map((t) => t.key));
  const [rows, setRows] = useState<ApprovalView[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  // 批六五十：客户端搜索词 + 风险速滤（'all' | 'high'）。搜索纯客户端（服务端
  // listApprovals 无搜索参数），AND 多词命中单号/case_id/决策人/方案摘要/决策备注。
  const [query, setQuery] = useState('');
  const [riskFilter, setRiskFilter] = usePersistedState<'all' | 'high'>('bq.approvals.riskFilter', 'all', ['all', 'high'] as const);
  // 失败面独立成框（M2d 三态组件构造满足）：首载失败且无存量行时渲染 ErrorState
  // （可重试），不再把「服务挂了」渲染成「当前没有待审批」——两者界面必须可分辨。
  // 轮询期存量行仍在时不抢页面（toast 已提示，下一拍成功自动清位）。
  const [loadError, setLoadError] = useState('');
  // 多卡视图（M2d 视觉/多卡片）：表格/卡片双形态。卡片=待办扫描面（风险色条+方案摘要+
  // 会话/单号/时间一眼收），展开内嵌 ApprovalCard 处置；表格保留列对比与分页形态。
  // LF 对齐：审批是逐单决策场景，默认卡片（每卡一个主操作）；批量/历史对比一键切表格。
  // 两视图共用同一 visibleRows/决策回调，状态收敛零分叉。
  const [viewMode, setViewMode] = usePersistedState<'table' | 'cards'>('bq.approvals.viewMode', 'cards', ['table', 'cards'] as const);
  const [cardPage, setCardPage] = useState(1);
  const [openCard, setOpenCard] = useState<string | null>(null);
  // 批量决策（LoopForge 审批面板对齐）：逐单调用同一 decide 端点（权限/L4/方案单
  // 护栏全部继承），部分失败逐项汇总——不做服务端批量捷径，避免绕过单笔校验。
  const [selectedIDs, setSelectedIDs] = useState<string[]>([]);
  const [batchDecision, setBatchDecision] = useState<'approved' | 'rejected' | null>(null);
  const [batchNote, setBatchNote] = useState('');
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);

  // 轮询失败只 toast 一次（评审 P1：10s 一条轰炸复发）；成功复位，恢复后再失败可再提示。
  const failedRef = useRef(false);
  const fetchList = (status = tab) => {
    setLoading(true);
    void listApprovals(status)
      .then((r) => {
        setRows(r.items ?? []);
        setTotal(r.total ?? 0);
        setLoadError('');
        failedRef.current = false;
      })
      .catch((e) => {
        if (isAuthError(e)) return; // 401：登录框已接管
        setLoadError(errMsg(e, '审批单加载失败'));
        if (failedRef.current) return;
        failedRef.current = true;
        message.error(errMsg(e, '审批单加载失败'));
      })
      .finally(() => setLoading(false));
  };

  usePolling(
    () => fetchList(tab),
    POLL_MS,
    { whenHidden: false, deps: [tab] },
  );

  const gotoSession = (sessionID: string) => {
    if (!sessionID) return;
    openSession(sessionID);
  };

  // 取消流程（LoopForge 审批卡 ⋯ 菜单对齐）：复用会话取消端点——待审单置 cancelled、
  // 会话协作中止；已批准的步骤不会执行。终态/无会话的单不显示入口。
  const cancelFlow = (r: ApprovalView) => {
    if (!r.session_id) return;
    modal.confirm({
      title: '取消这次审批流程？',
      content: '将取消待审单并中止对应会话（已批准/已执行步骤不受影响）。',
      okText: '取消流程',
      okButtonProps: { danger: true },
      cancelText: '返回',
      onOk: async () => {
        try {
          await cancelSession(r.session_id);
          message.success('已取消审批流程');
          fetchList(tab);
        } catch (e) {
          message.error(errMsg(e, '取消流程失败'));
        }
      },
    });
  };

  // 决策即时收敛（表/卡两视图共用）：pending Tab 下该行语义已离开（移除+总数递减），
  // 其余 Tab 原位替换。
  const applyDecided = (fresh: ApprovalView) => {
    if (tab === 'pending' && fresh.status !== 'pending') {
      setRows((rs) => rs.filter((x) => x.approval_id !== fresh.approval_id));
      setTotal((t) => Math.max(0, t - 1));
      setOpenCard((cur) => (cur === fresh.approval_id ? null : cur));
    } else {
      setRows((rs) => rs.map((x) => (x.approval_id === fresh.approval_id ? fresh : x)));
    }
  };

  // 客户端过滤（批六五十）：风险速滤先行（cheap），搜索词 AND 命中多字段。
  // 方案摘要每行解析一次进 useMemo——parsePlanReport 对坏 JSON 有 looseParse
  // 双尝试，千行级列表也只在一轮渲染里跑。
  const selectedRows = useMemo(
    () => rows.filter((r) => selectedIDs.includes(r.approval_id)),
    [rows, selectedIDs],
  );
  const approveBlocked = selectedRows.some((r) => !batchApproveEligible(r));

  const runBatch = async () => {
    if (!batchDecision || selectedIDs.length === 0) return;
    const dec = batchDecision;
    const ids = [...selectedIDs];
    setBatchRunning(true);
    setBatchProgress({ done: 0, total: ids.length });
    let ok = 0;
    const fails: string[] = [];
    for (let i = 0; i < ids.length; i++) {
      try {
        await decide(ids[i], dec, '', batchNote.trim(), '');
        ok += 1;
      } catch (e) {
        fails.push(`${ids[i].slice(-8)}：${errMsg(e, '决策失败')}`);
      }
      setBatchProgress({ done: i + 1, total: ids.length });
    }
    setBatchRunning(false);
    setBatchProgress(null);
    setBatchDecision(null);
    setBatchNote('');
    setSelectedIDs([]);
    await fetchList('pending');
    if (fails.length) {
      message.warning(`批量${dec === 'approved' ? '批准' : '驳回'}：成功 ${ok} / 失败 ${fails.length}（${fails.slice(0, 2).join('；')}）`);
    } else {
      message.success(`已${dec === 'approved' ? '批准' : '驳回'} ${ok} 单`);
    }
  };

  const batchBar = tab === 'pending' && selectedIDs.length > 0 ? (
    <div className="approvals-batch-bar">
      <Typography.Text strong>已选 {selectedIDs.length} 单</Typography.Text>
      <Space size={8}>
        <Tooltip title={approveBlocked ? '选中含 L4 高危或方案单，请逐单处置' : '逐单调用决策端点，失败项不影响其他单'}>
          <Button
            size="small"
            type="primary"
            disabled={approveBlocked || batchRunning}
            onClick={() => setBatchDecision('approved')}
          >
            批量批准
          </Button>
        </Tooltip>
        <Button size="small" danger disabled={batchRunning} onClick={() => setBatchDecision('rejected')}>
          批量驳回
        </Button>
        <Button size="small" type="link" onClick={() => setSelectedIDs([])}>
          清除
        </Button>
      </Space>
    </div>
  ) : null;

  const visibleRows = useMemo(() => {
    let out = rows;
    if (riskFilter === 'high') out = out.filter((r) => r.risk_level >= 3);
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      out = out.filter((r) => {
        const hay = [
          r.approval_id,
          r.case_id,
          r.session_id,
          r.decided_by,
          r.decision_note,
          r.request_type,
          planActionSummary(r.plan_report) ?? '',
        ]
          .join(' ')
          .toLowerCase();
        return words.every((w) => hay.includes(w));
      });
    }
    return out;
  }, [rows, query, riskFilter]);

  // 卡片分页（过滤后行数变化时钳制页码，空集合也停在 1）
  const cardPages = Math.max(1, Math.ceil(visibleRows.length / CARD_PAGE_SIZE));
  const cardPageSafe = Math.min(cardPage, cardPages);
  const cardRows = visibleRows.slice((cardPageSafe - 1) * CARD_PAGE_SIZE, cardPageSafe * CARD_PAGE_SIZE);

  return (
    <div className="page">
      <Tabs
        activeKey={tab}
        onChange={(k) => { setTab(k); setCardPage(1); setOpenCard(null); setSelectedIDs([]); setBatchDecision(null); }}
        tabBarExtraContent={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Segmented
              size="small"
              value={viewMode}
              onChange={(v) => { setViewMode(v as 'table' | 'cards'); setOpenCard(null); setCardPage(1); }}
              options={[
                { label: '表格', value: 'table' },
                { label: '卡片', value: 'cards' },
              ]}
            />
            {/* 批六五十：搜索 + 风险速滤（客户端）。riskFilter 用 allowClear 语义的双态
                Segmented——「全部」是缺省态不强调，「高危」给出视觉权重。 */}
            <Segmented
              size="small"
              value={riskFilter}
              onChange={(v) => setRiskFilter(v as 'all' | 'high')}
              options={[
                { label: '全部风险', value: 'all' },
                { label: '仅高危 ≥L3', value: 'high' },
              ]}
            />
            <Input
              size="small"
              allowClear
              prefix={<SearchOutlined style={{ color: 'var(--text-secondary)' }} />}
              placeholder="搜单号 / 会话 / 决策人 / 方案…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ width: 220 }}
              aria-label="搜索审批单"
            />
            <Button size="small" icon={<ReloadOutlined />} onClick={() => fetchList(tab)} loading={loading}>
              刷新
            </Button>
          </div>
        }
        items={TABS.map((t) => ({ key: t.key, label: t.label }))}
      />
      {loadError && rows.length === 0 ? (
        <ErrorState title="审批单加载失败" error={loadError} onRetry={() => fetchList(tab)} />
      ) : viewMode === 'cards' ? (
        <div aria-label="审批卡片视图">
          {visibleRows.length === 0 ? (
            <EmptyState title={tab === 'pending' ? '当前没有待审批的高危操作' : '暂无记录'} />
          ) : (
            <>
              <div className="approval-card-grid">
                {cardRows.map((r) => {
                  const expanded = openCard === r.approval_id;
                  const plan = planActionSummary(r.plan_report);
                  const urgency = r.status === 'pending' ? expiryUrgency(r.expires_at) : null;
                  return (
                    <div
                      key={r.approval_id}
                      className="approval-card"
                      data-risk={r.risk_level >= 3 ? 'high' : 'normal'}
                    >
                      <div className="approval-card-head">
                        <RiskTag level={r.risk_level} />
                        {r.request_type ? <Tag style={{ marginRight: 0 }}>{requestTypePlain(r.request_type)}</Tag> : null}
                        {urgency && <Tag color={urgency.color} style={{ marginInlineEnd: 0 }}>{urgency.label}</Tag>}
                        <span style={{ flex: 1 }} />
                        {r.status === 'pending' && r.l4_first_at ? (
                          <Tooltip title="L4 首次批准已受理，展开完成第二次确认">
                            <Tag color="orange" style={{ marginRight: 0 }}>待二次确认</Tag>
                          </Tooltip>
                        ) : (
                          <ApprovalStatusTag status={r.status} />
                        )}
                      </div>
                      <div className={`approval-card-plan${plan ? '' : ' is-empty'}`}>
                        {plan || '展开处置查看方案与审批依据'}
                      </div>
                      <div className="approval-card-meta">
                        <Tooltip title={r.approval_id}>
                          <span className="mono">{approvalShort(r.approval_id)}</span>
                        </Tooltip>
                        {r.session_id ? (
                          <Tooltip title={r.session_id}>
                            <Button type="link" size="small" style={{ padding: 0 }} onClick={() => gotoSession(r.session_id)}>
                              <span className="mono">{r.case_id || r.session_id}</span>
                            </Button>
                          </Tooltip>
                        ) : null}
                        <span className="approval-card-time">{fmtDateTime(r.created_at)}</span>
                      </div>
                      <div className="approval-card-foot">
                        <span className="approval-card-decision">{r.decided_by ? `决策：${r.decided_by}` : ''}</span>
                        <Space size={6}>
                          {r.status === 'pending' && r.session_id ? (
                            <Button size="small" danger onClick={() => cancelFlow(r)}>
                              取消流程
                            </Button>
                          ) : null}
                          <Button size="small" onClick={() => setOpenCard(expanded ? null : r.approval_id)}>
                            {expanded ? '收起处置' : '展开处置'}
                          </Button>
                        </Space>
                      </div>
                      {expanded ? (
                        <div className="approval-card-body">
                          <ApprovalCard approval={r} onDecided={applyDecided} />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              {visibleRows.length > CARD_PAGE_SIZE ? (
                <div style={{ textAlign: 'center', marginTop: 12 }}>
                  <Pagination
                    size="small"
                    current={cardPageSafe}
                    pageSize={CARD_PAGE_SIZE}
                    total={visibleRows.length}
                    showSizeChanger={false}
                    onChange={(p) => { setCardPage(p); setOpenCard(null); }}
                  />
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : (
      <>
      {batchBar}
      <Table<ApprovalView>
        size="small"
        rowKey="approval_id"
        loading={loading}
        dataSource={visibleRows}
        rowSelection={
          tab === 'pending'
            ? {
                selectedRowKeys: selectedIDs,
                onChange: (keys) => setSelectedIDs(keys as string[]),
              }
            : undefined
        }
        // 列宽契约（批次四百六十九）：
        // ① tableLayout="fixed"：rc-table 只在列定义有 ellipsis 时才切 fixed 布局
        //    ⇒ 否则声明宽度只是建议、实际由浏览器按内容分配（此前「决策」列被压到
        //    29px，表头竖排成「决」「策」，实弹）。
        // ② scroll.x 下限 = 各列宽之和 980（含展开列 48）：窄屏横向滚动，而不是把某列
        //    压成 0 宽。
        tableLayout="fixed"
        scroll={{ x: 1076 }}
        locale={{
          emptyText: (
            // 空态紧凑化（批次四百六十九）：此前 padding 24px + 插画 104px 高
            // ⇒ 空态区高 ~180px，而文案无对齐 ⇒ 插画与文字基线错位。⇒ 居中紧凑排布。
            <EmptyState title={tab === 'pending' ? '当前没有待审批的高危操作' : '暂无记录'} />
          ),
        }}
        pagination={{ pageSize: 20, total, showSizeChanger: false, showTotal: (n) => `共 ${n} 单` }}
        expandable={{
          expandedRowRender: (r) => <ApprovalCard approval={r} onDecided={applyDecided} />,
          rowExpandable: () => true,
        }}
        onRow={(r) => ({ style: { cursor: r.session_id ? 'default' : undefined } })}
        columns={[
          {
            title: '创建时间',
            dataIndex: 'created_at',
            key: 'created',
            width: 130,
            render: (v: string) => <span className="mono" style={{ fontSize: 12 }}>{fmtDateTime(v)}</span>,
          },
          {
            title: '操作类型',
            dataIndex: 'request_type',
            key: 'request_type',
            width: 110,
            // 人话化展示位（request_type 开放枚举：已知映射+原值兜底），原值留 Tooltip
            render: (v: string) =>
              v ? (
                <Tooltip title={v}>
                  <Tag style={{ marginRight: 0 }}>{requestTypePlain(v)}</Tag>
                </Tooltip>
              ) : (
                '-'
              ),
          },
          { title: '风险', dataIndex: 'risk_level', key: 'risk', width: 72, render: (v: number) => <RiskTag level={v} /> },
          {
            title: '审批单号',
            dataIndex: 'approval_id',
            key: 'approval_id',
            width: 160,
            render: (v: string) => (
              <Tooltip title={v}>
                <Typography.Text
                  copyable={{ tooltips: ['复制单号', '已复制'], text: v }}
                  className="mono"
                  style={{ fontSize: 12 }}
                >
                  {approvalShort(v)}
                </Typography.Text>
              </Tooltip>
            ),
          },
          {
            title: '会话',
            key: 'session',
            width: 140,
            // 全站会话口径 = case 短码（与会话列表一致）；跳转仍按 session_id
            render: (_, r) => {
              const label = r.case_id || r.session_id;
              if (!r.session_id) return '-';
              return (
                <Tooltip title={r.session_id}>
                  <Button type="link" size="small" style={{ padding: 0 }} onClick={() => gotoSession(r.session_id)}>
                    <span className="mono" style={{ fontSize: 12 }}>
                      {label}
                    </span>
                  </Button>
                </Tooltip>
              );
            },
          },
          {
            title: '状态',
            dataIndex: 'status',
            key: 'status',
            width: 92,
            render: (v: string, r) => {
              if (v === 'pending' && r.l4_first_at) {
                return (
                  <Tooltip title="L4 首次批准已受理，展开行完成第二次确认">
                    <Tag color="orange" style={{ marginRight: 0 }}>
                      待二次确认
                    </Tag>
                  </Tooltip>
                );
              }
              const urg = v === 'pending' ? expiryUrgency(r.expires_at) : null;
              return (
                <Space size={4}>
                  <ApprovalStatusTag status={v} />
                  {urg && <Tag color={urg.color} style={{ marginInlineEnd: 0, fontSize: 10 }}>{urg.label}</Tag>}
                </Space>
              );
            },
          },
          {
            title: '决策',
            key: 'decision',
            // 列宽契约（批次四百六十九）：本列**无 width** ⇒ 容器（828px）不足各列
            // width 之和时，浏览器压缩最后一列到 29px ⇒ 表头「决策」竖排成「决」「策」
            // （实弹）。⇒ 给显式宽度 + 内容省略（完整值走 Tooltip）。
            width: 228,
            render: (_, r) => {
              if (r.decided_by) {
                // 批C5：部分放行已决单在列表行同步回显（与 ApprovalCard 同一单源解析）
                const decidedSteps = parseApprovedSteps(r.approved_steps);
                return (
                  <Space size={4} wrap>
                    {decidedSteps.length > 0 && (
                      <Tag color="cyan" style={{ marginRight: 0 }}>
                        部分放行：第 {decidedSteps.join('、')} 步
                      </Tag>
                    )}
                    <Typography.Text
                      type="secondary"
                      style={{ fontSize: 12 }}
                      ellipsis={{ tooltip: r.decision_note ? `${r.decided_by} · ${r.decision_note}` : r.decided_by }}
                    >
                      {r.decided_by === 'system_policy' ? (
                        <Tooltip title="按会话执行方式自动批准（低风险放行），与人工决策同等留痕">
                          <Tag color="blue" style={{ marginRight: 4 }}>
                            系统自动批准
                          </Tag>
                        </Tooltip>
                      ) : (
                        r.decided_by
                      )}
                      {r.decision_note ? ` · ${r.decision_note}` : ''}
                    </Typography.Text>
                  </Space>
                );
              }
              // 批六五十：pending 行原占位文案「展开行进行批准/驳回」点开前不知道要批
              // 什么 ⇒ 换成方案动作摘要（截断 + Tooltip 全文），可判读才谈得上快速决策。
              if (r.status === 'pending') {
                const summary = planActionSummary(r.plan_report);
                if (summary) {
                  return (
                    <Typography.Text style={{ fontSize: 12 }} ellipsis={{ tooltip: summary }}>
                      {summary}
                    </Typography.Text>
                  );
                }
                return (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    展开行查看方案详情
                  </Typography.Text>
                );
              }
              return (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  -
                </Typography.Text>
              );
            },
          },
          {
            title: '操作',
            key: 'ops',
            width: 96,
            render: (_, r) =>
              r.status === 'pending' && r.session_id ? (
                <Button size="small" type="link" danger style={{ padding: 0 }} onClick={() => cancelFlow(r)}>
                  取消流程
                </Button>
              ) : (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  -
                </Typography.Text>
              ),
          },
        ]}
      />
      <Modal
        open={!!batchDecision}
        title={`批量${batchDecision === 'approved' ? '批准' : '驳回'} ${selectedIDs.length} 单`}
        okText="确认执行"
        cancelText="取消"
        confirmLoading={batchRunning}
        onOk={() => void runBatch()}
        onCancel={() => {
          if (batchRunning) return;
          setBatchDecision(null);
          setBatchNote('');
          setBatchProgress(null);
        }}
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          title="逐单调用同一决策端点，失败项不影响其他单"
          description="权限、L4 双确认、方案单等校验全部继承单笔路径；L4/方案单已由批量批准按钮资格拦截。"
        />
        <Input.TextArea
          rows={3}
          value={batchNote}
          onChange={(e) => setBatchNote(e.target.value)}
          placeholder="批量决策备注（可选，会写入每单决策记录）"
          disabled={batchRunning}
        />
        {batchProgress ? (
          <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
            进度 {batchProgress.done}/{batchProgress.total}
          </Typography.Text>
        ) : null}
      </Modal>
      </>
      )}
      <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
        超时未批的审批单自动驳回（默认拒绝，宁可不执行也不乱执行）；L4 高危需短语二次确认。展开任意行查看方案详情与决策操作。
      </Typography.Text>
    </div>
  );
}
