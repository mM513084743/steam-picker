export type ImageAction =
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
