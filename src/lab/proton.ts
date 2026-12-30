import { communityIndex, type Community } from './compatibility';

// ProtonDB data exports, https://github.com/bdefore/protondb-data, ODbL / DbCL.
// Keep only the minimum fields, never system specs, free text or account data.
export function contribution(value: unknown) {
  if (!value || typeof value !== 'object') return null;
  const row = value as { app?: { steam?: { appId?: unknown } }; responses?: { variant?: unknown } };
  const id = row.app?.steam?.appId;
  const appId = typeof id === 'string' && /^[1-9]\d{0,9}$/.test(id) ? Number(id) : id;
  const variant = row.responses?.variant;
  return { appId, variant: typeof variant === 'string' ? variant : undefined };
}

// The immutable, SHA-256-pinned Nov 2026 file is a pretty printed JSON array.
// Split on the outer two-space closing brace only. JSON string literals cannot
// contain raw newlines. Fail on format drift instead of guessing the next row.
export async function inspectReport(source: AsyncIterable<string>) {
  const counts = new Map<number, Community>();
  const rowLimit = 2 * 1024 * 1024; // A single 2026-11 entry contains just over 1 MiB.
  let pending = '',
    began = false,
    rows = 0,
    rejected = 0,
    stringIds = 0;
  const consume = (text: string) => {
    if (!text.startsWith('  {\n') || text.length > rowLimit) throw Error('报告条目形状异常');
    let row;
    try {
      row = JSON.parse(text);
    } catch {
      throw Error('报告条目不完整');
    }
    const item = contribution(row);
    if (typeof row?.app?.steam?.appId === 'string') stringIds++;
    rejected += communityIndex([item], counts).rejected;
    rows++;
  };
  for await (const chunk of source) {
    pending += chunk;
    if (!began) {
      if (pending.length < 2) continue;
      if (!pending.startsWith('[\n')) throw Error('报告根节点格式已变化');
      pending = pending.slice(2);
      began = true;
    }
    const separator = '\n  },\n';
    let begin = 0,
      end = -1;
    while ((end = pending.indexOf(separator, begin)) !== -1) {
      consume(pending.slice(begin, end + 4));
      begin = end + separator.length;
    }
    pending = pending.slice(begin);
    if (pending.length > rowLimit) throw Error('报告条目过大');
  }
  if (!began || !pending.trimEnd().endsWith('\n  }\n]')) throw Error('报告尾部缺失');
  consume(pending.trimEnd().slice(0, -2));
  const values = [...counts.values()];
  return {
    rows,
    stringIds,
    rejected,
    appIds: counts.size,
    atLeastFive: values.filter((r) => r.reports >= 5).length,
    nativeVariants: values.reduce((n, r) => n + r.native, 0),
    unspecified: values.reduce((n, r) => n + r.unspecified, 0),
  };
}
