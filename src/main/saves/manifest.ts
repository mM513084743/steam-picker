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

export function validId(id: unknown): id is number {
  return typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= 0xffffffff;
}
