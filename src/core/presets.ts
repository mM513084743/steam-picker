/** 内置抽卡预设（解析标签名 → tagid，缺标签时降级并提示）。 */
import type { PickerInstall, PickerMode, PickerPlay, PickerSource, PresetView } from '../shared/types';

export interface PresetDefinition {
  id: string;
  label: string;
  description: string;
  mode: PickerMode;
  tagNames: string[];
  play: PickerPlay;
  source: PickerSource;
  install: PickerInstall;
}

export const BUILT_IN_PRESETS: PresetDefinition[] = [
  {
    id: 'relax',
    label: '今晚放松',
    description: '放松、休闲、治愈系或温馨惬意',
    mode: 'or',
    tagNames: ['放松', '休闲', '治愈系', '温馨惬意'],
    play: 'all',
    source: 'all',
    install: 'all',
  },
  {
    id: 'suffer',
    label: '想受苦',
    description: '类魂、低容错、永久死亡或蓄意操控困难',
    mode: 'or',
    tagNames: ['类魂系列', '低容错', '蓄意操控困难', '永久死亡'],
    play: 'all',
    source: 'all',
    install: 'all',
  },
  {
    id: 'coop',
    label: '朋友联机',
    description: '在线合作、本地合作或多人',
    mode: 'or',
    tagNames: ['在线合作', '本地合作', '多人'],
    play: 'all',
    source: 'all',
    install: 'all',
  },
  {
    id: 'backlog',
    label: '清理没玩过的',
    description: '只从时长已知且为 0 的游戏里抽卡（家庭共享时长未知时不参与）',
    mode: 'and',
    tagNames: [],
    play: 'unplayed',
    source: 'all',
    install: 'all',
  },
  {
    id: 'light',
    label: '来一局轻量的',
    description: '休闲、短篇、放松或小游戏（只按标签，不承诺 30 分钟内玩完）',
    mode: 'or',
    tagNames: ['休闲', '短篇', '放松', '小游戏'],
    play: 'all',
    source: 'all',
    install: 'all',
  },
];

export function resolvePresets(tagIdByName: Map<string, number>): PresetView[] {
  return BUILT_IN_PRESETS.map((def) => {
    const tagIds: number[] = [];
    const tagNames: string[] = [];
    const missingTags: string[] = [];
    for (const name of def.tagNames) {
      const id = tagIdByName.get(name);
      if (id !== undefined) {
        tagIds.push(id);
        tagNames.push(name);
      } else {
        missingTags.push(name);
      }
    }
    return {
      id: def.id,
      label: def.label,
      description: def.description,
      mode: def.mode,
      tagIds,
      tagNames,
      missingTags,
      play: def.play,
      source: def.source,
      install: def.install,
    };
  });
}
