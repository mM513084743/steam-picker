import { it, expect } from 'vitest';
import { rollRarity } from '../src/core/cardRarity';
import { sample, type Item } from '../src/core/batch';

it('baseline distribution and bounded quality adjustment', () => {
  const grades = Array.from({length:10000}, (_,i) => rollRarity(undefined,0,()=> (i+0.5)/10000));
  expect(['N','R','SR','SSR','UR'].map(t=>grades.filter(x=>x===t).length)).toEqual([5000,3200,1300,400,100]);
  expect(rollRarity(100,50000,()=>0.0111)).toBe('SSR');
  expect(rollRarity(100,50000,()=>0.9)).toBe('N');
});
it('locked cards retain rarity on replacement', () => {
  const held: Item = {id:1,name:'A',weight:1,parts:[],reasons:[],rarity:'SR'};
  expect(sample([{...held,id:2}],2,[held],new Set([1])).items[0]).toEqual(held);
});
