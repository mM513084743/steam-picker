import { memo, type ReactNode } from 'react';
import type { PoolId } from '../lib/poolBanner';

// The background and title share a scene, but scale independently of the poster grid.
const motifs: Record<PoolId, ReactNode> = {
  any: <>
    <circle cx="115" cy="120" r="140" stroke="currentColor" strokeWidth="1" strokeDasharray="4 6" />
    <circle cx="115" cy="120" r="96" stroke="currentColor" strokeWidth="1" />
    <path d="M115 8v224M3 120h224" stroke="currentColor" strokeWidth="0.7" opacity="0.5" />
  </>,
  stock: <>
    <path d="M24 0v406M390 0v406" stroke="currentColor" strokeDasharray="6 6" strokeWidth="1.2" />
    <text x="58" y="340" fill="currentColor" fontFamily="monospace" fontSize="78" fontWeight="900" opacity="0.16">0.0 HRS</text>
  </>,
  relax: <>
    <circle cx="90" cy="95" r="78" fill="currentColor" opacity="0.18" />
    <circle cx="230" cy="180" r="46" fill="currentColor" opacity="0.14" />
    <path d="M20 260 Q140 210 270 255 T430 230" stroke="currentColor" strokeWidth="1.5" opacity="0.5" />
  </>,
  story: <>
    <path d="M0 340 Q90 250 180 310 T380 270 L440 406 L0 406 Z" fill="currentColor" opacity="0.22" />
    <path d="M40 370 Q150 285 260 340 T440 310 L440 406 L0 406 Z" fill="currentColor" opacity="0.16" />
  </>,
  fast: <>
    <path d="M-20 280 L380 20 M-20 320 L420 40 M20 380 L440 110" stroke="currentColor" strokeWidth="2.2" opacity="0.45" />
    <polygon points="20,40 180,10 155,34 0,64" fill="currentColor" opacity="0.16" />
  </>,
  brain: <>
    <defs>
      <pattern id="pool-tactical-grid" width="28" height="28" patternUnits="userSpaceOnUse">
        <path d="M28 0H0v28" stroke="currentColor" strokeWidth="0.8" />
      </pattern>
    </defs>
    <rect width="360" height="406" fill="url(#pool-tactical-grid)" opacity="0.45" />
    <circle cx="290" cy="110" r="36" stroke="currentColor" strokeWidth="1.2" />
  </>,
  daily_fortune: <>
    <rect x="30" y="30" width="280" height="280" transform="rotate(45 170 170)" stroke="currentColor" strokeWidth="1.2" opacity="0.35" />
    <circle cx="80" cy="80" r="2" fill="#fde047" />
    <circle cx="240" cy="60" r="2.5" fill="#fde047" />
    <circle cx="190" cy="240" r="2" fill="#fde047" />
  </>,
  custom_collection: <>
    <rect x="18" y="18" width="380" height="370" rx="6" stroke="currentColor" strokeWidth="1" strokeDasharray="2 4" opacity="0.45" />
  </>,
  explore: <>
    <path d="M-10 90 Q110 40 200 120 T420 80" stroke="currentColor" strokeWidth="1.2" />
    <path d="M-10 140 Q130 90 220 175 T430 130" stroke="currentColor" strokeWidth="1.2" />
    <path d="M-10 195 Q140 150 250 230 T430 185" stroke="currentColor" strokeWidth="1.2" />
  </>,
  build: <>
    <path d="M40 0v406M0 80h400M0 320h400" stroke="currentColor" strokeWidth="0.9" opacity="0.45" />
    <path d="M56 320v-12M76 320v-7M96 320v-12M116 320v-7M136 320v-12M156 320v-7" stroke="currentColor" strokeWidth="1.2" />
  </>,
  round: <>
    <path d="M60 220 C60 140 160 140 200 220 C240 300 340 300 340 220 C340 140 240 140 200 220 C160 300 60 300 60 220 Z" stroke="currentColor" strokeWidth="2" opacity="0.32" />
  </>,
  rediscover: <>
    <rect x="44" y="44" width="300" height="220" stroke="currentColor" strokeWidth="1" opacity="0.35" />
    <path d="M44 80h300M44 228h300" stroke="currentColor" strokeWidth="0.8" opacity="0.3" />
  </>,
  coop: <>
    <circle cx="140" cy="180" r="84" stroke="currentColor" strokeWidth="2" opacity="0.32" />
    <circle cx="230" cy="180" r="84" stroke="currentColor" strokeWidth="2" opacity="0.32" />
  </>,
  ready: <>
    <path d="M0 100h380M0 140h320M0 180h260" stroke="currentColor" strokeWidth="1" strokeDasharray="12 6" opacity="0.35" />
  </>,
  hard: <>
    <circle cx="90" cy="310" r="2.5" fill="#fb923c" />
    <circle cx="150" cy="260" r="2" fill="#fde047" />
    <circle cx="240" cy="290" r="3" fill="#ef4444" />
    <circle cx="300" cy="220" r="2" fill="#fb923c" />
  </>,
};

export const PoolMotif = memo(function PoolMotif({ id }: { id: PoolId }) {
  return <svg className="scene-bg-svg" viewBox="0 0 440 406" fill="none" aria-hidden="true">
    {motifs[id]}
  </svg>;
});

const titles: Record<PoolId, (heading: ReactNode, officer?: string) => ReactNode> = {
  any: heading => <>
    <svg aria-hidden="true" className="art-ornament" viewBox="0 0 100 100" fill="none">
      <circle cx="50" cy="50" r="44" stroke="#f5c249" strokeWidth="1.2" strokeDasharray="3 4" />
      <path d="M50 4L54 46L96 50L54 54L50 96L46 54L4 50L46 46Z" fill="#f5c249" opacity="0.28" />
    </svg>
    {heading}
    <span aria-hidden="true" className="art-stamp">归藏</span>
  </>,
  stock: heading => <>
    {heading}
    <span aria-hidden="true" className="stamp-overdue">逾期未玩</span>
    <div aria-hidden="true" className="receipt-rule">BILL #00H · PAID IN FULL · 立即兑现</div>
  </>,
  relax: heading => <>
    {heading}
    <span aria-hidden="true" className="leaf-pill">悠然</span>
    <svg aria-hidden="true" className="breeze-svg" viewBox="0 0 260 22" fill="none">
      <path d="M4 14 Q70 2 140 12 T254 8" stroke="#4ade80" strokeWidth="2" strokeLinecap="round" />
    </svg>
  </>,
  story: heading => <>
    {heading}
    <span aria-hidden="true" className="red-chop">入戏</span>
    <svg aria-hidden="true" className="ink-mount" viewBox="0 0 270 36" fill="none">
      <path d="M2 30 Q54 6 112 22 T218 10 Q245 18 268 28" stroke="#2dd4bf" strokeWidth="2.2" strokeLinecap="round" opacity="0.85" />
    </svg>
  </>,
  fast: heading => <>
    {heading}
    <svg aria-hidden="true" className="slash-svg" viewBox="0 0 270 54" fill="none">
      <path d="M6 46 L256 6" stroke="#ffffff" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M18 48 L264 11" stroke="#38bdf8" strokeWidth="1.4" opacity="0.85" />
    </svg>
    <span aria-hidden="true" className="volt-tag">高能</span>
  </>,
  brain: heading => <>
    <div className="art-frame">
      {heading}
      <div aria-hidden="true" className="coord-badge">SEC·06<br />SOLVER</div>
    </div>
  </>,
  daily_fortune: (heading, officer) => <>
    <svg aria-hidden="true" className="diamond-bg" viewBox="0 0 80 80" fill="none">
      <rect x="14" y="14" width="52" height="52" transform="rotate(45 40 40)" fill="#b42318" stroke="#fde047" strokeWidth="1.5" opacity="0.72" />
    </svg>
    {heading}
    <span aria-hidden="true" className="talisman">{officer ? officer + '日' : '大吉'}</span>
  </>,
  custom_collection: heading => <>
    <svg aria-hidden="true" className="wax-seal" viewBox="0 0 50 50" fill="none">
      <circle cx="25" cy="25" r="22" fill="#9f1239" stroke="#fda4af" strokeWidth="1.6" />
      <circle cx="25" cy="25" r="16" stroke="#fecdd3" strokeWidth="1" strokeDasharray="2 2" />
      <text x="25" y="29" textAnchor="middle" fill="#fff1f2" fontSize="11" fontWeight="900">亲选</text>
    </svg>
    {heading}
  </>,
  explore: heading => <>
    {heading}
    <svg aria-hidden="true" className="compass-svg" viewBox="0 0 48 48" fill="none">
      <circle cx="24" cy="24" r="20" stroke="#38bdf8" strokeWidth="1.4" />
      <polygon points="24,6 28,24 24,42 20,24" fill="#38bdf8" opacity="0.75" />
      <circle cx="24" cy="24" r="3" fill="#fff" />
    </svg>
  </>,
  build: heading => <>
    {heading}
    <div aria-hidden="true" className="hazard-bar" />
  </>,
  round: heading => <>
    {heading}
    <span aria-hidden="true" className="inf-badge">∞</span>
  </>,
  rediscover: heading => <>
    <div aria-hidden="true" className="film-strip" />
    {heading}
    <div aria-hidden="true" className="film-strip" />
  </>,
  coop: heading => <>
    {heading}
    <span aria-hidden="true" className="coop-badge">CO-OP ×4</span>
  </>,
  ready: heading => <>
    {heading}
    <span aria-hidden="true" className="ready-led">
      <span className="ready-dot" />READY
    </span>
  </>,
  hard: heading => <>
    {heading}
    <div aria-hidden="true" className="ember-line" />
  </>,
};

export function PoolTitle({ id, name, officer }: { id?: PoolId; name: string; officer?: string }) {
  const heading = <h2 className="art-title" title={id ? undefined : name}>{name}</h2>;
  return (
    <div className={'pool-title art-lockup lockup-' + (id ?? 'user')} aria-live="polite">
      {id ? titles[id](heading, officer) : heading}
    </div>
  );
}
