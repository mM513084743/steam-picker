import type { estimate, Region } from '../core/value';

export type PriceSource = 'steam' | 'itad' | 'file';
export type PriceScope = 'owned' | 'untouched';
export type PriceAction =
  | { op:'read' | 'clear'; region:Region }
  | { op:'cancel' }
  | { op:'file'; region:Region }
  | { op:'query'; region:Region; source:'steam'|'itad'; scope:PriceScope; ids:number[]; key?:string };
export type PriceReport = ReturnType<typeof estimate> & {
  source: PriceSource; label:string; scope:PriceScope; family: number; unknownTime: number;
};
export type PriceProgress = { profile: number; stage:'lookup' | 'prices'; current:number; total:number };
