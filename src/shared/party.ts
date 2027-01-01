import type { Share, Squad } from '../core/party';

export type PartyAction =
  | { op:'load'|'clear'|'import' }
  | { op:'save'; squad:Squad }
  | { op:'export'; preview:Share; installed:boolean; minutes:boolean };
export type PartyResult = {squad?:Squad; list?:Share; saved?:boolean; exported?:boolean};
