/** Only a main-process preview can be saved. No path, message or file content crosses into the writer. */
export const diagnosticLimit = 30;

// Keep both the main window and the startup fallback explicit before any file picker.
export const diagnosticPrivacy = {
  title: '请先核对下方内容，再决定是否导出。抽选器不会自动上传。',
  fields: '报告只含版本、系统类型与架构、出错时间、环节和错误码。不含账号、密码、验证码、Cookie、API Key、游戏库、文件路径或报错原文。',
  sharing: '时间和操作可能透露使用习惯。请选择私人文件夹，网盘可能自动同步。反馈时请勿附上登录截图、游戏库快照或数据库。',
};

export interface DiagnosticPreview {
  token: string;
  text: string;
  count: number;
  cleanupPending: boolean;
  storage: 'local' | 'memory' | 'unreadable';
  scope: 'profile' | 'device';
}

export type DiagnosticResult =
  | { status: 'saved' | 'cleared' | 'canceled' }
  | { status: 'busy' | 'expired' | 'exists' | 'invalid' | 'failed' };

export interface DiagnosticApi {
  previewDiagnostics(): Promise<DiagnosticPreview>;
  saveDiagnostics(token: string): Promise<DiagnosticResult>;
  clearDiagnostics(token: string): Promise<DiagnosticResult>;
  reportInterfaceError(kind: 'exception' | 'promise' | 'notice'): Promise<void>;
}
