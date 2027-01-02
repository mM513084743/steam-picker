import path from 'node:path';

export const stardewId=413150;
export const stardewPack={
  folder:'PickDeck.Parsnip',manifest:'manifest.json',file:'content.json',
  info:JSON.stringify({Name:'PickDeck Helper',Author:'PickDeck',Version:'1.0.0',
    Description:'Adjusts the base sell price of parsnips.',UniqueID:'PickDeck.Parsnip',
    ContentPackFor:{UniqueID:'Pathoschild.ContentPatcher',MinimumVersion:'2.0.0'}},null,2)+'\n',
};

export function parsnipPack(price:number) {
  return JSON.stringify({Format:'2.0.0',Changes:[
    {Action:'EditData',Target:'Data/Objects',Fields:{'24':{Price:price}}},
  ]},null,2)+'\n';
}

// Only inspect known package metadata. Never load executable code or save data.
export function checkStardew(root:string,read:(p:string)=>string,regular:(p:string)=>boolean) {
  const base=path.dirname(root);
  const cp=path.join(root,'ContentPatcher');
  const json=(p:string)=>JSON.parse(read(p).replace(/^\uFEFF/,''));
  const deps=json(path.join(base,'Stardew Valley.deps.json'));
  const game=Object.keys(deps.libraries??{}).find(k=>k.startsWith('Stardew Valley/'));
  const patch=json(path.join(cp,'manifest.json'));
  const match=game?.match(/^Stardew Valley\/(1\.6\.\d+)(?:\.\d+)?$/);
  const min=patch.MinimumGameVersion??'1.6.0';
  if (!match || !/^1\.6\.\d+$/.test(min) || Number(match[1].split('.')[2])<Number(min.split('.')[2]) ||
      !regular(path.join(base,'StardewModdingAPI.exe')) || !regular(path.join(cp,'ContentPatcher.dll')) ||
      patch.UniqueID!=='Pathoschild.ContentPatcher' || patch.EntryDll!=='ContentPatcher.dll' ||
      !/^2\.\d+\.\d+$/.test(patch.Version)) throw Error('依赖不匹配');
}
