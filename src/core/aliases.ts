/** 别名批量导入/导出（CSV/JSON）。 */
import type { ExportAliasRow } from '../shared/types';

export interface ParsedAliasRow {
  appid: number;
  nameZh: string;
  source: 'import' | 'community';
  confirmed?: boolean;
}

export interface AliasParseResult {
  ok: boolean;
  rows: ParsedAliasRow[];
  errors: string[];
}

function parseCsvCells(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        cell += ch;
        i++;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i++;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      if (ch === '\r' && text[i + 1] === '\n') i++;
      i++;
    } else {
      cell += ch;
      i++;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }
  return rows;
}

const MAX_IMPORT_ROWS = 5000;

function normalizeRow(raw: Record<string, unknown>, label: string, errors: string[]): ParsedAliasRow | null {
  const appidRaw = raw.appid ?? raw.appId ?? raw.AppID;
  const appid = Number(appidRaw);
  if (!Number.isInteger(appid) || appid <= 0) {
    errors.push(`${label}：appid 无效（${String(appidRaw ?? '空')}）`);
    return null;
  }
  const rawName = raw.name_zh ?? raw.nameZh ?? raw.name ?? raw['中文名'] ?? raw['别名'];
  const nameZh = String(rawName ?? '').trim().replace(/\s+/g, ' ');
  if (!nameZh) {
    errors.push(`${label}：缺少 name_zh`);
    return null;
  }
  if (nameZh.length > 80) {
    errors.push(`${label}：name_zh 超过 80 个字符`);
    return null;
  }
  const rawSource = String(raw.source ?? '').trim().toLowerCase();
  const source: ParsedAliasRow['source'] = rawSource === 'community' ? 'community' : 'import';
  let confirmed: boolean | undefined;
  if (raw.confirmed !== undefined && raw.confirmed !== '') {
    const s = String(raw.confirmed).trim().toLowerCase();
    confirmed = !(s === '0' || s === 'false' || s === 'no' || s === '否');
  }
  return { appid, nameZh, source, confirmed };
}

export function parseAliasImport(format: 'csv' | 'json', text: string): AliasParseResult {
  const errors: string[] = [];
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) return { ok: false, rows: [], errors: ['导入内容为空'] };

  if (format === 'json') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(clean);
    } catch (error) {
      return { ok: false, rows: [], errors: [`JSON 解析失败：${error instanceof Error ? error.message : String(error)}`] };
    }
    let list: unknown[];
    if (Array.isArray(parsed)) list = parsed;
    else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { aliases?: unknown }).aliases)) {
      list = (parsed as { aliases: unknown[] }).aliases;
    } else {
      return { ok: false, rows: [], errors: ['JSON 应为数组，或包含 aliases 数组的对象'] };
    }
    if (list.length === 0) return { ok: false, rows: [], errors: ['JSON 中没有别名记录'] };
    if (list.length > MAX_IMPORT_ROWS) return { ok: false, rows: [], errors: [`单次最多导入 ${MAX_IMPORT_ROWS} 行`] };
    const rows: ParsedAliasRow[] = [];
    list.forEach((item, index) => {
      const label = `第 ${index + 1} 条`;
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        errors.push(`${label}：不是对象`);
        return;
      }
      const row = normalizeRow(item as Record<string, unknown>, label, errors);
      if (row) rows.push(row);
    });
    if (rows.length === 0 && errors.length === 0) errors.push('没有可用记录');
    return { ok: rows.length > 0, rows, errors };
  }

  // CSV
  const table = parseCsvCells(clean);
  if (table.length < 2) return { ok: false, rows: [], errors: ['CSV 至少需要表头和一行数据'] };
  const header = table[0].map((h) => h.trim().toLowerCase());
  const appidIdx = header.findIndex((h) => h === 'appid' || h === 'app_id');
  const nameIdx = header.findIndex((h) => h === 'name_zh' || h === 'namezh' || h === 'name' || h === '中文名' || h === '别名');
  if (appidIdx < 0 || nameIdx < 0) {
    return { ok: false, rows: [], errors: ['CSV 表头必须包含 appid 和 name_zh 两列'] };
  }
  const sourceIdx = header.findIndex((h) => h === 'source');
  const confirmedIdx = header.findIndex((h) => h === 'confirmed');
  const dataRows = table.slice(1);
  if (dataRows.length > MAX_IMPORT_ROWS) return { ok: false, rows: [], errors: [`单次最多导入 ${MAX_IMPORT_ROWS} 行`] };
  const rows: ParsedAliasRow[] = [];
  dataRows.forEach((cells, index) => {
    const label = `第 ${index + 2} 行`;
    const record: Record<string, unknown> = {
      appid: cells[appidIdx],
      name_zh: cells[nameIdx],
      source: sourceIdx >= 0 ? cells[sourceIdx] : '',
      confirmed: confirmedIdx >= 0 ? cells[confirmedIdx] : undefined,
    };
    const row = normalizeRow(record, label, errors);
    if (row) rows.push(row);
  });
  return { ok: rows.length > 0, rows, errors };
}

function csvCell(value: string | number): string {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildAliasCsv(rows: ExportAliasRow[]): string {
  const lines = ['appid,name_original,name_zh,source,confirmed,is_display'];
  for (const r of rows) {
    lines.push([r.appid, r.name_original, r.name_zh, r.source, r.confirmed, r.is_display].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function buildAliasJson(rows: ExportAliasRow[]): string {
  return JSON.stringify({ schema: 'steam-picker-aliases-v1', exported_at: new Date().toISOString(), aliases: rows }, null, 2);
}
