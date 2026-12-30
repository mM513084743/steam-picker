import { it, expect, describe } from 'vitest';
import { inspectReport, contribution } from '../src/lab/proton';
async function* chunks(data: string, length: number) {
  for (let i = 0; i < data.length; i += length) yield data.slice(i, i + length);
}
describe('pinned ProtonDB observation schema', () => {
  it('normalizes AppID representations without serializing identifying or unstructured report data', () => {
    const row = {
      app: { steam: { appId: '901' } },
      responses: { variant: 'ge', concludingNotes: 'private' },
      systemInfo: { kernel: 'private' },
    };
    expect(contribution(row)).toEqual({ appId: 901, variant: 'ge' });
    expect(contribution({})).toEqual({ appId: undefined, variant: undefined });
  });
  it('handles split delimiters, nested strings, large valid replies and early reports', async () => {
    const native = { app: { steam: { appId: 901 } }, responses: { variant: 'native' } };
    const sample = [
      native,
      { app: { steam: { appId: '901' } }, responses: { text: '\n  },\n测试' } },
      { app: { steam: { appId: 480 } } },
      { app: {} },
      native,
      native,
      native,
    ];
    const raw = JSON.stringify(sample, null, 2);
    for (const size of [1, 7, 1024]) {
      expect(await inspectReport(chunks(raw, size))).toEqual({
        rows: 7,
        stringIds: 1,
        rejected: 2,
        appIds: 1,
        atLeastFive: 1,
        nativeVariants: 4,
        unspecified: 1,
      });
    }
    const big = JSON.stringify([{ ...native, notes: 'a'.repeat(1060000) }, native], null, 2);
    expect((await inspectReport(chunks(big, 8192))).rows).toBe(2);
  });
  it('rejects truncated or changed formats without echoing responses', async () => {
    await expect(inspectReport(chunks('[]', 4))).rejects.toThrow('根节点');
    await expect(inspectReport(chunks('[\n  {\n', 3))).rejects.toThrow('尾部');
    await expect(inspectReport(chunks('[\n  {\n    private\n  }\n]', 3))).rejects.toThrow('不完整');
    await expect(inspectReport(chunks('[\n  {\n' + 'x'.repeat(2100000), 4096))).rejects.toThrow('过大');
  });
});
