import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { validId } from './manifest';
import type { State } from './workflow';

export function parseRunning(value: string): State {
  const matches = [...value.matchAll(/^\s*Running\s+REG_DWORD\s+0x([01])\s*$/gim)];
  return matches.length !== 1 ? 'unknown' : matches[0][1] === '1' ? 'running' : 'stopped';
}

// Only read Steam's per-game flag. No environment, command-line or process dump.
// Missing or unreadable values never count as a stopped game.
export function steamState(appid: number): State {
  if (!validId(appid) || process.platform !== 'win32' || !process.env.SystemRoot) return 'unknown';
  try {
    const reg = path.join(process.env.SystemRoot, 'System32', 'reg.exe');
    return parseRunning(execFileSync(reg, [
      'query', 'HKCU\\Software\\Valve\\Steam\\Apps\\' + appid, '/v', 'Running',
    ], { encoding: 'utf8', windowsHide: true, timeout: 1500, maxBuffer: 4096, stdio: ['ignore','pipe','ignore'] }));
  } catch { return 'unknown'; }
}
