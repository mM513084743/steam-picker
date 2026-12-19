/**
 * 中文名候选的纯逻辑（归一化、来源权重、共识/冲突判定、默认显示名）。
 *
 * 口径与 P2-2/P2-3 完全一致（见 HANDOFF §3）：
 *   - 来源权重：小黑盒 3、Bangumi 2、Wikidata 1（其乐需要登录态，应用内不抓）。
 *   - 归一化：OpenCC 繁转简 → 去消歧后缀「（游戏）」→ NFKC → 小写 → 去所有空白/标点/符号。
 *   - 「全称/简称」软一致仅认前缀包含（较短译名是较长译名的前缀且 ≥4 字）。
 *   - 同一归一化译名被 ≥2 个独立来源给出 → 记为「多源共识」（可一键批量采用）。
 *   - 默认显示名始终按来源优先级取（小黑盒 > Bangumi > Wikidata），共识只影响是否可批量采用。
 *
 * 应用内队列永不自动写库：所有候选都必须由用户确认后才写入别名。
 */
import * as OpenCC from 'opencc-js/t2cn';
import type { NameDecision, NameProbeOutcome, NameSourceId } from '../shared/types';

export type { NameDecision, NameProbeOutcome, NameSourceId };

export const NAME_SOURCE_IDS: NameSourceId[] = ['xiaoheihe', 'bangumi', 'wikidata'];

/** 来源权重（与 P2-2/P2-3 一致）。 */
export const NAME_SOURCE_WEIGHTS: Record<NameSourceId, number> = {
  xiaoheihe: 3,
  bangumi: 2,
  wikidata: 1,
};

/** 默认显示名来源优先级（与 P2-2/P2-3 一致）。 */
export const NAME_DISPLAY_PRIORITY: NameSourceId[] = ['xiaoheihe', 'bangumi', 'wikidata'];

export const NAME_SOURCE_LABELS: Record<NameSourceId, string> = {
  xiaoheihe: '小黑盒',
  bangumi: 'Bangumi',
  wikidata: 'Wikidata',
};

export interface NameProbeResult {
  source: NameSourceId;
  outcome: NameProbeOutcome;
  /** 命中时的中文候选（已繁转简、去消歧后缀） */
  nameZh?: string;
  /** 审计用说明（不写入别名列，仅用于界面提示） */
  detail?: string;
}

export interface NameCandidateRow {
  nameZh: string;
  normalized: string;
  sources: NameSourceId[];
  weightSum: number;
  /** 是否为按来源优先级选出的默认显示名 */
  isSuggestedDisplay: boolean;
  /** 是否有 ≥2 个独立来源给出同一归一化译名 */
  consensus: boolean;
}

export interface NameCandidateGroup {
  appid: number;
  decision: NameDecision;
  candidates: NameCandidateRow[];
  suggestedNameZh: string | null;
  suggestedSource: NameSourceId | null;
}

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

let t2s: ((text: string) => string) | null = null;

/** 繁转简（OpenCC）。字典加载失败时退化为原样返回，不影响候选可用性。 */
export function toSimplified(text: string): string {
  const raw = String(text ?? '');
  if (!raw) return '';
  try {
    if (!t2s) {
      const converter = (OpenCC as { Converter?: (opts: { from: string; to: string }) => (s: string) => string })
        .Converter;
      t2s = converter ? converter({ from: 't', to: 'cn' }) : (s: string) => s;
    }
    return t2s(raw);
  } catch {
    return raw;
  }
}

export function stripDisambig(text: string): string {
  return String(text ?? '')
    .trim()
    .replace(/\s*[（(](?:电子游戏|游戏作品|游戏|遊戲|video\s*game|game)[)）]\s*$/i, '')
    .trim();
}

export function hasCjk(text: string | null | undefined): boolean {
  return !!text && CJK_RE.test(text);
}

/** 归一化译名（用于判断两个来源是否给出同一个译名）。 */
export function normalizeNameCandidate(text: string): string {
  return toSimplified(stripDisambig(text))
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]/gu, '');
}

/** 宽松同义判断：归一化一致，或较短者是较长者的前缀且 ≥4 字。 */
export function nameAffinity(a: string, b: string): boolean {
  const na = normalizeNameCandidate(a);
  const nb = normalizeNameCandidate(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const shorter = na.length <= nb.length ? na : nb;
  const longer = shorter === na ? nb : na;
  return shorter.length >= 4 && longer.includes(shorter);
}

/** 清洗候选名：繁转简、去消歧后缀、压缩空白、限长 80。 */
export function cleanCandidateName(raw: string): string {
  return toSimplified(stripDisambig(raw)).replace(/\s+/g, ' ').trim().slice(0, 80);
}

function sourcePriorityIndex(source: NameSourceId): number {
  const idx = NAME_DISPLAY_PRIORITY.indexOf(source);
  return idx < 0 ? NAME_DISPLAY_PRIORITY.length : idx;
}

/**
 * 把同一 AppID 的多个来源结果合并为候选组。
 * 只接受 outcome = 'hit' 且含中文的候选；其余结果仅用于审计。
 */
export function groupCandidates(appid: number, results: NameProbeResult[]): NameCandidateGroup {
  const byNormalized = new Map<string, { nameZh: string; sources: Set<NameSourceId> }>();

  for (const result of results) {
    if (result.outcome !== 'hit') continue;
    const nameZh = cleanCandidateName(result.nameZh ?? '');
    if (!nameZh || !hasCjk(nameZh)) continue;
    const normalized = normalizeNameCandidate(nameZh);
    if (!normalized) continue;
    const existing = byNormalized.get(normalized);
    if (existing) {
      existing.sources.add(result.source);
      // 同一归一化译名保留优先级更高的来源写法（例如小黑盒的标点版本）
      if (sourcePriorityIndex(result.source) < sourcePriorityIndex([...existing.sources][0])) {
        existing.nameZh = nameZh;
      }
    } else {
      byNormalized.set(normalized, { nameZh, sources: new Set([result.source]) });
    }
  }

  const rows: NameCandidateRow[] = [...byNormalized.entries()].map(([normalized, value]) => {
    const sources = [...value.sources].sort((a, b) => sourcePriorityIndex(a) - sourcePriorityIndex(b));
    return {
      nameZh: value.nameZh,
      normalized,
      sources,
      weightSum: sources.reduce((sum, s) => sum + NAME_SOURCE_WEIGHTS[s], 0),
      isSuggestedDisplay: false,
      consensus: sources.length >= 2,
    };
  });

  rows.sort((a, b) => {
    const pa = sourcePriorityIndex(a.sources[0]);
    const pb = sourcePriorityIndex(b.sources[0]);
    if (pa !== pb) return pa - pb;
    if (a.consensus !== b.consensus) return a.consensus ? -1 : 1;
    return b.weightSum - a.weightSum || a.nameZh.localeCompare(b.nameZh, 'zh-Hans-CN');
  });

  if (rows.length > 0) rows[0].isSuggestedDisplay = true;

  let decision: NameDecision;
  if (rows.length === 0) decision = 'unresolved';
  else if (rows.length === 1) decision = rows[0].consensus ? 'consensus' : 'single';
  else decision = rows.some((r) => r.consensus) ? 'consensus' : 'conflict';

  return {
    appid,
    decision,
    candidates: rows,
    suggestedNameZh: rows.length > 0 ? rows[0].nameZh : null,
    suggestedSource: rows.length > 0 ? rows[0].sources[0] : null,
  };
}

/** 批量采用时只应包含「多源共识」且为默认显示名的候选。 */
export function isBatchAcceptable(group: NameCandidateGroup): boolean {
  return group.decision === 'consensus' && !!group.suggestedNameZh && group.candidates[0]?.consensus === true;
}
