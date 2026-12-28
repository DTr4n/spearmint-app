import { useState } from 'react';
import { categoryName, type SpendCategory } from '../shared/categories';
import type { Card } from '../shared/types';
import { whyBest } from './Home';
import { CARD_CATEGORIES, cashBack, listedRate, monthName, monthOf, rankCards, usd, type RatedCard } from './model';
import { useStore } from './store';
import { Icon } from './icons';
import { cardColor, CategoryIcon, Chip, ChipArt, Stat } from './ui';

function Picker({ onEdit }: { onEdit(id: string): void }) {
  const { cards } = useStore();
  const [pick, setPick] = useState<SpendCategory>('groceries');
  const ranked = rankCards(cards, pick);
  const [top] = ranked;
  return (
    <section className="card">
      <h2>What are you buying?</h2>
      {!top ? (
        <p className="m">Type in the cash back rates for at least one card below, and this shows which card to use.</p>
      ) : (
        <>
          <div className="chips">
            {CARD_CATEGORIES.map((c) => (
              <Chip key={c} on={c === pick} onClick={() => setPick(c)}><Icon name={c} size={16} />{categoryName(c)}</Chip>
            ))}
          </div>
          <p aria-live="polite">
            Use your <b style={{ fontWeight: 600 }}>{top.card.account.name}</b> for {top.rate}% back on {categoryName(pick).toLowerCase()}. <span className="m">{whyBest(ranked, pick)}</span>
          </p>
          <div className="pic" style={{ height: 190 + (ranked.length - 1) * 50 }}>
            {cards.filter((c) => c.ready).map((c) => {
              const i = ranked.findIndex((r) => r.card === c);
              return (
                <button key={c.accountId} className="cc" style={{ top: (ranked.length - 1 - i) * 50, zIndex: ranked.length - i, background: cardColor(cards.indexOf(c)) }} aria-label={`${c.account.name}, ${ranked[i].rate}%. Edit rates below.`} onClick={() => onEdit(c.accountId)}>
                  <span>
                    <b style={{ fontWeight: 600 }}>{c.account.name}</b>
                    <span className="n" style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-.02em' }}>{ranked[i].rate}%</span>
                  </span>
                  <span style={{ opacity: 0.8, fontSize: 14 }}>
                    <ChipArt />
                    <span className="n">{c.account.mask && '•••• ' + c.account.mask}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

function CashBack() {
  const { data, cards } = useStore();
  const month = monthOf(data.today);
  const c = cashBack(data, cards, month);
  return (
    <section className="card">
      <h2>Cash back in {monthName(month)}</h2>
      <div style={{ display: 'flex', gap: 40 }}>
        <Stat label="Earned" value={usd(c.earned, true)} />
        <Stat label="Possible" value={usd(c.possible, true)} />
      </div>
      <div className="bar">
        <i style={{ width: c.possible > 0 ? (c.earned / c.possible) * 100 + '%' : 0 }} />
      </div>
      <p className="m">
        {!cards.some((k) => k.ready) ? 'This fills in once you add your rates.' : c.missed.length ? 'These purchases would have earned more on another card.' : 'You used the best card every time.'} Amounts are estimates, because your card company may sort a purchase differently.
      </p>
      <div className="list">
        {c.missed.slice(0, 5).map((m) => (
          <div className="row" key={m.t.id}>
            <CategoryIcon of={m.t.category} />
            <span className="x">
              <span className="t">{m.t.name}</span>
              <span className="m">{usd(m.t.amount, true)}, use {m.best.account.name} next time</span>
            </span>
            <span className="n">+{usd(m.extra, true)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function RateEditor({ card }: { card: RatedCard }) {
  const { saveCard } = useStore();
  const save = (change: Partial<Card>) => saveCard({ accountId: card.accountId, rates: card.rates, capCategory: card.capCategory, capAmount: card.capAmount, ...change });
  const setRate = (c: SpendCategory, v: number) => save({ rates: { ...card.rates, [c]: Math.max(0, Math.min(20, v)) } });
  const [limit, setLimit] = useState(card.capAmount != null ? String(card.capAmount / 100) : '');
  const cents = Math.round(Number(limit.replace(/[$,\s]/g, '')) * 100);
  return (
    <div className="box">
      {[...CARD_CATEGORIES].sort((a, b) => Number(b === 'other') - Number(a === 'other')).map((c) => {
        const r = listedRate(card.rates, c);
        const name = categoryName(c);
        return (
          <div className="kv" key={c}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><CategoryIcon of={c} size={32} />{name}</span>
            <span className="step">
              <button aria-label={`Lower ${name} rate`} onClick={() => setRate(c, r - 0.5)}>−</button>
              <span className="n">{r}%</span>
              <button aria-label={`Raise ${name} rate`} onClick={() => setRate(c, r + 0.5)}>+</button>
            </span>
          </div>
        );
      })}
      <div className="form" style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}>
        <label>
          Category with a quarterly limit
          <select value={card.capCategory ?? ''} onChange={(e) => save({ capCategory: (e.target.value || null) as SpendCategory | null, capAmount: e.target.value ? (card.capAmount ?? 150000) : null })}>
            <option value="">None</option>
            {CARD_CATEGORIES.filter((c) => c !== 'other').map((c) => <option key={c} value={c}>{categoryName(c)}</option>)}
          </select>
        </label>
        {card.capCategory && (
          <label>
            Spending that earns the higher rate each quarter
            <input inputMode="decimal" placeholder="1500" value={limit || String((card.capAmount ?? 0) / 100)} onChange={(e) => setLimit(e.target.value)} onBlur={() => limit && cents > 0 && cents !== card.capAmount && save({ capAmount: cents })} />
          </label>
        )}
        {card.capLeft != null && <p className="m">{usd(card.capLeft)} left at the higher rate this quarter.</p>}
      </div>
    </div>
  );
}

const summary = (c: RatedCard) => {
  if (!c.ready) return 'No rates yet';
  const base = c.rates.other ?? 0;
  const better = CARD_CATEGORIES.filter((k) => k !== 'other' && listedRate(c.rates, k) > base).sort((a, b) => listedRate(c.rates, b) - listedRate(c.rates, a));
  return [...better.slice(0, 3).map((k) => `${listedRate(c.rates, k)}% ${categoryName(k).toLowerCase()}`), `${base}% ${better.length ? 'the rest' : 'everything'}`].join(', ');
};

export function Cards() {
  const { cards, focus, open } = useStore();
  const [shown, setShown] = useState<string | null>(focus);
  if (!cards.length)
    return (
      <section className="card" style={{ alignItems: 'flex-start' }}>
        <h2>No credit cards yet</h2>
        <p className="m">Connect a card and type in its cash back rates, and Spearmint shows which one to use for each purchase.</p>
        <button className="bt pri" onClick={() => open({ name: 'add' })}>Add an account</button>
      </section>
    );
  return (
    <>
      <div className="g2">
        <Picker onEdit={(id) => setShown(id)} />
        <CashBack />
      </div>
      <section className="card">
        <div>
          <h2>Your rates</h2>
          <p className="m" style={{ marginTop: 4 }}>You enter these, since banks don't share cash back rates. Changes update the advice above.</p>
        </div>
        <div className="list">
          {cards.map((c, i) => (
            <div key={c.accountId}>
              <button className="row" aria-expanded={shown === c.accountId} onClick={() => setShown(shown === c.accountId ? null : c.accountId)}>
                <span style={{ width: 46, height: 30, borderRadius: 7, boxShadow: 'var(--sh)', flex: 'none', background: cardColor(i) }} />
                <span className="x">
                  <span className="t">{c.account.name}</span>
                  <span className="m">{summary(c)}</span>
                </span>
                <span style={{ flex: 'none', fontWeight: 500, color: 'var(--green)' }}>{shown === c.accountId ? 'Close' : c.ready ? 'Edit' : 'Add rates'}</span>
              </button>
              {shown === c.accountId && <RateEditor card={c} />}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
