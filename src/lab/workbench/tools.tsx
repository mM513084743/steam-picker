import { useState, useEffect } from 'react';
import { ShieldCheck, Play, Palette, RotateCcw, ArrowRight } from 'lucide-react';
import { readerDemo } from '../../../tests/lab/readerDemo';
import { data, Check, Note, Section, Empty } from './parts';
import { readPack, themes, type Pack, ratio } from '../skin';

const samples: Record<string, [string, object]> = {
  inventory_summary: ['库存概览', {}],
  search_games: ['搜索游戏', { query: '花园' }],
  filter_games: ['分页筛选', { tag: '探索', limit: 5, fields: ['appid', 'name'] }],
  game_detail: ['游戏详情', { appid: 901 }],
  list_groups: ['查看分组', {}],
  library_insights: ['库存遗珠', { limit: 3 }],
  disk_usage: ['磁盘占用', { limit: 3 }],
  simulate_draw: ['模拟抽卡', { count: 3, seed: 2, installed: true }],
};
const pretty = (input: unknown) => JSON.stringify(input, null, 2);
export function Tools() {
  const [enabled, setEnabled] = useState<ReturnType<typeof readerDemo>>();
  const [personal, setPersonal] = useState(false);
  const [tool, setTool] = useState('inventory_summary');
  const [draft, setDraft] = useState('{}');
  const [result, setResult] = useState('');
  const [log, setLog] = useState<string[]>([]);
  const [msg, setMsg] = useState('');
  const list = enabled?.session.list(enabled.scope) ?? [];
  function pick(name: string) {
    setTool(name);
    setDraft(pretty(samples[name][1]));
    setResult('');
  }
  function grant() {
    pick('inventory_summary');
    setMsg('');
    setLog([]);
    setEnabled(readerDemo(personal));
  }
  function revoke() {
    enabled?.session.revoke();
    setEnabled(undefined);
    pick('inventory_summary');
    setMsg('已撤销授权，当前档案已从模拟会话中清除。');
  }
  function run() {
    if (!enabled) return;
    let args: unknown;
    try {
      args = JSON.parse(draft);
    } catch {
      setResult('请检查 JSON 格式。');
      return;
    }
    const r = enabled.session.call(enabled.scope, tool, args);
    setResult(pretty(JSON.parse(r.content[0].text)));
    setLog(
      enabled.session
        .log()
        .slice(-8)
        .reverse()
        .map(
          (e) =>
            samples[e.tool][0] +
            ' · ' +
            { ok: '成功', invalid: '参数无效', missing: '没有结果', denied: '无权限' }[e.status],
        ),
    );
  }
  return (
    <>
      <Section title="只读 MCP 演练" action={<ShieldCheck size={21} />}>
        <p>
          在页面里试用和本地 MCP 服务相同的查询逻辑。这里有 1,024
          款模拟游戏，不会连接桌面端或启动服务。接入外部 AI 时，客户端可能将查询结果发送至云端。
        </p>
        <div className="bar">
          <Check
            label="额外开放模拟时长、安装状态、分组和试抽"
            active={personal}
            onChange={setPersonal}
            disabled={!!enabled}
          />
          {enabled ? (
            <button onClick={revoke}>撤销授权</button>
          ) : (
            <button className="primary" onClick={grant}>
              授权本次演练
              <ArrowRight size={17} />
            </button>
          )}
        </div>
        {msg && <p role="status">{msg}</p>}
      </Section>
      {enabled && (
        <div className="twins inputs">
          <Section title={'选择工具 · ' + list.length + ' 项'}>
            <label>
              只读操作
              <select value={tool} onChange={(e) => pick(e.target.value)}>
                {list.map((t) => (
                  <option value={t.name} key={t.name}>
                    {samples[t.name][0]} · {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              请求参数
              <textarea
                spellCheck={false}
                maxLength={4096}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
            </label>
            <div className="bar">
              <button onClick={() => pick(tool)}>恢复示例</button>
              <button className="primary" onClick={run}>
                <Play size={16} />
                运行查询
              </button>
            </div>
            <details>
              <summary>允许的参数</summary>
              <pre>{pretty(list.find((t) => t.name === tool)?.inputSchema)}</pre>
            </details>
          </Section>
          <Section title="返回结果">
            {result ? (
              <pre role="status">{result}</pre>
            ) : (
              <Empty>点击「运行查询」后，结果会显示在这里。</Empty>
            )}
          </Section>
        </div>
      )}
      <Section title="本次调用记录" action={<small>只显示最近 8 次</small>}>
        {!log.length ? (
          <p>暂无调用。</p>
        ) : (
          <div className="checks">
            {log.map((t, i) => (
              <span key={i}>{t}</span>
            ))}
          </div>
        )}
        <Note>仅记工具名、时间和状态，不记输入和结果。撤销后可重新授权，刷新会清空演练记录。</Note>
      </Section>
    </>
  );
}

export function Skins({ pack, apply }: { pack: Pack; apply: (p: Pack) => void }) {
  const preset = data.themes.find((t) => t.skin === pack.skin)!;
  const [input, setInput] = useState(pretty(pack));
  const [message, setMessage] = useState('');
  useEffect(() => {
    setInput(pretty(pack));
    setMessage('');
  }, [pack.skin]);
  function check() {
    try {
      const candidate = readPack(input);
      if (candidate.skin !== pack.skin) throw Error('请先从页面上方切换到相应主题');
      apply(candidate);
      setMessage('已应用这份配色，仅在当前页面生效。');
    } catch (e) {
      apply(preset);
      setMessage(
        '已回到内置配色。' + (e instanceof SyntaxError ? '请检查 JSON 格式。' : (e as Error).message),
      );
    }
  }
  const t = pack.tokens;
  return (
    <>
      <Section title="六套主题，同一份布局">
        <div className="swatches">
          {data.themes.map((p) => (
            <button
              aria-pressed={p.skin === pack.skin}
              key={p.skin}
              onClick={() => {
                apply(p);
                setInput(pretty(p));
                setMessage('');
              }}
            >
              <span style={{ background: p.tokens.bg }}>
                <i style={{ background: p.tokens.accent }} />
                <b style={{ background: p.tokens.text }} />
              </span>
              {themes.find((a) => a.key === p.skin)?.name}
            </button>
          ))}
        </div>
        <Note>这里演练配色和卡背的绑定。音效与开包只检查资源引用，不播放，也不会修改桌面端主题。</Note>
      </Section>
      <div className="twins inputs">
        <Section title="修改配色" action={<Palette size={18} />}>
          <label>
            主题描述
            <textarea
              aria-label="主题描述"
              spellCheck={false}
              className="pack-json"
              value={input}
              maxLength={4096}
              onChange={(e) => {
                setInput(e.target.value);
                setMessage('');
              }}
            />
          </label>
          <div className="bar">
            <button
              onClick={() => {
                apply(preset);
                setInput(pretty(preset));
                setMessage('已恢复内置配色。');
              }}
            >
              <RotateCcw size={16} />
              恢复
            </button>
            <button onClick={check} className="primary">
              检查并试用
            </button>
          </div>
          <p role="status">{message}</p>
        </Section>
        <Section title="检查范围">
          <div className="games-list">
            <div>
              <strong>面板正文对比度</strong>
              <span>{ratio(t.text, t.panel).toFixed(2)} ∶ 1</span>
            </div>
            <div>
              <strong>主操作对比度</strong>
              <span>{ratio(t.onAccent, t.accent).toFixed(2)} ∶ 1</span>
            </div>
            <div>
              <strong>卡背</strong>
              <span>{pack.backs === 'compass' ? '罗盘 · UR 皇帝' : '保留主题原样'}</span>
            </div>
            <div>
              <strong>资源引用</strong>
              <span className="good">同一主题</span>
            </div>
          </div>
          <p>
            可以改 tokens
            里的六位色值和圆角。请不要添加脚本、路径、远程图片或自定义着色器。校验没通过时会恢复默认颜色。
          </p>
        </Section>
      </div>
    </>
  );
}
