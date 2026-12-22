export type ImageAction =
  | 'duplicates'
  | 'dedupe'
  | 'autoDedupe'
  | 'scan'
  | 'sync'
  | 'status'
  | 'all'
  | 'retry'
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'clean'
  | 'clear'
  | 'later'
  | 'demand'
  | 'auto'
  | 'restart';
export interface ImageStatus {
  autoDedupe: boolean;
  duplicates?: { count: number; bytes: number; kept: number; removed: number; freed: number };
  steamFound: boolean;
  steamSlots: number;
  appSlots: number;
  steamFiles: number;
  steamBytes: number;
  total: number;
  complete: number;
  counts: number[];
  bytes: number;
  files: number;
  unused: number;
  failed: number;
  missing: number;
  pending: number;
  speed: number;
  eta: number;
  phase: 'idle' | 'running' | 'paused' | 'space' | 'offline' | 'disk';
  auto: boolean;
  restart: boolean;
  prompt: boolean;
}
