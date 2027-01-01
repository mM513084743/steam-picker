import { AppDatabase } from '../../src/main/db';
import { readActivityReport } from '../../src/main/activityReport';
import { reportPeriod, type ReportUnit } from '../../src/core/reportPeriod';
import { builtins } from '../../src/core/batch';
import { rollRarity, type Rarity } from '../../src/core/cardRarity';
import { eligible, followThrough, seeded, type Observation } from '../../src/lab/discovery';
import { ME, makeApp, makeSnapshot } from '../helpers';
import { catalog, day, noon } from './catalog';

export type Entry = {
  day: string;
  scene: string;
  cards: { appid: number; grade: Rarity | null }[];
  chosen?: number;
  launched?: boolean;
};
type SourceReport = Awaited<ReturnType<typeof readActivityReport>>;
// The reader updates boundaries inside a closure. Widen its inferred
// null-only type here for clipped, non-empty display periods.
type Report = Omit<SourceReport, 'observations'> & {
  observations: Omit<SourceReport['observations'], 'first' | 'last'> & {
    first: string | null;
    last: string | null;
  };
};
export const periodKey = (date: string, unit: ReportUnit) => unit + '/' + reportPeriod(date, unit).start;
export async function yearbook() {
  const app = new AppDatabase(':memory:');
  const games = catalog();
  const days: Entry[] = [];
  const observations: Observation[] = [];
  const visibleDays: string[] = [];
  const decisions: { at: number; appid: number }[] = [];
  const reports: Record<string, Report> = {};
  const random = seeded(121889);
  try {
    const profile = app.importSnapshot(
      makeSnapshot(
        ME,
        games.map((g) => makeApp({ appid: g.appid })),
      ),
      { source: 'lab' },
    ).profileId;
    const db = app.raw();
    const writeEvent = db.prepare('INSERT INTO picker_activity VALUES(?,?,?,?,?)');
    const writeCard = db.prepare('INSERT INTO picker_new_cards VALUES(?,?,?,?,?,?)');
    const writeBatch = db.prepare('INSERT INTO draw_batches VALUES(?,?,?,?)');
    db.prepare('DELETE FROM library_daily WHERE profile_id=?').run(profile);
    const writeDay = db.prepare('INSERT INTO library_daily VALUES(?,?,?)');
    const ids = eligible(games).map((g) => g.appid);
    const started = new Map<number, { first: number; last: number }>();
    for (const g of games)
      if (g.playtimeMinutes && g.lastPlayed) {
        const last = 364 - Math.floor((noon / 1000 - g.lastPlayed) / 86400);
        started.set(g.appid, {
          first: g.appid === 904 ? last - 4 : Math.max(5, last - 5 - Math.floor(random() * 90)),
          last,
        });
      }
    const sceneNames = builtins.slice(0, 6).map((b) => b.name);
    db.transaction(() => {
      for (let ordinal = 0; ordinal <= 364; ordinal++) {
        const date = new Date(Date.UTC(2026, 0, ordinal)).toISOString().slice(0, 10);
        const at = Date.parse(date + 'T09:00:00+08:00') / 1000;
        const entry: Entry = { day: date, scene: '', cards: [] };
        if (ordinal !== 0) {
          days.push(entry);
          if (date === day || random() < 0.4) {
            const batch = 'trial-' + date;
            const pool = [...ids];
            const count = date === day ? 3 : random() < 0.25 ? 5 : 3;
            entry.scene = sceneNames[Math.floor(random() * sceneNames.length)];
            writeBatch.run(profile, batch, at, '{}');
            for (let k = 0; k < count; k++) {
              const appid = pool.splice(Math.floor(random() * pool.length), 1)[0];
              const grade = ordinal < 12 ? null : rollRarity(undefined, 0, random);
              writeEvent.run(profile, appid, 'view', at, date);
              writeCard.run(profile, batch, appid, date, entry.scene, grade);
              entry.cards.push({ appid, grade });
            }
            if (date === day || random() < 0.54) {
              const chosen = entry.cards.find((c) => c.appid !== ids[2])!;
              entry.chosen = chosen.appid;
              writeEvent.run(profile, chosen.appid, 'choose', at + 60, date);
              decisions.push({ appid: chosen.appid, at: at + 60 });
              entry.launched = random() < 0.7;
              if (entry.launched) writeEvent.run(profile, chosen.appid, 'launch', at + 90, date);
            }
          }
        }
        if (ordinal > 0 && ordinal % 7 === 4 && date !== day) continue;
        const snapshot = games.map((g) => {
          const span = started.get(g.appid);
          const played = span && ordinal >= span.first;
          const fraction = played
            ? Math.min(1, (ordinal - span.first + 1) / (span.last - span.first + 1))
            : 0;
          const minutes = g.playtimeMinutes === null ? null : Math.ceil(g.playtimeMinutes * fraction);
          const last = played ? Math.min(at + 3600, g.lastPlayed!) : null;
          observations.push({ appid: g.appid, at: at + 7200, lastPlayed: last, minutes });
          return [g.appid, minutes, last, 0];
        });
        writeDay.run(profile, date, JSON.stringify(snapshot));
        if (ordinal > 0) visibleDays.push(date);
      }
    })();
    for (const row of days)
      for (const unit of ['week', 'month', 'year'] as const) {
        const id = periodKey(row.day, unit);
        if (!reports[id]) {
          const report = await readActivityReport(app, profile, row.day, unit);
          // Keep the prior December sample for baseline evidence, never as a
          // visible day in the clipped Jan 1–4 weekly chart.
          const visible = visibleDays.filter(
            (d) => d >= report.period.start && d < report.period.endExclusive,
          );
          reports[id] = {
            ...report,
            observations: {
              ...report.observations,
              days: visible.length,
              first: visible[0] ?? null,
              last: visible.at(-1) ?? null,
            },
          };
        }
      }
    const actions = followThrough(decisions, observations, noon / 1000).map((c) => ({
      appid: c.appid,
      day: new Date(c.at * 1000).toISOString().slice(0, 10),
      status: c.status,
    }));
    return { days, reports, actions };
  } finally {
    app.close();
  }
}
