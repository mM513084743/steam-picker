import { describe, expect, it } from 'vitest';
import {
  buildAliasCsv,
  buildAliasJson,
  parseAliasImport,
} from '../src/core/aliases';
import type { ExportAliasRow } from '../src/shared/types';

describe('parseAliasImport: CSV', () => {
  it('处理 BOM、CRLF、逗号与双引号转义、source/confirmed', () => {
    const csv =
      '\uFEFFappid,name_zh,source,confirmed\r\n' +
      '220,"半条命 2, 年度版",import,1\r\n' +
      '620,"Portal ""2""",community,false\r\n';
    const result = parseAliasImport('csv', csv);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([
      { appid: 220, nameZh: '半条命 2, 年度版', source: 'import', confirmed: true },
      { appid: 620, nameZh: 'Portal "2"', source: 'community', confirmed: false },
    ]);
  });

  it('表头大小写与中文列名兼容', () => {
    const csv = 'AppID,中文名\n220,半条命 2\n';
    const result = parseAliasImport('csv', csv);
    expect(result.ok).toBe(true);
    expect(result.rows[0]).toMatchObject({ appid: 220, nameZh: '半条命 2' });
  });

  it('坏行记入 errors，其余行仍导入', () => {
    const csv = 'appid,name_zh\nabc,坏行\n220,好行\n,空 appid\n';
    const result = parseAliasImport('csv', csv);
    expect(result.ok).toBe(true);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].appid).toBe(220);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toMatch(/第 2 行/);
    expect(result.errors[1]).toMatch(/第 4 行/);
  });

  it('缺少必需表头、只有表头、空内容时失败', () => {
    const missing = parseAliasImport('csv', 'id,name_zh\n1,x\n');
    expect(missing.ok).toBe(false);
    expect(missing.errors.join()).toMatch(/表头必须包含/);

    const headerOnly = parseAliasImport('csv', 'appid,name_zh\n');
    expect(headerOnly.ok).toBe(false);
    expect(headerOnly.errors.join()).toMatch(/至少需要表头和一行数据/);

    const empty = parseAliasImport('csv', '   ');
    expect(empty.ok).toBe(false);
    expect(empty.errors).toEqual(['导入内容为空']);
  });

  it('名称超过 80 字符被拒绝', () => {
    const result = parseAliasImport('csv', `appid,name_zh\n1,${'长'.repeat(81)}\n`);
    expect(result.ok).toBe(false);
    expect(result.errors.join()).toMatch(/超过 80 个字符/);
  });
});

describe('parseAliasImport: JSON', () => {
  it('接受数组与 { aliases } 两种结构', () => {
    const arr = parseAliasImport(
      'json',
      JSON.stringify([
        { appid: 220, name_zh: '半条命 2' },
        { appid: 620, nameZh: '传送门 2', source: 'community', confirmed: 'no' },
      ]),
    );
    expect(arr.ok).toBe(true);
    expect(arr.rows).toEqual([
      { appid: 220, nameZh: '半条命 2', source: 'import', confirmed: undefined },
      { appid: 620, nameZh: '传送门 2', source: 'community', confirmed: false },
    ]);

    const wrapped = parseAliasImport('json', JSON.stringify({ aliases: [{ appid: 1, name: '别名' }] }));
    expect(wrapped.ok).toBe(true);
    expect(wrapped.rows[0]).toMatchObject({ appid: 1, nameZh: '别名' });
  });

  it('非法 JSON、非数组结构、空列表与坏条目', () => {
    expect(parseAliasImport('json', '{oops').errors[0]).toMatch(/JSON 解析失败/);
    expect(parseAliasImport('json', '{"foo":1}').errors[0]).toMatch(/应为数组/);
    expect(parseAliasImport('json', '[]').errors[0]).toMatch(/没有别名记录/);

    const mixed = parseAliasImport(
      'json',
      JSON.stringify([{ appid: 220, name_zh: '好' }, 'bad', { appid: 0, name_zh: 'x' }, { appid: 1, name_zh: '  ' }]),
    );
    expect(mixed.ok).toBe(true);
    expect(mixed.rows).toHaveLength(1);
    expect(mixed.errors).toHaveLength(3);
  });

  it('空内容失败', () => {
    expect(parseAliasImport('json', '\uFEFF  ')).toEqual({ ok: false, rows: [], errors: ['导入内容为空'] });
  });
});

describe('导出格式', () => {
  const rows: ExportAliasRow[] = [
    {
      appid: 220,
      name_original: 'Half-Life 2, "GOTY"',
      name_zh: '半条命 2',
      source: 'manual',
      confirmed: 1,
      is_display: 1,
    },
    {
      appid: 620,
      name_original: 'Portal 2',
      name_zh: '传送门 2',
      source: 'import',
      confirmed: 0,
      is_display: 0,
    },
  ];

  it('CSV 带 BOM 与 CRLF，并按需引用单元格', () => {
    const csv = buildAliasCsv(rows);
    expect(csv.startsWith('\uFEFFappid,name_original,name_zh,source,confirmed,is_display\r\n')).toBe(true);
    expect(csv).toContain('"Half-Life 2, ""GOTY"""');
    expect(csv.endsWith('\r\n')).toBe(true);

    const roundtrip = parseAliasImport('csv', csv);
    expect(roundtrip.ok).toBe(true);
    expect(roundtrip.rows).toEqual([
      { appid: 220, nameZh: '半条命 2', source: 'import', confirmed: true },
      { appid: 620, nameZh: '传送门 2', source: 'import', confirmed: false },
    ]);
  });

  it('JSON 导出可被再次导入', () => {
    const json = buildAliasJson(rows);
    const parsed = JSON.parse(json) as { schema: string; aliases: ExportAliasRow[] };
    expect(parsed.schema).toBe('steam-picker-aliases-v1');
    expect(parsed.aliases).toHaveLength(2);

    const roundtrip = parseAliasImport('json', json);
    expect(roundtrip.ok).toBe(true);
    expect(roundtrip.rows.map((r) => r.appid)).toEqual([220, 620]);
    expect(roundtrip.rows[0].confirmed).toBe(true);
    expect(roundtrip.rows[1].confirmed).toBe(false);
  });
});
