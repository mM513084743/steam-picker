// Only the desktop host can implement launch. The lab and read-only engine
// share the four data permissions, never an action or a path to the shell.
export const assistantOptions = [
  {id:'activity',label:'游玩与归属',detail:'时长、归属和久未游玩的推荐',libraryOnly:false},
  {id:'installation',label:'安装与磁盘',detail:'安装状态和占用空间，不含路径',libraryOnly:false},
  {id:'groups',label:'游戏分组',detail:'分组编号和成员，不含组名',libraryOnly:true},
  {id:'draw',label:'模拟抽选',detail:'按偏好和冷却试抽，不写入历史',libraryOnly:true},
  {id:'launch',label:'请求启动游戏',detail:'仅限已完整安装的游戏，每次由你确认',libraryOnly:false},
] as const;
export type AssistantRight = typeof assistantOptions[number]['id'];
export type AssistantAccess = {target:'library'|number; rights:AssistantRight[]};
export type AssistantAction =
  | { op:'status'|'clear-log'|'disable' }
  | ({ op:'grant'; label:string } & AssistantAccess)
  | { op:'revoke'|'copy'; id:string };
export type AssistantClient = AssistantAccess & {
  id:string; label:string; games:number; created:number; connected:boolean;
};
export type AssistantLog = {
  label:string; tool:string; status:'ok'|'denied'|'invalid'|'missing'|'cancelled'|'failed'; at:number;
};
export type AssistantStatus = {clients:AssistantClient[]; log:AssistantLog[]; message?:string};
