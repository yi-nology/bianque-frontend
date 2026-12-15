// 工作流统一页（批次一百七十二建，批616 改形；LF 对齐轮删定时任务 Tab）：
// 诊断链（编排定义）与运行视图收敛为一个侧栏面。Tab 事实源 = hash ?tab=
// （flows 缺省 | runs），深链可定位。
// 定时任务已升为独立页 #/schedules（设置「流程与任务」组）；旧
// #/workflows?tab=schedules[&edit=] 深链在此重定向，edit 参数原样保留。
import { Segmented } from 'antd';
import { useEffect } from 'react';
import { ApartmentOutlined, HistoryOutlined } from '@ant-design/icons';
import { ChainsView } from '../chains/ChainsView';
import { WorkflowRunsTab } from './WorkflowRunsTab';
import { useWorkflowTab, switchWorkflowTab } from './workflowTab';
import type { WorkflowTab } from './workflowTab';
import { usePageHeaderStore } from '../../store/pageHeaderStore';

export { switchWorkflowTab };
export type { WorkflowTab };

// 标题行槽的 owner 令牌（本视图独占；换视图时旧 owner 的清理不碰新 owner 的内容）。
const HEADER_OWNER = 'workflows';

export function WorkflowsView() {
  const [tab] = useWorkflowTab();
  const publish = usePageHeaderStore((s) => s.publish);
  const clear = usePageHeaderStore((s) => s.clear);

  // 旧深链重定向：定时任务已独立成页；edit 参数保留（AutomationEditView 读 ?edit=）。
  useEffect(() => {
    if (tab !== 'schedules') return;
    const m = window.location.hash.match(/[?&]edit=([^&]+)/);
    const target = m ? `#/schedules?edit=${m[1]}` : '#/schedules';
    if (window.location.hash !== target) window.location.hash = target;
  }, [tab]);

  // Tab 切换器发布到**页面标题行右侧**（octop PageShell 的 pathTabs 槽）。
  useEffect(() => {
    publish(
      HEADER_OWNER,
      <Segmented
        size="small"
        value={tab === 'runs' ? 'runs' : 'flows'}
        onChange={(v) => switchWorkflowTab(v as WorkflowTab)}
        options={[
          { label: '工作流', value: 'flows', icon: <ApartmentOutlined /> },
          { label: '运行记录', value: 'runs', icon: <HistoryOutlined /> },
        ]}
      />,
    );
    return () => clear(HEADER_OWNER);
  }, [tab, publish, clear]);

  // 重定向进行中不渲染旧定时任务体（避免双挂载）。
  if (tab === 'schedules') return null;

  return (
    <div className="page page--column">
      <div className="page--column-body">
        {tab === 'flows' ? <ChainsView /> : <WorkflowRunsTab />}
      </div>
    </div>
  );
}
