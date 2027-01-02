import type { estimate, Region } from '../core/value';

export type OnlinePriceSource = 'steam' | 'itad' | 'itad-steam';
export type PriceSource = OnlinePriceSource | 'file';
export type PriceScope = 'owned' | 'untouched';
export type PriceAction =
  | { op:'read' | 'clear'; region:Region }
  | { op:'cancel' }
  | { op:'file'; region:Region }
  | { op:'query'; region:Region; source:OnlinePriceSource; scope:PriceScope; ids:number[]; key?:string };
export type PriceReport = ReturnType<typeof estimate> & {
  source: PriceSource; label:string; scope:PriceScope; family: number; unknownTime: number;
};
export type PriceProgress = { profile: number; stage:'lookup' | 'prices' | 'storelow'; current:number; total:number };
