import { useState } from 'react';
import { Copy, Gamepad2, MessageSquareText, BookOpen, Dices, Folders, Layers } from 'lucide-react';
import { copyText } from '../lib/format';
import { Modal } from './Modal';

// Keep connection steps short. Examples only copy fixed public text. No game
// metadata, profile, user path or MCP configuration is interpolated into chat.
const examples = [
  {
    title:'打开游戏',icon:Gamepad2,
    detail:'选一款已完整安装的游戏，勾选「请求启动游戏」。回到抽选器核对游戏名和 AppID，再点「启动游戏」。',
    prompt:'请用 Steam 打开我在抽选器授权的游戏。如果有多款，先问我选哪款。等我确认，不要重复请求。',
  },
  {
    title:'搜索评价',icon:MessageSquareText,
    detail:'仅授权一款游戏即可。让支持联网搜索的 AI 按游戏原名和 AppID 查找公开评价。',
    prompt:'请查我授权的这款游戏近 30 天的 Steam 评价，分别总结好评和差评。区分发评时长和总游玩时长，附来源链接和日期。查不到就说明。',
  },
  {
    title:'找无剧透攻略',icon:BookOpen,
    detail:'只需要基础资料。可以在问题中补充平时使用的平台、游戏版本或卡住的关卡。',
    prompt:'请用这款游戏的原名和 AppID 搜索新手攻略，给我 3 条不剧透的建议。标明适用版本和来源，不要下载任何东西。',
  },
  {
    title:'帮我选游戏',icon:Dices,
    detail:'先选择本档案全部游戏，勾选「模拟抽选」。试抽不会修改抽卡记录。',
    prompt:'请从我的游戏库模拟抽 3 款游戏，按商店标签说明各自怎么玩。只推荐，不要启动。',
  },
  {
    title:'动态分组',icon:Folders,
    detail:'全库授权时在「高级操作」勾选「提议动态分组」。例句还需「安装与磁盘」并已扫描安装情况。保持连接，回助手刷新状态，在十分钟内查看提案，确认后保存。',
    prompt:'请按我的商店标签，提议一个已安装的合作游戏动态分组，叫「随时能开黑」。等我自己确认。',
  },
  {
    title:'临时卡池',icon:Layers,
    detail:'全库授权时在「高级操作」勾选「提议临时卡池」。保持连接，回助手刷新状态，在十分钟内查看名单与排除原因。点「立即抽卡」才会记入历史。',
    prompt:'请从游戏库挑出最多 10 款适合今晚放松的游戏，提交临时卡池。不要启动游戏。',
  },
];

export function AssistantGuide({onClose}:{onClose:()=>void}) {
  const [example,setExample] = useState(examples[0]);
  const [note,setNote] = useState('');
  const {title,prompt,detail} = example;
  return <Modal title="AI 助手使用教程" size="lg" onClose={onClose}>
    <div className="assistant-guide">
      <h4>第一次连接</h4>
      <ol>
        <li>给支持本机 MCP（stdio）的 AI 客户端取名，选好游戏和权限，点「授权客户端」。</li>
        <li>点「复制配置」，粘贴到客户端的本机 MCP 服务器设置。<strong>不要把配置发到聊天框。</strong></li>
        <li>保持抽选器开启。在客户端重新加载连接，回到抽选器点「刷新状态」。</li>
      </ol>
      <div className="assistant-examples">
        <div className="assistant-line" role="group" aria-label="选择教程">
          {examples.map(item=><button key={item.title} className="btn btn-sm btn-ghost"
            aria-pressed={item===example} onClick={()=>{setExample(item);setNote('');}}>
            <item.icon size={16} aria-hidden/>{item.title}
          </button>)}
        </div>
        <section aria-label={title}>
          <p>{detail}</p>
          <blockquote>{prompt}</blockquote>
          <div className="assistant-line">
            <button type="button" className="btn btn-secondary btn-sm" aria-label={'复制例句 · '+title}
              onClick={async()=>setNote(await copyText(prompt) ? '已复制「'+title+'」的例句，发给 AI 试试。' :
                '复制失败，请选中例句手动复制。')}>
              <Copy size={14} aria-hidden/>复制例句
            </button>
            <span role="status">{note}</span>
          </div>
        </section>
      </div>
      <details>
        <summary>AI 单机模组助手 · 异星工厂与星露谷物语</summary>
        <p><strong>星露谷物语 1.6（413150）</strong>：退出游戏并备份，选择安装目录下的 Mods。需要 SMAPI 和 ContentPatcher 2.x。可改防风草、土豆、花椰菜、甜瓜、蓝莓、南瓜、蔓越莓和草莓的基础售价。例如“土豆卖 100，南瓜卖 400”。从 SMAPI 启动并检查加载情况。售价会影响所有存档。</p>
        <p>堆叠上限（999–9999）：需自行安装 Stack More Things 1.x。用普通提案选择「堆叠上限」，再选该模组的 config.json。降低前请拆分超量物品。</p>
        <p>选定<strong>异星工厂（427520）</strong>，展开高级选项。退出游戏并另存进度。使用模组可能影响成就，缩小背包前请腾空物品。</p>
        <p>勾选「AI 单机模组助手」。授权后选 mods 目录制作模组，或选 config/config.ini 调整已启用的自动保存。可以问“移速调到 150%，增加 20 格背包”或“每 5 分钟保存一次”。刷新状态后点「核对修改」。</p>
        <p><strong>「自动制作并安装」</strong>仅用于 PickDeck Helper。确认目录后，连接期间可不限时直接写入，无需逐次确认。AI 不能删除、卸载或还原。只检查 Steam 运行状态，使用 SMAPI 时请另行确认游戏已退出。无法确认时请用普通提案。断开即失效，启动游戏需另行授权。</p>
        <p>在游戏的模组菜单核对是否加载。模组旧参数保存在 mods 下的 .pickdeck-mod-history。可在本机还原上一次修改。断开后可重新选定游戏，在高级选项还原，不需要连接 AI。其他游戏仅提供开发资料。</p>
      </details>
      <details>
        <summary>如何让 AI 读取模组资料或免确认启动？</summary>
        <p>只选一款游戏，展开「模组资料与完全权限」。勾选「模组开发资料」后，可以问“请核对游戏版本和官方模组文档，帮我写一个单机配置修改工具”。缺少接口说明时请先核实。</p>
        <p>「完全权限（实验性）」包含上述资料。连接期间不限时。持有配置的程序能反复启动所选游戏，无需再次确认，Steam 可能记录游玩时间。断开即失效，也可以随时撤销。不会读取游戏进程或修改文件。</p>
      </details>
      <details>
        <summary>连不上、搜不到或想停止使用？</summary>
        <p>如果 DeepSeek Harness（DSH）使用 YAML 插件列表，点「复制 DSH 配置」，替换同名插件并重新加载。使用 JSON 的客户端请点「复制配置」。先用普通授权测试连接。免确认授权在测试断开后会失效。</p>
        <p>设置里已有 mcpServers 时，只合并其中的 steam-picker 项，保留其他服务。</p>
        <p>每份配置只能同时连一个程序。客户端没联网搜索时，可以从游戏详情打开 Steam 商店，自己查看评价或社区指南。</p>
        <p>查价、评价和攻略都不需要把 MCP 配置、Steam 密码或 API Key 发给 AI。发给外部 AI 的内容可能会被上传。</p>
        <p>可以直接取消启动。要停止使用或更换游戏，先在抽选器撤销授权，再从客户端移除旧配置。切换档案、重新建库或退出后需重新授权。</p>
      </details>
    </div>
  </Modal>;
}
