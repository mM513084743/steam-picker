/**
 * P2-4 应用内译名抓取（只读公开接口）。
 *
 * 隐私硬约束：请求里只出现 AppID 与游戏原名。
 * 不发送 SteamID、家庭组、游戏库清单、账号 Cookie 或任何凭据。
 *
 * 限速与熔断：
 *   - 每个来源独立最小请求间隔（默认 400~900ms）。
 *   - 任意来源返回 403 / 429 立即停用该来源（视为风控），本轮不再请求。
 *   - 支持外部 AbortSignal 取消。
 *
 * 口径与 scripts/p2-2-batch-names.mjs 保持一致（归一化、错配拦截、来源优先级）。
 */
import type { FetchLike } from '../core/familyGateway';
import {
  cleanCandidateName,
  hasCjk,
  nameAffinity,
  normalizeNameCandidate,
  stripDisambig,
  toSimplified,
  type NameProbeResult,
} from '../core/nameCandidates';
import type { NameSourceId } from '../shared/types';

const UA_BROWSER =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const UA_RESEARCH = 'steam-picker-name-probe/0.2 (local; appid-only lookup)';

/** 每个来源的最小请求间隔（毫秒）。 */
export const NAME_PROBE_MIN_INTERVAL_MS: Record<NameSourceId, number> = {
  xiaoheihe: 900,
  bangumi: 400,
  wikidata: 800,
};

export const NAME_PROBE_TIMEOUT_MS: Record<NameSourceId, number> = {
  xiaoheihe: 15000,
  bangumi: 15000,
  wikidata: 60000,
};

const WIKIDATA_BATCH = 150;
const WD_PRIORITY = ['zh-cn', 'zh-hans', 'zh-sg', 'zh-my', 'zh', 'zh-hant', 'zh-tw', 'zh-hk', 'zh-mo'];

export interface NameProbeTarget {
  appid: number;
  nameOriginal: string;
}

export interface NameProbeTick {
  done: number;
  total: number;
  appid: number;
  hits: number;
  blockedSources: NameSourceId[];
}

export interface NameProbeRunOptions {
  sources: NameSourceId[];
  fetchImpl: FetchLike;
  signal?: AbortSignal;
  onProgress?: (tick: NameProbeTick) => void;
  minIntervalMs?: Partial<Record<NameSourceId, number>>;
}

export interface NameProbeBatchResult {
  results: Map<number, NameProbeResult[]>;
  blockedSources: NameSourceId[];
  aborted: boolean;
}

interface HttpResult {
  status: number;
  text: string;
  url: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanBgmKeyword(name: string): string {
  return String(name ?? '')
    .replace(/[™®©]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function bgmFallbackKeyword(keyword: string): string | null {
  const cut = keyword.split(/\s*[:：]\s*|\s+-\s+/)[0].trim();
  return cut.length >= 4 && cut !== keyword ? cut : null;
}

const ROMAN: Record<string, string> = { II: '2', III: '3', IV: '4', VI: '6', VII: '7', VIII: '8', IX: '9', X: '10' };

/** Bangumi 标题宽松归一化（仅用于同作校验）。 */
function canonicalTitle(name: string): string {
  let s = String(name ?? '')
    .replace(/[™®©]/g, '')
    .normalize('NFKC');
  s = s.replace(/\b(II|III|IV|VI|VII|VIII|IX|X)\b/gi, (m) => ROMAN[m.toUpperCase()] ?? m);
  s = s.replace(/&/g, ' and ').replace(/['’]/g, '').toLowerCase();
  return s.replace(/[\p{P}\p{S}\s]/gu, '');
}

function baseTitle(name: string): string {
  const stripped = String(name ?? '')
    .replace(/[™®©]/g, '')
    .replace(/[（(]\s*(?:19|20)\d{2}\s*[)）]\s*$/g, ' ')
    .replace(
      /\b(game of the year(?:\s+edition)?|goty(?:\s+edition)?|enhanced(?:\s+edition)?|remastered(?:\s+edition)?|definitive edition|deluxe edition|ultimate edition|complete edition|special edition|legendary edition|legacy edition|anniversary edition|windows edition|versus edition|plus|classic(?:\s+edition)?|friend'?s pass|the original classic|original classic|sixense perceptual pack|perceptual pack)\b/gi,
      ' ',
    );
  return canonicalTitle(stripped);
}

function infoboxValues(row: unknown): string[] {
  const r = row as { value?: unknown } | null | undefined;
  if (!r) return [];
  if (typeof r.value === 'string') return r.value.trim() ? [r.value.trim()] : [];
  if (Array.isArray(r.value)) {
    return r.value
      .map((v) => (typeof v === 'string' ? v : v && typeof (v as { v?: unknown }).v === 'string' ? (v as { v: string }).v : ''))
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

export class NameProbeClient {
  private readonly fetchImpl: FetchLike;
  private readonly signal?: AbortSignal;
  private readonly minInterval: Record<NameSourceId, number>;
  private readonly lastAt: Record<NameSourceId, number> = { xiaoheihe: 0, bangumi: 0, wikidata: 0 };
  private readonly blocked = new Set<NameSourceId>();

  constructor(opts: { fetchImpl: FetchLike; signal?: AbortSignal; minIntervalMs?: Partial<Record<NameSourceId, number>> }) {
    this.fetchImpl = opts.fetchImpl;
    this.signal = opts.signal;
    this.minInterval = { ...NAME_PROBE_MIN_INTERVAL_MS, ...(opts.minIntervalMs ?? {}) };
  }

  blockedSources(): NameSourceId[] {
    return [...this.blocked];
  }

  isBlocked(source: NameSourceId): boolean {
    return this.blocked.has(source);
  }

  private async throttle(source: NameSourceId): Promise<void> {
    const wait = this.lastAt[source] + this.minInterval[source] - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastAt[source] = Date.now();
  }

  /**
   * 带超时、限速与熔断的请求。
   * 返回 null 表示该来源已被停用（403/429）、已取消或重试耗尽。
   */
  private async request(source: NameSourceId, url: string, init: RequestInit, retries = 2): Promise<HttpResult | null> {
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (this.blocked.has(source) || this.signal?.aborted) return null;
      await this.throttle(source);
      if (this.signal?.aborted) return null;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), NAME_PROBE_TIMEOUT_MS[source]);
      const onAbort = () => controller.abort();
      this.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const res = await this.fetchImpl(url, { ...init, signal: controller.signal });
        const text = await res.text();
        if (res.status === 403 || res.status === 429) {
          this.blocked.add(source);
          return null;
        }
        if (res.status >= 500 && attempt < retries) {
          await sleep(900 * (attempt + 1) + Math.floor(Math.random() * 250));
          continue;
        }
        return { status: res.status, text, url: res.url || url };
      } catch {
        if (this.signal?.aborted) return null;
        if (attempt < retries) {
          await sleep(900 * (attempt + 1) + Math.floor(Math.random() * 250));
          continue;
        }
        return null;
      } finally {
        clearTimeout(timer);
        this.signal?.removeEventListener('abort', onAbort);
      }
    }
    return null;
  }

  // ------------------------------------------------------------ 小黑盒

  async probeXiaoheihe(appid: number): Promise<NameProbeResult> {
    if (this.blocked.has('xiaoheihe')) return { source: 'xiaoheihe', outcome: 'blocked', detail: '该来源已被停用' };
    const url = `https://api.xiaoheihe.cn/game/share_game_detail?appid=${appid}&game_type=pc`;
    const r = await this.request('xiaoheihe', url, { headers: { 'User-Agent': UA_BROWSER }, redirect: 'follow' }, 2);
    if (!r) {
      return {
        source: 'xiaoheihe',
        outcome: this.blocked.has('xiaoheihe') ? 'blocked' : 'api_error',
        detail: this.blocked.has('xiaoheihe') ? '命中 403/429，已停用该来源' : '请求失败或超时',
      };
    }
    if (r.status >= 400) return { source: 'xiaoheihe', outcome: 'api_error', detail: `HTTP ${r.status}` };

    let title = '';
    let appidParam = '';
    try {
      const u = new URL(r.url);
      title = u.searchParams.get('title') ?? '';
      appidParam = u.searchParams.get('appid') ?? '';
    } catch {
      /* ignore */
    }
    if (appidParam && String(appidParam) !== String(appid)) {
      return { source: 'xiaoheihe', outcome: 'api_error', detail: `分享页跳转 AppID 不一致：${appidParam}` };
    }
    const trimmed = title.trim();
    if (!trimmed) return { source: 'xiaoheihe', outcome: 'no_result', detail: '分享页 title 参数为空' };
    if (!hasCjk(trimmed)) return { source: 'xiaoheihe', outcome: 'english_original', detail: `title 返回非中文名：${trimmed}` };
    return { source: 'xiaoheihe', outcome: 'hit', nameZh: cleanCandidateName(trimmed), detail: `title=${trimmed}` };
  }

  // ------------------------------------------------------------ Wikidata

  /** 批量预取 Wikidata P1733 中文标签。返回每个 AppID 的结果。 */
  async loadWikidata(appids: number[]): Promise<Map<number, NameProbeResult>> {
    const out = new Map<number, NameProbeResult>();
    const ids = [...new Set(appids.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0))];
    if (ids.length === 0 || this.blocked.has('wikidata')) return out;

    const labels = new Map<number, Record<string, string[]>>();
    for (let i = 0; i < ids.length; i += WIKIDATA_BATCH) {
      if (this.signal?.aborted) break;
      const chunk = ids.slice(i, i + WIKIDATA_BATCH);
      const values = chunk.map((id) => `"${id}"`).join(' ');
      const query = `SELECT ?item ?appid ?label WHERE {
  VALUES ?appid { ${values} }
  ?item wdt:P1733 ?appid .
  ?item rdfs:label ?label . FILTER(LANG(?label) IN ("zh","zh-hans","zh-cn","zh-sg","zh-my","zh-hant","zh-tw","zh-hk","zh-mo","en"))
}`;
      const url = 'https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(query);
      const r = await this.request('wikidata', url, { headers: { 'User-Agent': UA_RESEARCH, Accept: 'application/sparql-results+json' } }, 2);
      if (!r) break;
      if (r.status !== 200) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(r.text);
      } catch {
        continue;
      }
      const bindings = (parsed as { results?: { bindings?: unknown[] } })?.results?.bindings ?? [];
      for (const b of bindings as Record<string, { value?: string; 'xml:lang'?: string }>[]) {
        const appid = Number(b.appid?.value);
        const lang = b.label?.['xml:lang'] ?? '';
        const label = b.label?.value ?? '';
        if (!Number.isInteger(appid) || !lang || !label) continue;
        const byLang = labels.get(appid) ?? {};
        byLang[lang] = byLang[lang] ?? [];
        if (!byLang[lang].includes(label)) byLang[lang].push(label);
        labels.set(appid, byLang);
      }
    }

    for (const appid of ids) {
      if (this.blocked.has('wikidata')) {
        out.set(appid, { source: 'wikidata', outcome: 'blocked', detail: '该来源已被停用' });
        continue;
      }
      const byLang = labels.get(appid);
      if (!byLang) {
        out.set(appid, { source: 'wikidata', outcome: 'no_result', detail: 'Wikidata 无 P1733 对应条目' });
        continue;
      }
      let hit: NameProbeResult | null = null;
      for (const lang of WD_PRIORITY) {
        for (const raw of byLang[lang] ?? []) {
          const cleaned = stripDisambig(raw);
          if (!hasCjk(cleaned)) continue;
          hit = { source: 'wikidata', outcome: 'hit', nameZh: cleanCandidateName(cleaned), detail: `label[${lang}]=${cleaned}` };
          break;
        }
        if (hit) break;
      }
      if (hit) {
        out.set(appid, hit);
        continue;
      }
      const labelText = Object.entries(byLang)
        .map(([lang, vals]) => `${lang}=${vals.join('/')}`)
        .join('；');
      out.set(appid, { source: 'wikidata', outcome: 'english_original', detail: `无含中文的 zh 标签（${labelText || '无'}）` });
    }
    return out;
  }

  // ------------------------------------------------------------ Bangumi

  private async bgmSearch(keyword: string): Promise<{ ok: boolean; status?: number; items: { id: number; name: string; name_cn: string }[] }> {
    const r = await this.request(
      'bangumi',
      'https://api.bgm.tv/v0/search/subjects?limit=8',
      {
        method: 'POST',
        headers: { 'User-Agent': UA_RESEARCH, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ keyword, filter: { type: [4] } }),
      },
      2,
    );
    if (!r) return { ok: false, items: [] };
    if (r.status !== 200) return { ok: false, status: r.status, items: [] };
    try {
      const j = JSON.parse(r.text) as { data?: Record<string, unknown>[] };
      const items = (j.data ?? []).map((x) => ({
        id: Number(x.id),
        name: String(x.name ?? ''),
        name_cn: String(x.name_cn ?? ''),
      }));
      return { ok: true, items };
    } catch {
      return { ok: false, items: [] };
    }
  }

  private async bgmSubject(id: number): Promise<{ ok: boolean; name: string; nameCn: string; aliases: string[]; steamAppids: number[] }> {
    const r = await this.request('bangumi', `https://api.bgm.tv/v0/subjects/${id}`, { headers: { 'User-Agent': UA_RESEARCH, Accept: 'application/json' } }, 2);
    if (!r || r.status !== 200) return { ok: false, name: '', nameCn: '', aliases: [], steamAppids: [] };
    try {
      const j = JSON.parse(r.text) as { name?: unknown; name_cn?: unknown; infobox?: unknown };
      const infobox = Array.isArray(j.infobox) ? j.infobox : [];
      const steamAppids = new Set<number>();
      for (const m of JSON.stringify(infobox).matchAll(/store\.steampowered\.com\/app\/(\d+)|steamcommunity\.com\/app\/(\d+)/g)) {
        if (m[1]) steamAppids.add(Number(m[1]));
        if (m[2]) steamAppids.add(Number(m[2]));
      }
      let infoboxCn = '';
      const aliases: string[] = [];
      for (const row of infobox) {
        const key = String((row as { key?: unknown })?.key ?? '');
        if (/中文名/.test(key) && typeof (row as { value?: unknown }).value === 'string' && !infoboxCn) {
          infoboxCn = String((row as { value: string }).value).trim();
        }
        if (/别名|英文名|英文名称|原名|日文名|日文名称|罗马字/.test(key)) {
          for (const v of infoboxValues(row)) if (!aliases.includes(v)) aliases.push(v);
        }
      }
      return {
        ok: true,
        name: String(j.name ?? ''),
        nameCn: String(j.name_cn ?? '').trim() || infoboxCn,
        aliases,
        steamAppids: [...steamAppids],
      };
    } catch {
      return { ok: false, name: '', nameCn: '', aliases: [], steamAppids: [] };
    }
  }

  async probeBangumi(appid: number, nameOriginal: string): Promise<NameProbeResult> {
    if (this.blocked.has('bangumi')) return { source: 'bangumi', outcome: 'blocked', detail: '该来源已被停用' };
    const keyword = cleanBgmKeyword(nameOriginal);
    if (!keyword) return { source: 'bangumi', outcome: 'no_result', detail: '游戏原名为空' };

    const search1 = await this.bgmSearch(keyword);
    if (!search1.ok) {
      return {
        source: 'bangumi',
        outcome: this.blocked.has('bangumi') ? 'blocked' : 'api_error',
        detail: this.blocked.has('bangumi') ? '命中 403/429，已停用该来源' : `Bangumi 搜索失败${search1.status ? `（HTTP ${search1.status}）` : ''}`,
      };
    }
    let items = [...search1.items];
    if (items.length === 0) {
      const fb = bgmFallbackKeyword(keyword);
      if (fb) {
        const search2 = await this.bgmSearch(fb);
        if (search2.ok) items = [...search2.items];
      }
    }
    if (items.length === 0) return { source: 'bangumi', outcome: 'no_result', detail: `Bangumi 搜索无结果（keyword=${keyword}）` };

    const normOrig = normalizeNameCandidate(nameOriginal);
    const canonicalOrig = canonicalTitle(nameOriginal);
    const baseOrig = baseTitle(nameOriginal);
    const hasEditionSuffix = baseOrig !== canonicalOrig;

    const chosen: typeof items = [];
    const seen = new Set<number>();
    const pushItem = (it: (typeof items)[number]) => {
      if (!it || seen.has(it.id)) return;
      seen.add(it.id);
      chosen.push(it);
    };
    for (const it of items.slice(0, 3)) pushItem(it);
    for (const it of items.slice(3)) {
      if (chosen.length >= 6) break;
      if (
        normalizeNameCandidate(it.name) === normOrig ||
        canonicalTitle(it.name) === canonicalOrig ||
        (hasEditionSuffix && baseTitle(it.name) === baseOrig)
      ) {
        pushItem(it);
      }
    }

    type BgmCandidate = {
      item: (typeof items)[number];
      detailOk: boolean;
      displayName: string;
      nameCn: string;
      steamAppids: number[];
      linkTarget: boolean;
      linkOther: boolean;
      exactName: boolean;
      canonicalMatch: boolean;
      aliasMatch: boolean;
      baseMatch: boolean;
    };
    const inspected: BgmCandidate[] = [];
    for (const it of chosen) {
      const detail = await this.bgmSubject(it.id);
      const steamAppids = detail.steamAppids;
      inspected.push({
        item: it,
        detailOk: detail.ok,
        displayName: detail.ok && detail.name ? detail.name : it.name,
        nameCn: detail.ok ? detail.nameCn : String(it.name_cn ?? '').trim(),
        steamAppids,
        linkTarget: steamAppids.includes(appid),
        linkOther: steamAppids.length > 0 && !steamAppids.includes(appid),
        exactName: normalizeNameCandidate(it.name) === normOrig,
        canonicalMatch: canonicalTitle(it.name) === canonicalOrig,
        aliasMatch: detail.aliases.some((a) => canonicalTitle(a) === canonicalOrig || normalizeNameCandidate(a) === normOrig),
        baseMatch: hasEditionSuffix && baseTitle(it.name) === baseOrig,
      });
    }

    const pickName = (cand: BgmCandidate): NameProbeResult => {
      const raw = String(cand.nameCn ?? '').trim();
      if (!raw) return { source: 'bangumi', outcome: 'no_result', detail: `条目 #${cand.item.id}（${cand.displayName}）无中文名` };
      if (!hasCjk(raw)) return { source: 'bangumi', outcome: 'english_original', detail: `条目 #${cand.item.id} name_cn 返回非中文：${raw}` };
      return { source: 'bangumi', outcome: 'hit', nameZh: cleanCandidateName(raw), detail: `Bangumi #${cand.item.id} ${cand.displayName} → ${raw}` };
    };

    const viaLink = inspected.find((c) => c.linkTarget);
    if (viaLink) return pickName(viaLink);

    const sameTitle = inspected.filter((c) => c.exactName || c.canonicalMatch || c.aliasMatch);
    const sameTitleGood = sameTitle.find((c) => !c.linkOther);
    if (sameTitleGood) return pickName(sameTitleGood);
    const sameTitleOther = sameTitle.find((c) => c.linkOther);
    if (sameTitleOther) return pickName(sameTitleOther);

    const editionMatch = inspected.find((c) => c.baseMatch);
    if (editionMatch) return pickName(editionMatch);

    const top1 = inspected[0];
    if (top1) {
      const cn = String(top1.nameCn ?? '').trim();
      const looksLikeOtherGame =
        top1.linkOther || (nameAffinity(top1.item.name, nameOriginal) && normalizeNameCandidate(top1.item.name) !== normOrig);
      if (cn && hasCjk(cn) && (top1.linkOther || looksLikeOtherGame)) {
        return {
          source: 'bangumi',
          outcome: 'wrong_translation',
          nameZh: toSimplified(stripDisambig(cn)),
          detail: `搜索首条为另一条目 #${top1.item.id}「${top1.item.name}」，无 AppID/同名匹配，已拦截`,
        };
      }
      return { source: 'bangumi', outcome: 'no_result', detail: `无 Steam 链接或同名匹配（首条 #${top1.item.id}「${top1.item.name}」）` };
    }
    return { source: 'bangumi', outcome: 'no_result', detail: '无 Steam 链接或同名匹配' };
  }
}

/**
 * 按来源优先级跑完一批目标。
 * Bangumi 条件触发：小黑盒 + Wikidata 已给出一致译名时跳过，省请求、降低风控风险。
 */
export async function runNameProbe(targets: NameProbeTarget[], opts: NameProbeRunOptions): Promise<NameProbeBatchResult> {
  const client = new NameProbeClient({ fetchImpl: opts.fetchImpl, signal: opts.signal, minIntervalMs: opts.minIntervalMs });
  const enabled = new Set<NameSourceId>(opts.sources);
  const results = new Map<number, NameProbeResult[]>();
  let hits = 0;
  let aborted = false;

  let wikidata = new Map<number, NameProbeResult>();
  if (enabled.has('wikidata')) {
    wikidata = await client.loadWikidata(targets.map((t) => t.appid));
  }

  const total = targets.length;
  for (let i = 0; i < targets.length; i++) {
    if (opts.signal?.aborted) {
      aborted = true;
      break;
    }
    const target = targets[i];
    const list: NameProbeResult[] = [];

    if (enabled.has('xiaoheihe')) list.push(await client.probeXiaoheihe(target.appid));
    if (enabled.has('wikidata')) {
      list.push(
        wikidata.get(target.appid) ?? { source: 'wikidata', outcome: 'no_result', detail: 'Wikidata 无 P1733 对应条目' },
      );
    }

    if (enabled.has('bangumi') && !client.isBlocked('bangumi')) {
      const hitNames = list.filter((r) => r.outcome === 'hit' && r.nameZh).map((r) => normalizeNameCandidate(r.nameZh ?? ''));
      const agreed = hitNames.length >= 2 && hitNames.every((n) => n === hitNames[0]);
      if (!agreed) list.push(await client.probeBangumi(target.appid, target.nameOriginal));
    }

    results.set(target.appid, list);
    if (list.some((r) => r.outcome === 'hit')) hits++;
    opts.onProgress?.({
      done: i + 1,
      total,
      appid: target.appid,
      hits,
      blockedSources: client.blockedSources(),
    });
  }

  return { results, blockedSources: client.blockedSources(), aborted };
}
