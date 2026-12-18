// 定时任务一级页（LoopForge「流程与任务 · 定时任务」对位）：
// 从工作流页的第三个 Tab 升为独立路由 #/schedules，设置二级侧栏直达。
// 三个真实数据面：
//   ① 定时任务——现有 AutomationsView（状态筛选/卡片/编辑/运行历史/模板）；
//   ② LOOP 触发——需求自动派发触发（RequirementTriggersPanel：按 cron 扫描待处理需求
//      自动派发绑定工作流模板；LoopForge「LOOP 触发」对齐，每作用域一份配置）；
//   ③ 执行记录——全局拍级簿记（AutomationExecutionsPanel）。
// LF 的「共享任务市场」在扁鹊尚无可对齐的数据面，不伪造空 Tab。
import { App as AntApp, Segmented } from 'antd';
import { ClockCircleOutlined, HistoryOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AutomationsView } from '../automation/AutomationsView';
import { AutomationExecutionsPanel } from '../automation/AutomationExecutionsPanel';
import { RequirementTriggersPanel } from '../automation/RequirementTriggersPanel';
import { usePageHeaderStore } from '../../store/pageHeaderStore';
import { useAutomationEditDirty } from '../../store/automationEditDirtyStore';

type ScheduleTab = 'jobs' | 'triggers' | 'executions';

const HEADER_OWNER = 'schedules';

function readTab(): ScheduleTab {
  try {
    const m = window.location.hash.match(/[?&]tab=([a-z]+)/);
    if (m?.[1] === 'executions') return 'executions';
    if (m?.[1] === 'triggers') return 'triggers';
    return 'jobs';
  } catch {
    return 'jobs';
  }
}

export function SchedulesView() {
  const { modal } = AntApp.useApp();
  const [tab, setTab] = useState<ScheduleTab>(readTab);
  const publish = usePageHeaderStore((s) => s.publish);
  const clear = usePageHeaderStore((s) => s.clear);
  const dirty = useAutomationEditDirty((s) => s.dirty);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    const onHash = () => setTab(readTab());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const changeTab = useCallback((next: ScheduleTab) => {
    const apply = () => {
      const target = next === 'jobs' ? '#/schedules' : `#/schedules?tab=${next}`;
      if (window.location.hash !== target) window.location.hash = target;
      setTab(next);
    };
    if (!dirtyRef.current) {
      apply();
      return;
    }
    modal.confirm({
      title: '放弃未保存的修改？',
      content: '你对定时任务的修改尚未保存，离开后修改将丢失。',
      okText: '放弃修改',
      okButtonProps: { danger: true },
      cancelText: '继续编辑',
      onOk: apply,
    });
  }, [modal]);

  useEffect(() => {
    publish(
      HEADER_OWNER,
      <Segmented
        size="small"
        value={tab}
        onChange={(v) => changeTab(v as ScheduleTab)}
        options={[
          { label: '定时任务', value: 'jobs', icon: <ClockCircleOutlined /> },
          { label: 'LOOP 触发', value: 'triggers', icon: <ThunderboltOutlined /> },
          { label: '执行记录', value: 'executions', icon: <HistoryOutlined /> },
        ]}
      />,
    );
    return () => clear(HEADER_OWNER);
  }, [tab, publish, clear, changeTab]);

  return (
    <div className="page page--column">
      <div className="page--column-body">
        {tab === 'jobs' ? (
          <AutomationsView />
        ) : tab === 'triggers' ? (
          <RequirementTriggersPanel />
        ) : (
          <AutomationExecutionsPanel />
        )}
      </div>
    </div>
  );
}
