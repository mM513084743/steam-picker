import type { GameView, PlaytimeSource } from '../../shared/types';

export function ownershipLabel(game: Pick<GameView, 'ownedByMe' | 'familyOnly'>): string {
  return game.ownedByMe ? '自己拥有' : game.familyOnly ? '家庭共享' : '归属未知';
}

export function formatPlaytime(minutes: number | null, source: PlaytimeSource = 'family'): string {
  if (source === 'unknown' || minutes === null || minutes === undefined) return '时长未知';
  if (minutes <= 0) return '没玩过（0 分钟）';
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = minutes / 60;
  const text = hours >= 100 ? hours.toFixed(0) : hours.toFixed(1).replace(/\.0$/, '');
  return `${text} 小时`;
}

export function playtimeSourceLabel(source: PlaytimeSource): string {
  if (source === 'api') return 'Steam Web API';
  if (source === 'family') return '家庭共享时长';
  return '未知（未判定）';
}

export function formatDateTime(sec: number | null | undefined): string {
  if (!sec) return '—';
  const d = new Date(sec * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDate(sec: number | null | undefined): string {
  if (!sec) return '—';
  const d = new Date(sec * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatIso(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function maskSteamId(steamid: string | null | undefined): string {
  if (!steamid) return '未知账号';
  if (steamid.length <= 9) return steamid;
  return `${steamid.slice(0, 5)}…${steamid.slice(-4)}`;
}

export function aliasSourceLabel(source: string): string {
  if (source === 'manual') return '手动';
  if (source === 'import') return '导入';
  if (source === 'community') return '社区';
  return source;
}

export function isNonGame(storeType: string | null): boolean {
  return !!storeType && storeType !== 'game';
}

/** Steam 商店类型的中文名，避免把英文枚举直接显示给玩家。 */
const STORE_TYPE_LABELS: Record<string, string> = {
  demo: '试玩版',
  mod: '模组',
  movie: '影片',
  dlc: 'DLC',
  guide: '指南',
  software: '软件',
  video: '视频',
  series: '系列',
  episode: '单集',
  hardware: '硬件',
  music: '原声音乐',
  beta: '测试版',
  tool: '工具',
  advertising: '广告',
};

export function storeTypeLabel(storeType: string | null): string {
  if (!storeType) return '未知类型';
  return STORE_TYPE_LABELS[storeType] ?? '其他类型';
}

/** 复制文本到剪贴板（优先 Clipboard API，失败时退回 execCommand）。 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallback */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    // A modal dialog makes fields in the rest of the document inert.
    const previous = document.activeElement;
    const parent = previous?.closest('dialog:modal') ?? document.body;
    ta.tabIndex = -1;
    parent.appendChild(ta);
    try {
      ta.focus({ preventScroll: true });
      ta.select();
      ta.setSelectionRange(0, text.length);
      return document.activeElement === ta && document.execCommand('copy');
    } finally {
      const restore = document.activeElement === ta;
      ta.value = '';
      ta.remove();
      if (restore && previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    }
  } catch {
    return false;
  }
}

/** 触发浏览器下载（Electron 会弹出保存对话框）。 */
export function downloadText(fileName: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
