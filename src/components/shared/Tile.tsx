// 名称色块瓦片（市场/事件源等资产卡共用）：按名称哈希取底色+首字母，深色主题友好。
// 批G1：8 槽色全部收编 octop-tokens --fn-avatar-palette-*（明暗双套，1 槽跟随品牌调色板）。
const TILE_COLORS = [
  'var(--fn-avatar-palette-1)',
  'var(--fn-avatar-palette-2)',
  'var(--fn-avatar-palette-3)',
  'var(--fn-avatar-palette-4)',
  'var(--fn-avatar-palette-5)',
  'var(--fn-avatar-palette-6)',
  'var(--fn-avatar-palette-7)',
  'var(--fn-avatar-palette-8)',
];

function tileColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return TILE_COLORS[h % TILE_COLORS.length];
}

export function Tile({ name, size = 44 }: { name: string; size?: number }) {
  const bg = tileColor(name);
  return (
    <div
      style={{
        width: size, height: size, borderRadius: 10, background: bg, color: 'var(--fn-color-on-brand)',
        display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: size * 0.42,
        flexShrink: 0, userSelect: 'none',
      }}
      aria-label={name}
    >
      {(name[0] ?? '?').toUpperCase()}
    </div>
  );
}
