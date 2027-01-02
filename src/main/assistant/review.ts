import { groupFilter } from '../../core/groups';
import { drawSummary, libraryPreferences } from '../../core/libraryOverview';
import { rankPool } from '../../core/batch';
import type { ProposalReview } from '../../shared/assistant';
import type { AppDatabase } from '../db';
import { readProfileGroups } from '../groups';
import { pickerCommand } from '../pickerStore';
import type { Draft } from './proposals';

// Only local UI requests reach here. Recompute on confirmation so a changed
// library, scan, duplicate name, pause or cooldown cannot expand a preview.
export function reviewProposal(db:AppDatabase,profile:number,draft:Draft):
  Pick<ProposalReview,'ids'|'summary'|'excluded'|'blocked'> {
  if ('group' in draft) {
    const {group,summary} = draft;
    const {groups,reserved} = readProfileGroups(db,profile);
    const name = group.name.toLowerCase();
    const conflict = reserved.has(name) || groups.some(g=>g.name.toLowerCase()===name);
    const needsScan = group.libraryRules?.some(k=>k==='installed'||k==='uninstalled');
    const unavailable = needsScan && !db.getInstallSummary(null)?.ok;
    const ids = unavailable ? [] : db.getLibrary(profile).games.filter(groupFilter(group)).map(g=>g.appid);
    return {ids,summary:'「'+group.name+'」 · '+summary,excluded:[],
      blocked:conflict ? '名称已被占用，不会覆盖原分组。请让 AI 换个组名。' :
        unavailable ? '请先扫描安装情况。' : !ids.length ? '没有符合条件的游戏。' : undefined};
  }
  const state = pickerCommand(db,profile,{op:'preview'});
  if (!state) throw Error('无法读取抽卡偏好');
  const games = db.getGamesById(profile,draft.appids);
  const now = Math.floor(Date.now()/1000);
  const prefs = libraryPreferences(state.prefs);
  const ids = rankPool(games,prefs,state.personal,state.recent,now).items.map(item=>item.id);
  const excluded:string[] = [];
  for (const appid of draft.appids) {
    if (ids.includes(appid)) continue;
    const game = games.find(g=>g.appid===appid);
    const reason = game ? drawSummary([game],state,now).reason.replace(/^已排除：/,'').replace(/ 1$/,'') : '已不在库中';
    excluded.push((game?.name ?? '游戏')+' · '+appid+' · '+(reason || '不符合抽卡条件'));
  }
  return {ids,excluded,summary:'沿用你的权重和冷却设置，本次最多抽 '+Math.min(ids.length,prefs.size)+' 款。',
    blocked:!ids.length ? '没有可抽的游戏。' : undefined};
}
