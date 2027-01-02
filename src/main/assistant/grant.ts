import { type ModWorkspace } from './factorio';
import { modSnapshot } from './modInfo';
import { ProposalBox } from './proposals';
import type { AssistantRight } from '../../shared/assistant';
import type { Launch } from './launch';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import net, { type Socket } from 'node:net';
import path from 'node:path';
import { ReadOnlySession, type LibraryData } from '../../core/readOnly';
import { ToolProtocol, type ProtocolEntry } from './protocol';

// One private pipe and capability per client. The helper is a stdio adapter.
// No TCP port, HTTP route, request-supplied file path or ambient database API.
export class AssistantGrant {
  private readonly secret = randomBytes(32);
  private readonly challenge = () => randomBytes(32).toString('hex');
  private readonly scope = {profile:Symbol(),client:Symbol()};
  private readonly session: ReadOnlySession;
  private readonly clients = new Set<Socket>();
  private readonly server = net.createServer(socket=>this.accept(socket));
  private endpoint = '';
  private directory = '';
  private authorized?: Socket;
  private revoked = false;
  private nextWindow = 0;
  private requests = 0;
  private readonly proposals?:ProposalBox;
  private readonly direct:boolean;
  private readonly info?:ReturnType<typeof modSnapshot>;
  private readonly launch?: Launch;
  constructor(data: LibraryData, rights:readonly AssistantRight[], private valid:()=>boolean,
    private record:(entry:ProtocolEntry)=>void,launch?:Launch,readonly mod?:ModWorkspace) {
    if (mod && (!rights.includes(mod.auto?'autoMod':'modAssistant') || data.games.length!==1 || data.games[0].appid!==mod.appid))
      throw Error('模组权限无效');
    this.session = new ReadOnlySession(data,this.scope,rights);
    if (rights.includes('proposeGroup') || rights.includes('proposePool')) this.proposals=new ProposalBox(data,rights);
    this.direct = rights.includes('full') && data.games.length===1;
    if (this.direct || mod || rights.includes('modInfo')) this.info = modSnapshot(data);
    if (this.direct || rights.includes('launch')) this.launch = launch;
    this.server.maxConnections = 4;
    this.server.on('error',()=>this.close());
  }

  async start() {
    try {
      if (process.platform==='win32') {
        this.endpoint = '\\\\.\\pipe\\steam-picker-'+randomBytes(16).toString('hex');
      } else {
        // A short, private path avoids long desktop profile names and the
        // platform limit on Unix-domain sockets. Do not follow a user path.
        this.directory = fs.mkdtempSync('/tmp/steam-picker-');
        fs.chmodSync(this.directory,0o700);
        this.endpoint = path.join(this.directory,'query.sock');
      }
      await new Promise<void>((resolve,reject)=>{
        this.server.once('error',reject);
        this.server.listen({path:this.endpoint,readableAll:false,writableAll:false},()=>{
          this.server.off('error',reject);
          resolve();
        });
      });
      if (!this.live()) throw Error();
    } catch {
      this.close();
      throw Error('未能建立本机连接，请确认档案和系统权限');
    }
  }

  get connected() { return !!this.authorized && !this.authorized.destroyed && !this.authorized.readableEnded; }
  get pending() {
    return this.connected && !this.authorized?.readableEnded && this.live() ? this.proposals?.current : undefined;
  }
  discard() { this.proposals?.clear(); this.mod?.clear(); }
  get closed() { return this.revoked; }
  config(command:string,bridge:string) {
    if (!this.live() || !this.server.listening) throw Error('授权已失效');
    return {command,args:[bridge],env:{ELECTRON_RUN_AS_NODE:'1',STEAM_PICKER_PIPE:this.endpoint,
      STEAM_PICKER_GRANT:this.secret.toString('hex')}};
  }
  private live() {
    if (!this.revoked && this.valid()) return true;
    this.close();
    return false;
  }
  private accept(socket:Socket) {
    if (!this.live() || this.connected || ((this.direct || this.mod?.auto) && this.authorized)) { socket.destroy();return; }
    this.clients.add(socket);
    // EOF can precede close. Release only this socket's authority so a late
    // close cannot discard a replacement connection's proposals.
    const release=()=>{
      if (this.authorized===socket) {
        this.discard();
        this.authorized = undefined;
        if (this.direct || this.mod?.auto) this.close();
      }
    };
    socket.once('end',release);
    socket.once('close',()=>{
      this.clients.delete(socket);
      release();
    });
    socket.on('error',()=>socket.destroy());
    socket.setTimeout(5000,()=>socket.destroy());
    const challenge = this.challenge();
    const expected = createHmac('sha256',this.secret).update(challenge).digest();
    socket.write(challenge+'\n');
    const current = ()=>this.authorized===socket && !socket.destroyed && !socket.readableEnded && this.live();
    const protocol = new ToolProtocol(this.session,this.scope,this.record,this.launch,current,this.proposals,this.info,this.direct,this.mod);
    socket.once('close',()=>protocol.close());
    socket.once('end',()=>protocol.close());
    const send = (result:unknown)=>{
      if (result && current()) socket.write(JSON.stringify(result)+'\n');
    };
    let pending = Buffer.alloc(0);
    socket.on('data',chunk=>{
      try {
        if (!this.live() || socket.destroyed) return;
        pending = Buffer.concat([pending,typeof chunk==='string' ? Buffer.from(chunk) : chunk]);
        // Cap both line length and queued work. Disconnect clients that
        // produce a backlog instead of letting the main process accumulate it.
        if (pending.length>128*1024) return socket.destroy();
        let index;
        while ((index=pending.indexOf(10))>=0) {
          if (index>16*1024) return socket.destroy();
          const line = new TextDecoder('utf-8',{fatal:true}).decode(pending.subarray(0,index)).trim();
          pending = pending.subarray(index+1);
          if (!this.authorized) {
            if (!/^[a-f0-9]{64}$/.test(line) || !timingSafeEqual(expected,Buffer.from(line,'hex')))
              return socket.destroy();
            this.authorized = socket;
            socket.setTimeout(0);
            continue;
          }
          if (this.authorized!==socket || !this.live()) return socket.destroy();
          if (!line) continue;
          if (Date.now()>=this.nextWindow) {
            this.nextWindow=Date.now()+60_000;
            this.requests=0;
          }
          if (++this.requests>180 || socket.writableLength>1024*1024) return socket.destroy();
          const result = protocol.reply(line);
          if (result instanceof Promise) void result.then(send).catch(()=>socket.destroy());
          else send(result);
        }
        if (pending.length>16*1024) socket.destroy();
      } catch { socket.destroy(); }
    });
  }

  close() {
    if (this.revoked) return;
    this.revoked = true;
    this.discard();
    this.session.revoke();
    this.secret.fill(0);
    this.authorized = undefined;
    for (const socket of this.clients) socket.destroy();
    this.clients.clear();
    const tidy = ()=>{
      if (this.directory) {
        try { fs.rmdirSync(this.directory); } catch { /* Never remove unexpected entries. */ }
      }
    };
    if (this.server.listening) this.server.close(tidy);
    else tidy();
  }
}
