import { indexManifest } from './manifest';
import { sha } from './archive';

const source =
  'https://raw.githubusercontent.com/mtkennerly/ludusavi-manifest/refs/heads/data/data/manifest.yaml';
export type CachedManifest = {
  games: ReturnType<typeof indexManifest>;
  etag: string | null;
  size: number;
  digest: string;
};

// The caller explicitly supplies transport. This lab deliberately holds the
// parsed index in memory; neither upstream YAML nor profiles go into the repo.
export async function refreshManifest(
  get: (url: string, init: RequestInit) => Promise<Response>,
  previous?: CachedManifest,
) {
  try {
    const response = await get(source, {
      headers: previous?.etag ? { 'If-None-Match': previous.etag } : {},
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(60_000),
    });
    if (response.status === 304 && previous?.etag) return { status: 'unchanged', cache: previous } as const;
    if (response.status !== 200 || !response.body) throw Error('Manifest HTTP ' + response.status);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 32 * 1024 * 1024) throw Error('清单过大');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const games = indexManifest(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!games.size || (previous && games.size < previous.games.size / 2))
      throw Error('清单缺失或条目异常减少');
    const cache = { games, etag: response.headers.get('etag'), size, digest: sha(bytes) };
    return { status: 'updated', cache } as const;
  } catch (error) {
    if (!previous) throw error;
    return { status: 'stale', cache: previous } as const;
  }
}
