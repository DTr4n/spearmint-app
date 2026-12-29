import { useId, useState } from 'react';
import { categoryName, isSpend, type SpendCategory } from '../shared/categories';
import type { Group } from '../shared/types';
import { comingUp, flowOf, leftName, monthName, monthOf, netHistory, openSplits, owedOn, partsOf, partValue, rankCards, shiftMonth, shortDate, shortMonth, sliceName, toReview, totals, usd, type Slice, type SliceKey } from './model';
import { useStore } from './store';
import { groupIcon, Icon } from './icons';
import { Identify } from './Identify';
import { PaybackPicker, SplitForm } from './Split';
import { cardColor, CategoryIcon, Chip, ChipArt, colorOf, Dialog, Fade, More, Tile, useCount } from './ui';

export const GROUPS: [Group, string][] = [
  ['cash', 'Cash'],
  ['card', 'Credit cards'],
  ['investment', 'Investments'],
  ['loan', 'Loans'],
  ['other', 'Other'],
];

export const GROUP_COLOR: Record<Group, string> = { cash: 'var(--c3)', card: 'var(--c1)', investment: 'var(--c7)', loan: 'var(--c2)', other: 'var(--c4)' };

export function MonthPicker({ heading }: { heading?: boolean }) {
  const { month, setMonth, firstMonth, data } = useStore();
  const T = heading ? 'h2' : 'span';
  return (
    <div className="acts" style={{ gap: 4 }}>
      <button className="bt sq" aria-label="Previous month" disabled={month <= firstMonth} onClick={() => setMonth(shiftMonth(month, -1))}>
        <Icon name="prev" size={16} />
      </button>
      <T style={{ minWidth: 92, textAlign: 'center', fontWeight: heading ? 600 : 500 }}>{monthName(month)}</T>
      <button className="bt sq" aria-label="Next month" disabled={month >= monthOf(data.today)} onClick={() => setMonth(shiftMonth(month, 1))}>
        <Icon name="next" size={16} />
      </button>
    </div>
  );
}

/** This month, and last month up to the same day so a part-finished month is compared fairly. */
export function useFlow() {
  const { data, month, firstMonth } = useStore();
  const now = month === monthOf(data.today);
  const cur = flowOf(data.transactions, month);
  const before = shiftMonth(month, -1);
  const prev = before >= firstMonth ? flowOf(data.transactions, before, now ? +data.today.slice(8) : 31) : null;
  return { cur, prev, now, prevName: now ? 'this point in ' + monthName(before) : monthName(before), ...partsOf(cur) };
}

function CashFlow() {
  const { data, slice, setSlice, go, month } = useStore();
  const f = useFlow();
  const owed = openSplits(data.transactions).reduce((a, t) => a + owedOn(data.transactions, t), 0);
  const has = [...f.ring, ...f.full].some((p) => p.key === slice);
  const sel = has ? slice : null;
  const hit = (k: SliceKey) => sel === k || (sel === 'rest' && f.rest.includes(k as Slice)) || (k === 'rest' && f.rest.includes(sel as Slice));
  const pick = (k: SliceKey) => setSlice(slice === k ? null : k);
  const value = sel ? partValue(f.cur, sel, f.rest) : Math.abs(f.cur.left);
  const shown = useCount(value);
  const id = useId();
  let used = 0;
  return (
    <section className="card">
      <div className="hd">
        <h2>Cash flow</h2>
        <MonthPicker />
      </div>
      {f.total === 0 ? (
        <p className="m empty" style={{ minHeight: 260 }}>
          No income or spending in {monthName(month)} yet.
        </p>
      ) : (
        <div className="ringrow">
          <div className="ring">
            <svg aria-hidden="true" viewBox="0 0 100 100">
              <defs>
                {f.ring.map((p) => (
                  <linearGradient key={p.key} id={id + p.key} gradientUnits="userSpaceOnUse" x1="10" y1="0" x2="90" y2="100">
                    <stop offset="0" style={{ stopColor: `color-mix(in srgb, ${colorOf(p.key)} 78%, #fff)` }} />
                    <stop offset="1" style={{ stopColor: colorOf(p.key) }} />
                  </linearGradient>
                ))}
              </defs>
              <circle className="track" cx="50" cy="50" r="44" />
            </svg>
            {f.ring.map((p) => {
              const share = (p.value / f.total) * 100;
              const off = -used;
              used += share;
              return (
                <svg key={p.key} aria-hidden="true" viewBox="0 0 100 100">
                  <circle
                    cx="50" cy="50" r="44" pathLength="100" transform="rotate(-90 50 50)" onClick={() => pick(p.key)}
                    style={{ stroke: `url(#${id + p.key})`, strokeWidth: hit(p.key) ? 13 : 10.5, opacity: sel && !hit(p.key) ? 0.28 : 1, strokeDasharray: `${Math.max(0.3, share - (f.ring.length > 1 ? 0.8 : 0)).toFixed(2)} 100`, strokeDashoffset: off.toFixed(2) }}
                  />
                </svg>
              );
            })}
            <div className="mid" aria-live="polite">
              <span className="m">{sel ? sliceName(sel) : leftName(f.cur)}</span>
              <span className="d n">{usd(shown)}</span>
              <span className="m">{sel && f.cur.income > 0 ? Math.round((value / f.cur.income) * 100) + '% of income' : 'of ' + usd(f.cur.income) + ' in'}</span>
            </div>
          </div>
          <div>
            {f.ring.map((p) => {
              const diff = f.prev ? p.value - partValue(f.prev, p.key, f.rest) : 0;
              return (
                <button key={p.key} className={'leg' + (hit(p.key) ? ' on' : '')} aria-pressed={hit(p.key)} onClick={() => pick(p.key)}>
                  <CategoryIcon of={p.key} />
                  <span>{sliceName(p.key)}</span>
                  <span className="m n" title={f.prev ? 'Compared with ' + f.prevName : undefined}>
                    {f.prev ? (Math.round(diff / 100) > 0 ? '+' : '') + usd(diff) : ''}
                  </span>
                  <span className="n">{usd(p.value)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="hd" style={{ borderTop: '1px solid var(--line)', paddingTop: 12, marginTop: 'auto' }}>
        <p className="m">
          You spent {usd(f.cur.spent)}{f.cur.invested > 0 && ` and invested ${usd(f.cur.invested)}`}.{f.prev && ` Changes are against ${f.prevName}.`}
          {owed > 0 && <> Others owe you <button className="lk" onClick={() => { setSlice(null); go('spending'); }}>{usd(owed)}</button></>}
        </p>
        <More onClick={() => { if (sel === 'left') setSlice(null); go('spending'); }}>{sel && sel !== 'left' ? sel === 'invest' ? 'See contributions' : 'See purchases' : 'See the full flow'}</More>
      </div>
    </section>
  );
}

function NetWorthCard() {
  const { data, go } = useStore();
  const { net } = totals(data.accounts);
  const shown = useCount(net);
  const id = useId();
  const h = netHistory(data.snapshots, data.today, net, 12);
  const start = [...h].reverse().find((s) => monthOf(s.date) < monthOf(data.today));
  const diff = start ? net - start.net : 0;
  const lo = Math.min(...h.map((s) => s.net));
  const hi = Math.max(...h.map((s) => s.net));
  const pts = h.map((s, i) => `${((i / Math.max(1, h.length - 1)) * 100).toFixed(2)} ${(hi === lo ? 50 : 88 - ((s.net - lo) / (hi - lo)) * 76).toFixed(2)}`).join('L');
  return (
    <section className="card hero" style={{ overflow: 'hidden' }}>
      <div className="hd">
        <h2>Net worth</h2>
        <More onClick={() => go('worth')}>Details</More>
      </div>
      <div>
        <div className="d n" style={{ fontSize: 38 }}>{usd(shown)}</div>
        <p className="m" style={{ marginTop: 6 }}>
          {start ? `${diff < 0 ? 'Down' : 'Up'} ${usd(Math.abs(diff))} since ${shortDate(start.date)}` : 'Your trend line builds up from here, one day at a time.'}
        </p>
      </div>
      {h.length > 1 && (
        <div style={{ position: 'relative', flex: 1, minHeight: 84, margin: '0 calc(var(--p) * -1) calc(var(--p) * -1)' }}>
          <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
            <Fade id={id} />
            <path className="area" d={`M${pts}L100 100L0 100Z`} fill={`url(#${id})`} />
            <path d={'M' + pts} fill="none" stroke="var(--green)" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      )}
    </section>
  );
}

function Review() {
  const { data, approve } = useStore();
  const [editing, setEditing] = useState<string | null>(null);
  const [splitting, setSplitting] = useState<string | null>(null);
  const queue = toReview(data.transactions);
  const t = queue[0];
  return (
    <section className="card">
      <div className="hd">
        <h2>{t?.unsure ? 'What was this?' : 'To review'}</h2>
        <span className="m">{t && queue.length + (queue.length === 1 ? ' purchase' : ' purchases')}</span>
      </div>
      {!t ? (
        <div className="done">
          <Tile icon="check" color="var(--green)" size={44} />
          <p className="m">You're all caught up. New purchases will appear here for a quick check.</p>
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <CategoryIcon of={t.category} unsure={t.unsure} size={44} />
            <div style={{ flex: 1 }}>
              <span style={{ display: 'block', fontWeight: 500, overflowWrap: 'anywhere' }}>{t.name}</span>
              <span className="m">
                {t.unsure ? 'Not sorted yet' : categoryName(t.category)}, {shortDate(t.date)}
              </span>
            </div>
            <span className="n" style={{ fontWeight: 600 }}>{usd(t.amount, true)}</span>
          </div>
          {editing === t.id && (
            <Dialog title={`${t.name}, ${usd(t.amount, true)}`} onClose={() => setEditing(null)}>
              {t.amount < 0 && <PaybackPicker t={t} />}
              <Identify key={t.id} t={t} onDone={() => setEditing(null)} />
            </Dialog>
          )}
          {splitting === t.id && (
            <Dialog title={`Split ${t.name}, ${usd(t.amount, true)}`} onClose={() => setSplitting(null)}>
              <SplitForm t={t} onDone={() => setSplitting(null)} />
            </Dialog>
          )}
            <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
              {!t.unsure && <button className="bt pri" style={{ flex: 1 }} onClick={() => approve(t)}><Icon name="check" size={16} />Looks right</button>}
              <button className={'bt' + (t.unsure ? ' pri' : '')} style={{ flex: 1 }} onClick={() => setEditing(t.id)}><Icon name={t.unsure ? 'unknown' : 'edit'} size={16} />{t.unsure ? 'Identify it' : 'Change'}</button>
            </div>
            {!t.unsure && t.amount > 0 && isSpend(t.category) && (
              <button className="bt" onClick={() => setSplitting(t.id)}><Icon name="people" size={16} />Split with others</button>
            )}
        </>
      )}
    </section>
  );
}

function ComingUp() {
  const { data } = useStore();
  const up = comingUp(data);
  const nameOf = (id: string | null) => data.accounts.find((a) => a.id === id)?.name;
  return (
    <section className="card">
      <div className="hd">
        <h2>Coming up</h2>
        <span className="m">Next 14 days</span>
      </div>
      {up.rows.length === 0 ? (
        <p className="m">Nothing found yet. Bills and paychecks appear here once they've repeated a few times.</p>
      ) : (
        <>
          {up.hasChecking && up.owed > 0 && (
            <p className="m">
              About {usd(up.owed)} is due from checking {up.beforePayday ? 'before your next paycheck' : 'in this time'}, {up.left >= 0 ? `leaving ${usd(up.left)}` : `which is ${usd(-up.left)} more than you have there`}.
            </p>
          )}
          <div className="list">
            {up.rows.slice(0, 6).map((u) => (
              <div className="row" key={u.name + u.date}>
                <span className="date">
                  <small>{shortMonth(monthOf(u.date))}</small>
                  {+u.date.slice(8)}
                </span>
                <span className="x">
                  <span className="t">{u.name}</span>
                  <span className="m">{u.kind === 'card' ? 'Statement balance' : u.kind === 'loan' ? 'Loan payment' : nameOf(u.accountId)}</span>
                </span>
                <span className="n" style={{ color: u.amount < 0 ? 'var(--green)' : undefined }}>
                  {u.amount < 0 ? '+' + usd(-u.amount) : usd(u.amount)}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function Accounts() {
  const { data, go } = useStore();
  const open = data.accounts.filter((a) => !a.closed);
  const broken = data.items.find((i) => i.status === 'login_required');
  return (
    <section className="card">
      <div className="hd">
        <h2>Accounts</h2>
        <More onClick={() => go('worth')}>View all</More>
      </div>
      <div className="list">
        {GROUPS.map(([g, label]) => {
          const list = open.filter((a) => a.group === g);
          if (!list.length) return null;
          return (
            <button key={g} className="row" onClick={() => go('worth')}>
              <Tile icon={groupIcon(g)} color={GROUP_COLOR[g]} />
              <span className="x">
                <span className="t">{label}</span>
                <span className="m">{list.length === 1 ? '1 account' : list.length + ' accounts'}</span>
              </span>
              <span className="n">{usd(list.reduce((a, x) => a + x.balance, 0))}</span>
            </button>
          );
        })}
      </div>
      {broken && (
        <button className="err" style={{ marginTop: 'auto' }} onClick={() => go('worth', open.find((a) => a.itemId === broken.id)?.id)}>
          {broken.name} needs you to sign in again
        </button>
      )}
    </section>
  );
}

function BestCard() {
  const { cards, go } = useStore();
  const [pick, setPick] = useState<SpendCategory>('groceries');
  const ranked = rankCards(cards, pick);
  const top = ranked[0];
  return (
    <section className="card">
      <div className="hd">
        <h2>Best card for</h2>
        <More onClick={() => go('cards')}>Cards</More>
      </div>
      {!top ? (
        <div className="empty">
          <p className="m">{cards.length ? "Type in your cards' cash back rates once, and the best one for each purchase shows here." : 'Connect a credit card to see which one to use.'}</p>
          {cards.length > 0 && <button className="bt" onClick={() => go('cards', cards[0].accountId)}>Add your rates</button>}
        </div>
      ) : (
        <>
          <div className="chips">
            {(['groceries', 'dining', 'gas', 'online'] as const).map((c) => (
              <Chip key={c} on={c === pick} onClick={() => setPick(c)}><Icon name={c} size={16} />{categoryName(c)}</Chip>
            ))}
          </div>
          <div className="cc" style={{ position: 'relative', flex: 1, height: 'auto', minHeight: 150, maxHeight: 200, background: cardColor(cards.indexOf(top.card)) }}>
            <span>
              <b style={{ fontWeight: 600 }}>{top.card.account.name}</b>
              <span className="n" style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-.02em' }}>{top.rate}%</span>
            </span>
            <span style={{ opacity: 0.8, fontSize: 14 }}>
              <ChipArt />
              <span className="n">{top.card.account.mask && '•••• ' + top.card.account.mask}</span>
            </span>
          </div>
          <p className="m">{whyBest(ranked, pick)}</p>
        </>
      )}
    </section>
  );
}

export function whyBest(ranked: ReturnType<typeof rankCards>, c: SpendCategory) {
  const [top, next] = ranked;
  if (top.card.capCategory === c && top.card.capLeft) return `${usd(top.card.capLeft)} left at this rate this quarter.`;
  if (!next) return 'It is your only card with rates so far.';
  if (next.rate === top.rate) return `It ties with your ${next.card.account.name}.`;
  const gap = +(top.rate - next.rate).toFixed(2);
  return `That beats your ${next.card.account.name} by ${gap} ${gap === 1 ? 'point' : 'points'}.`;
}

export const Home = () => (
  <>
    <div className="homegrid">
      <CashFlow />
      <div className="stack">
        <NetWorthCard />
        <Review />
      </div>
    </div>
    <div className="g3">
      <ComingUp />
      <Accounts />
      <BestCard />
    </div>
  </>
);
