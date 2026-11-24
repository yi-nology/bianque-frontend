// 剪贴板单源：navigator.clipboard 在非 secure context（本项目明确支持的麒麟/局域网
// http 部署）下是 undefined；且 execCommand('copy') 在真机 Chrome+http 下会「返回 true
// 但内容静默没写入」（批六七八 43 实弹复现：pbpaste 仍旧内容）。修法=copy 事件拦截
// 直接写 clipboardData（不依赖选区），失败显形抛错（调用方必须给 toast 出口）。
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* 授权拒绝等 → 落 execCommand 兜底 */
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  const onCopy = (e: ClipboardEvent) => {
    e.clipboardData?.setData('text/plain', text);
    e.preventDefault();
  };
  ta.addEventListener('copy', onCopy);
  document.body.appendChild(ta);
  const prev = document.activeElement as HTMLElement | null;
  ta.focus();
  ta.select();
  const ok = document.execCommand('copy');
  ta.removeEventListener('copy', onCopy);
  document.body.removeChild(ta);
  prev?.focus?.();
  if (!ok) throw new Error('clipboard unavailable');
}
