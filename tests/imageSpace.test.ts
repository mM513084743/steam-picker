import { expect, it } from 'vitest';
import { imageSpace } from '../src/renderer/lib/imageSpace';

it('adds only missing pictures to the existing app cache', () => {
  expect(imageSpace(22.3 * 1024 ** 2, 107)).toEqual({
    extra: '12.8 MB–48.2 MB', total: '35.1 MB–70.5 MB',
  });
  expect(imageSpace(1024, 0)).toEqual({ extra: '0 B', total: '1.0 KB' });
});
