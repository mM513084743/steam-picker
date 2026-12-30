import { memo, type ReactNode } from 'react';
import type { PoolId } from '../lib/poolBanner';

// Original line art in one 680 × 560 drawing space. It is decorative and never
// participates in layout, hit testing or the Steam cover loading path.
const ticks = (count: number, render: (i: number) => ReactNode) =>
  Array.from({ length: count }, (_, i) => render(i));

function Star({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return <path transform={`translate(${x} ${y}) scale(${size})`} fill="currentColor" stroke="none"
    d="M0-12Q1-1 9 0Q1 1 0 12Q-1 1-9 0Q-1-1 0-12Z" />;
}

function Astrolabe() {
  return <>
    <g transform="translate(263 264) rotate(-22)">
      {[130, 200, 232, 238, 285, 340].map(r => <circle key={r} r={r} opacity={r === 232 ? 1 : .62} />)}
      <circle r="207" strokeDasharray="1 6" strokeWidth="2" />
      <circle r="272" strokeDasharray="1 14" strokeWidth="2" />
      {ticks(72, i => <path key={i} transform={`rotate(${i * 5})`} d={i % 6 ? 'M0-232v6' : 'M0-238v25'} />)}
      <path d="M0-308V308M-320 0H320M-199-199L199 199M199-199L-199 199" opacity=".44" />
      <ellipse rx="352" ry="124" />
      <ellipse rx="352" ry="118" strokeDasharray="3 8" />
      <path d="M-232 0L-49-49L0-232L49-49L232 0L49 49L0 232L-49 49Z" opacity=".45" />
    </g>
    <g strokeWidth="1.5">
      <path d="M12 150L80 116L139 126L170 94M337 112L395 73L463 92L507 45M294 445L352 425L421 464L456 428L527 412" strokeDasharray="2 3" />
      <circle cx="395" cy="73" r="11" /><circle cx="421" cy="464" r="16" />
      <circle cx="421" cy="464" r="9" /><circle cx="80" cy="116" r="6" />
    </g>
    {[[12,150],[80,116],[139,126],[170,94],[337,112],[395,73],[463,92],[507,45],[294,445],[352,425],[421,464],[456,428],[527,412]]
      .map(([x,y], i) => <Star key={x} x={x} y={y} size={i % 3 === 1 ? 1.15 : .58}/>)}
    {ticks(64, i => <circle key={i} cx={(i * 103 + 23) % 599} cy={(i * i * 17 + 37) % 559}
      r={i % 4 ? .9 : 1.8} fill="currentColor" stroke="none" />)}
  </>;
}

const art: Record<PoolId, () => ReactNode> = {
  any: () => <Astrolabe />,
  stock: () => <g transform="rotate(-12 290 265)">
    <path d="M54-12H500V70a17 17 0 0 0 0 34v315a17 17 0 0 0 0 34v124H54V453a17 17 0 0 0 0-34V104a17 17 0 0 0 0-34Z" strokeWidth="2" />
    <path d="M54 87H500M54 436H500M80 125H474M80 385H474" strokeDasharray="8 6" />
    <path d="M88 149H294M88 165H213M88 349H306M88 365H227M330 149H469V366H330Z" />
    <g transform="translate(90 458)">
      {ticks(68, i => <path key={i} d={`M${i * 4} 0v55`} strokeWidth={1 + (i * i + i) % 3} />)}
    </g>
    <circle cx="424" cy="481" r="34" /><circle cx="424" cy="481" r="27" />
    <path d="M410 483l10 10 22-25" strokeWidth="4" />
  </g>,
  relax: () => <>
    {ticks(12, i => <path key={i} transform={`translate(0 ${i * 7})`}
      d="M-40 277C80 250 176 460 348 377S451 112 710 136" strokeWidth={i % 4 === 0 ? 2 : .8} />)}
    <path d="M-5 152C116 81 277 165 329 111C366 73 322 51 309 76C298 96 317 103 335 88M-14 136C88 56 242 149 281 112" />
    {[[107,108],[383,106],[436,377],[163,461],[517,244],[284,404]].map(([x,y], i) =>
      <g key={x} transform={`translate(${x} ${y}) rotate(${i * 43})`}>
        <path d="M0 0Q-30-22-9-49Q18-22 0 0Z" fill="currentColor" fillOpacity=".45" />
        <path d="M0 9Q-8-8-9-36" />
      </g>)}
  </>,
  story: () => <>
    <circle cx="393" cy="122" r="56" fill="#dc5a37" stroke="none" />
    {ticks(4, i => <g key={i} transform={`translate(${-35 * i} ${i * 37})`}>
      <path d="M-10 363L61 308L80 310L126 274L149 281L194 242L250 270L283 252L319 260L392 182L413 192L443 165L469 178L516 134L557 149L612 91L682 145L824 172V670H-10Z"
        fill="currentColor" fillOpacity={.13 + i * .08} />
      <path d="M280 305L348 284L397 203M378 283L436 241L445 183M459 264L514 151L510 216L576 149M75 360Q251 389 464 348" />
    </g>)}
    <path d="M21 392Q162 379 228 398T446 402M30 425Q260 441 453 418M278 108q10-5 15 4q6-14 19-11M240 125q7-5 11 3q6-11 16-8" strokeWidth="2" />
  </>,
  fast: () => <g transform="skewX(-29)">
    {ticks(11, i => <path key={i} d={`M${i * 66 + 60} -10l${-i * 4} 580`}
      strokeWidth={i % 3 === 0 ? 8 : 1} strokeDasharray="195 12 38 18" />)}
    <path fill="#fff" stroke="none" d="M383 569L570-32L534 146L525 164ZM106 560L256 16L238 131L222 161ZM553 571L737-39L659 281Z" />
    <path d="M320 568L515-32M77 571L224-28M609 545L762 26" stroke="#ff455d" strokeWidth="5" />
  </g>,
  brain: () => <g transform="translate(45 36)">
    {ticks(12, i => <path key={i} d={`M0 ${i * 44}H484M${i * 44} 0V484`} opacity=".63" />)}
    {[[1,3],[2,8],[8,2],[9,3],[8,8],[9,7],[6,9],[4,2]].map(([x,y], i) =>
      <circle key={i} cx={x * 44} cy={y * 44} r="15" strokeWidth="2" fill={i % 2 ? 'none' : 'currentColor'} />)}
    <path d="M367 74h-30v29m44 14v30h30M0 30V0H30m420 0h34v30M0 450v34h30m420 0h34v-34" strokeWidth="3" />
    <path d="M88 352L352 88L396 132V308L352 352" strokeDasharray="4 6" strokeWidth="2"/>
  </g>,
  daily_fortune: () => <g transform="translate(270 264) rotate(45)">
    {[220, 202, 187, 151, 138, 78].map((size, i) => <rect key={size} x={-size} y={-size} width={size * 2} height={size * 2}
      stroke={i % 2 ? '#dba349' : 'currentColor'} strokeWidth={i % 2 ? 4 : 2} />)}
    {ticks(4, i => <g key={i} transform={`rotate(${i * 90})`}><path strokeWidth="3" d="M-177-105v-72h72v49h-29v-22h12M-159-75v-82h24" />
      <Star x={-154} y={-154} size={1.5} /></g>)}
  </g>,
  custom_collection: () => <g transform="translate(273 276)">
    <circle r="218" /><circle r="228" strokeDasharray="2 4" strokeWidth="4" />
    {ticks(32, i => <path key={i} transform={`rotate(${i * 11.25})`} d="M0-158Q-75-226 0-255Q75-226 0-158Z" />)}
    <path d="M-268-174v332M-260-174v332M268-174v332M260-174v332M-180-220H180M-180 220H180" />
    <Star x={0} y={-220} size={2} /><Star x={0} y={220} size={2} />
  </g>,
  explore: () => <>
    {ticks(14, i => <path key={i} transform={`translate(${15 * i} ${8 * i}) scale(${1 - i * .036})`}
      d="M-44-40Q-46 102 95 123T180 284Q77 386 201 452T432 418C492 354 402 246 546 175S693 24 680-28Z" />)}
    <g transform="translate(392 395) rotate(23)" strokeWidth="2">
      <circle r="88" /><circle r="79" strokeDasharray="1 6" strokeWidth="5" />
      <path d="M-106 0H106M0-106V106M-59-59L59 59M-59 59L59-59"/>
      <path d="M0-79L17 0L0 79L-17 0Z" /><path d="M0-79V0H-17ZM0 79V0H17Z" fill="currentColor" />
    </g>
  </>,
  build: () => <>
    {ticks(24, i => <path key={i} d={`M0 ${i * 25}H680M${i * 25} 0V560`} opacity=".4" />)}
    {ticks(54, i => <path key={i} d={`M${i * 10 + 5} 113v${i % 5 ? 6 : 16}M${i * 10 + 5} 434v-${i % 5 ? 6 : 16}`} />)}
    <path d="M0 113H543M0 434H543M45 92V454M485 92V454M48 386H316V291H395V151H516M117 350V184L208 135L300 184V350Z" strokeWidth="2" />
    <path d="M40 128L491 420M40 420L491 128" strokeDasharray="8 6" />
    <circle cx="395" cy="291" r="50" /><circle cx="395" cy="291" r="42" />
  </>,
  round: () => <g transform="rotate(-19 268 272)">
    {ticks(9, i => <path key={i} transform={`translate(${i * -10} ${i * -11}) scale(${1 + i * .04})`}
      d="M262 277C97-11-33 184 18 307S201 396 262 277S463 35 510 232S356 453 262 277Z"
      strokeWidth={i % 4 === 0 ? 3 : 1} />)}
    <Star x={437} y={115} size={2} /><Star x={119} y={404} size={1.5} />
  </g>,
  rediscover: () => <g transform="rotate(-7 265 280)">
    {ticks(2, i => <g key={i} transform={`translate(0 ${60 + 385 * i})`}>
      <path d="M-40 0H702M-40 49H702" strokeWidth="2" />
      {ticks(21, j => <rect key={j} x={j * 34 - 24} y="14" width="20" height="21" rx="3" fill="currentColor" />)}
    </g>)}
    <path d="M41 108V445M486 108V445M500 108V445" strokeWidth="4" />
    <circle cx="265" cy="277" r="142" /><circle cx="265" cy="277" r="132" />
    <path d="M50 277H478M265 112V445" />
  </g>,
  coop: () => <g transform="rotate(-22 263 265)">
    {ticks(3, i => <g key={i} strokeWidth={i === 1 ? 12 : 2}>
      <circle cx="154" cy="264" r={137 + i * 17} />
      <circle cx="370" cy="264" r={137 + i * 17} />
    </g>)}
    <path d="M98 265H210M154 209V321M337 228L403 300M337 300L403 228" strokeWidth="15" strokeLinecap="round" />
    <Star x={237} y={72} size={2} /><Star x={290} y={462} size={3} />
  </g>,
  ready: () => <>
    <path d="M49 181V98h84m298 0h84v83M49 379v83h84m298 0h84v-83" strokeWidth="4" />
    <path d="M0 125H580M0 437H580M0 280H580M284 87V476" strokeDasharray="12 8" />
    {ticks(21, i => <path key={i} d={`M60 ${i * 14 + 142}h${i % 5 ? 6 : 20}M504 ${i * 14 + 142}h-${i % 5 ? 6 : 20}`} />)}
    <circle cx="284" cy="280" r="167" strokeDasharray="2 12" strokeWidth="6" />
    <circle cx="284" cy="280" r="151" strokeDasharray="128 56" />
  </>,
  hard: () => <>
    <path d="M3 383L152 363L243 368L326 341L431 344L489 329L668 314M30 387L216 369L334 365L416 342L559 338" strokeWidth="2" />
    <path d="M-21 385L218 346L261 356L450 327L610 329L409 345L333 354L250 355Z" fill="currentColor" />
    {ticks(64, i => <path key={i} transform={`translate(${(i * 97) % 575} ${(i * 127) % 395 + 43})`}
      d={i % 5 ? 'M0 0l4-6' : 'M0 0l8-20-3 14Z'} strokeWidth={i % 4 ? 1 : 3} />)}
  </>,
};

export const PoolMotif = memo(function PoolMotif({ id }: { id: PoolId }) {
  return <svg className="pool-motif" viewBox="0 0 680 560" fill="none" stroke="currentColor"
    aria-hidden="true" focusable="false">{art[id]()}</svg>;
});

export function WaxSeal() {
  return <svg className="pool-wax" viewBox="-34 -34 68 68" fill="none" aria-hidden="true">
    <path fill="#82291e" stroke="#eba86f" d="M0-30Q8-34 14-27Q24-27 25-18Q34-13 30-4Q34 7 27 13Q27 24 16 25Q8 34 0 30Q-11 34-16 26Q-26 25-27 14Q-34 4-30-5Q-34-16-23-20Q-20-28-11-27Q-6-32 0-30Z" />
    <circle r="24" stroke="#ffce8b" /><circle r="21" stroke="#eba86f" strokeDasharray="1 2" />
    <Star x={0} y={-14} size={.35} /><Star x={0} y={14} size={.35} />
  </svg>;
}
