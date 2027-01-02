export type AssistantAction =
  | { op:'status'|'clear-log'|'disable' }
  | { op:'grant'; label:string; personal:boolean }
  | { op:'revoke'|'copy'; id:string };
export type AssistantClient = {
  id:string; label:string; personal:boolean; games:number; created:number; connected:boolean;
};
export type AssistantLog = { label:string; tool:string; status:'ok'|'denied'|'invalid'|'missing'; at:number };
export type AssistantStatus = {clients:AssistantClient[]; log:AssistantLog[]; message?:string};
