import { JSON_SCHEMA, load } from 'js-yaml';

export type Cloud = 'yes' | 'no' | 'unknown';
export type Platform = 'windows' | 'linux' | 'proton';
export type SaveRule = { pattern: string; windows: boolean; linux: boolean };
export type SaveGame = {
  appid: number;
  title: string;
  cloud: Cloud;
  rules: SaveRule[];
  ambiguous: boolean;
  registry: boolean;
};

function record(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
export function validId(id: unknown): id is number {
  return typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 0xffffffff;
}

function applicable(when: unknown, os: 'windows' | 'linux') {
  if (when === undefined) return true;
  return (
    Array.isArray(when) &&
    when.length <= 32 &&
    when.some(
      (c) =>
        record(c) &&
        Object.keys(c).every((k) => k === 'store' || k === 'os') &&
        (c.store === undefined || c.store === 'steam') &&
        (c.os === undefined || c.os === os),
    )
  );
}

// The official manifest is data, not a set of commands. No launch, registry
// or secondary-manifest instructions execute in this prototype.
export function indexManifest(yaml: string) {
  if (Buffer.byteLength(yaml) > 32 * 1024 * 1024) throw Error('清单过大');
  const options = { schema: JSON_SCHEMA, maxDepth: 32 };
  const data = load(yaml, options);
  if (!record(data)) throw Error('清单格式无效');
  const games = new Map<number, SaveGame>();
  let work = 0;
  for (const [title, entry] of Object.entries(data)) {
    if (!record(entry) || entry.alias !== undefined) continue;
    const primary = record(entry.steam) ? entry.steam.id : null;
    const extra = record(entry.id) ? entry.id.steamExtra : null;
    if (Array.isArray(extra) && extra.length > 1024) throw Error('附加 AppID 过多');
    const ids = new Set([primary, ...(Array.isArray(extra) ? extra : [])].filter(validId));
    if (!ids.size) continue;
    const cloud = record(entry.cloud) ? entry.cloud.steam : undefined;
    const rules: SaveRule[] = [];
    if (record(entry.files)) {
      for (const [pattern, info] of Object.entries(entry.files)) {
        if (++work > 300_000) throw Error('清单规则过多');
        if (
          !record(info) ||
          !Array.isArray(info.tags) ||
          info.tags.length > 32 ||
          !info.tags.includes('save')
        )
          continue;
        const windows = applicable(info.when, 'windows'),
          linux = applicable(info.when, 'linux');
        if (windows || linux) rules.push({ pattern, windows, linux });
      }
    }
    for (const appid of ids) {
      if (++work > 300_000) throw Error('清单规则过多');
      const old = games.get(appid);
      games.set(appid, {
        appid,
        title,
        registry: record(entry.registry),
        ambiguous: !!old,
        rules: old ? [] : rules,
        cloud: old ? 'unknown' : cloud === true ? 'yes' : cloud === false ? 'no' : 'unknown',
      });
    }
  }
  return games;
}
