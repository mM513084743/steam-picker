import type { FetchLike } from '../core/familyGateway';
import { repository } from '../shared/releases';

function versionParts(tag: unknown): number[] {
  if (typeof tag !== 'string' || !/^v?\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(tag)) {
    throw new Error('版本号格式无效');
  }
  return tag.replace(/^v/, '').split('.').map(Number);
}

// Return only a validated newer version. The renderer never navigates to a URL from the response.
export async function checkUpdate(current: string, request: FetchLike): Promise<string | null> {
  const response = await request('https://api.github.com/repos/' + repository + '/releases/latest', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Steam-Picker' },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('GitHub HTTP ' + response.status);
  const release = await response.json();
  if (release?.draft || release?.prerelease) throw new Error('缺少正式版本');
  const next = versionParts(release?.tag_name);
  const local = versionParts(current);
  for (let i = 0; i < next.length; i++) {
    if (next[i] !== local[i]) return next[i] > local[i] ? next.join('.') : null;
  }
  return null;
}
