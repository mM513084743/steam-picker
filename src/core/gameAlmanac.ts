import { Solar } from 'lunar-typescript';
import { parseCalendarDay } from './reportPeriod';

// Each entry pairs a traditional activity with a game action and a builtin
// scene. All labels are presentation suggestions; no filter or odds change.
type Action = readonly [label: string, scene: string];
const suitable: Record<string, Action> = {
  开市: ['开启新档', 'any'],
  嫁娶: ['结伴联机', 'coop'],
  会亲友: ['好友开黑', 'coop'],
  出行: ['探索世界', 'explore'],
  纳财: ['搜罗宝物', 'explore'],
  修造: ['建造经营', 'build'],
  安床: ['躺平治愈', 'relax'],
  入学: ['动脑解谜', 'brain'],
  读书: ['动脑解谜', 'brain'],
  纳畜: ['田园养成', 'relax'],
  栽种: ['田园耕作', 'relax'],
  交易: ['经营商铺', 'build'],
  解除: ['清理库存', 'stock'],
  移徙: ['迁居建家', 'build'],
  订盟: ['组队出征', 'coop'],
  裁衣: ['装扮角色', 'relax'],
  沐浴: ['轻松解压', 'relax'],
  破屋: ['拆家重建', 'build'],
};
const avoid: Record<string, Action> = {
  动土: ['魂系受苦', 'hard'],
  词讼: ['竞技对喷', 'fast'],
  出行: ['远途跑图', 'explore'],
  开市: ['冲动开坑', 'any'],
  入宅: ['开荒建家', 'build'],
  嫁娶: ['强拉队友', 'coop'],
  伐木: ['无尽采集', 'explore'],
  修造: ['重排产线', 'build'],
  安床: ['通宵连战', 'round'],
  置产: ['冲动剁手', 'stock'],
  栽种: ['重复刷取', 'round'],
  作灶: ['厨房混战', 'coop'],
};
const rhythm: Record<string, Action> = {
  建: ['开启新档', 'any'],
  除: ['清理库存', 'stock'],
  满: ['搜罗宝物', 'explore'],
  平: ['轻松解压', 'relax'],
  定: ['沉浸剧情', 'story'],
  执: ['动脑解谜', 'brain'],
  破: ['暂别旧坑', 'rediscover'],
  危: ['挑战自我', 'hard'],
  成: ['一举通关', 'story'],
  收: ['支线收尾', 'stock'],
  开: ['组队出征', 'coop'],
  闭: ['今日封盘', 'relax'],
};

function match(source: string[], mapping: Record<string, Action>, exclude: Set<string>) {
  for (const word of source) {
    const entry = mapping[word];
    if (entry && !exclude.has(entry[1])) return { source: word, label: entry[0], scene: entry[1] };
  }
}

// Interpret a supplied civil day, never an instant converted by the host zone.
export function gameAlmanac(day: string) {
  const date = parseCalendarDay(day);
  const year = date.getUTCFullYear();
  if (year < 1901 || year > 2100) throw Error('黄历支持 1901 至 2100 年');
  const lunar = Solar.fromYmd(year, date.getUTCMonth() + 1, date.getUTCDate()).getLunar();
  const officer = lunar.getZhiXing();
  const [label, scene] = rhythm[officer];
  const yi = lunar.getDayYi();
  const ji = lunar.getDayJi();
  const primary = { source: officer, label, scene };
  const recommended = [primary];
  const used = new Set([scene]);
  if (officer !== '闭' && !yi.some((v) => ['诸事不宜', '馀事勿取', '余事勿取'].includes(v))) {
    const extra = match(yi, suitable, used);
    if (extra) {
      recommended.push(extra);
      used.add(extra.scene);
    }
  }
  const taboo = match(ji, avoid, used) ?? { source: null, label: '通宵连战', scene: 'round' };
  return {
    day,
    lunarYear: lunar.getYearInGanZhi(),
    lunarMonth: lunar.getMonthInChinese(),
    lunarDay: lunar.getDayInChinese(),
    leapMonth: lunar.getMonth() < 0,
    solarTerm: lunar.getJieQi() || null,
    dayGanZhi: lunar.getDayInGanZhi(),
    officer,
    recommended,
    taboo,
    clashScene: taboo.scene,
  };
}
