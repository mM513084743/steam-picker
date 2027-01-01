import { useState } from 'react';
import { ChevronDown, ExternalLink, FileCode2, Globe, Maximize2, Minimize2, ShieldCheck } from 'lucide-react';
import type { BootstrapData } from '../../shared/types';
import { FallbackScriptsCard } from '../components/FallbackScriptsCard';
import { HelpTip } from '../components/HelpTip';
import { SnapshotImporter } from '../components/SnapshotImporter';
import { BrowserLibrary } from '../components/BrowserLibrary';
import { SteamPanel } from '../components/SteamPanel';

function revealSection(section: HTMLDetailsElement) {
  if (section.open) section.scrollIntoView({ block: 'nearest' });
}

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
      <div className="welcome-content">
        <header className="onboarding-hero">
          <div>
            <h1>
              欢迎使用 Steam 游戏抽选器
              <HelpTip label="使用前的小提示" title="使用前的小提示">
                <p><strong>本机档案</strong>　每个 Steam 账号单独保存，游戏、改名、排除、通关和抽卡记录互不影响。无需另注册账号。</p>
                <p><strong>哪些游戏能玩？</strong>　仅家人拥有且不支持共享的游戏不参与抽卡。自己买的仍可抽取。</p>
                <p><strong>共享时长</strong>　默认按未知处理，不参与「没玩过 / 少于 2 小时」筛选。确认是自己玩的，可在「同步与设置」开启「把家庭共享时长算作我的」。</p>
                <p><strong>在哪里登录？</strong>　密码和验证码只在 Steam 官方页面输入，抽选器不会读取或保存。可在「同步与设置」清除登录状态。</p>
              </HelpTip>
            </h1>
            <p>任选一种方式添加游戏库，之后就能离线抽卡。</p>
          </div>
          <button type="button" className="btn btn-secondary" data-testid="enter-minimal" onClick={onMinimal}>
            <Minimize2 size={16} /> 极简模式
          </button>
        </header>

        <div className="onboarding-grid">
          <section className="card">
            <div className="card-title-row">
              <div className="step-badge">1</div>
              <h2>通过 Steam 登录同步</h2>
            </div>
            <SteamPanel welcome boot={boot} onChanged={onChanged} />
          </section>

          <section className="card">
            <div className="card-title-row">
              <div className="step-badge">2</div>
              <h2>导入游戏库文件（推荐）</h2>
            </div>
            <SnapshotImporter welcome onImported={onChanged} />
          </section>
        </div>

        <div className="welcome-alternatives card">
          <details onToggle={e => {
            setBrowserOpen(e.currentTarget.open);
            revealSection(e.currentTarget);
          }}>
            <summary>
              <Globe size={18} /> 用自己的浏览器导入个人游戏库
              <ChevronDown size={18} />
            </summary>
            <BrowserLibrary boot={boot} onChanged={onChanged} open={browserOpen} />
          </details>
          <details onToggle={e => revealSection(e.currentTarget)}>
            <summary>
              <FileCode2 size={18} /> 浏览器备用导出工具
              <ChevronDown size={18} />
            </summary>
            <div className="welcome-tools">
              <span>用书签、油猴或控制台脚本导出游戏库，再导入 JSON 文件。</span>
              <button type="button" className="btn btn-secondary" onClick={onOpenScripts}>
                <Maximize2 size={15} /> 在弹窗中打开
              </button>
            </div>
            <FallbackScriptsCard />
          </details>
        </div>

        <footer className="welcome-footer">
          <span><ShieldCheck size={16} /> 免费开源，严禁商用与倒卖。如已付费，请申请退款并举报卖家。</span>
          <a href="https://github.com/mM513084743/steam-picker" target="_blank" rel="noreferrer">
            官方仓库 <ExternalLink size={14} />
          </a>
        </footer>
      </div>
    </div>
  );
}
