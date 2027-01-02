import type { IpcMainInvokeEvent, WebContents, WebFrameMain } from 'electron';
import { EVENTS } from '../shared/channels';
import type { AppContext } from './context';

// A reload can reuse both WebContents and its main frame. A resync can keep
// the same profile ID. Neither may carry an earlier approval into a new session.
export class ToolSession {
  private sender?: WebContents;
  private frame?: WebFrameMain;
  private generation = 0;
  private handlingGame = false;

  get gameBusy() { return this.handlingGame; }

  // A profile reset revokes the authorizations, but does not release this
  // lock until pending dialog / save I/O has actually stopped.
  async withGameLock<T>(work:()=>Promise<T>):Promise<T> {
    if (this.handlingGame) throw Error('正在处理存档或启动请求，请稍候');
    this.handlingGame = true;
    try { return await work(); }
    finally { this.handlingGame = false; }
  }

  private readonly cleanup: Array<() => void> = [];

  constructor(private readonly ctx: AppContext) {
    ctx.db.onProfileInvalidated(() => {
      this.reset();
      // A closing window must not prevent the database transaction.
      try { ctx.emit(EVENTS.profileReset, null); } catch { /* window closed */ }
    });
  }

  onReset(cleanup: () => void) {
    this.cleanup.push(cleanup);
  }

  private reset() {
    this.generation++;
    for (const clear of this.cleanup) clear();
  }

  enter({sender, senderFrame}: IpcMainInvokeEvent, message: string) {
    const win = this.ctx.getMainWindow();
    if (!win || win.isDestroyed() || !senderFrame || sender !== win.webContents ||
        sender.isDestroyed() || senderFrame !== sender.mainFrame) throw Error(message);
    if (this.frame && (this.sender !== sender || this.frame !== senderFrame)) this.reset();
    this.frame = senderFrame;
    if (this.sender !== sender) {
      this.sender = sender;
      const leave = () => {
        // Late events from an older window must not affect the new one.
        if (this.sender !== sender) return;
        this.frame = undefined;
        this.reset();
      };
      sender.on('did-navigate', leave);
      sender.on('render-process-gone', leave);
      sender.once('destroyed', () => {
        leave();
        if (this.sender === sender) this.sender = undefined;
      });
    }
    const start = this.generation;
    const current = () => start === this.generation && this.ctx.getMainWindow() === win &&
      !win.isDestroyed() && !sender.isDestroyed() && sender.mainFrame === senderFrame;
    return {win, current};
  }
}
