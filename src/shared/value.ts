import type { estimate, Region } from '../core/value';

export type OnlinePriceSource = 'steam' | 'itad' | 'itad-steam';
export type PriceSource = OnlinePriceSource | 'file';
export type PriceScope = 'owned' | 'untouched';
export type PriceAction =
  | { op:'read' | 'file' | 'clear'; region:Region; belowHours?:number }
  | { op:'cancel' }
  | { op:'query'; region:Region; source:OnlinePriceSource; scope:PriceScope; ids:number[]; belowHours?:number; key?:string };
export type PriceReport = ReturnType<typeof estimate> & {
  source: PriceSource; label:string; scope:PriceScope; family: number; unknownTime: number;
  /** Original limit for a partial online request, even when reclassifying a cached feed. */
  queriedBelowHours?: number;
};
export type PriceProgress = { profile: number; stage:'lookup' | 'prices' | 'storelow'; current:number; total:number };
