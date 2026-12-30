import { useState } from 'react';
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
  onMinimal,
}: {
  boot: BootstrapData;
  onChanged: () => Promise<void> | void;
  onOpenScripts: () => void;
  onMinimal: () => void;
}) {
  const [browserOpen, setBrowserOpen] = useState(false);
  return (
    <div className="page-scroll onboarding" data-testid="onboarding">
      <div className="onboarding-hero">
        <button type="button" className="btn btn-secondary mode-onboarding" data-testid="enter-minimal" onClick={onMinimal}>极简模式</button>
        <div className="eyebrow">
          <ShieldCheck size={14} /> 本地优先 · Windows · 不需要注册任何云端账号
        </div>
        <h1>欢迎使用 Steam 游戏抽选器</h1>
        <p className="hero-sub">
          把你在 Steam 上<strong>自己拥有</strong>以及<strong>家庭共享</strong>的游戏整理成一份本地的可视化游戏库：
          看清“哪些真正能玩”，再按 Steam 商店用户标签用加权随机抽卡，治好选择困难症。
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
              <span>自己拥有 / 家庭共享 / 暂不支持共享 / 已安装 / 非游戏，全都标得清清楚楚，上千款游戏也能流畅翻看。</span>
            </div>
          </div>
          <div className="feature-card">
            <Dices size={19} />
            <div>
              <strong>标签筛选 + 温和权重</strong>
              <span>标签可设同时符合、任意符合或排除，没玩过的会优先，7 天内选过的会降权。</span>
            </div>
          </div>
          <div className="feature-card">
            <HardDrive size={19} />
            <div>
              <strong>数据只在本机</strong>
              <span>所有数据只存在你的电脑里；不读取密码，不导出登录凭证或 Cookie。</span>
            </div>
          </div>
        </div>
      </div>

      <details className="card" style={{ marginBottom: 16 }} onToggle={e => setBrowserOpen(e.currentTarget.open)}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>用自己的浏览器导入个人游戏库 · 免内嵌登录、免密钥、免脚本</summary>
        <div style={{marginTop: 14}}><BrowserLibrary boot={boot} onChanged={onChanged} open={browserOpen} /></div>
      </details>

      <div className="onboarding-grid">
        <section className="card">
          <div className="card-title-row">
            <div className="step-badge">1</div>
            <div>
              <h2>导入游戏库文件（推荐）</h2>
              <div className="muted small">
                已有导出的游戏清单 <code>steam_family_probe_report.json</code>？直接选文件即可，全程离线。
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
                在独立窗口手动登录 Steam 商店，读取 Steam 家庭与共享游戏列表；需手动完成 Steam Guard / 验证码。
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
            <h2 style={{ marginBottom: 2 }}>没有游戏库文件，也不想在这里登录？</h2>
            <div className="muted small">
              在自己常用的浏览器登录 Steam 商店后，可以用书签、油猴或控制台脚本一键导出游戏清单。
            </div>
          </div>
          <button type="button" className="btn btn-secondary" onClick={onOpenScripts}>
            <FileCode2 size={15} /> 浏览器备用导出工具
          </button>
        </div>
        <details className="explain-details">
          <summary>也可以在这里直接展开查看书签 / 油猴 / 控制台脚本</summary>
          <FallbackScriptsCard />
        </details>
      </section>

      <section className="card explain-card">
        <h2>使用前的小提示</h2>
        <div className="explain-grid">
          <div>
            <strong>1. 哪些游戏能玩？</strong>
            <p className="muted small">
              部分游戏不支持家庭共享，如果只有家庭成员拥有，就会标为不可玩、不参与抽卡；
              但<strong>你自己买的</strong>仍然可以正常玩，只是“不参与家庭共享”。界面会分别标出。
            </p>
          </div>
          <div>
            <strong>2. 家庭共享游戏的时长默认算作“未知”</strong>
            <p className="muted small">
              家庭共享游戏的游玩时长不一定属于你本人，所以默认不参与“没玩过 / 少于 2 小时”筛选；
              如果确认是你自己的时长，可在「同步与设置」中开启「把家庭共享时长算作我的」。
            </p>
          </div>
          <div>
            <strong>3. 多账号彼此独立</strong>
            <p className="muted small">
              每个 Steam 账号都有独立档案，游戏、改名、永久排除、已通关和抽卡记录互不干扰。切换账号只会更新或新建它自己的档案，不会合并数据。
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
