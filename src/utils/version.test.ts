import { describe, expect, it } from 'vitest';
import { APP_BUILD, APP_VERSION, buildLabel, versionLabel } from './version';

// 构建期注入值不可在测试里伪造（vite 在 transform 期替换 import.meta.env），
// 这里守住两条可观察契约：永不为空（dev 回落）+ 标签形态稳定。
describe('build version label', () => {
  it('never renders an empty version', () => {
    expect(APP_VERSION.length).toBeGreaterThan(0);
    expect(APP_VERSION === 'dev' || /^\d+\.\d+\.\d+/.test(APP_VERSION)).toBe(true);
    expect(versionLabel()).toBe(`v${APP_VERSION}`);
  });

  it('build label falls back to dev and truncates to 7 chars', () => {
    expect(buildLabel()).toBe(APP_BUILD ? APP_BUILD.slice(0, 7) : 'dev');
    expect(buildLabel().length).toBeLessThanOrEqual(7);
  });
});
