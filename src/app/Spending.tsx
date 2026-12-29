import { useId, useState } from 'react';
import { categoryName, isSpend } from '../shared/categories';
import { daysInMonth } from '../shared/dates';
import type { Transaction } from '../shared/types';
import { MonthPicker, useFlow } from './Home';
import { axisLabel, costOf, dayLabel, flowOf, leftName, monthName, monthOf, rankCards, rateNow, runningSpend, shiftMonth, shortMonth, sliceName, sliceOf, ticks, usd, type Slice, type SliceKey } from './model';
import { useStore } from './store';
import { Icon } from './icons';
import { Identify } from './Identify';
import { OwedToYou, PaybackPicker, SplitForm, SplitStatus } from './Split';
import { CategoryIcon, colorOf, LineChart, Segments, Stat } from './ui';

function FlowChart() {
  const { slice, setSlice } = useStore();
  const f = useFlow();
  const id = useId();
  if (!f.total) return <p className="m">Nothing to show for this month yet.</p>;
  const hit = (k: SliceKey) => slice === k || (slice === 'rest' && f.rest.includes(k as Slice));
  const dim = f.full.some((p) => hit(p.key));
  // Ribbon heights are to scale. Rows are spread out so every label has room.
  const TALL = 54;
  const slots = f.full.map((p) => Math.max((p.value / f.total) * TALL, 7.4));
  const sum = slots.reduce((a, b) => a + b, 0);
  const pad = Math.max(0, (100 - sum) / Math.max(1, slots.length - 1));
  const squeeze = Math.min(1, 100 / sum);
  let from = 50 - TALL / 2;
  let to = 0;
  const links = f.full.map((p, i) => {
    const h = (p.value / f.total) * TALL;
    const y = to + (slots[i] * squeeze) / 2;
    const [a, b, u, w] = [y - h / 2, y + h / 2, from, from + h].map((v) => +v.toFixed(2));
    to += slots[i] * squeeze + pad;
    from += h;
    return { ...p, y, d: `M1 ${u}C52 ${u} 48 ${a} 100 ${a}L100 ${b}C48 ${b} 52 ${w} 1 ${w}Z`, end: `M99.2 ${a}H100V${b}H99.2Z` };
  });
  return (
    <div className="flow">
      <svg className="rb" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          {links.map((k) => (
            <linearGradient key={k.key} id={id + k.key} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="0">
              <stop offset="0" style={{ stopColor: 'var(--green)' }} />
              <stop offset=".62" style={{ stopColor: colorOf(k.key) }} />
            </linearGradient>
          ))}
        </defs>
        {links.map((k) => (
          <g key={k.key} style={{ fill: colorOf(k.key) }}>
            <path d={k.d} fill={`url(#${id + k.key})`} style={{ opacity: dim ? (hit(k.key) ? 0.75 : 0.1) : 0.38 }} onClick={() => setSlice(slice === k.key ? null : k.key)} />
            <path d={k.end} />
          </g>
        ))}
        <path d={`M0 ${50 - TALL / 2}H1V${50 + TALL / 2}H0Z`} fill="var(--green)" />
      </svg>
      <div className="src">
        <span className="m" style={{ display: 'block' }}>{f.cur.left >= 0 ? 'Income' : f.cur.invested > 0 ? 'Money out' : 'Spending'}</span>
        <span className="d n" style={{ fontSize: 20 }}>{usd(f.cur.left >= 0 ? f.cur.income : f.cur.spent + Math.max(0, f.cur.invested))}</span>
      </div>
      {links.map((k) => (
        <button key={k.key} className={'flab' + (hit(k.key) ? ' on' : '')} style={{ top: k.y + '%' }} aria-pressed={hit(k.key)} onClick={() => setSlice(slice === k.key ? null : k.key)}>
          <CategoryIcon of={k.key} size={28} />
          <span className="l">{sliceName(k.key)}</span>
          <span className="m n">{Math.round((k.value / f.total) * 100)}%</span>
          <span className="n">{usd(k.value)}</span>
        </button>
      ))}
    </div>
  );
}

function PaceChart() {
  const { data, month } = useStore();
  const f = useFlow();
  const [hover, setHover] = useState<number | null>(null);
  const days = daysInMonth(month);
  const cur = runningSpend(data.transactions, month, f.now ? +data.today.slice(8) : days);
  const before = shiftMonth(month, -1);
  const prev = f.prev ? runningSpend(data.transactions, before).slice(0, days) : [];
  const scale = ticks(0, Math.max(...cur, ...prev, 0));
  const y = (v: number) => 100 - (v / scale.hi) * 100;
  const points = (r: number[]) => r.map((v, i): [number, number] => [(i / (days - 1)) * 100, y(v)]);
  const i = Math.min(hover ?? cur.length - 1, cur.length - 1);
  const gap = f.prev ? f.cur.spent - f.prev.spent : 0;
  const note = !f.prev
    ? `You spent ${usd(f.cur.spent)} over the month.`
    : Math.abs(gap) < 100
      ? `Spending is the same as ${f.prevName}.`
      : `Spending is ${usd(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'} than ${f.prevName}.`;
  return (
    <>
      <p className="m">
        {note}
        {f.prev && ` The dashed line is ${monthName(before)}.`}
      </p>
      <LineChart
        label={note} height={280} line={points(cur)} compare={points(prev)} hover={hover} onHover={setHover}
        ys={scale.at.map((v) => ({ at: y(v), label: axisLabel(v) }))}
        xs={[1, 8, 15, 22, days].map((d) => ({ at: ((d - 1) / (days - 1)) * 100, label: shortMonth(month) + ' ' + d }))}
      />
      <p className="n" style={{ fontWeight: 500 }}>
        {shortMonth(month)} {i + 1}: {usd(cur[i])}
        {prev[i] != null && ` this month, ${usd(prev[i])} last month`}
      </p>
    </>
  );
}

function MonthsChart() {
  const { data, month, setMonth, firstMonth } = useStore();
  const end = monthOf(data.today);
  const all = Array.from({ length: 12 }, (_, i) => shiftMonth(end, i - 11)).filter((m) => m >= firstMonth);
  const at = all.indexOf(month);
  const from = Math.max(0, Math.min(at, all.length - 6));
  const flows = all.slice(from, from + 6).map((m) => flowOf(data.transactions, m));
  const scale = ticks(0, Math.max(...flows.map((f) => Math.max(f.income, f.spent)), 0));
  const key = (color: string, label: string) => (
    <span>
      <i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, marginRight: 7, background: color }} />
      {label}
    </span>
  );
  return (
    <>
      <div className="m" style={{ display: 'flex', gap: 18 }}>
        {key('var(--mint)', 'Income')}
        {key('var(--c2)', 'Spending')}
      </div>
      <div style={{ paddingTop: 10 }}>
        <div className="months">
          <div className="bars" style={{ position: 'absolute', left: 0, right: 0, top: 0 }}>
            {scale.at.map((v) => (
              <div key={v} className="gl" style={{ top: 100 - (v / scale.hi) * 100 + '%' }}>
                <span className="gx">{axisLabel(v)}</span>
              </div>
            ))}
          </div>
          {flows.map((f) => {
            const label = `${monthName(f.month)}: income ${usd(f.income)}, spending ${usd(f.spent)}`;
            const h = (v: number) => (Math.max(0, v) / scale.hi) * 100 + '%';
            return (
              <button key={f.month} className={'mon' + (f.month === month ? ' on' : '')} aria-pressed={f.month === month} aria-label={label} title={label} onClick={() => setMonth(f.month)}>
                <span className="bars">
                  <i style={{ height: h(f.income), background: 'linear-gradient(var(--mint), color-mix(in srgb, var(--mint) 70%, var(--green)))' }} />
                  <i style={{ height: h(f.spent), background: 'linear-gradient(color-mix(in srgb, var(--c2) 82%, #fff), var(--c2))' }} />
                </span>
                {shortMonth(f.month)}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

function Row({ t, open, onToggle }: { t: Transaction; open: boolean; onToggle(): void }) {
  const { data, cards } = useStore();
  const account = data.accounts.find((a) => a.id === t.accountId);
  const card = cards.find((c) => c.accountId === t.accountId && c.ready);
  const [splitting, setSplitting] = useState(false);
  let kindNote = '';
  const kind = t.unsure ? <span className="bdg w" style={{ marginLeft: 0 }}>What was this?</span> : t.paybackFor ? 'Payback' : categoryName(t.category);
  if (t.fromPay) kindNote = 'From your pay, before it reaches your bank. You can change this on the Net worth screen, under Money you invest.';
  let tip = `${t.amount < 0 ? 'Paid into' : 'Paid from'} ${account?.name ?? 'a closed account'}.`;
  if (t.category === 'transfer') tip += ' Not counted as income or spending.';
  else if (t.category === 'invest') tip += ' Counted as investing, not spending.';
  else if (card && isSpend(t.category) && t.amount > 0) {
    const rate = rateNow(card, t.category);
    const [best] = rankCards(cards, t.category);
    tip += ` Earned about ${usd((t.amount * rate) / 100, true)} cash back at ${rate}%.`;
    tip += best.rate > rate ? ` ${best.card.account.name} would have earned ${usd((t.amount * best.rate) / 100, true)}.` : ' That was your best card for it.';
  }
  return (
    <div>
      <button className="row" onClick={onToggle} aria-expanded={open}>
        <span className="txr">
          <CategoryIcon of={t.category} unsure={t.unsure} />
          <span>
            <span className="t">
              {t.name}
              {t.pending && <span className="bdg">Pending</span>}
              {t.split && <span className="bdg">Split</span>}
            </span>
            <span className="m sm">{kind}</span>
          </span>
          <span className="m lg">{kind}</span>
          <span className="m lg">{t.fromPay ? 'Your pay' : account?.name}</span>
          <span className="n" style={{ color: t.amount < 0 ? 'var(--green)' : undefined }}>{t.amount < 0 ? '+' + usd(-t.amount, true) : usd(costOf(t), true)}{t.split && <span className="m" style={{ display: 'block', fontWeight: 400 }}>of {usd(t.amount, true)}</span>}</span>
        </span>
      </button>
      {open && (
        <div className="box">
          {!t.unsure && !t.paybackFor && <p>{kindNote || tip}</p>}
          {t.amount < 0 && !t.fromPay && <PaybackPicker t={t} />}
          {t.amount > 0 && isSpend(t.category) && (
            splitting ? <SplitForm t={t} onDone={() => setSplitting(false)} />
            : t.split ? <SplitStatus t={t} onEdit={() => setSplitting(true)} />
            : <button className="bt" style={{ alignSelf: 'flex-start' }} onClick={() => setSplitting(true)}><Icon name="people" size={16} />Split with others</button>
          )}
          {!t.fromPay && !t.paybackFor && !splitting && <Identify t={t} onDone={onToggle} />}
        </div>
      )}
    </div>
  );
}

function Transactions() {
  const { data, month, slice, setSlice } = useStore();
  const { rest } = useFlow();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(25);
  const [onlyUnknown, setOnlyUnknown] = useState(false);
  const filter = slice && slice !== 'left' ? slice : null;
  const text = q.trim().toLowerCase();
  const unknown = data.transactions.filter((t) => t.unsure);
  const asking = onlyUnknown && unknown.length > 0;
  const list = data.transactions.filter((t) => {
    // Mystery purchases are shown together, whichever month they are from.
    if (asking) return t.unsure && (!text || t.name.toLowerCase().includes(text));
    if (monthOf(t.date) !== month) return false;
    if (filter === 'invest' && t.category !== 'invest') return false;
    if (filter && filter !== 'invest' && !(isSpend(t.category) && (filter === 'rest' ? rest.includes(sliceOf(t.category)) : sliceOf(t.category) === filter))) return false;
    return !text || (t.name + ' ' + categoryName(t.category)).toLowerCase().includes(text);
  });
  const days = new Map<string, Transaction[]>();
  for (const t of list.slice(0, limit)) days.set(t.date, [...(days.get(t.date) ?? []), t]);
  // A day's total covers the whole day, even when the list stops part-way through it.
  const dayTotal = (d: string) => list.reduce((a, t) => (t.date === d && t.category !== 'transfer' ? a - costOf(t) : a), 0);
  return (
    <section className="card">
      <div className="hd" style={{ flexWrap: 'wrap' }}>
        <h2>
          Transactions{' '}
          <span className="m" style={{ fontWeight: 400, marginLeft: 6 }}>
            {asking ? list.length + ' to identify' : `${list.length} in ${monthName(month)}`}
          </span>
        </h2>
        <div className="chips">
          {filter && !asking && (
            <button className="chip on" aria-label="Clear category filter" onClick={() => setSlice(null)}>
              {sliceName(filter)}
              <Icon name="close" size={15} />
            </button>
          )}
          {unknown.length > 0 && (
            <button className={'chip ask' + (asking ? ' on' : '')} aria-pressed={asking} onClick={() => { setOnlyUnknown(!asking); setOpen(null); setLimit(25); }}>
              <Icon name={asking ? 'close' : 'unknown'} size={16} />
              {asking ? 'Show the month' : unknown.length + ' to identify'}
            </button>
          )}
        </div>
      </div>
      <div className="search">
        <Icon name="search" />
        <input type="search" aria-label="Search transactions" placeholder="Search by name or category" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div>
        {[...days].map(([d, txs]) => {
          const sum = dayTotal(d);
          return (
            <div key={d}>
              <div className="day">
                <span>{dayLabel(d, data.today)}</span>
                <span className="n">{(sum > 0 ? '+' : '') + usd(sum, true)}</span>
              </div>
              <div className="list">
                {txs.map((t) => (
                  <Row key={t.id} t={t} open={open === t.id} onToggle={() => setOpen(open === t.id ? null : t.id)} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {!list.length && <p className="m">{text || filter ? 'No transactions match. Try a shorter word or clear the category filter.' : 'No transactions this month.'}</p>}
      {list.length > limit && (
        <button className="bt" onClick={() => setLimit(limit + 50)}>
          Show more
        </button>
      )}
    </section>
  );
}

export function Spending() {
  const { cur } = useFlow();
  const { month } = useStore();
  const [chart, setChart] = useState<'flow' | 'pace' | 'months'>('flow');
  return (
    <>
      <section className="card">
        <div className="hd" style={{ flexWrap: 'wrap' }}>
          <MonthPicker heading />
          <Segments<'flow' | 'pace' | 'months'> label="Chart type" value={chart} onPick={setChart} options={[['flow', 'Flow'], ['pace', 'Pace'], ['months', 'Months']]} />
        </div>
        <div className="stats">
          <Stat label="Income" value={usd(cur.income)} icon="income" color="var(--c3)" />
          <Stat label="Spending" value={usd(cur.spent)} icon="online" color="var(--c2)" />
          <Stat label="Invested" value={usd(cur.invested)} icon="invest" color="var(--inv)" />
          <Stat label={leftName(cur)} value={usd(Math.abs(cur.left))} icon="left" color="var(--c1)" />
        </div>
        {chart === 'flow' ? <FlowChart /> : chart === 'pace' ? <PaceChart /> : <MonthsChart />}
      </section>
      <OwedToYou />
      <Transactions key={month} />
    </>
  );
}
