import { localDay } from '../../core/cardRarity';

export interface SceneCopy {
  readonly id: string;
  readonly batchId?: string;
  readonly name: string;
  readonly subtitle: string;
  readonly quotes: readonly string[];
}

// SCENES.md 第 2、3 节。未指定 batchId 的条目预留给后续功能。
export const sceneCopies: readonly SceneCopy[] = [
  {
    id: 'free_draw',
    batchId: 'any',
    name: '万游归藏',
    subtitle: '常驻自由抽卡',
    quotes: [
      '我花钱买的游戏还要花时间玩？！',
      '大海啊你全都是水，库存啊你都是游戏',
      '这个小抽单抽，这个是大抽十连抽，那我要你们的中抽',
      '单抽奇迹，我已经握住了希望',
      '别问概率，我写你就信',
      '欢迎光临，旅人。今天想从万千世界中推开哪一扇门？',
      '时空信标已随机锁定坐标，随时准备开启跃迁',
    ],
  },
  {
    id: 'backlog_clear',
    batchId: 'stock',
    name: '旧债清偿',
    subtitle: '清理游戏库',
    quotes: [
      '你不玩有的是帕鲁玩',
      'G 胖是这样的，玩家只要买游戏就好了，而 G 胖要考虑的事情就很多了',
      'Steam！启动！',
      'G 胖不会数三，但是没玩过的游戏不止三个了',
      '这么多没玩的游戏，我已急哭',
      '检测到多份长期搁置的悬赏委托，是否立即接取？',
      '你还有尚未履行的契约，别让它们在尘埃中沉睡太久',
    ],
  },
  {
    id: 'chill_relax',
    batchId: 'relax',
    name: '偷得浮生',
    subtitle: '轻松解压',
    quotes: [
      '不是鱼露，是鲈鱼哦',
      '想玩猛男捡树枝了',
      '今日天气晴朗，微风轻拂，非常适合去河边钓鱼',
      '已获得状态：惬意（精力恢复速度大幅提升）',
      '不必着急，旅人。把武器收起来，先喝杯热茶吧',
      '微风正好，今天的镇子一如既往地宁静祥和',
      '你已在营地篝火旁坐下，所有疲劳与负面状态已清除',
    ],
  },
  {
    id: 'immersive_story',
    batchId: 'story',
    name: '纸上山河',
    subtitle: '沉浸剧情',
    quotes: [
      '比起我自己的生命，你的生命……',
      '协议三，保护铁驭',
      '即使引导早已破碎，也请你当上艾尔登之王',
      '承君此诺，必守一生',
      '英雄当以微笑示人',
      '愿风指引你的道路，远方的旅人',
      '请记住，你的每一次抉择都将改写这片大陆的命运',
    ],
  },
  {
    id: 'action_thrill',
    batchId: 'fast',
    name: '疾风骤雨',
    subtitle: '来点刺激',
    quotes: [
      '“Blood for the Blood God”',
      'A 大一个 DOOM，香蕉道一个泰图斯',
      '龙胤不应该落入任何人手中',
      'Remember No Russian',
      'Rip and tear, until it is done',
      '警报！检测到高能敌对目标接近，所有战斗单元立即就位！',
      '武器保险已解除，尽情享受这场狩猎吧，猎人',
    ],
  },
  {
    id: 'strategy_puzzle',
    batchId: 'brain',
    name: '推枰问道',
    subtitle: '动动脑筋',
    quotes: [
      'I have a god damn plan!',
      'The cake is a lie',
      '过去从未真正逝去，它甚至从未过去',
      '逻辑思维 [中等：成功] —— 这些线索之间一定存在隐藏的关联',
      '异议！证言与证物之间存在决定性的矛盾！',
      '感知 [极难：成功] —— 看似毫无关联的证物，其实指向同一个答案',
      '真相往往藏在最不起眼的细节里，不妨再仔细推敲一番',
    ],
  },
  {
    id: 'daily_fortune',
    name: '日课宜忌',
    subtitle: '每日黄历',
    quotes: [
      '今日运势：大吉。精灵们今天心情非常愉快，祝你好运！',
      '每日委托已刷新：清理积灰的收藏库，奖励未知惊喜',
      '占卜结果：今日宜推进主线，忌在酒馆打牌忘记时间',
      '已触发“佛系”祝福：今日免除一切日常与打卡任务',
      '神明低语：今日宜开启新世界，忌不存档直接退出',
      '星象已更新：今日诸星顺行，宜远行探索，忌轻敌冒进',
      '占卜结果：今日宜清扫旧日遗迹，切忌在旅店虚度光阴',
    ],
  },
  {
    id: 'custom_collection',
    name: '私藏别录',
    subtitle: '自定义分组',
    quotes: [
      '已切换至自定义配置：指挥官的私人军械库',
      '当前规则已由房主覆写，默认限制已解除',
      '你打开了上锁的收藏箱，里面全是你的心头好',
      '欢迎来到你的专属领地，这里的一切由你定夺',
      '预设清单加载完毕，随时可以发起行动',
      '私人密室已开启，这里只陈列着你亲自挑选的珍藏',
      '自定义行动方案已载入，等待指挥官的最终确认',
    ],
  },
  {
    id: 'free_exploration',
    batchId: 'explore',
    name: '寻幽探胜',
    subtitle: '自由探索',
    quotes: [
      '此门无法从这一侧打开',
      '已发现新地点。探索进度 +1%',
      '前方有幻影墙壁，请尝试攻击',
      '你听到了微弱的风铃声，似乎来自瀑布后方',
      '地图迷雾已驱散，但仍有未标记的信号源',
      '你发现了一处未被地图记录的隐秘营地',
      '远处传来微弱的钟声，似乎有什么在废墟深处呼唤着你',
    ],
  },
  {
    id: 'build_manage',
    batchId: 'build',
    name: '百工营造',
    subtitle: '建造经营',
    quotes: [
      '警告：电力网络过载，部分生产设施已停机',
      '殖民者因“没有桌子吃饭”导致心情 -3',
      '蓝图已部署，等待建筑机器人完成施工',
      '新科技已解锁：自动化物流系统',
      '寒潮将至，是否开启 24 小时应急班次？',
      '警告：当前矿脉储量不足，请尽快勘探新的资源点',
      '新设施已竣工，领地繁荣度获得显著提升',
    ],
  },
  {
    id: 'one_more_run',
    batchId: 'round',
    name: '一局未了',
    subtitle: '再来一局',
    quotes: [
      '命运之轮转动……很遗憾，Nope!',
      '你已阵亡。是否立即开启下一次轮回？',
      '底注已提升，请重新审视你的手牌与构筑',
      '已获得遗物：下一回合的命运将由你改写',
      '无处可逃。冥府的大门再次为你敞开',
      '时间循环已重置，这一次你能打破宿命吗？',
      '商人已刷新货架，挑件顺手的遗物，继续深入地牢吧',
    ],
  },
  {
    id: 'revisit_classic',
    batchId: 'rediscover',
    name: '旧卷重展',
    subtitle: '翻出老游戏',
    quotes: [
      '检测到远古存档，正在重新同步世界线……',
      '嘿，你终于醒了',
      'Kept you waiting, huh?',
      '距离上次踏足这片大陆，已过去漫长岁月',
      '欢迎回来，旅人。篝火还为你留着余温',
      '好久不见，老朋友。你离开之后，这里一直保持着原样',
      '正在读取尘封的记忆碎片……世界已恢复至上次离开时的模样',
    ],
  },
  {
    id: 'coop_friends',
    batchId: 'coop',
    name: '联袂同游',
    subtitle: '朋友联机',
    quotes: [
      '太阳骑士已被召唤至你的世界',
      'Rock and Stone! 矮人从不抛弃任何一个战友！',
      '警告：队友已力竭倒下，剩余猫车次数：1',
      '战略配备已呼叫：380mm 轨道火力正在接近',
      '小队频道已连接，等待全员确认准备就绪',
      '一名灵体响应了你的召唤，已抵达当前世界',
      '别担心，你的后背就交给我来守护吧！',
    ],
  },
  {
    id: 'ready_to_play',
    batchId: 'ready',
    name: '整装待发',
    subtitle: '即开即玩',
    quotes: [
      '所有系统在线，引擎预热完毕，等待启动指令',
      '护甲已穿戴，药水已补满，前方即为雾门',
      '无需等待补给，空投舱门已解除锁定',
      '弹药满格，随时可以切入战场',
      '本地数据校验完成，点击即可直接进入世界',
      '引擎点火完毕，空投舱门已开启，随时可以出发！',
      '行囊已整理妥当，补给充足，现在即可启程',
    ],
  },
  {
    id: 'hardcore_challenge',
    batchId: 'hard',
    name: '百折不回',
    subtitle: '挑战自我',
    quotes: [
      '你不是为了草莓才去攀登山峰',
      '犹豫，就会败北',
      'YOU DIED —— 篝火已重新点燃，是否再次踏入雾门？',
      '警告：前方检测到高危强敌反应，请做好万全准备',
      '再试一次吧，这一次你已经看穿了它的招式',
      '来吧，让我看看你究竟成长了多少！',
      '警告：前方区域极度危险，建议在篝火处休整后再行踏入',
    ],
  },
];

const byId = new Map<string, SceneCopy>();
for (const copy of sceneCopies) {
  byId.set(copy.id, copy);
  if (copy.batchId) byId.set(copy.batchId, copy);
}

export function getSceneCopy(id: string): SceneCopy | null {
  return byId.get(id) ?? null;
}

function dailyQuote(quotes: readonly string[], date: Date | string = new Date()) {
  // 先取本地日历日期，再按日序取模，避免跨月、闰日或夏令时导致相邻两天重复。
  const day = typeof date === 'string' ? date : localDay(date);
  const index = Date.parse(day) / 86_400_000;
  return quotes[((index % quotes.length) + quotes.length) % quotes.length] ?? null;
}

export function createQuoteRotator(random = Math.random) {
  // 队首就是当前寄语。两个 id 共用一个情景对象，切换别名也不会重置进度。
  const bags = new Map<SceneCopy, string[]>();

  function read(key: string, advance: boolean, date?: Date | string): string | null {
    const copy = getSceneCopy(key);
    if (!copy) return null;
    if (copy.id === 'daily_fortune') return dailyQuote(copy.quotes, date);

    const bag = bags.get(copy);
    if (bag && !advance) return bag[0];
    if (bag && bag.length > 1) {
      bag.shift();
      return bag[0];
    }

    const shuffled = [...copy.quotes];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    if (shuffled[0] === bag?.[0]) {
      const j = 1 + Math.floor(random() * (shuffled.length - 1));
      [shuffled[0], shuffled[j]] = [shuffled[j], shuffled[0]];
    }
    bags.set(copy, shuffled);
    return shuffled[0];
  }

  return {
    current: (key: string, date?: Date | string) => read(key, false, date),
    next: (key: string, date?: Date | string) => read(key, true, date),
  };
}

// The caller owns one session for the active profile. Reopening a saved batch
// must not advance the shuffle bag or change what the player read on that draw.
export function createSceneQuoteSession(random = Math.random) {
  const rotator = createQuoteRotator(random);
  const captions = new Map<string, string>();
  let lastScene: SceneCopy | null = null;
  return {
    read(copy: SceneCopy | null, batchKey?: string, date?: string) {
      const changed = lastScene !== copy;
      lastScene = copy;
      if (!copy) return null;
      if (copy.id === 'daily_fortune') return rotator.current(copy.id, date);
      if (batchKey) {
        const existing = captions.get(batchKey);
        if (existing !== undefined) return existing;
        const quote = rotator.next(copy.id);
        if (quote) captions.set(batchKey, quote);
        return quote;
      }
      return changed ? rotator.next(copy.id) : rotator.current(copy.id);
    },
  };
}
