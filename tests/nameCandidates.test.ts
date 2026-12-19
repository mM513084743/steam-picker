import { describe, expect, it } from 'vitest';
import {
  cleanCandidateName,
  groupCandidates,
  hasCjk,
  isBatchAcceptable,
  nameAffinity,
  normalizeNameCandidate,
  stripDisambig,
  toSimplified,
} from '../src/core/nameCandidates';

describe('nameCandidates 归一化', () => {
  it('繁转简 + 去消歧后缀', () => {
    expect(toSimplified('黑暗靈魂2')).toBe('黑暗灵魂2');
    expect(stripDisambig('半衰期（游戏）')).toBe('半衰期');
    expect(cleanCandidateName('  黑暗靈魂2 （游戏）  ')).toBe('黑暗灵魂2');
  });

  it('归一化忽略大小写、空白与标点', () => {
    expect(normalizeNameCandidate('Half-Life: Alyx')).toBe('halflifealyx');
    expect(normalizeNameCandidate('半衰期 2')).toBe('半衰期2');
    expect(hasCjk('Half-Life')).toBe(false);
    expect(hasCjk('半衰期')).toBe(true);
  });

  it('软一致只认前缀包含且较短者 ≥4 字', () => {
    expect(nameAffinity('黑暗灵魂2', '黑暗灵魂2：原罪学者')).toBe(true);
    // 较短者只有 3 字，不算软一致
    expect(nameAffinity('半衰期', '半衰期2')).toBe(false);
    expect(nameAffinity('半衰期2', '半衰期2')).toBe(true);
  });
});

describe('nameCandidates 候选分组', () => {
  it('多源给出同一归一化译名 → 共识，且默认显示名取来源优先级最高者', () => {
    const group = groupCandidates(220, [
      { source: 'wikidata', outcome: 'hit', nameZh: '半衰期 2' },
      { source: 'xiaoheihe', outcome: 'hit', nameZh: '半衰期2' },
      { source: 'bangumi', outcome: 'hit', nameZh: '半衰期2' },
    ]);
    expect(group.decision).toBe('consensus');
    expect(group.candidates).toHaveLength(1);
    expect(group.candidates[0].consensus).toBe(true);
    expect(group.candidates[0].sources).toEqual(['xiaoheihe', 'bangumi', 'wikidata']);
    expect(group.suggestedSource).toBe('xiaoheihe');
    expect(isBatchAcceptable(group)).toBe(true);
  });

  it('单来源命中 → single，不可批量采用', () => {
    const group = groupCandidates(220, [{ source: 'xiaoheihe', outcome: 'hit', nameZh: '半衰期2' }]);
    expect(group.decision).toBe('single');
    expect(group.candidates[0].consensus).toBe(false);
    expect(isBatchAcceptable(group)).toBe(false);
  });

  it('多来源给出不同译名且无共识 → conflict', () => {
    const group = groupCandidates(220, [
      { source: 'xiaoheihe', outcome: 'hit', nameZh: '半衰期2' },
      { source: 'bangumi', outcome: 'hit', nameZh: '半条命2' },
    ]);
    expect(group.decision).toBe('conflict');
    expect(group.candidates).toHaveLength(2);
    expect(group.candidates[0].isSuggestedDisplay).toBe(true);
    expect(group.suggestedNameZh).toBe('半衰期2');
    expect(isBatchAcceptable(group)).toBe(false);
  });

  it('非命中结果与英文原名不产生候选', () => {
    const group = groupCandidates(220, [
      { source: 'xiaoheihe', outcome: 'english_original', nameZh: 'Half-Life 2' },
      { source: 'bangumi', outcome: 'wrong_translation', nameZh: '半条命' },
      { source: 'wikidata', outcome: 'no_result' },
    ]);
    expect(group.candidates).toHaveLength(0);
    expect(group.decision).toBe('unresolved');
    expect(group.suggestedNameZh).toBeNull();
  });

  it('命中但不含中文的候选被丢弃', () => {
    const group = groupCandidates(220, [{ source: 'wikidata', outcome: 'hit', nameZh: 'Half-Life 2' }]);
    expect(group.candidates).toHaveLength(0);
    expect(group.decision).toBe('unresolved');
  });
});
