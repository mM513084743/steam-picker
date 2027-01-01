/*
 * Standalone lab, React SPA and native CSS. Use renderer theme tokens.
 * Grayscale hierarchy: selected date/result first (24/32, 700), scope and
 * controls second (14/16, 600), evidence and limits last (12/14, 400).
 * At most one filled primary action per experiment. Group gaps 8/16/24/32.
 * Forest defaults bg #121316, panel #202125, text #f6f6f7, accent #ffc767.
 * Six validated palettes, 12px default radius. No client styling overrides.
 */
import { type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { catalog } from '../../../tests/lab/catalog';
import type { vaultDemo } from '../../../tests/lab/vaultDemo';
import type { forecasts } from '../../../tests/lab/forecasts';
import type { yearbook } from '../../../tests/lab/yearbook';
import type { artwork, packs } from '../../../tests/lab/skins';

export type Data = {
  forecasts: ReturnType<typeof forecasts>;
  vault: Awaited<ReturnType<typeof vaultDemo>>;
  bundles: Record<string, string>;
  book: Awaited<ReturnType<typeof yearbook>>;
  themes: ReturnType<typeof packs>;
  art: ReturnType<typeof artwork>;
};
export const data: Data = JSON.parse(document.getElementById('samples')!.textContent!);
export const games = catalog();
export const nameOf = (appid: number) => games.find((g) => g.appid === appid)?.name ?? 'AppID ' + appid;
export const cloudLabels = { yes: '支持', no: '确认无', unknown: '未知' };
export function Options<T extends string>({
  label,
  value,
  items,
  change,
}: {
  label: string;
  value: T;
  items: readonly (readonly [T, string])[];
  change: (v: T) => void;
}) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {items.map(([id, name]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => change(id)}>
          {name}
        </button>
      ))}
    </div>
  );
}
export function Section({
  title,
  action,
  children,
  className = '',
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={'block ' + className}>
      {title && (
        <div className="bar">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
export function Note({ children }: { children: ReactNode }) {
  return (
    <div className="note">
      <Info size={16} aria-hidden />
      <span>{children}</span>
    </div>
  );
}
export function Figures({ items }: { items: [string, ReactNode, ReactNode?][] }) {
  return (
    <div className="figures">
      {items.map(([name, value, hint]) => (
        <div key={name}>
          <span>{name}</span>
          <strong>{value}</strong>
          {hint && <small>{hint}</small>}
        </div>
      ))}
    </div>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="empty" role="status">
      {children}
    </p>
  );
}
export const rate = (n: number, total: number) => (total ? ((n / total) * 100).toFixed(1) + '%' : '—');
export function Measure({ n, of }: { n: number; of: number }) {
  return (
    <div className="measure">
      <i aria-hidden>
        <b style={{ width: rate(n, of) }} />
      </i>
      {rate(n, of)}
    </div>
  );
}
export function Check({
  label,
  active,
  onChange,
  disabled = false,
}: {
  label: string;
  active: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="check">
      <input
        type="checkbox"
        disabled={disabled}
        checked={active}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}
