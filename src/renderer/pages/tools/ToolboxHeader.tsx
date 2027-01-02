import { useState } from 'react';
import { ExternalLink, Puzzle, Toolbox } from 'lucide-react';
import { Modal } from '../../components/Modal';
import './recommendations.css';

// The toolbox title and active task lead. Keep recommendations secondary
// (btn-secondary, --text-2 and --line), with one source link per project.
// No remote images, scripts, downloads or library data in the links.
const projects = [
  {
    name: 'Family Next',
    summary: '尝试让 Steam 家庭成员同时玩同一份共享游戏。',
    caution: '会修改 Steam 客户端行为，可能违反 Steam 用户协议。',
    site: 'GitHub',
    url: 'https://github.com/Auk1sa/FamilyNext',
  },
  {
    name: 'Game Cheats Manager',
    summary: '用中英文游戏名搜索、整理和更新单机游戏修改器。',
    caution: '仅限单机使用。请单独核实修改器的来源。',
    site: 'GitHub',
    url: 'https://github.com/dyang886/Game-Cheats-Manager',
  },
  {
    name: '羽翼城 302 · Steamcommunity 302',
    summary: '用于改善 Steam 社区和商店页面打不开或加载慢的问题。',
    caution: '部分模式会改动 hosts、DNS 或系统证书。',
    site: '作者博客',
    url: 'https://www.dogfight360.com/blog/18682/',
  },
];

export function ToolboxHeader() {
  const [open, setOpen] = useState(false);
  return <>
    <header className="page-head library-head">
      <h1><Toolbox size={24} className="text-blue" aria-hidden="true" /> 工具箱</h1>
      <button type="button" className="btn btn-secondary btn-sm" aria-haspopup="dialog"
        onClick={() => setOpen(true)}>
        <Puzzle size={15} aria-hidden="true" /> 推荐插件
      </button>
    </header>
    {open && <Modal title="推荐插件" onClose={() => setOpen(false)}>
      <p className="tool-project-note">这些工具由第三方独立维护。链接会在系统浏览器中打开，抽选器不会下载或安装软件。</p>
      <ul className="tool-projects">
        {projects.map(project => <li key={project.url}>
          <div>
            <h4>{project.name}</h4>
            <p>{project.summary}</p>
            <p className="tool-project-caution">{project.caution}</p>
          </div>
          <a className="btn btn-secondary btn-sm" href={project.url} target="_blank" rel="noopener noreferrer"
            aria-label={project.name + ' · ' + project.site} title={project.url}>
            {project.site} <ExternalLink size={14} aria-hidden="true" />
          </a>
        </li>)}
      </ul>
    </Modal>}
  </>;
}
