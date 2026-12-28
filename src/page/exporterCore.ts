/** 书签脚本 / 控制台脚本 / 油猴脚本共用的导出逻辑（运行在 Steam 商店页面）。 */
import { describeGatewayError, runFamilyExport } from '../core/familyGateway';
import { hasCjk } from '../core/snapshot';
import type { FamilySnapshot } from '../shared/types';
import { detectSteamIdOnPage, refreshSteamSession } from './browserHelpers';

const OVERLAY_ID = 'steam-picker-export-overlay';
const PANEL_ID = 'steam-picker-export-panel';

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

function showPanel(title: string, lines: string[], kind: 'info' | 'success' | 'error'): void {
  document.getElementById(OVERLAY_ID)?.remove();
  const overlay = document.createElement('div');
  overlay.id = OVERLAY_ID;
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;background:rgba(4,9,15,.55);display:flex;align-items:center;justify-content:center;font-family:"Microsoft YaHei UI","Segoe UI",sans-serif;';
  const panel = document.createElement('div');
  panel.id = PANEL_ID;
  const accent = kind === 'success' ? '#2bd576' : kind === 'error' ? '#ff6b6b' : '#66c0f4';
  panel.style.cssText = `width:min(520px,92vw);background:#101b26;color:#e6edf5;border:1px solid ${accent};border-radius:14px;padding:22px 24px;box-shadow:0 24px 80px rgba(0,0,0,.55);line-height:1.65;font-size:14px;`;
  const header = document.createElement('div');
  header.style.cssText = `font-size:17px;font-weight:700;color:${accent};margin-bottom:10px;`;
  header.textContent = title;
  panel.appendChild(header);
  for (const line of lines) {
    const p = document.createElement('div');
    p.style.cssText = 'margin:4px 0;color:#c9d6e3;word-break:break-word;';
    p.textContent = line;
    panel.appendChild(p);
  }
  const hint = document.createElement('div');
  hint.style.cssText = 'margin-top:14px;font-size:12px;color:#8aa0b5;';
  hint.textContent = 'Steam 抽选器 · 只向 store.steampowered.com 发送只读请求，不读取密码。';
  panel.appendChild(hint);
  const btn = document.createElement('button');
  btn.textContent = kind === 'info' ? '请稍候……' : '关闭';
  btn.disabled = kind === 'info';
  btn.style.cssText = `margin-top:16px;padding:8px 18px;border-radius:8px;border:none;background:${kind === 'info' ? '#2a3a4a' : accent};color:${kind === 'info' ? '#9fb3c8' : '#04121c'};font-weight:700;cursor:pointer;`;
  if (kind !== 'info') btn.onclick = () => overlay.remove();
  panel.appendChild(btn);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);
}

function downloadReport(report: FamilySnapshot): void {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'steam_family_probe_report.json';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

/** 运行导出；返回快照（测试可直接调用）。 */
export async function runExporter(): Promise<FamilySnapshot | null> {
  if (location.hostname !== 'store.steampowered.com') {
    alert('请先打开并登录 https://store.steampowered.com/ ，再运行本导出脚本。');
    return null;
  }
  const fetchImpl = window.fetch.bind(window);
  try {
    showPanel('正在导出 Steam 游戏库……', ['读取 Steam 家庭信息与共享游戏列表。', '数据较多时可能需要十几秒，请不要关闭页面。'], 'info');
    const steamId = await detectSteamIdOnPage(fetchImpl, document, window as unknown as { g_steamID?: string });
    if (!steamId) {
      showPanel(
        '没有识别到已登录的 Steam 账号',
        [
          '请确认已经在这个浏览器登录 store.steampowered.com。',
          '如果已经登录，请刷新商店首页后重新点击导出。',
          '仍失败时，可在 Steam 客户端复制自己的 SteamID64，稍后使用控制台脚本手动输入。',
        ],
        'error',
      );
      return null;
    }
    let report: FamilySnapshot;
    try {
      const result = await runFamilyExport({
        fetchImpl,
        steamId,
        baseUrl: location.origin,
        refreshSession: () => refreshSteamSession(fetchImpl),
      });
      report = result.report;
    } catch (gwErr) {
      const described = describeGatewayError(gwErr);
      if (described.code !== 'no_family_group') throw gwErr;
      const dynRes = await fetchImpl(`${location.origin}/dynamicstore/userdata/?t=${Date.now()}`, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json, text/plain, */*' },
      });
      if (!dynRes.ok) throw gwErr;
      const dynJson = (await dynRes.json()) as { rgOwnedApps?: unknown };
      const appids = Array.isArray(dynJson?.rgOwnedApps)
        ? [...new Set(dynJson.rgOwnedApps.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))]
        : [];
      if (appids.length === 0) throw gwErr;
      report = {
        export_kind: 'store_dynamicstore',
        generated_at: new Date().toISOString(),
        steamid: steamId,
        family_groupid: '',
        family_name: '',
        members: [{ steamid: steamId, role: 1, time_joined: 0 }],
        apps: appids.map((appid) => ({
          appid,
          name: `App ${appid}`,
          sort_as: '',
          owner_steamids: [steamId],
          owned_by_me: true,
          exclude_reason: 0,
          rt_time_acquired: 0,
          rt_last_played: 0,
          rt_playtime_raw: 0,
          app_type: 1,
        })),
      };
    }
    downloadReport(report);
    const total = report.apps.length;
    const owned = report.apps.filter((a) => a.owner_steamids.includes(steamId)).length;
    const familyOnly = total - owned;
    const familyPlayable = report.apps.filter((a) => !a.owner_steamids.includes(steamId) && a.exclude_reason === 0).length;
    const zh = report.apps.filter((a) => hasCjk(a.name)).length;
    console.log('[Steam抽选器] 导出完成：', { total, owned, familyOnly, familyPlayable, zh });
    showPanel(
      '导出完成',
      [
        `共 ${total} 款游戏：自己拥有 ${owned} 款，家庭共享 ${familyOnly} 款（其中可玩 ${familyPlayable} 款）。`,
        '已下载 steam_family_probe_report.json。',
        '请回到 Steam 游戏抽选器，在「同步与设置 → 游戏库文件导入」中导入该文件。',
        '文件包含家庭成员 SteamID，请勿公开上传。',
      ],
      'success',
    );
    return report;
  } catch (error) {
    const described = describeGatewayError(error);
    showPanel('导出失败', [described.message, '也可以尝试重新登录 Steam 商店、关闭代理或稍后再试。'], 'error');
    return null;
  }
}
