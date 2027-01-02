import type { AppDatabase } from './db';
import type { ExplorationActivity } from '../core/exploration';
import type { Rarity } from '../core/cardRarity';
import { lastStoredDay, reportPeriod, type ReportUnit } from '../core/reportPeriod';

type DayRange = [profile: number, start: string, through: string];
type Observation = { day: string; snapshot: string };

// Daily snapshots are observations, not play sessions. Require known zero
// followed by known positive time, never infer it from "launch" or a missing row.
async function observedStarts(app: AppDatabase, range: DayRange) {
  const [profile, start] = range;
  const db = app.raw();
  const prior = db
    .prepare(
      `SELECT day,snapshot FROM library_daily
    WHERE profile_id=? AND day<? ORDER BY day DESC LIMIT 1`,
    )
    .get(profile, start) as Observation | undefined;
  const dates = db
    .prepare(
      `SELECT day FROM library_daily
    WHERE profile_id=? AND day BETWEEN ? AND ? ORDER BY day`,
    )
    .pluck()
    .all(...range) as string[];
  const readDay = db.prepare('SELECT day,snapshot FROM library_daily WHERE profile_id=? AND day=?');
  const zero = new Set<number>();
  const played = new Set<number>();
  const starts: { appid: number; day: string }[] = [];
  let days = 0,
    skipped = 0;
  let first: string | null = null,
    last: string | null = null;
  function visit(row: Observation, baseline: boolean) {
    let entries: unknown;
    try {
      entries = JSON.parse(row.snapshot);
    } catch {
      return false;
    }
    if (!Array.isArray(entries)) return false;
    if (!baseline) {
      days++;
      first ??= row.day;
      last = row.day;
    }
    for (const entry of entries) {
      if (!Array.isArray(entry)) continue;
      const [appid, minutes] = entry;
      if (
        !Number.isSafeInteger(appid) ||
        appid < 1 ||
        !Number.isFinite(minutes) ||
        minutes < 0 ||
        played.has(appid)
      )
        continue;
      if (minutes === 0) zero.add(appid);
      else {
        if (!baseline && zero.has(appid)) starts.push({ appid, day: row.day });
        played.add(appid);
      }
    }
    return true;
  }
  const baseline: 'missing' | 'available' | 'invalid' = !prior
    ? 'missing'
    : visit(prior, true)
      ? 'available'
      : 'invalid';
  // Avoid holding an SQLite iterator, transaction or a year of JSON across yields.
  let deadline = performance.now() + 8;
  for (const date of dates) {
    if (performance.now() >= deadline) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (app.getActiveProfile()?.id !== profile) throw Error('账号已切换，请刷新后再试');
      deadline = performance.now() + 8;
    }
    const row = readDay.get(profile, date) as Observation | undefined;
    if (!row || !visit(row, false)) skipped++;
  }
  return { days, first, last, skipped, baseline, starts } as const;
}

function activityByGame(app: AppDatabase, args: DayRange | [number]) {
  const dates = args.length === 3 ? 'AND local_day BETWEEN ? AND ?' : '';
  return app.raw().prepare(`SELECT appid, sum(kind='view') views, sum(kind='choose') choices,
    sum(kind='launch') launchRequests FROM picker_activity WHERE profile=? ${dates}
    GROUP BY appid ORDER BY views DESC, appid`).all(...args) as ExplorationActivity[];
}

export function readExploration(app: AppDatabase, profile: unknown) {
  if (typeof profile !== 'number' || !Number.isSafeInteger(profile) || !profile || app.getActiveProfile()?.id !== profile)
    throw Error('账号已切换，请刷新后再试');
  return activityByGame(app, [profile]);
}
type CardDay = Record<Rarity, number> & { day: string };

function luck(a: CardDay, b: CardDay) {
  return b.UR - a.UR || b.SSR - a.SSR || b.SR - a.SR || a.day.localeCompare(b.day);
}

// This query is independent of the recent-200 list and the calendar's batch
// summaries. Choices and launch requests belong to the day of the event.
export async function readActivityReport(app: AppDatabase, profile: number, day: string, unit: ReportUnit) {
  if (!profile || app.getActiveProfile()?.id !== profile) throw Error('账号已切换，请刷新后再试');
  const period = reportPeriod(day, unit);
  const args: DayRange = [profile, period.start, lastStoredDay(period)];
  const db = app.raw();
  const range = 'WHERE profile=? AND local_day BETWEEN ? AND ?';
  const byGame = activityByGame(app, args);
  const totals = {
    newCards: 0,
    drawnGames: 0,
    choices: 0,
    chosenGames: 0,
    launchRequests: 0,
    requestedGames: 0,
  };
  for (const game of byGame) {
    totals.newCards += game.views;
    totals.drawnGames += Number(game.views > 0);
    totals.choices += game.choices;
    totals.chosenGames += Number(game.choices > 0);
    totals.launchRequests += game.launchRequests;
    totals.requestedGames += Number(game.launchRequests > 0);
  }
  const scenes = db
    .prepare(
      `SELECT scene, count(DISTINCT batch_key) batches, count(*) cards
    FROM picker_new_cards ${range} AND trim(scene)<>'' GROUP BY scene ORDER BY batches DESC, cards DESC, scene`,
    )
    .all(...args) as { scene: string; batches: number; cards: number }[];
  // Older clients wrote views without a per-card scene. New cards can
  // have a known scene but no grade, so the two coverage gaps are independent.
  const unattributedSceneCards = totals.newCards - scenes.reduce((sum, row) => sum + row.cards, 0);
  const daily = db
    .prepare(
      `SELECT local_day day, sum(rarity='N') N, sum(rarity='R') R,
    sum(rarity='SR') SR, sum(rarity='SSR') SSR, sum(rarity='UR') UR
    FROM picker_new_cards ${range} AND rarity IS NOT NULL GROUP BY local_day`,
    )
    .all(...args) as CardDay[];
  const grades = { N: 0, R: 0, SR: 0, SSR: 0, UR: 0, unknown: totals.newCards };
  for (const row of daily)
    for (const tier of ['N', 'R', 'SR', 'SSR', 'UR'] as const) {
      grades[tier] += row[tier];
      grades.unknown -= row[tier];
    }
  const luckiest = daily.filter((r) => r.UR || r.SSR || r.SR).sort(luck)[0] ?? null;
  return {
    period,
    totals,
    grades,
    scenes,
    unattributedSceneCards,
    luckiest,
    oftenPassed: byGame.filter((g) => g.views >= 2 && !g.choices),
    observations: await observedStarts(app, args),
  };
}
