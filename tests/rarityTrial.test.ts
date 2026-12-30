import { it, expect, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtins, defaults, type Batch, type Item } from '../src/core/batch';
import { rollRarity } from '../src/core/cardRarity';
import { emptyStreak, gradeNewCards, nextRarity, noGuarantee } from '../src/core/rarityTrial';
import { AppDatabase } from '../src/main/db';
import { pickerCommand } from '../src/main/pickerStore';
import { recordTrialBatch } from './lab/trialStore';
import { makeApp, makeSnapshot, ME, OTHER } from './helpers';

const rules = {srBy:10, urBy:90};
const none = () => ({});
const card = (id:number):Item => ({id,name:'Game '+id,weight:1,parts:[],reasons:[]});

it('uses the original roll for all ratings and thresholds without floors', () => {
  for (const [positive,reviews] of [[undefined,0],[60,500],[90,1000],[100,5000]]) {
    const quality = {positive,reviews};
    for (const u of [0,0.009,0.01,0.011,0.04999,0.05,0.18,0.49,0.5,0.999]) {
      const result = nextRarity(noGuarantee,{belowSr:50,belowUr:150},quality,()=>u);
      expect(result.rarity).toBe(rollRarity(positive,reviews,()=>u));
    }
  }
});

it('guarantees SR and UR by the exact deadlines without downgrading natural results', () => {
  let state = emptyStreak();
  const rng = vi.fn(()=>0.99);
  for (let i=1;i<=180;i++) {
    const result = nextRarity(rules,state,{},rng);
    expect(result.rarity).toBe(i%90 === 0 ? 'UR' : i%10 === 0 ? 'SR' : 'N');
    state = result.state;
  }
  expect(state).toEqual(emptyStreak());
  expect(rng).toHaveBeenCalledTimes(180);
  expect(nextRarity(rules,{belowSr:9,belowUr:25},{},()=>0.02)).toMatchObject({
    rarity:'SSR', state:{belowSr:0,belowUr:26},
  });
  expect(nextRarity(rules,{belowSr:9,belowUr:25},{},()=>0.001).state).toEqual(emptyStreak());
});

it('preserves the grade sequence over single, triple, five, and mixed batches', () => {
  const run = (sizes:number[]) => {
    let n=0, state=emptyStreak();
    const grades=[];
    for (let i=0; n<1000; i++) {
      const items=Array.from({length:Math.min(1000-n,sizes[i%sizes.length])},(_,j)=>card(j+1));
      const result=gradeNewCards(items,items.map(c=>c.id),state,rules,none,()=>((n++*37)%997)/997);
      grades.push(...result.items.map(c=>c.rarity));
      state=result.state;
    }
    return {grades,state};
  };
  const singles=run([1]);
  for (const sizes of [[3],[5],[1,7,3,10]]) expect(run(sizes)).toEqual(singles);
});

it('single swaps, locked cards, and ungraded history consume exactly the fresh rolls', () => {
  const items:Item[]=[{...card(1),rarity:'UR'},card(2),card(3)];
  const rng=vi.fn(()=>0.9);
  const result=gradeNewCards(items,[3],{belowSr:9,belowUr:22},rules,none,rng);
  expect(result.items.map(x=>x.rarity)).toEqual(['UR',undefined,'SR']);
  expect(result.state).toEqual({belowSr:0,belowUr:23});
  expect(gradeNewCards(result.items,[],result.state,rules,none,rng).items).toEqual(result.items);
  expect(items[2].rarity).toBeUndefined();
  for (const shown of [[3,3],[42]]) expect(()=>gradeNewCards(items,shown,result.state,rules,none,rng)).toThrow();
  expect(rng).toHaveBeenCalledTimes(1);
  expect(()=>nextRarity({...rules,urBy:0},emptyStreak(),{},rng)).toThrow();
  expect(()=>nextRarity(rules,{belowSr:10,belowUr:9},{},rng)).toThrow();
  expect(()=>nextRarity(rules,emptyStreak(),{},()=>1)).toThrow();
});

it('a trial streak follows one profile across scenes and restarts, and rolls back on a failed write', () => {
  const dir=mkdtempSync(join(tmpdir(),'picker-trial-'));
  const file=join(dir,'trial.db');
  let app=new AppDatabase(file);
  const rng=vi.fn(()=>0.99);
  const input:Batch={key:'a',at:1,scene:builtins[0],options:defaults(),count:1,items:[card(10)],locks:[]};
  const trial=(profile:number,batch:Batch) =>
    recordTrialBatch(app,profile,batch,[10],{srBy:2,urBy:3},none,rng);
  try {
    const seed=(name:string)=>app.importSnapshot(makeSnapshot(name,[makeApp({appid:10})]),{source:'lab'}).profileId;
    const a=seed(ME);
    expect(trial(a,input).batch.items[0].rarity).toBe('N');
    expect(trial(a,input).repeated).toBe(true);
    expect(rng).toHaveBeenCalledTimes(1);
    const b=seed(OTHER);
    expect(()=>trial(a,input)).toThrow('账号');
    expect(trial(b,input).batch.items[0].rarity).toBe('N');
    app.setActiveProfile(a);
    app.close();
    app=new AppDatabase(file);
    const next={...input,key:'b',scene:builtins[3]};
    app.raw().exec("CREATE TRIGGER full BEFORE INSERT ON lab_streak BEGIN SELECT RAISE(ABORT,'full'); END");
    expect(()=>trial(a,next)).toThrow('full');
    expect(pickerCommand(app,a,{op:'load'})!.history).toHaveLength(1);
    app.raw().exec('DROP TRIGGER full');
    expect(trial(a,next).batch.items[0].rarity).toBe('SR');
    expect(trial(a,{...input,key:'c'}).batch.items[0].rarity).toBe('UR');
    expect(trial(a,input).state).toEqual(emptyStreak());
    app.deleteProfile(a);
    expect(app.raw().prepare('SELECT profile FROM lab_streak').all()).toEqual([{profile:b}]);
  } finally {
    app.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
