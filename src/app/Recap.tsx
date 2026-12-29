import { useEffect, useState } from 'react';
import { isSpend } from '../shared/categories';
import { cashBack, flowOf, monthName, monthOf, SLICES, sliceName, sliceOf, totals, usd } from './model';
import { useStore } from './store';

interface Slide {
  lead: string;
  big: string;
  text: string;
  /** How full the bar is, 0 to 1. */
  fill: number;
}

export function Recap({ onClose }: { onClose(): void }) {
  const { data, cards } = useStore();
  const [at, setAt] = useState(0);
  const month = monthOf(data.today);
  const f = flowOf(data.transactions, month);
  // Investing is a way of keeping money, so only spending is taken off.
  const kept = f.income - f.spent;
  const slides: Slide[] = [];
  if (f.income > 0)
    slides.push({ lead: kept >= 0 ? 'You kept' : 'You went over by', big: usd(Math.abs(kept)), text: `out of ${usd(f.income)} that came in.`, fill: kept / f.income });
  if (f.invested > 0)
    slides.push({ lead: 'You invested', big: usd(f.invested), text: f.income > 0 ? `That is ${Math.round((f.invested / f.income) * 100)}% of what came in.` : 'It came out of your savings.', fill: f.income > 0 ? f.invested / f.income : 1 });
  const [big] = SLICES.filter((s) => s !== 'rent' && f.by[s] > 0).sort((a, b) => f.by[b] - f.by[a]);
  if (big) {
    const n = data.transactions.filter((t) => monthOf(t.date) === month && isSpend(t.category) && sliceOf(t.category) === big).length;
    slides.push({ lead: 'Apart from housing, your biggest category was', big: sliceName(big), text: `${usd(f.by[big])} so far, across ${n} ${n === 1 ? 'purchase' : 'purchases'}.`, fill: f.by[big] / f.spent });
  }
  const { net } = totals(data.accounts);
  const start = [...data.snapshots].reverse().find((s) => monthOf(s.date) < month);
  if (start) slides.push({ lead: 'Your net worth went ' + (net < start.net ? 'down' : 'up'), big: usd(Math.abs(net - start.net)), text: `since the end of ${monthName(monthOf(start.date))}. You are at ${usd(net)}.`, fill: 1 });
  const c = cashBack(data, cards, month);
  if (c.earned > 0)
    slides.push({ lead: 'Your cards earned you about', big: usd(c.earned, true), text: c.missed.length ? `You could have earned ${usd(c.possible, true)} by using the best card each time.` : 'You used the best card every time.', fill: c.earned / c.possible });
  if (!slides.length) slides.push({ lead: 'Your recap is just getting started', big: monthName(month), text: 'Check back once a few purchases have come in.', fill: 0 });
  const last = at === slides.length - 1;
  const s = slides[at];

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setAt((i) => Math.min(slides.length - 1, i + 1));
      if (e.key === 'ArrowLeft') setAt((i) => Math.max(0, i - 1));
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });
  return (
    <section className="recap" role="dialog" aria-modal="true" aria-label={monthName(month) + ' recap'}>
      <div className="prog" aria-hidden="true">
        {slides.map((_, i) => <i key={i} style={{ opacity: i <= at ? 1 : 0.22 }} />)}
      </div>
      <div className="hd">
        <span>{monthName(month)} so far</span>
        <button className="bt" onClick={onClose}>Close</button>
      </div>
      <div style={{ margin: 'auto 0', display: 'flex', flexDirection: 'column', gap: 16 }} aria-live="polite">
        <p>{s.lead}</p>
        <div className="d">{s.big}</div>
        <p>{s.text}</p>
        <div className="meter" aria-hidden="true" style={{ width: '100%', marginTop: 14 }}>
          <i style={{ width: Math.max(0, Math.min(1, s.fill)) * 100 + '%' }} />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="bt" disabled={at === 0} onClick={() => setAt(at - 1)}>Back</button>
        <button className="bt pri" autoFocus style={{ minWidth: 120 }} onClick={() => (last ? onClose() : setAt(at + 1))}>{last ? 'Done' : 'Next'}</button>
      </div>
    </section>
  );
}
