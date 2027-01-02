import fs from 'node:fs';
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

export class CompatibilityError extends Error {}

// Inspect the Windows version string without executing the selected program.
function smapiVersion(file:string) {
  const stat=fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink!==1 || stat.size>2*1024*1024) return;
  const bytes=fs.readFileSync(file);
  const offset=bytes.indexOf(Buffer.from('FileVersion\0','utf16le'));
  if (offset<0) return;
  return bytes.toString('utf16le',offset,offset+100)
    .match(/^FileVersion\0{1,2}(\d+\.\d+\.\d+)(?:\.\d+)?\0/)?.[1];
}

function meets(actual:string,minimum:string) {
  const parts=actual.split('.').map(Number);
  const required=minimum.split('.').map(Number);
  for (let i=0;i<3;i++) if (parts[i]!==required[i]) return parts[i]>required[i];
  return true;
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
  // Both SMAPI 4.0.8 and 4.5.2 rejected these game API references in the sandbox.
  if (match[1]==='1.6.15' && patch.Version==='2.3.0')
    throw new CompatibilityError('星露谷物语 1.6.15 无法加载 Content Patcher 2.3.0。已验证组合为 SMAPI 4.5.2 和 Content Patcher 2.9.1。');
  if (patch.MinimumApiVersion!==undefined) {
    const version=smapiVersion(path.join(base,'StardewModdingAPI.exe'));
    const minApi=patch.MinimumApiVersion;
    if (!version || typeof minApi!=='string' || !/^\d+\.\d+\.\d+$/.test(minApi))
      throw new CompatibilityError('无法核对 SMAPI 最低版本，请检查安装文件。');
    if (!meets(version,minApi))
      throw new CompatibilityError('当前 SMAPI '+version+'，此内容加载器需要 SMAPI '+minApi+' 或更高版本。');
  }
}
