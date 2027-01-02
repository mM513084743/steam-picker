import fs from 'node:fs';
import path from 'node:path';

export const stardewId=413150;
export const stardewPack={
  folder:'PickDeck.Parsnip',manifest:'manifest.json',file:'content.json',
  info:JSON.stringify({Name:'PickDeck Helper',Author:'PickDeck',Version:'1.0.0',
    Description:'Adjusts the base sell price of parsnips.',UniqueID:'PickDeck.Parsnip',
    ContentPackFor:{UniqueID:'Pathoschild.ContentPatcher',MinimumVersion:'2.0.0'}},null,2)+'\n',
};

// Preserve the original package identity and byte layout for existing undo hashes.
export const crops={
  parsnipPrice:['24','防风草',35], potatoPrice:['192','土豆',80],
  cauliflowerPrice:['190','花椰菜',175], melonPrice:['254','甜瓜',250],
  blueberryPrice:['258','蓝莓',50], pumpkinPrice:['276','南瓜',320],
  cranberryPrice:['282','蔓越莓',75], strawberryPrice:['400','草莓',120],
} as const;
type Crop=keyof typeof crops;
const keys=Object.keys(crops) as Crop[];
export const cropDefaults=Object.fromEntries(keys.map(k=>[k,crops[k][2]])) as Record<Crop,number>;
export const cropSpecs=Object.fromEntries(keys.map(k=>[k,[crops[k][1]+'基础售价（金币）',1,500]])) as Record<Crop,[string,number,number]>;

export function cropPack(values:Partial<Record<Crop,number>>) {
  const fields:Record<string,{Price:number}>={};
  for (const k of keys) {
    const price=values[k];
    if (price===undefined || !Number.isInteger(price) || price<1 || price>500) throw Error('售价超出范围');
    if (price!==cropDefaults[k]) fields[crops[k][0]]={Price:price};
  }
  if (!Object.keys(fields).length) fields['24']={Price:35};
  return JSON.stringify({Format:'2.0.0',Changes:[
    {Action:'EditData',Target:'Data/Objects',Fields:fields},
  ]},null,2)+'\n';
}

export function cropValues(text:string) {
  const fields=JSON.parse(text).Changes[0].Fields;
  const values={...cropDefaults};
  for (const k of keys) values[k]=fields[crops[k][0]]?.Price??values[k];
  if (cropPack(values)!==text) throw Error('内容包已变化');
  return values;
}

// This optional adapter edits one existing numeric token, never a whole config.
export function stackSetting(text:string,value?:number) {
  const data=JSON.parse(text.replace(/^\uFEFF/,''));
  const limit=data?.MaxStackSize;
  const pattern=/("MaxStackSize"\s*:\s*)(\d+)(?=\s*[,}])/g;
  if (!Number.isInteger(limit) || limit<999 || limit>9999 ||
      /[\\]/.test(text) || Object.values(data).some(v=>typeof v==='object') ||
      [...text.matchAll(/"MaxStackSize"\s*:/gi)].length!==1 || [...text.matchAll(pattern)].length!==1) throw Error('不支持的堆叠设置');
  const output=value===undefined?text:text.replace(pattern,(_,prefix)=>prefix+value);
  return {values:{maxStackSize:limit},output};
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
