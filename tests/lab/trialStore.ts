import type { AppDatabase } from '../../src/main/db';
import { pickerCommand } from '../../src/main/pickerStore';
import { emptyStreak, gradeNewCards, type Guarantees, type Quality, type Streak } from '../../src/core/rarityTrial';
import type { Batch } from '../../src/core/batch';

// Exercise atomicity with the real batch writer, outside the shipped application.
// Only the synthetic integration tests create this table.
export function recordTrialBatch(
  app: AppDatabase, profile: number, batch: Batch, shown: number[], rules: Guarantees,
  quality: (appid:number) => Quality, random: () => number,
) {
  if (app.getActiveProfile()?.id !== profile) throw Error('账号已切换');
  const db = app.raw();
  return db.transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS lab_streak (
      profile INTEGER PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
      belowSr INTEGER NOT NULL, belowUr INTEGER NOT NULL)`);
    const state = db.prepare('SELECT belowSr, belowUr FROM lab_streak WHERE profile=?').get(profile) as Streak | undefined;
    const prior = db.prepare('SELECT value FROM draw_batches WHERE profile=? AND key=?').get(profile,batch.key) as
      {value:string} | undefined;
    if (prior) return { batch: JSON.parse(prior.value) as Batch, state:state ?? emptyStreak(), repeated:true };
    const graded = gradeNewCards(batch.items,shown,state ?? emptyStreak(),rules,quality,random);
    const next = {...batch,items:graded.items};
    pickerCommand(app,profile,{op:'batch',batch:next,shown});
    db.prepare('INSERT OR REPLACE INTO lab_streak VALUES (?,?,?)')
      .run(profile,graded.state.belowSr,graded.state.belowUr);
    return { batch:next, state:graded.state, repeated:false };
  })();
}
