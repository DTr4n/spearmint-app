import type React from 'react';
import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Icon, type IconName } from './icons';
import type { Category } from '../shared/categories';
import { isSpend } from '../shared/categories';
import { SLICES, sliceOf, type SliceKey } from './model';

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
  if (c === 'invest') return 'var(--inv)';
  if (c === 'rest' || c === 'transfer') return 'var(--c8)';
  return `var(--c${SLICES.indexOf(isSpend(c) ? sliceOf(c) : c) + 1})`;
}
/** An icon on a soft square of its own color. */
export const Tile = ({ icon, color = 'var(--mute)', size = 36 }: { icon: IconName; color?: string; size?: number }) => (
  <span className="ic" style={{ '--c': color, width: size, height: size, borderRadius: size * 0.31 } as React.CSSProperties}>
    <Icon name={icon} size={Math.round(size * 0.5)} />
  </span>
);
export const CategoryIcon = ({ of, unsure, size }: { of: Category | SliceKey; unsure?: boolean; size?: number }) => (
  <Tile icon={unsure ? 'unknown' : of} color={unsure ? 'var(--ask)' : colorOf(of)} size={size} />
);

/** Parts of a whole as a circle. Tapping a part picks it. */
export function Ring<K extends string>({ parts, total, hit, dim, onPick, children }: {
  parts: { key: K; value: number; color: string }[];
  total: number;
  hit(k: K): boolean;
  dim: boolean;
  onPick(k: K): void;
  children: ReactNode;
}) {
  const id = useId();
  let used = 0;
  return (
    <div className="ring">
      <svg aria-hidden="true" viewBox="0 0 100 100">
        <defs>
          {parts.map((p, i) => (
            <linearGradient key={p.key} id={id + i} gradientUnits="userSpaceOnUse" x1="10" y1="0" x2="90" y2="100">
              <stop offset="0" style={{ stopColor: `color-mix(in srgb, ${p.color} 78%, #fff)` }} />
              <stop offset="1" style={{ stopColor: p.color }} />
            </linearGradient>
          ))}
        </defs>
        <circle className="track" cx="50" cy="50" r="44" />
      </svg>
      {parts.map((p, i) => {
        const share = (p.value / total) * 100;
        const off = -used;
        used += share;
        return (
          <svg key={p.key} aria-hidden="true" viewBox="0 0 100 100">
            <circle
              cx="50" cy="50" r="44" pathLength="100" transform="rotate(-90 50 50)" onClick={() => onPick(p.key)}
              style={{ stroke: `url(#${id + i})`, strokeWidth: hit(p.key) ? 13 : 10.5, opacity: dim && !hit(p.key) ? 0.28 : 1, strokeDasharray: `${Math.max(0.3, share - (parts.length > 1 ? 0.8 : 0)).toFixed(2)} 100`, strokeDashoffset: off.toFixed(2) }}
            />
          </svg>
        );
      })}
      <div className="mid" aria-live="polite">{children}</div>
    </div>
  );
}

/** Counts smoothly to a new number, so a change is easy to notice. */
export function useCount(value: number) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  useEffect(() => {
    const start = from.current;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || start === value) return void setShown((from.current = value));
    const t0 = performance.now();
    let frame = requestAnimationFrame(function step(t) {
      const p = Math.min(1, Math.max(0, (t - t0) / 650));
      from.current = p === 1 ? value : Math.round(start + (value - start) * (1 - (1 - p) ** 4));
      setShown(from.current);
      if (p < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return shown;
}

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
export const Stat = ({ label, value, size = 26, icon, color }: { label: string; value: string; size?: number; icon?: IconName; color?: string }) => (
  <div className="stat">
    {icon && <Tile icon={icon} color={color} size={40} />}
    <div>
      <span className="m">{label}</span>
      <div className="d n" style={{ fontSize: size, marginTop: 3 }}>
        {value}
      </div>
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
          <button className="bt sq" aria-label="Close" onClick={() => ref.current?.close()}>
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** The fill under a line, strongest near the line. */
export const Fade = ({ id }: { id: string }) => (
  <defs>
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="var(--green)" stopOpacity=".26" />
      <stop offset="1" stopColor="var(--green)" stopOpacity="0" />
    </linearGradient>
  </defs>
);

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
  const id = useId();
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
          <Fade id={id} />
          {last > 0 && <path className="area" d={`${d(p.line)}L${p.line[last][0]} 100L${p.line[0][0]} 100Z`} fill={`url(#${id})`} />}
          {p.compare && <path d={d(p.compare)} fill="none" stroke="var(--mute)" strokeWidth="1.5" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
          <path d={d(p.line)} fill="none" stroke="var(--green)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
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

const CARD_COLORS = [['#17705a', '#08302a'], ['#c25f38', '#6b2715'], ['#4a5a94', '#1d2442'], ['#8a5798', '#3b2342'], ['#a57d22', '#523a08'], ['#457886', '#1c343b']];
export const cardColor = (i: number) => {
  const [a, b] = CARD_COLORS[i % CARD_COLORS.length];
  return `radial-gradient(120% 140% at 12% -10%, rgba(255,255,255,.22), transparent 46%), linear-gradient(135deg, ${a}, ${b})`;
};
export const ChipArt = () => (
  <svg aria-hidden="true" width="32" height="24" viewBox="0 0 32 24">
    <rect x=".5" y=".5" width="31" height="23" rx="4.5" fill="#e9dcb8" />
    <path d="M0 8h11v8H0M32 8H21v8h11M11 0v24M21 0v24" stroke="#a08f5f" fill="none" />
  </svg>
);
