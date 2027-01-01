import { useEffect, useRef, useState } from 'react';
import { HelpTip } from './HelpTip';
import { maskSteamId } from '../../core/snapshot';
import { ExternalLink, FileUp, ShieldCheck } from 'lucide-react';
import { maxBrowserFileSize, profileNumber, readBrowserLibrary, type BrowserPreview } from '../../core/browserLibrary';
import type { BootstrapData, LocalSteamAccount } from '../../shared/types';
import { cleanError, getApi } from '../api';
import { useToast } from './Toast';

export function BrowserLibrary({ boot, onChanged, open = true, onCommitting }: {
  onCommitting?: (active: boolean) => void;
  open?: boolean;
  boot: BootstrapData;
  onChanged: () => Promise<void> | void;
}) {
  const api = getApi();
  const fileRef = useRef<HTMLInputElement>(null);
  const notify = useToast();
  const [accounts, setAccounts] = useState<LocalSteamAccount[]>([]);
  const [target, setTarget] = useState('');
  const [ids, setIds] = useState<number[]>([]);
  const [preview, show] = useState<BrowserPreview>();
  const [error, fail] = useState('');
  const [busy, setBusy] = useState('');
  const [verified, verify] = useState(false);
  const [metadata, setMetadata] = useState(false);
  const steamid = profileNumber(target);

  useEffect(() => {
    if (!open) {
      setAccounts([]);
      return;
    }
    let active = true;
    void api.listLocalAccounts().then(list => { if (active) setAccounts(list); }).catch(() => {});
    return () => { active = false; };
  }, [api, open, boot.settings.steamRootOverride]);

  async function choose(id: string) {
    if (!id || busy) return;
    reset();
    setBusy('正在选择账号……');
    try {
      const profile = boot.profiles.find(p => String(p.id) === id);
      setTarget(profile?.steamid ?? await api.resolveLocalAccount(id));
    } catch (err) {
      setTarget('');
      fail(cleanError(err));
    } finally { setBusy(''); }
  }

  function reset() {
    show(undefined);
    verify(false);
    setMetadata(false);
    fail('');
  }
  async function loadFile(file: File) {
    reset();
    setIds([]);
    setBusy('读取中……');
    try {
      if (file.size > maxBrowserFileSize) throw Error('文件超过 8 MB，请确认选中了 Steam 数据文件。');
      setIds(readBrowserLibrary(await file.text()));
    } catch (e) { fail(cleanError(e)); }
    finally { setBusy(''); }
  }
  async function submit() {
    if (busy || !steamid || !ids.length || (preview && !verified)) return;
    fail('');
    if (preview) onCommitting?.(true);
    setBusy(preview ? '正在导入……' : '正在预览……');
    try {
      const result = await api.browserLibrary(steamid, ids, preview);
      if (!preview) {
        show(result);
        return;
      }
      reset();
      setIds([]);
      notify('导入完成，新增 ' + result.added + ' 款游戏，保留了原有游戏库。', 'success');
      if (metadata) {
        setBusy('正在从 Steam 补全名称和标签……');
        try {
          const sync = await api.syncTags(false, steamid);
          if (!sync.ok || sync.partial) notify('游戏库已保存。部分名称未补全，可在「数据与标签缓存」重试。', 'info');
        } catch { notify('游戏库已保存，联网补全失败，可稍后重试。', 'info'); }
      }
      await onChanged();
    } catch (e) {
      reset();
      fail(cleanError(e));
    } finally {
      setBusy('');
      if (preview) onCommitting?.(false);
    }
  }

  return <div className="settings-stack" data-testid="browser-library">
    <div className="alert alert-info">
      <ShieldCheck size={18} />
      <div>
        <strong>只在 Steam 官网登录，数据文件请勿分享。</strong>
        <HelpTip label="浏览器导入隐私说明" title="浏览器导入与隐私">
          <p>在自己的浏览器打开 store.steampowered.com。无需在抽选器里输入密码、验证码或 API Key，也不用运行脚本。</p>
          <p>文件可能含愿望单等私人信息。抽选器只在本机读取你拥有的游戏列表，不上传原文件，也不读取浏览器 Cookie。</p>
          <p>勾选联网补全后会向 Steam 发送应用编号、语言和商店地区。封面按现有缓存设置加载。</p>
        </HelpTip>
      </div>
    </div>
    <div>
      <strong>1 · 用浏览器保存 Steam 官方数据</strong>
      <div className="muted small">确认登录的是目标账号。打开数据页后按 Ctrl + S 保存原始 JSON，也可以复制页面纯文本保存为 .txt 文件。</div>
      <div className="row gap-8 wrap" style={{marginTop: 10}}>
        <a className="btn btn-secondary" href="https://store.steampowered.com/dynamicstore/userdata/" target="_blank" rel="noopener noreferrer">
          打开 Steam 数据页 <ExternalLink size={14}/>
        </a>
        <a className="btn btn-ghost" href="https://store.steampowered.com/account/" target="_blank" rel="noopener noreferrer">
          查看我的 SteamID <ExternalLink size={14}/>
        </a>
      </div>
    </div>
    <div>
      <strong>2 · 选择目标账号和文件</strong>
      <div className="muted small">这个文件里不含账号信息，请选择对应的账号，或粘贴你的 17 位 SteamID / 个人主页链接。</div>
      <div className="row gap-8 wrap align-center" style={{marginTop: 10}}>
        {open && (boot.profiles.length > 0 || accounts.length > 0) && (
          <select className="input" aria-label="选择导入账号" disabled={!!busy} value="" onChange={e => void choose(e.currentTarget.value)}>
            <option value="" disabled>选择账号</option>
            {boot.profiles.map(p => <option key={p.id} value={p.id}>已有档案（{maskSteamId(p.steamid)}）</option>)}
            {accounts.map(a => <option key={a.token} value={a.token}>{a.personaName}（{a.steamidMasked}）</option>)}
          </select>
        )}
        <input className="input grow mono" aria-label="导入目标 SteamID64" placeholder="SteamID64 或 https://steamcommunity.com/profiles/……"
          value={target} disabled={!!busy} maxLength={100}
          onChange={e => { reset(); setTarget(e.target.value); }} />
        <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => fileRef.current?.click()}>
          <FileUp size={15}/>{ids.length ? '重新选择文件' : '选择数据文件'}
        </button>
        <input ref={fileRef} hidden type="file" data-testid="browser-library-file" disabled={!!busy}
          onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void loadFile(file);
          }} />
      </div>
      {target && !steamid && <div className="small text-amber">请到「查看我的 SteamID」复制数字编号。自定义 /id/ 短链接无法离线识别。</div>}
      {ids.length > 0 && <p className="small" role="status">已读取 {ids.length} 款你拥有的游戏，可能包含 DLC 和工具。文件不含时长和家庭共享清单。</p>}
    </div>
    {preview && <>
      <div className="alert alert-warn">
        <div>
          <strong>目标账号 {preview.steamid} · {preview.before ? '合并到现有档案' : '创建新档案'}</strong>
          <p>原有 {preview.before} 款，新增 {preview.added} 款，原有游戏中有 {preview.alsoOwned} 款将补记为自己拥有。合并后共 {preview.total} 款，不会删除已有游戏。</p>
        </div>
      </div>
      <label><input type="checkbox" disabled={!!busy} checked={verified} onChange={e => verify(e.target.checked)}/> 我已核对文件和目标账号一致</label>
      <label><input type="checkbox" disabled={!!busy} checked={metadata} onChange={e => setMetadata(e.target.checked)}/> 导入后联网补全名称和标签（可选）</label>
      <div className="muted small">离线新增的游戏先显示为 App 编号。以后可在「同步与设置 → 数据与标签缓存」补全。</div>
    </>}
    {error && <div role="alert" className="alert alert-error">{error}</div>}
    <div className="row gap-8">
      <button className="btn btn-primary" type="button" disabled={!!busy || !steamid || !ids.length || (!!preview && !verified)}
        onClick={() => void submit()}>{busy || (preview ? '确认合并游戏库' : '预览个人游戏库')}</button>
    </div>
  </div>;
}
