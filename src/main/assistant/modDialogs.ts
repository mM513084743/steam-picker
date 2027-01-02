import { CompatibilityError, stardewId } from './stardew';
import { dialog, type BrowserWindow } from 'electron';
import type { ToolSession } from '../toolSession';
import { steamState } from '../saves/running';
import { ModWorkspace, factorioId } from './factorio';

export async function selectMod(win:BrowserWindow,valid:()=>boolean,automatic:boolean,tools:ToolSession,restore=false,appid:number=factorioId) {
  const farm=appid===stardewId;
  const answer=automatic?{response:1}:farm?await dialog.showMessageBox(win,{
    type:'question',title:'星露谷物语 1.6',message:restore?'选择要还原的设置':'选择本次授权范围',
    detail:restore?'请选择上次使用的 Mods 文件夹或 Stack More Things 的 config.json。还原只在本机进行，无需连接 AI。':'作物售价：选择 Mods 文件夹。堆叠上限：选择已安装的 Stack More Things 1.x 的 config.json。仅向 AI 提供所选范围的数值，写入前由你确认。',
    buttons:['取消','作物售价','堆叠上限'],defaultId:0,cancelId:0,noLink:true,
  }):await dialog.showMessageBox(win,{
    type:'question',title:'AI 单机模组助手',message:restore?'选择要还原的原始位置':'《异星工厂》2.0 · 选择本次授权范围',
    detail:restore?'选择此前使用的 mods 文件夹或 config.ini。此次还原不需要连接 AI。':'生成模组：选择 mods 文件夹，只处理 PickDeck Helper 的移速、背包格数。\n自动保存：选择 config 文件夹内的 config.ini，只读取已启用的自动保存间隔和槽数。\n\n仅将上述数值提供给客户端。每次写入均需确认。已有游戏设置可能影响多个存档。',
    buttons:['取消','选择 mods 文件夹','选择 config.ini'],defaultId:0,cancelId:0,noLink:true,
  });
  if (!valid() || ![1,2].includes(answer.response)) return;
  const mod=answer.response===1;
  const stack=farm && !mod;
  const picked=await dialog.showOpenDialog(win,{title:stack?'选择 Stack More Things 的 config.json':farm?'选择星露谷物语安装目录下的 Mods（检查游戏版本、SMAPI 和 Content Patcher）':mod?'选择异星工厂的 mods 文件夹':'选择异星工厂的 config.ini',
    properties:[mod?'openDirectory':'openFile'],...(mod?{}:{filters:[stack?{name:'config.json',extensions:['json']}:{name:'config.ini',extensions:['ini']}]})});
  if (!valid() || picked.canceled || picked.filePaths.length!==1) return;
  if (automatic) {
    const consent=await dialog.showMessageBox(win,{
      type:'warning',title:'自动制作并安装（实验性）',message:'允许在此目录免确认安装和更新 PickDeck Helper？',
      detail:picked.filePaths[0]+(farm?'\n\n星露谷物语 1.6 · 仅调整 8 种作物基础售价，影响所有存档。请先退出游戏并备份。连接期间不限时，可免确认安装和更新，不能删除或还原。撤销不会卸载。':'\n\n请核对这是《异星工厂》2.0 的 mods 目录，先退出游戏并备份存档。仅允许修改移速和背包。连接期间不限时，可新建或更新，不能删除、卸载或还原。每次更新会保留旧参数，可能影响成就或物品。撤销不会卸载模组。'),
      buttons:['取消','允许自动安装'],cancelId:0,defaultId:0,noLink:true,
    });
    if (!valid() || consent.response!==1) return;
  }
  try {return new ModWorkspace(stack?'stack':mod?'mod':'ini',picked.filePaths[0],
    automatic?()=>!tools.gameBusy && steamState(appid)==='stopped':undefined,appid,restore);}
  catch (error) {
    if (error instanceof CompatibilityError) throw error;
    if (stack) throw Error('请选 Mods 下 Stack More Things 1.x 的 config.json，需包含 999–9999 的 MaxStackSize 和匹配的模组清单。');
    throw Error(farm?'请选星露谷物语 1.6 的 Mods，检查 SMAPI、ContentPatcher 2.x 文件夹和已有助手文件。':mod?'请选择本机 mods 文件夹。请排除其他版本的 PickDeck Helper，现有模组必须为本助手生成且未经改动。':
    '请选择 config 文件夹下的 config.ini，需包含已启用的自动保存设置。');}
}

export async function confirmMod(win:BrowserWindow,label:string,workspace:ModWorkspace,
  ticket:string,valid:()=>boolean) {
  const restore=ticket==='restore';
  const safe = ()=>valid() && (restore || workspace.pending?.ticket===ticket);
  if (!safe()) throw Error('提案已失效，请刷新状态');
  if (steamState(workspace.appid)==='running') throw Error('请先退出游戏，再重试');
  let preview:string;
  try {preview=workspace.preview(ticket);}
  catch {throw Error('配置已变化或备份不匹配，未写入。请检查后重新选择。');}
  const choice=await dialog.showMessageBox(win,{
    type:'warning',title:workspace.mode==='stack'?'星露谷物语 · 堆叠上限':workspace.appid===stardewId?'星露谷物语 1.6 · 8 种作物基础售价':'AI 单机模组助手 · 异星工厂 2.0',
    message:restore?'还原上次修改？':'应用「'+label+'」的单机设置提案？',
    detail:preview+(workspace.mode==='stack'?'\n\n请退出游戏并备份。降低上限前先拆分超量物品，以免丢失。':workspace.appid===stardewId?'\n\n请退出游戏并备份。售价影响所有存档，其他内容包可能覆盖此设置。':'\n\n请确认游戏已退出，先另存游戏进度。模组会影响成就，缩小背包前先腾空物品。')+
      (restore?'只还原上次设置，不会更改游戏存档。':'可在本机还原上一次修改。不会修改存档。'),
    buttons:['取消',restore?'已退出游戏，还原':'已退出游戏，应用'],defaultId:0,cancelId:0,noLink:true,
  });
  if (choice.response!==1) return false;
  if (!safe() || steamState(workspace.appid)==='running' || !safe()) throw Error('授权、提案或游戏状态已变化，请重新检查');
  try {workspace.commit(ticket,preview);}
  catch {throw Error('无法完成操作。请核对文件是否变化、备份和写入权限，再重新选择。');}
  return true;
}
