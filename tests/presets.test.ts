import { describe, expect, it } from 'vitest';
import { BUILT_IN_PRESETS, resolvePresets } from '../src/core/presets';

describe('resolvePresets', () => {
  it('内置 5 个预设，标签名解析为 tagid，缺失标签单独记录', () => {
    const map = new Map<string, number>([
      ['放松', 1],
      ['休闲', 2],
      ['类魂系列', 10],
      ['多人', 20],
    ]);
    const presets = resolvePresets(map);
    expect(presets).toHaveLength(5);
    expect(presets.map((p) => p.id)).toEqual(['relax', 'suffer', 'coop', 'backlog', 'light']);

    const relax = presets[0];
    expect(relax.tagIds).toEqual([1, 2]);
    expect(relax.tagNames).toEqual(['放松', '休闲']);
    expect(relax.missingTags).toEqual(['治愈系', '温馨惬意']);
    expect(relax.mode).toBe('or');
    expect(relax.play).toBe('all');

    const suffer = presets[1];
    expect(suffer.tagIds).toEqual([10]);
    expect(suffer.missingTags).toEqual(['低容错', '蓄意操控困难', '永久死亡']);

    const coop = presets[2];
    expect(coop.tagIds).toEqual([20]);

    const backlog = presets[3];
    expect(backlog.tagIds).toEqual([]);
    expect(backlog.missingTags).toEqual([]);
    expect(backlog.play).toBe('unplayed');
    expect(backlog.mode).toBe('and');

    const light = presets[4];
    expect(light.tagIds).toEqual([2, 1]); // 按 tagNames 顺序：休闲、短篇、放松、小游戏
    expect(light.missingTags).toEqual(['短篇', '小游戏']);
  });

  it('标签字典为空时全部降级，不抛错', () => {
    const presets = resolvePresets(new Map());
    expect(presets).toHaveLength(BUILT_IN_PRESETS.length);
    for (const preset of presets) {
      expect(preset.tagIds).toEqual([]);
      expect(preset.tagNames).toEqual([]);
    }
    expect(presets[0].missingTags).toEqual(BUILT_IN_PRESETS[0].tagNames);
    expect(presets[3].missingTags).toEqual([]);
  });
});
