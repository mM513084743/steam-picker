import type { CloudSupport } from '../core/cloud';

export type SaveScope = 'all' | 'no-cloud' | 'selected';
export type SaveCommand =
  | { op: 'list' }
  | { op: 'pick' | 'locate' | 'forget' | 'versions'; appid: number }
  | { op: 'scan'; scope: SaveScope; selected?: number[] }
  | { op: 'backup' | 'restore' | 'cancel'; ticket: string }
  | { op: 'preview' | 'reveal'; appid: number; version: string };
export type SaveRow = {
  appid: number;
  cloud: CloudSupport;
  folders: string[];
  status: 'idle' | 'ready' | 'saved' | 'failed' | 'skipped';
  count?: number;
  bytes?: number;
  names?: string[];
  reason?: string;
};
export type SaveVersion = {
  id: string; kind: 'save' | 'rollback'; savedAt: number; pending: boolean;
};
export type SaveReply = {
  rows: SaveRow[];
  message?: string;
  ticket?: string;
  versions?: { appid: number; items: SaveVersion[] };
  preview?: {
    appid: number; version: string; bytes: number; rollbackBytes: number;
    overwrite: string[]; create: string[]; remove: string[];
  };
};
