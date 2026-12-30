import { formatBytes } from './format';

// Same planning range as the initial download prompt, per missing image.
export function imageSpace(current: number, missing: number) {
  const count = Math.max(0, missing);
  const range = (base: number) => {
    const sizes = [0.12, 0.45].map(mb => formatBytes(base + Math.ceil(count * mb * 1024 ** 2)));
    return sizes[0] === sizes[1] ? sizes[0] : sizes.join('–');
  };
  return { extra: range(0), total: range(current) };
}
