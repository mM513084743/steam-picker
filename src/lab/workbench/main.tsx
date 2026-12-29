import { useEffect, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import {
  CalendarDays,
  Library,
  Dices,
  Compass,
  Users,
  Database,
  HardDriveDownload,
  Palette,
  Cable,
  ShieldCheck,
  ChevronDown,
} from 'lucide-react';
import { themes, type Pack } from '../skin';
import { Calendar } from './calendar';
import { Discover, Draw } from './draw';
import { Vault } from './vault';
import { Team } from './team';
import { Organize, useInventory } from './organize';
import { Market } from './market';
import { Tools, Skins } from './tools';
import { data } from './parts';
import { useSupport } from './cloud';

const pages = [
  ['calendar', '抽卡回顾', CalendarDays, '翻翻 2026 年的抽卡日历，看看那天选了什么。'],
  ['draw', '保底试抽', Dices, '试试不同的保底间隔，稀有度只影响卡面。'],
  ['discover', '偏好推荐', Compass, '同一批游戏，用三种方式挑下一款。'],
  ['team', '联机小队', Users, '和好友对一对清单，找出一起玩的游戏。'],
  ['organize', '库存整理', Library, '标记进度，试算安装空间，看看买了哪些游戏还没玩。'],
  ['market', '估值与平台', Database, '查看分区估值、云存档和 Linux 支持情况。'],
  ['vault', '存档守护', HardDriveDownload, '挑选模拟存档，检查导出范围和恢复记录。'],
  ['tools', '只读助手', Cable, '先选权限，再看助手能读到什么。'],
  ['skins', '主题试色', Palette, '切换主题，检查配色与资源是否配套。'],
] as const;
type Page = (typeof pages)[number][0];
const activePage = () => pages.find((row) => row[0] === location.hash.slice(1))?.[0] ?? 'calendar';
function App() {
  const [page, setPage] = useState<Page>(activePage);
  const [visited, setVisited] = useState<Set<Page>>(() => new Set([activePage()]));
  const support = useSupport();
  const model = useInventory();
  const [pack, setPack] = useState<Pack>(data.themes[0]);
  useEffect(() => {
    const onhashchange = () => {
      const next = activePage();
      setPage(next);
      setVisited((v) => new Set([...v, next]));
      window.scrollTo(0, 0);
      document.querySelector('main')?.focus({ preventScroll: true });
    };
    window.addEventListener('hashchange', onhashchange);
    return () => window.removeEventListener('hashchange', onhashchange);
  }, []);
  const [, title, , desc] = pages.find((p) => p[0] === page)!;
  const skin = themes.find((t) => t.key === pack.skin)!;
  const css = Object.fromEntries(
    Object.entries(pack.tokens).map(([key, value]) => [
      '--' + key,
      typeof value === 'number' ? value + 'px' : value,
    ]),
  );
  const sections: Record<Page, React.ReactNode> = {
    calendar: <Calendar />,
    draw: <Draw pack={pack} />,
    discover: <Discover support={support} model={model} />,
    team: <Team inventory={model.inventory} />,
    organize: <Organize model={model} />,
    market: <Market support={support} />,
    vault: <Vault support={support} />,
    tools: <Tools />,
    skins: <Skins key={pack.skin} pack={pack} apply={setPack} />,
  };
  return (
    <div
      className="app"
      data-theme={pack.skin}
      data-light={skin.light}
      style={{ ...css, colorScheme: skin.light ? 'light' : 'dark' } as CSSProperties}
    >
      <aside>
        <div className="brand">
          <img src={data.art.logo} alt="" width="36" height="36" />
          <b>PickDeck</b>
        </div>
        <div className="rail-label">离线实验室</div>
        <nav aria-label="实验导航">
          {pages.map(([id, name, Icon]) => (
            <a key={id} href={'#' + id} aria-current={page === id ? 'page' : undefined}>
              <Icon size={19} />
              {name}
            </a>
          ))}
        </nav>
        <div className="foot">
          <ShieldCheck size={19} />
          <strong>仅限本机</strong>
          <small>
            不连接 Steam
            <br />
            刷新后清空本次操作
          </small>
        </div>
        <label className="mobile-menu">
          <select value={page} aria-label="切换实验" onChange={(e) => (location.hash = e.target.value)}>
            {pages.map(([id, name]) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </label>
      </aside>
      <main tabIndex={-1}>
        <header>
          <div>
            <h1>{title}</h1>
            <p>{desc}</p>
          </div>
          <div className="utilities">
            <span className="status">
              <i />
              离线 · 模拟数据
            </span>
            <label className="theme">
              <Palette size={16} />
              <select
                aria-label="切换主题"
                value={pack.skin}
                onChange={(e) => setPack(data.themes.find((p) => p.skin === e.target.value)!)}
              >
                {themes.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.name}
                  </option>
                ))}
              </select>
              <ChevronDown size={15} />
            </label>
          </div>
        </header>
        {pages.map(
          ([id]) =>
            visited.has(id) && (
              <div key={id} hidden={id !== page} className="screen" data-screen={id}>
                {sections[id]}
              </div>
            ),
        )}
      </main>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
