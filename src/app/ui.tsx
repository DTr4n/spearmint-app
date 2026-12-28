import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import type { Category } from '../shared/categories';
import { isSpend } from '../shared/categories';
import { SLICES, sliceOf, type SliceKey } from './model';

const PATHS = {
  rent: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  online: 'M5 8h14l1 12H4zM9 8V7a3 3 0 0 1 6 0v1',
  groceries: 'M3 10h18l-2 10H5zM8 10l3-6M16 10l-3-6',
  dining: 'M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-3 2-4 6-3 10h3',
  travel: 'M21 3L3 10l7 3 3 8zM10 13l5-5',
  bills: 'M13 2L5 14h6l-1 8 8-12h-6z',
  gas: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z',
  other: 'M12 3l2.6 6 6.4.6-4.8 4.3 1.4 6.4L12 17l-5.6 3.3 1.4-6.400L3 9.600l6.400-.6z',
  streaming: 'M7 4l13 8-13 8z',
  drugstore: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  income: 'M12 20V5M5 12l7-7 7 7',
  transfer: 'M4 8h15l-4-4M20 16H5l4 4',
  left: 'M5 12l5 5L20 7',
  rest: 'M5 12h.01M12 12h.01M19 12h.01',
  prev: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  play: 'M8 5l11 7-11 7z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500L19 19M5 19l1.500-1.500M17.500 6.500L19 5',
  moon: 'M20 14.500A8.500 8.500 0 1 1 9.500 4a7 7 0 0 0 10.500 10.500z',
  refresh: 'M20 11a8 8 0 0 0-14.500-4L3 9.500M3 4v5.500h5.500M4 13a8 8 0 0 0 14.500 4l2.500-2.500M21 20v-5.500h-5.500',
  plus: 'M12 5v14M5 12h14',
  flow: 'M3 6c9 0 9 12 18 12M3 12h18M3 18c9 0 9-12 18-12',
  worth: 'M3 17l6-6 4 4 8-9M15 6h6v6',
  cards: 'M3 6h18v12H3zM3 10h18M7 15h4',
};
export type IconName = keyof typeof PATHS;
export const Icon = ({ name, size = 17, className }: { name: IconName; size?: number; className?: string }) => (
  <svg className={className} aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={PATHS[name]} />
  </svg>
);

export const Leaf = ({ size }: { size: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="6 8 84 84">
    <g transform="rotate(35 50 50)">
      <path fill="var(--mint)" d="M46.8 95Q28.6 86.8 23.1 73.0L28.3 73.4Q18.9 65.0 20.9 55.1L25.8 55.5Q19.8 47.1 25.0 37.2L29.8 37.6Q27.1 29.1 34.3 19.3L38.1 19.7Q39.4 10.6 49.7 2Z" />
      <path fill="var(--green)" d="M53.2 95Q71.4 86.8 76.9 73.0L71.7 73.4Q81.1 65.0 79.1 55.1L74.2 55.5Q80.2 47.1 75.0 37.2L70.2 37.6Q72.9 29.1 65.7 19.3L61.9 19.7Q60.6 10.6 50.3 2Z" />
    </g>
  </svg>
);

/** A color belongs to its category everywhere, whatever its rank that month. */
export function colorOf(c: Category | SliceKey) {
  if (c === 'left' || c === 'income') return 'var(--mint)';
  if (c === 'rest' || c === 'transfer') return 'var(--c8)';
  return `var(--c${SLICES.indexOf(isSpend(c) ? sliceOf(c) : c) + 1})`;
}
export const CategoryIcon = ({ of, size }: { of: Category | SliceKey; size?: number }) => {
  const c = colorOf(of);
  return (
    <span className="ic" style={{ background: `color-mix(in srgb, ${c} 15%, var(--card))`, color: `color-mix(in srgb, ${c} 72%, var(--ink))`, width: size, height: size }}>
      <Icon name={of} />
    </span>
  );
};

export const More = ({ children, onClick }: { children: ReactNode; onClick(): void }) => (
  <button className="lk" onClick={onClick}>
    {children}
    <Icon name="next" size={15} />
  </button>
);
export const Chip = ({ on, onClick, children }: { on?: boolean; onClick(): void; children: ReactNode }) => (
  <button className={'chip' + (on ? ' on' : '')} aria-pressed={!!on} onClick={onClick}>
    {children}
  </button>
);
export function Segments<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick(v: T): void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onPick(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}
export const Stat = ({ label, value, size = 26 }: { label: string; value: string; size?: number }) => (
  <div>
    <span className="m">{label}</span>
    <div className="d n" style={{ fontSize: size, marginTop: 3 }}>
      {value}
    </div>
  </div>
);

export function Dialog({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <div className="form">
        <div className="hd">
          <h2 style={{ fontSize: 19 }}>{title}</h2>
          <button className="bt" onClick={() => ref.current?.close()}>
            Close
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export interface Mark {
  /** 0 to 100 */
  at: number;
  label: string;
}
/** A line chart with a scale, date labels and a hover point. Positions are percentages. */
export function LineChart(p: {
  label: string;
  height: number;
  line: [number, number][];
  compare?: [number, number][];
  ys: Mark[];
  xs: Mark[];
  hover: number | null;
  onHover(i: number | null): void;
}) {
  const d = (pts: [number, number][]) => (pts.length ? 'M' + pts.map(([x, y]) => x.toFixed(2) + ' ' + y.toFixed(2)).join('L') : 'M0 0');
  const last = p.line.length - 1;
  const [x, y] = p.line[p.hover != null && p.hover <= last ? p.hover : last];
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const at = ((e.clientX - b.left) / b.width) * 100;
    let best = 0;
    p.line.forEach((q, i) => {
      if (Math.abs(q[0] - at) < Math.abs(p.line[best][0] - at)) best = i;
    });
    if (best !== p.hover) p.onHover(best);
  };
  return (
    <div>
      <div className="plot" style={{ height: p.height }} onPointerMove={move} onPointerDown={move} onPointerLeave={() => p.onHover(null)}>
        {p.ys.map((m) => (
          <div key={m.at} className="gl" style={{ top: m.at + '%' }}>
            <span className="gx">{m.label}</span>
          </div>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={p.label}>
          {last > 0 && <path d={`${d(p.line)}L${p.line[last][0]} 100L${p.line[0][0]} 100Z`} fill="var(--tint)" opacity=".7" />}
          {p.compare && <path d={d(p.compare)} fill="none" stroke="var(--mute)" strokeWidth="1.5" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
          <path d={d(p.line)} fill="none" stroke="var(--green)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {p.hover != null && <div className="hair" style={{ left: x + '%' }} />}
        <div className="dot" style={{ left: x + '%', top: y + '%' }} />
      </div>
      <div className="xs" style={{ marginTop: 8 }}>
        {p.xs.map((m) => (
          <span key={m.at + m.label} className="xl" style={{ left: m.at + '%', transform: `translateX(${m.at < 4 ? 0 : m.at > 96 ? -100 : -50}%)` }}>
            {m.label}
          </span>
        ))}
      </div>
    </div>
  );
}

const CARD_COLORS = ['#0f4a38', '#9a4326', '#2f3a5c', '#5b3a63', '#7a5a12', '#30525c'];
export const cardColor = (i: number) => CARD_COLORS[i % CARD_COLORS.length];
export const ChipArt = () => (
  <svg aria-hidden="true" width="32" height="24" viewBox="0 0 32 24">
    <rect x=".5" y=".5" width="31" height="23" rx="4.5" fill="#e9dcb8" />
    <path d="M0 8h11v8H0M32 8H21v8h11M11 0v24M21 0v24" stroke="#a08f5f" fill="none" />
  </svg>
);
