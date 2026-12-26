import { BookOpen, Dices, FileCode2, HardDrive, Layers, ShieldCheck } from 'lucide-react';
import type { BootstrapData } from '../../shared/types';
import { FallbackScriptsCard } from '../components/FallbackScriptsCard';
import { SnapshotImporter } from '../components/SnapshotImporter';
import { BrowserLibrary } from '../components/BrowserLibrary';
import { SteamPanel } from '../components/SteamPanel';

export function Onboarding({
  boot,
  onChanged,
  onOpenScripts,
}: {
  boot: BootstrapData;
  onChanged: () => Promise<void> | void;
  onOpenScripts: () => void;
}) {
  return (
    <div className="page-scroll onboarding" data-testid="onboarding">
      <div className="onboarding-hero">
        <div className="eyebrow">
          <ShieldCheck size={14} /> 本地优先 · Windows · 不需要注册任何云端账号
        </div>
        <h1>欢迎使用 Steam 游戏抽选器</h1>
        <p className="hero-sub">
          把你在 Steam 上<strong>自己拥有</strong>以及<strong>家庭组共享</strong>的游戏整理成一份本地的可视化游戏库：
          看清“哪些真正能玩”，再按 Steam 商店用户标签用加权随机抽一款，治好选择困难。
        </p>
        <p className="small muted" style={{ marginTop: 8 }}>
          <strong>免费开源 · 严禁商用与倒卖：</strong>本软件完全免费，如果你是付费购买的请立即申请退款并举报。官方仓库：
          <a href="https://github.com/mM513084743/steam-picker" target="_blank" rel="noreferrer">
            github.com/mM513084743/steam-picker
          </a>
        </p>
        <div className="feature-row">
          <div className="feature-card">
            <Layers size={19} />
            <div>
              <strong>上千款游戏也一目了然</strong>
              <span>自有 / 家庭共享 / 共享排除 / 已安装 / 非游戏，全部有明确标记；虚拟滚动流畅浏览。</span>
            </div>
          </div>
          <div className="feature-card">
            <Dices size={19} />
            <div>
              <strong>标签筛选 + 温和权重</strong>
              <span>AND / OR / NOT 标签组合，未玩过加成、7 天冷却，支持“重抽不重复上一款”。</span>
            </div>
          </div>
          <div className="feature-card">
            <HardDrive size={19} />
            <div>
              <strong>数据只在本机</strong>
              <span>SQLite 保存在本机用户目录；不读取密码，不导出令牌或 Cookie。</span>
            </div>
          </div>
        </div>
      </div>

      <details className="card" style={{ marginBottom: 16 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>用自己的浏览器导入个人库存 · 免内嵌登录、免密钥、免脚本</summary>
        <div style={{marginTop: 14}}><BrowserLibrary boot={boot} onChanged={onChanged} /></div>
      </details>

      <div className="onboarding-grid">
        <section className="card">
          <div className="card-title-row">
            <div className="step-badge">1</div>
            <div>
              <h2>导入家庭库快照（推荐）</h2>
              <div className="muted small">
                已有探针报告或脚本导出的 <code>steam_family_probe_report.json</code>？直接选择文件即可，全程离线。
              </div>
            </div>
          </div>
          <SnapshotImporter onImported={onChanged} />
        </section>

        <section className="card">
          <div className="card-title-row">
            <div className="step-badge">2</div>
            <div>
              <h2>或通过 Steam 登录同步（实验性）</h2>
              <div className="muted small">
                在独立窗口手动登录 Steam 商店，读取家庭组与共享游戏列表；需手动完成 Steam Guard / 验证码。
              </div>
            </div>
          </div>
          <SteamPanel boot={boot} onChanged={onChanged} />
        </section>
      </div>

      <section className="card onboarding-scripts">
        <div className="row gap-14 align-center">
          <BookOpen size={22} className="text-blue" />
          <div className="grow">
            <h2 style={{ marginBottom: 2 }}>没有快照，内嵌登录也用不了？</h2>
            <div className="muted small">
              在普通浏览器登录 Steam 商店后，可以用书签脚本、油猴脚本或控制台脚本一键导出快照；不需要打开开发者工具也能用书签/油猴完成。
            </div>
          </div>
          <button type="button" className="btn btn-secondary" onClick={onOpenScripts}>
            <FileCode2 size={15} /> 查看兜底导出脚本
          </button>
        </div>
        <details className="explain-details">
          <summary>也可以在这里直接展开查看书签 / 油猴 / 控制台脚本</summary>
          <FallbackScriptsCard />
        </details>
      </section>

      <section className="card explain-card">
        <h2>先了解三条口径（避免被“总数”误导）</h2>
        <div className="explain-grid">
          <div>
            <strong>1. 可玩 = 自己拥有，或家庭共享未被排除</strong>
            <p className="muted small">
              <code>exclude_reason</code> 不为 0 时，<strong>家庭独有</strong>的游戏不可共享游玩，会被排除出抽选；
              但<strong>自己拥有</strong>的游戏仍然可以玩（例如免费游戏、自己买的受限游戏），只是“不参与家庭共享”。界面会分别标出。
            </p>
          </div>
          <div>
            <strong>2. 家庭共享游戏的时长默认视为“未知”</strong>
            <p className="muted small">
              <code>rt_playtime_raw</code> 对自有游戏才是确定的“我的时长”。家庭独有游戏默认不参与“未玩过 / 少于 2 小时”筛选和未玩过加成；
              可在设置里启用“家庭共享时长可信”或通过可选 Web API 同步交叉验证。
            </p>
          </div>
          <div>
            <strong>3. 账号档案严格隔离</strong>
            <p className="muted small">
              每个 SteamID 对应独立档案（游戏、别名、黑名单/已完成、抽选历史互不混合）。切换到另一个账号时，只会更新/新建它自己的档案，不会合并数据。
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
