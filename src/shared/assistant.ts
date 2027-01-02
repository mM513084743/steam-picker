// Only the desktop host handles actions. The lab remains read-only.
export const assistantOptions = [
  {id:'activity',label:'游玩与归属',detail:'时长、归属和久未游玩的推荐',libraryOnly:false},
  {id:'installation',label:'安装与磁盘',detail:'安装状态和占用空间，不含路径',libraryOnly:false},
  {id:'groups',label:'游戏分组',detail:'分组编号和成员，不含组名',libraryOnly:true},
  {id:'draw',label:'模拟抽选',detail:'按偏好和冷却试抽，不写入历史',libraryOnly:true},
  {id:'launch',label:'请求启动游戏',detail:'仅限已完整安装的游戏，每次由你确认',libraryOnly:false},
  {id:'modInfo',label:'模组开发资料',detail:'只读版本号、开发商及商店功能，不含文件路径',libraryOnly:false},
  {id:'autoMod',label:'自动制作并安装',detail:'实验性 · 含模组资料，可写入，不可删除。断开即失效',libraryOnly:false},
  {id:'modAssistant',label:'AI 单机模组助手',detail:'含模组资料和选定设置，写入前由你确认',libraryOnly:false},
  {id:'full',label:'完全权限（实验性）',detail:'含模组资料。连接期间不限时，可反复免确认启动，断开即失效',libraryOnly:false},
  {id:'proposeGroup',label:'提议动态分组',detail:'你核对规则和名单后才能新建分组',libraryOnly:true},
  {id:'proposePool',label:'提议临时卡池',detail:'你点抽卡才会抽取并记入历史',libraryOnly:true},
] as const;

export type ProposalRef = {ticket:string;kind:'group'|'pool';expires:number};
export type ProposalReview = ProposalRef & {
  id:string; label:string; summary:string; ids:number[]; excluded:string[]; blocked?:string;
};
export type AssistantRight = typeof assistantOptions[number]['id'];
export type AssistantAccess = {target:'library'|number; rights:AssistantRight[]};
export type AssistantAction =
  | { op:'status'|'clear-log'|'disable' }
  | ({ op:'grant'; label:string } & AssistantAccess)
  | { op:'review'|'dismiss'|'accept'; id:string; ticket:string }
  | { op:'mod-apply'|'mod-dismiss';id:string;ticket:string }
  | { op:'mod-local-restore';appid?:number }
  | { op:'mod-restore';id:string }
  | { op:'revoke'|'copy'|'copy-dsh'; id:string };
export type AssistantClient = AssistantAccess & {
  id:string; label:string; games:number; created:number; connected:boolean;
  mod?:{appid:number;mode:'ini'|'mod'|'stack';ticket?:string;restore:boolean};
  pending?:ProposalRef;
};
export type AssistantLog = {
  label:string; tool:string; status:'ok'|'denied'|'invalid'|'missing'|'cancelled'|'failed'; at:number;
};
export type AssistantStatus = {clients:AssistantClient[]; log:AssistantLog[]; message?:string;
  review?:ProposalReview; drawIds?:number[];
};
