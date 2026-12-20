// LazyMount —— 重型卡片入视口才挂载（LoopForge obs-charts 对齐：图表占位骨架 +
// IntersectionObserver 进入视口才渲染）。Overview 页卡片多且重（图表/表格），
// 全量挂载首屏 JS 执行与 reflow 成本高；below-fold 卡片挂占位骨架，滚动到才真挂载。
//
// 挂载后保持挂载（不卸载）——统计页滚动往返不重复取数；未入过视口则一直占位。
// 挂载时内置卡片级 ErrorBoundary（scope=timeline）：单卡运行期抛错降级为卡片内
// 错误面板（重试/回总览双出口），不白屏整页总览——R8 错误恢复面。
import { useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from '../shared/ErrorBoundary';

export function LazyMount(props: { minHeight: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // IO 缺席（极旧内核/测试环境）⇒ 直接挂载——降级路径是「全量挂载」，不是白屏。
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((en) => en.isIntersecting)) {
          setInView(true);
          io.disconnect();
        }
      },
      { rootMargin: '120px' }, // 提前 120px 预挂载，滚动到位时图已出
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // 挂载即入边界：单卡崩溃只降级本卡，重试=清错原地重渲（LazyMount 不卸载语义不变）
  if (inView) return <ErrorBoundary scope="timeline">{props.children}</ErrorBoundary>;
  return (
    <div ref={ref} style={{ minHeight: props.minHeight }} className="bq-lazy-placeholder">
      <div style={{ height: 8 }} />
    </div>
  );
}
