import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AppDatabase } from '../db';
import { cloudInfo } from '../../core/cloud';
import { isGameLike } from '../../core/picker';
import type { GameView, Profile } from '../../shared/types';
import type { SaveCommand, SaveReply, SaveRow } from '../../shared/saves';
import { sha } from './archive';
import { grantFolder, LocalSaveFiles, contains, saveDevice, type FolderGrant } from './localFiles';
import { planLocations } from './paths';
import { validId } from './manifest';
import { SaveWorkflow, type State, type ArchiveRef, type Request } from './workflow';

type Authorization = {
  appid: number; files: LocalSaveFiles; request: Request; workflow: SaveWorkflow; folders: FolderGrant[];
};
type BatchItem = { auth: Authorization; token: string };
type Approval = { ticket: string; expires: number } & (
  | { op: 'backup'; items: BatchItem[]; mode: 'all' | 'no-cloud'; rows: SaveRow[] }
  | { op: 'restore'; auth: Authorization; token: string; ref: ArchiveRef; savedAt: number; changes: string }
);

export type SaveHost = {
  db: AppDatabase;
  userData: string;
  deviceId: string;
  broad: string[];
  protected: string[];
  steamRoot: () => string | null;
  choose: (game: string) => Promise<string | undefined>;
  confirm: (options: {action: string; detail: string}) => Promise<boolean>;
  reveal: (file: string) => void;
  state: (appid: number) => State;
  current?: () => boolean;
};

const expired = '预览已失效，请重新预览';
const changed = '档案已切换，请重新打开存档备份';
const delay = () => new Promise(resolve => setImmediate(resolve));
const versionId = (ref: ArchiveRef) => sha(Buffer.from(ref.relative + ref.sha256));
const safeName = (name: string) => name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,120);
const source = (game: GameView) => safeName(game.name) + '（' + game.appid + '）';
const timeLimit = 5 * 60_000;

// Do not send native error strings, filenames outside the selection, or absolute
// paths to the renderer, clipboard, activity report, or diagnostic journal.
export function safeSaveError(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  if (message.includes('ENOSPC')) return '磁盘剩余空间不足';
  if (message.includes('ENOENT')) return '找不到文件或目录，请重新选择';
  if (message.includes('EPERM') || message.includes('EACCES')) return '无权读写这个目录，请检查权限';
  return /^[\p{Script=Han} a-zA-Z0-9，。、（）“”''《》：·-]{2,100}$/u.test(message) &&
    /[\p{Script=Han}]/u.test(message) ? message : '未能安全处理存档，请检查存档目录和备份文件';
}

function prettyFile(auth: Authorization, key: string) {
  const [,slot, ...parts] = key.split('/');
  const index = auth.folders.findIndex(f => f.slot === slot);
  if (index < 0) throw Error('未找到原存档目录');
  return (index + 1) + ' · ' + parts.join('/');
}

export class SaveController {
  private revision = -1;
  private profile?: Profile;
  private folders = new Map<number, FolderGrant[]>();
  private approval?: Approval;
  private busy = false;

  constructor(private host: SaveHost) {}

  async run(profile: unknown, input: unknown): Promise<SaveReply> {
    if (this.busy) throw Error('正在处理存档，请稍候');
    this.busy = true;
    try {
      const { db } = this.host;
      const active = db.getActiveProfile();
      if (!active || profile !== active.id) throw Error(changed);
      if (this.revision !== db.profileRevision || this.profile?.steamid !== active.steamid) {
        this.profile = active;
        this.revision = db.profileRevision;
        this.folders.clear();
        this.approval = undefined;
      }
      const check = () => {
        if (this.host.current?.() === false || db.profileRevision !== this.revision || db.getActiveProfile()?.id !== active.id)
          throw Error(changed);
      };
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('存档命令无效');
      const cmd = input as SaveCommand;
      if (cmd.op === 'cancel') {
        if (this.approval && this.approval.ticket === cmd.ticket) this.approval = undefined;
        return {rows:[]};
      }
      const prior = this.approval;
      this.approval = undefined;
      const result = await this.perform(cmd, active, check, prior);
      check();
      return result;
    } catch (error) {
      this.approval = undefined;
      throw Error(safeSaveError(error));
    } finally { this.busy = false; }
  }

  private async perform(cmd: SaveCommand, profile: Profile, check: () => void, prior?: Approval): Promise<SaveReply> {
    const host = this.host;
    // Read the current grants and the requested game together, before any dialog or file operation.
    const ids = new Set(this.folders.keys());
    if ('appid' in cmd && validId(cmd.appid)) ids.add(cmd.appid);
    const games = new Map(host.db.getGamesById(profile.id, [...ids])
      .filter(g => isGameLike(g) && g.appid !== 480).map(g => [g.appid,g]));
    function game(id: unknown) {
      const g = validId(id) && games.get(id);
      if (!g) throw Error('游戏不在当前档案中');
      return g;
    }
    const rows = (): SaveRow[] => [...this.folders].map(([appid, grants]) => ({
      appid, folders:grants.map(g => path.basename(g.path)), status:'idle',
      cloud:games.has(appid) ? cloudInfo(games.get(appid)!).support : 'unknown',
    }));
    const authorize = (id: number, empty = false): Authorization => {
      const g = game(id);
      const folders = [...(this.folders.get(id) ?? [])].sort((a,b) => a.slot.localeCompare(b.slot));
      if (!empty && !folders.length) throw Error('请先选择原存档文件夹');
      const root = path.join(host.userData, 'save-backups');
      if (!fs.lstatSync(root, {throwIfNoEntry:false})) fs.mkdirSync(root, {mode:0o700});
      const accountKey = sha(Buffer.from('steam-picker/saves/' + profile.steamid));
      const account = parseInt(accountKey.slice(0,8),16) || 1;
      const request: Request = {
        game:{appid:id,title:g.name,cloud:'unknown',rules:[],registry:false,ambiguous:false},
        device:{
          name:saveDevice(root,host.deviceId),
          platform:process.platform === 'win32' ? 'windows' : 'linux',
          osUser:accountKey.slice(0,32), account, installDir:String(id), manual:folders.map(f => f.slot),
        },
        confirmedCloud:cloudInfo(g).support,
      };
      const plan = planLocations(request.game,request.device);
      const files = new LocalSaveFiles(root,plan,folders,check);
      let last = -Infinity;
      let state:State = 'unknown';
      const workflow = new SaveWorkflow(files, (appid,consecutive) => {
        check();
        // Always sample at phase boundaries. Throttle only the tight loop of
        // synchronous writes. Slow writes still recheck the Steam flag.
        if (!consecutive || performance.now() - last > 350) {
          if (host.db.saveSupport(profile.id,appid) !== request.confirmedCloud)
            throw Error('游戏或云存档标记已变化，请重新预览');
          state = host.state(appid);
          last = performance.now();
        }
        return state;
      }, () => files.available());
      return {appid:id,folders,workflow,files,request};
    };
    const submit = () => ({ticket:randomUUID(), expires:Date.now()+timeLimit});
    if (cmd.op === 'list') return {rows:rows()};
    if (cmd.op === 'forget') {
      if (!validId(cmd.appid)) throw Error('游戏编号无效');
      this.folders.delete(cmd.appid);
      return {rows:rows(),message:'已解除本次目录授权，未删除文件。'};
    }
    if (cmd.op === 'pick' || cmd.op === 'locate') {
      const g = game(cmd.appid);
      const old = this.folders.get(g.appid) ?? [];
      if (!old.length && this.folders.size >= 25) throw Error('每批最多选择 25 款游戏');
      if (old.length >= 6) throw Error('每款游戏最多选择 6 个文件夹');
      const steamRoot = host.steamRoot();
      const account = BigInt(profile.steamid) - 76561197960265728n;
      const steamRemote = steamRoot && account > 0n && account <= 0xffffffffn ?
        path.join(steamRoot,'userdata',String(account),String(g.appid),'remote') : undefined;
      const detected = cmd.op === 'locate';
      const folder = detected ? steamRemote : await host.choose(source(g));
      check();
      if (!folder && !detected) return {rows:rows()};
      if (!folder || (detected && !fs.existsSync(folder))) throw Error('未找到本机 Steam 存档，请手动选择游戏专用文件夹');
      const grant = grantFolder(folder, {broad:host.broad, protected:[host.userData,...host.protected],steamRoot,steamRemote});
      for (const existing of this.folders.values()) {
        if (existing.some(item => contains(item.path, grant.path) || contains(grant.path, item.path)))
          throw Error('目录重复或相互包含，请重新选择');
      }
      if (detected && !await host.confirm({action:'添加本机存档目录',detail:source(g) + '\n' + folder +
        '\n只将此目录用于当前档案的预览和手动备份。恢复时还会单独确认。'})) return {rows:rows()};
      check();
      this.folders.set(g.appid, [...old,grant].sort((a,b) => a.slot.localeCompare(b.slot)));
      return {rows:rows(),message:'已添加目录。请先退出游戏，再预览备份。'};
    }
    if (cmd.op === 'scan') {
      if (!['all','no-cloud','selected'].includes(cmd.scope)) throw Error('备份范围无效');
      const mode = cmd.scope === 'no-cloud' ? 'no-cloud' : 'all';
      const selected = cmd.scope === 'selected' ? cmd.selected : [...this.folders.keys()];
      if (!Array.isArray(selected) || !selected.length || selected.length > 25 ||
        selected.some(id => !validId(id) || !this.folders.has(id)) || selected.length !== new Set(selected).size)
        throw Error('请先选择本次要备份的游戏');
      const result = rows();
      const items: BatchItem[] = [];
      for (const row of result) {
        if (!selected.includes(row.appid)) continue;
        await delay();
        check();
        try {
          const auth = authorize(row.appid);
          const [item] = auth.workflow.previewBatch([auth.request],mode,key => prettyFile(auth,key)).rows;
          Object.assign(row, {status:item.status, count:item.count, bytes:item.bytes,
            reason:item.reason && safeSaveError(item.reason), names:item.names});
          if (item.status === 'ready' && item.token) items.push({auth,token:item.token});
        } catch (e) {
          row.status = 'failed';
          row.reason = safeSaveError(e);
        }
      }
      if (items.length) this.approval = {op:'backup',...submit(),mode,items,rows:structuredClone(result)};
      return {rows:result,ticket:this.approval?.ticket,message:items.length ?
        '预览完成。请核对文件清单，5 分钟内可确认备份。' : '没有可备份的存档，请查看各款游戏的提示。'};
    }
    const versions = (auth: Authorization) => {
      const { files, workflow, appid } = auth;
      const pending = auth.folders.length ? workflow.pendingRecovery(files.plan) : null;
      const items = files.versions().map(ref => ({id:versionId(ref),kind:ref.kind,savedAt:ref.savedAt,
        pending:!!pending && pending.relative === ref.relative && pending.sha256 === ref.sha256}));
      return {appid,items};
    };
    if (cmd.op === 'versions') return {rows:rows(),versions:versions(authorize(cmd.appid,true))};
    if (cmd.op === 'preview' || cmd.op === 'reveal') {
      const auth = authorize(cmd.appid, cmd.op === 'reveal');
      const { files, workflow } = auth;
      const ref = files.versions().find(r => versionId(r) === cmd.version);
      if (!ref) throw Error('找不到本机备份');
      if (cmd.op === 'reveal') {
        host.reveal(files.archivePath(ref));
        return {rows:rows(),versions:versions(auth)};
      }
      const pending = workflow.pendingRecovery(files.plan);
      if (pending && pending.relative !== ref.relative) throw Error('上次恢复中断，请先预览待回滚的版本');
      const preview = await workflow.preview(files.plan,ref);
      const { token, bytes, rollbackBytes } = preview;
      const names = (keys:string[]) => keys.map(name => prettyFile(auth,name));
      const changes = `覆盖 ${preview.overwrite.length} 个，新建 ${preview.create.length} 个，移除 ${preview.remove.length} 个`;
      this.approval = {op:'restore',auth,token,ref,savedAt:ref.savedAt,changes,...submit()};
      return {rows:rows(),versions:versions(auth),ticket:this.approval.ticket,
        preview:{appid:auth.appid,version:cmd.version,bytes,rollbackBytes,overwrite:names(preview.overwrite),
          create:names(preview.create),remove:names(preview.remove)}};
    }
    if (cmd.op !== 'backup' && cmd.op !== 'restore') throw Error('存档命令无效');
    if (!prior || prior.ticket !== cmd.ticket || prior.op !== cmd.op || prior.expires < Date.now()) throw Error(expired);
    const confirm = async (action: string, detail: string) => {
      const approved = await host.confirm({action,detail});
      check();
      if (prior.expires < Date.now()) throw Error(expired);
      return approved;
    };
    const updated = (auth: Authorization) => {
      check();
      return host.db.saveSupport(profile.id,auth.appid) === auth.request.confirmedCloud;
    };
    if (prior.op === 'backup') {
      const detail = prior.items.map(({auth}) =>
        [source(game(auth.appid)), ...auth.folders.map(f=>f.path)].join('\n')).join('\n\n');
      if (!await confirm('确认已退出游戏并备份', '将以下目录中的存档备份到本机。备份没有加密，可能包含个人资料，请勿分享。\n\n' + detail))
        return {rows:rows(), message:'已取消备份。'};
      let count = 0;
      for (const {auth,token} of prior.items) {
        await delay();
        const row = prior.rows.find(item => item.appid === auth.appid)!;
        try {
          if (!updated(auth)) throw Error('游戏或云存档标记已变化，请重新预览');
          const [result] = await auth.workflow.exportBatch([auth.request],prior.mode,[token]);
          row.status = result.status;
          row.reason = result.reason && safeSaveError(result.reason);
          if (result.status === 'saved') count++;
        } catch (e) {
          row.status = 'failed';
          row.reason = safeSaveError(e);
        }
      }
      return {rows:prior.rows,message:`已备份 ${count} 款到本机，共确认 ${prior.items.length} 款。可在备份记录中查看。`};
    }
    const {auth,ref,token} = prior;
    const detail = [source(game(auth.appid)), '备份时间 ' + new Date(prior.savedAt).toLocaleString('zh-CN'),
      prior.changes, ...auth.folders.map(f => f.path), '', '请确认游戏已退出。先备份当前文件，再应用上述更改。Steam 云同步可能再次更改存档。'].join('\n');
    if (!await confirm(ref.kind === 'save' ? '确认恢复存档' : '确认回滚存档',detail))
      return {rows:rows(),versions:versions(auth),message:'已取消恢复。'};
    if (!updated(auth)) throw Error(expired);
    const result = await auth.workflow.restore(auth.files.plan,ref,{token,confirmed:true});
    return {rows:rows(),versions:versions(auth),message:'已处理 ' + result.changed + ' 个文件。恢复前的存档已单独备份，可回滚。'};
  }
}
