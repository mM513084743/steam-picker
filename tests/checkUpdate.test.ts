import { describe, expect, it } from 'vitest';
import { checkUpdate } from '../src/main/checkUpdate';

describe('手动检查更新', () => {
  it.each([
    ['0.5.7', 'v0.5.7', null],
    ['0.5.7', '0.5.6', null],
    ['0.5.9', 'v0.5.10', '0.5.10'],
    ['0.10.1', 'v0.9.9', null],
    ['0.5.7', '0.6.0', '0.6.0'],
    ['0.5.7', 'v1.0.0', '1.0.0'],
  ])('本地 %s，远端 %s', async (current, tag, expected) => {
    expect(await checkUpdate(current, async (url, init) => {
      expect(url).toBe('https://api.github.com/repos/mM513084743/steam-picker/releases/latest');
      expect(init?.credentials).toBe('omit');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return Response.json({ tag_name: tag, html_url: 'https://example.com/' });
    })).toBe(expected);
  });

  it.each([{}, {tag_name:'v0.6.0-rc1'}, {tag_name:'v0.6.0', draft:true},
    {tag_name:'v0.6.0', prerelease:true}, {tag_name:'v0.6.0/path'}])('拒绝非正式版本 %j', async data => {
    await expect(checkUpdate('0.5.7', async () => Response.json(data))).rejects.toThrow();
  });

  it('限流和超时不能误报为已是最新版', async () => {
    await expect(checkUpdate('0.5.7', async () => new Response(null, {status:403}))).rejects.toThrow();
    await expect(checkUpdate('0.5.7', async () => { throw new Error('timeout'); })).rejects.toThrow();
  });
});
