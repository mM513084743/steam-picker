// Keep Steam's relative filenames only. CDN host and AppID are always supplied locally.
export function artworkPath(kind: string, value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const parts = value.split('/');
  if (parts.length > 2 || (parts.length === 2 && !/^[a-f0-9]{32,64}$/i.test(parts[0]))) return;
  const file = parts[parts.length - 1];
  if (kind === 'library_600x900' && /^library_600x900(?:_schinese)?(?:_2x)?\.jpg$/i.test(file)) return value;
  if (kind === 'capsule_616x353' && /^capsule_616x353(?:_schinese)?\.jpg$/i.test(file)) return value;
}
