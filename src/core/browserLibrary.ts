import { MAX_APPS } from './snapshot';

export const maxBrowserFileSize = 8 * 1024 * 1024;

export function profileNumber(input: string): string {
  const text = input.trim();
  const id = text.match(/^https:\/\/steamcommunity\.com\/profiles\/(\d{17})\/?$/i)?.[1] ?? text;
  if (!/^7656\d{13}$/.test(id)) return '';
  const accountId = BigInt(id) - 76561197960265728n;
  return accountId > 0n && accountId <= 4294967295n ? id : '';
}

export function ownedAppIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) throw Error('未找到 rgOwnedApps，请保存 Steam 官方数据页的原始 JSON 文件。');
  if (raw.length > MAX_APPS) throw Error('应用数量超过快照上限，未导入。');
  const ids = new Set<number>();
  for (const id of raw) {
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0 || id > 3_000_000_000) {
      throw Error('文件包含无效的应用编号，未导入。');
    }
    if (id !== 480) ids.add(id);
  }
  if (!ids.size) throw Error('没有找到自有应用，请确认浏览器已登录正确的 Steam 账号，再重新保存。');
  return [...ids];
}

export function readBrowserLibrary(text: string): number[] {
  if (text.length > maxBrowserFileSize) throw Error('文件超过 8 MB。');
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('文件不是有效的 JSON。请在浏览器保存原始数据，或将页面纯文本另存为 .txt。');
  }
  return ownedAppIds(data?.rgOwnedApps);
}

export interface BrowserPreview {
  steamid: string;
  before: number;
  added: number;
  alsoOwned: number;
  total: number;
}
