import type { SteamPickerApi } from '../shared/api';

declare global {
  interface Window {
    steamPicker?: SteamPickerApi;
  }
}

export function getApi(): SteamPickerApi {
  const api = window.steamPicker;
  if (!api) {
    throw new Error('preload 未加载：window.steamPicker 不存在');
  }
  return api;
}

/** 去掉 Electron IPC 包装前缀，得到可展示的错误信息。 */
export function cleanError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '未知错误');
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim();
}
