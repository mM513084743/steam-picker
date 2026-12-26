import { useEffect, useState } from 'react';
import { ExternalLink, FileUp, ShieldCheck } from 'lucide-react';
import { maxBrowserFileSize, profileNumber, readBrowserLibrary, type BrowserPreview } from '../../core/browserLibrary';
import type { BootstrapData, LocalSteamAccount } from '../../shared/types';
import { cleanError, getApi } from '../api';
import { useToast } from './Toast';

export function BrowserLibrary({ boot, onChanged }: {
  boot: BootstrapData;
  onChanged: () => Promise<void> | void;
}) {
  const api = getApi();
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
    void api.listLocalAccounts().then(setAccounts).catch(() => {});
  }, [api]);
  const options = new Map(boot.profiles.map(p => [p.steamid, '已有档案']));
  for (const a of accounts) options.set(a.steamid, a.personaName || '本机账号');

  function reset() {
    show(undefined);
    verify(false);
    setMetadata(false);
    fail('');
  }
  async function loadFile(file: File) {
    reset();
    setIds([]);
    setBusy('读取中…');
    try {
      if (file.size > maxBrowserFileSize) throw Error('文件超过 8 MB，请确认选中了 Steam 数据文件。');
      setIds(readBrowserLibrary(await file.text()));
    } catch (e) { fail(cleanError(e)); }
    finally { setBusy(''); }
  }
  async function submit() {
    if (busy || !steamid || !ids.length || (preview && !verified)) return;
    fail('');
    setBusy(preview ? '正在导入…' : '正在预览…');
    try {
      const result = await api.browserLibrary(steamid, ids, preview);
      if (!preview) {
        show(result);
        return;
      }
      reset();
      setIds([]);
      notify('导入完成，新增 ' + result.added + ' 个应用，保留了原有库存。', 'success');
      if (metadata) {
        setBusy('正在从 Steam 补全名称和标签…');
        try {
          const sync = await api.syncTags(false, steamid);
          if (!sync.ok || sync.partial) notify('库存已保存。部分名称未补全，可在「数据与标签缓存」重试。', 'info');
        } catch { notify('库存已保存，联网补全失败，可稍后重试。', 'info'); }
      }
      await onChanged();
    } catch (e) {
      reset();
      fail(cleanError(e));
    } finally { setBusy(''); }
  }

  return <div className="settings-stack" data-testid="browser-library">
    <div className="alert alert-info">
      <ShieldCheck size={18} />
      <div>
        <strong>安全说明 · 只在自己的浏览器登录 Steam</strong>
        <p>无需在本软件输入密码、验证码或 API Key，也不用运行脚本。请认准 store.steampowered.com。</p>
        <p>文件可能含愿望单等私人信息，请勿分享。软件在本机解析文件，只提取自有应用编号（rgOwnedApps），不上传原文件，不读取浏览器 Cookie。</p>
        <p>文件在本机导入。勾选联网补全后会向 Steam 发送应用编号、语言和商店地区。封面仍按现有缓存设置加载。</p>
      </div>
    </div>
    <div>
      <strong>1　用浏览器保存 Steam 官方数据</strong>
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
      <strong>2　选择目标账号和文件</strong>
      <div className="muted small">文件不提供可验证的账号信息。请选择同一账号，或填写 17 位 SteamID64、数字格式的个人主页链接。</div>
      <div className="row gap-8 wrap align-center" style={{marginTop: 10}}>
        <input className="input grow mono" aria-label="导入目标 SteamID64" placeholder="SteamID64 或 https://steamcommunity.com/profiles/…"
          list="browser-library-accounts" value={target} disabled={!!busy} maxLength={100}
          onChange={e => { reset(); setTarget(e.target.value); }} />
        <datalist id="browser-library-accounts">
          {[...options].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </datalist>
        <label className="btn btn-secondary">
          <FileUp size={15}/>{ids.length ? '重新选择文件' : '选择数据文件'}
          <input hidden type="file" data-testid="browser-library-file" disabled={!!busy}
            onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void loadFile(file);
            }} />
        </label>
      </div>
      {target && !steamid && <div className="small text-amber">请到「查看我的 SteamID」复制数字编号。自定义 /id/ 短链接无法离线识别。</div>}
      {ids.length > 0 && <p className="small" role="status">已读取 {ids.length} 个自有应用，可能包含 DLC 和工具。文件不含时长和家庭共享清单。</p>}
    </div>
    {preview && <>
      <div className="alert alert-warn">
        <div>
          <strong>目标账号 {preview.steamid}　·　{preview.before ? '合并到现有档案' : '创建新档案'}</strong>
          <p>原有 {preview.before} 个，新增 {preview.added} 个，另有 {preview.alsoOwned} 个共享应用将同时标为自有。合并后共 {preview.total} 个，不删除已有应用。</p>
        </div>
      </div>
      <label><input type="checkbox" disabled={!!busy} checked={verified} onChange={e => verify(e.target.checked)}/> 我已核对文件和目标账号一致</label>
      <label><input type="checkbox" disabled={!!busy} checked={metadata} onChange={e => setMetadata(e.target.checked)}/> 导入后联网补全名称和标签（可选）</label>
      <div className="muted small">离线新增的应用先显示为 App 编号。以后可在「同步与设置 → 数据与标签缓存」增量补全。</div>
    </>}
    {error && <div role="alert" className="alert alert-error">{error}</div>}
    <div className="row gap-8">
      <button className="btn btn-primary" type="button" disabled={!!busy || !steamid || !ids.length || (!!preview && !verified)}
        onClick={() => void submit()}>{busy || (preview ? '确认合并库存' : '预览个人库存')}</button>
    </div>
  </div>;
}
