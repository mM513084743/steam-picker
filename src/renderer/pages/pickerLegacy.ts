import type { PickerFilters, PickerMode } from '../../shared/types';
import { defaults } from '../../core/batch';
const FILTERS_KEY = 'steam-picker.filters.v1';
const OPTIONS_KEY = 'steam-picker.options.v1';

const DEFAULT_FILTERS: PickerFilters = {
  mode: 'and',
  tagIds: [],
  excludeTagIds: [],
  source: 'all',
  install: 'all',
  play: 'all',
  includeCompleted: false,
};

interface StoredOptions {
  fullyRandom: boolean;
  unplayedBonus: boolean;
  cooldown: boolean;
}

const DEFAULT_OPTIONS: StoredOptions = { fullyRandom: false, unplayedBonus: true, cooldown: true };

function loadFilters(): PickerFilters {
  try {
    const raw = JSON.parse(localStorage.getItem(FILTERS_KEY) ?? 'null') as Partial<PickerFilters> | null;
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_FILTERS };
    const ints = (v: unknown): number[] =>
      Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
    const mode: PickerMode = raw.mode === 'or' ? 'or' : 'and';
    return {
      mode,
      tagIds: ints(raw.tagIds).slice(0, 60),
      excludeTagIds: ints(raw.excludeTagIds).slice(0, 60),
      source: raw.source === 'owned' || raw.source === 'family' ? raw.source : 'all',
      install: raw.install === 'installed' || raw.install === 'uninstalled' ? raw.install : 'all',
      play: raw.play === 'unplayed' || raw.play === 'lt2h' || raw.play === 'not30d' ? raw.play : 'all',
      includeCompleted: raw.includeCompleted === true,
    };
  } catch {
    return { ...DEFAULT_FILTERS };
  }
}

function loadOptions(): StoredOptions {
  try {
    const raw = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? 'null') as Partial<StoredOptions> | null;
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_OPTIONS };
    return {
      fullyRandom: raw.fullyRandom === true,
      unplayedBonus: raw.unplayedBonus !== false,
      cooldown: raw.cooldown !== false,
    };
  } catch {
    return { ...DEFAULT_OPTIONS };
  }
}

/** Preview must resolve the same settings as the first draw without claiming the old profile. */
export function initialPreferences(profile: number, claim = false) {
  try {
    const owner = localStorage.getItem('steam-picker.legacyOwner');
    if (owner && owner !== String(profile)) return defaults();
    if (claim && !owner) localStorage.setItem('steam-picker.legacyOwner', String(profile));
    return importLegacy();
  } catch {
    return defaults();
  }
}

export function importLegacy() {
  const p = defaults(),
    opts = loadOptions();
  p.equal = opts.fullyRandom;
  p.filters = loadFilters();
  if (!opts.unplayedBonus) p.factors.fresh = 1;
  if (!opts.cooldown) p.cooling = 'off';
  return p;
}
