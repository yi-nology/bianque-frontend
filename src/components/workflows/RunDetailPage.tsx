// P3 独立运行详情页（LF run-approval 图对位）：#/rundetail/<session_id> 深链直达，
// 返回键回运行记录 Tab（?tab=runs）。内容复用 RunDetailDrawer 的 page 形态
// （双形态单源：标题/元数据 chip/操作行/正文与抽屉同源，不复制两份）。
import { useAssetNav } from '../../store/assetNavStore';
import { RunDetailDrawer } from './RunDetailDrawer';

export function RunDetailPage() {
  const navigate = useAssetNav((s) => s.navigate);
  // hash 三段式 id 解析（与 RequirementsView 同款：store 只认 view，id 归页面自理）。
  const id = window.location.hash.match(/^#\/rundetail\/([A-Za-z0-9_-]+)$/)?.[1] ?? '';

  if (!id) {
    return (
      <div className="run-detail-page">
        <div className="run-detail-page-head">
          <span style={{ fontWeight: 600 }}>运行详情</span>
        </div>
        <div className="run-detail-page-body">
          <p style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
            缺少运行标识——请从「工作流 → 运行记录」进入，或检查地址栏的 #/rundetail/&lt;session_id&gt;。
          </p>
        </div>
      </div>
    );
  }

  return (
    <RunDetailDrawer
      open
      variant="page"
      run={{ session_id: id }}
      onClose={() => navigate('workflows', undefined, 'runs')}
    />
  );
}
