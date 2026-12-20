import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../src/main/db';
import { ME, makeApp, makeSnapshot } from './helpers';

describe('P2-4 中文名候选队列', () => {
  let db: AppDatabase;
  let profileId: number;

  beforeEach(() => {
    db = new AppDatabase(':memory:');
    const res = db.importSnapshot(
      makeSnapshot(ME, [
        makeApp({ appid: 220, name: 'Half-Life 2' }),
        makeApp({ appid: 360, name: 'Half-Life Deathmatch: Source' }),
      ]),
      { source: 'import' },
    );
    profileId = res.profileId;
  });

  afterEach(() => {
    db.close();
  });

  const nameOf = (appid: number): string => db.getLibrary(profileId).games.find((g) => g.appid === appid)!.name;

  it('缺口列表只包含没有中文显示名的游戏', () => {
    db.setManualAlias(profileId, 220, '半衰期2');
    const gap = db.listNameGapGames(profileId);
    expect(gap.map((g) => g.appid)).toEqual([360]);
    expect(gap[0].decision).toBe('unprobed');
  });

  it('抓取结果写入缓存与候选，但不会自动写入别名', () => {
    db.saveNameProbe(profileId, 220, [
      { source: 'xiaoheihe', outcome: 'hit', nameZh: '半衰期2' },
      { source: 'wikidata', outcome: 'hit', nameZh: '半衰期 2' },
      { source: 'bangumi', outcome: 'no_result' },
    ]);
    expect(nameOf(220)).toBe('Half-Life 2');
    const queue = db.getNameQueue(profileId);
    const cands = queue.candidates.filter((c) => c.appid === 220);
    expect(cands).toHaveLength(2); // xiaoheihe + wikidata 各一行（同归一化译名）
    expect(cands.every((c) => c.status === 'pending')).toBe(true);
    expect(queue.summary.gapTotal).toBe(2);
    expect(queue.summary.consensusApps).toBe(1);
  });

  it('缓存命中时 getNameProbeCache 返回全部来源结果', () => {
    db.saveNameProbe(profileId, 220, [
      { source: 'xiaoheihe', outcome: 'hit', nameZh: '半衰期2' },
      { source: 'bangumi', outcome: 'no_result', detail: '无结果' },
    ]);
    const cache = db.getNameProbeCache([220, 999]);
    expect(cache.has(999)).toBe(false);
    expect(cache.get(220)!.map((r) => r.source).sort()).toEqual(['bangumi', 'xiaoheihe']);
  });

  it('确认采用后写入 community 别名并成为显示名', () => {
    db.saveNameProbe(profileId, 220, [{ source: 'xiaoheihe', outcome: 'hit', nameZh: '半衰期2' }]);
    const cand = db.getNameQueue(profileId).candidates.find((c) => c.appid === 220)!;
    const res = db.acceptNameCandidates(profileId, [cand.id]);
    expect(res).toEqual({ ok: true, accepted: 1, skipped: 0 });
    expect(nameOf(220)).toBe('半衰期2');
    const alias = db.getGameDetail(profileId, 220)!.aliases[0];
    expect(alias.source).toBe('community');
    expect(alias.confirmed).toBe(true);
    expect(alias.isDisplay).toBe(true);
    // 采用后不再是缺口
    expect(db.listNameGapGames(profileId).map((g) => g.appid)).toEqual([360]);
  });

  it('永不覆盖手动别名', () => {
    db.setManualAlias(profileId, 220, '我的半衰期');
    db.saveNameProbe(profileId, 220, [{ source: 'xiaoheihe', outcome: 'hit', nameZh: '半衰期2' }]);
    const cand = db.getNameQueue(profileId).candidates.find((c) => c.appid === 220)!;
    db.acceptNameCandidates(profileId, [cand.id]);
    expect(nameOf(220)).toBe('我的半衰期');
    const aliases = db.getGameDetail(profileId, 220)!.aliases;
    expect(aliases.find((a) => a.nameZh === '半衰期2')!.isDisplay).toBe(false);
  });

  it('官方简中名已含中文时只记录别名，不改显示名', () => {
    db.raw().prepare('UPDATE games SET name_schinese = ? WHERE profile_id = ? AND appid = ?').run('半衰期 2', profileId, 220);
    db.saveNameProbe(profileId, 220, [{ source: 'xiaoheihe', outcome: 'hit', nameZh: '社区译名' }]);
    const cand = db.getNameQueue(profileId).candidates.find((c) => c.appid === 220)!;
    db.acceptNameCandidates(profileId, [cand.id]);
    expect(nameOf(220)).toBe('半衰期 2');
    expect(db.getGameDetail(profileId, 220)!.aliases.some((a) => a.nameZh === '社区译名')).toBe(true);
  });

  it('忽略与撤回候选不影响别名', () => {
    db.saveNameProbe(profileId, 220, [{ source: 'xiaoheihe', outcome: 'hit', nameZh: '半衰期2' }]);
    const cand = db.getNameQueue(profileId).candidates.find((c) => c.appid === 220)!;
    expect(db.setNameCandidateStatus(profileId, [cand.id], 'ignored').accepted).toBe(1);
    expect(db.getNameQueue(profileId).candidates[0].status).toBe('ignored');
    db.setNameCandidateStatus(profileId, [cand.id], 'pending');
    expect(db.getNameQueue(profileId).candidates[0].status).toBe('pending');
    expect(db.getGameDetail(profileId, 220)!.aliases).toHaveLength(0);
  });

  it('重新抓取不会撤销已采用/已忽略的决定', () => {
    db.saveNameProbe(profileId, 220, [{ source: 'xiaoheihe', outcome: 'hit', nameZh: '半衰期2' }]);
    const cand = db.getNameQueue(profileId).candidates.find((c) => c.appid === 220)!;
    db.acceptNameCandidates(profileId, [cand.id]);
    db.saveNameProbe(profileId, 220, [{ source: 'xiaoheihe', outcome: 'hit', nameZh: '半衰期2' }]);
    expect(db.getNameQueue(profileId).candidates.find((c) => c.id === cand.id)!.status).toBe('accepted');
  });

  it('清空候选只删未采用的行', () => {
    db.saveNameProbe(profileId, 220, [{ source: 'xiaoheihe', outcome: 'hit', nameZh: '半衰期2' }]);
    db.saveNameProbe(profileId, 360, [{ source: 'bangumi', outcome: 'hit', nameZh: '半衰期：死亡竞赛' }]);
    const accepted = db.getNameQueue(profileId).candidates.find((c) => c.appid === 220)!;
    db.acceptNameCandidates(profileId, [accepted.id]);
    const res = db.clearNameCandidates(profileId);
    expect(res.removed).toBe(1);
    expect(db.getNameQueue(profileId).candidates.map((c) => c.appid)).toEqual([220]);
  });

  it('importAliases：同一 AppID 多行且末行未确认时，不再清空显示别名', () => {
    db.importAliases(profileId, [{ appid: 220, nameZh: '半衰期2', source: 'community', confirmed: true }]);
    expect(nameOf(220)).toBe('半衰期2');

    const res = db.importAliases(profileId, [
      { appid: 220, nameZh: '半衰期2', source: 'community', confirmed: true },
      { appid: 220, nameZh: '待定译名', source: 'community', confirmed: false },
    ]);
    expect(res.imported).toBe(1);
    // 旧行为会把显示别名清空并回退到英文原名
    expect(nameOf(220)).toBe('半衰期2');
    const aliases = db.getGameDetail(profileId, 220)!.aliases;
    expect(aliases.find((a) => a.nameZh === '待定译名')!.confirmed).toBe(false);
  });
});

describe('schema v1 → v3 迁移', () => {
  it('对既有 v1 库幂等：补建新表且不动既有数据', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steam-picker-mig-'));
    const file = path.join(dir, 'test.db');
    try {
      const db = new AppDatabase(file);
      const res = db.importSnapshot(makeSnapshot(ME, [makeApp({ appid: 220, name: 'Half-Life 2' })]), { source: 'import' });
      db.setManualAlias(res.profileId, 220, '半衰期2');
      const profileId = res.profileId;
      db.close();

      // 模拟一个 v1 库：删掉 v2 表并把 user_version 改回 1
      const v1 = new AppDatabase(file);
      v1.raw().exec('DROP TABLE draw_batches; DROP TABLE picker_events; DROP TABLE game_preferences; DROP TABLE picker_preferences; DROP TABLE IF EXISTS alias_candidates; DROP TABLE IF EXISTS name_probe_cache;');
      v1.raw().pragma('user_version = 1');
      v1.close();

      const reopened = new AppDatabase(file);
      try {
      expect(reopened.raw().pragma('user_version', { simple: true })).toBe(3);
      const tables = reopened
        .raw()
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as { name: string }[];
      expect(tables.map((t) => t.name)).toContain('alias_candidates');
      expect(tables.map((t) => t.name)).toContain('name_probe_cache');
      // 既有数据原样保留
      expect(reopened.getLibrary(profileId).games.find((g) => g.appid === 220)!.name).toBe('半衰期2');
      } finally { reopened.close(); }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
