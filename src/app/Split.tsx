import { useState } from 'react';
import type { Transaction } from '../shared/types';
import { Icon } from './icons';
import { likelyPaybacks, openSplits, owedOn, paybacksFor, shareOf, shortDate, usd } from './model';
import { useStore } from './store';
import { Tile } from './ui';

/** Asks how many people a purchase was for, and counts only the person's own part. */
export function SplitForm({ t, onDone }: { t: Transaction; onDone(): void }) {
  const { change } = useStore();
  const [people, setPeople] = useState(t.split?.people ?? 2);
  const [exact, setExact] = useState(t.split?.exact ? (t.split.mine / 100).toFixed(2) : null as string | null);
  const [busy, setBusy] = useState(false);
  const typed = exact == null ? null : exact.trim() ? Math.round(Number(exact.replace(/[$,\s]/g, '')) * 100) : NaN;
  const mine = typed ?? shareOf(t.amount, people);
  const ok = Number.isFinite(mine) && mine >= 0 && mine <= t.amount;
  return (
    <form
      className="split"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ok || busy) return;
        setBusy(true);
        if (await change(t, { split: { people, share: typed }, reviewed: true }, `Split. Your share is ${usd(mine, true)}`)) onDone();
        setBusy(false);
      }}
    >
      <div className="hd">
        <span style={{ fontWeight: 500 }}>People, with you</span>
        <span className="count">
          <button type="button" className="bt sq" aria-label="One fewer person" disabled={people <= 2} onClick={() => setPeople(people - 1)}><Icon name="minus" size={16} /></button>
          <span className="n" aria-live="polite">{people}</span>
          <button type="button" className="bt sq" aria-label="One more person" disabled={people >= 50} onClick={() => setPeople(people + 1)}><Icon name="plus" size={16} /></button>
        </span>
      </div>
      <div className="halves" aria-live="polite">
        <span><span className="m">Your share</span><span className="d n">{ok ? usd(mine, true) : '–'}</span></span>
        <span><span className="m">Others owe you</span><span className="d n">{ok ? usd(t.amount - mine, true) : '–'}</span></span>
        <i aria-hidden="true"><b style={{ width: (ok && t.amount ? (mine / t.amount) * 100 : 0) + '%' }} /></i>
      </div>
      {exact == null ? (
        <button type="button" className="lk" style={{ alignSelf: 'flex-start' }} onClick={() => setExact((mine / 100).toFixed(2))}>Not an even split? Type your share</button>
      ) : (
        <label>
          Your exact share
          <input autoFocus inputMode="decimal" value={exact} onChange={(e) => setExact(e.target.value)} />
          <button type="button" className="lk" style={{ alignSelf: 'flex-start' }} onClick={() => setExact(null)}>Split it evenly instead</button>
        </label>
      )}
      <button className="bt pri" disabled={!ok || busy}>{t.split ? 'Save split' : 'Split it'}</button>
    </form>
  );
}

/** What has come back so far on a split purchase, and likely paybacks to tick off. */
export function SplitStatus({ t, onEdit }: { t: Transaction; onEdit(): void }) {
  const { data, change } = useStore();
  const back = paybacksFor(data.transactions, t);
  const paid = back.reduce((a, p) => a - p.amount, 0);
  const owed = owedOn(data.transactions, t);
  const likely = owed > 0 ? likelyPaybacks(data.transactions, t) : [];
  const { mine, people } = t.split!;
  return (
    <div className="split">
      <div className="halves">
        <span><span className="m">Your share{t.split!.exact ? '' : ` of ${people}`}</span><span className="d n">{usd(mine, true)}</span></span>
        <span><span className="m">{owed > 0 ? 'Still owed to you' : 'Paid back'}</span><span className="d n">{owed > 0 ? usd(owed, true) : <Icon name="check" size={22} />}</span></span>
        <i aria-hidden="true"><b style={{ width: (mine / t.amount) * 100 + '%' }} /><b className="back" style={{ width: (Math.min(t.amount - mine, t.split!.settled ? t.amount : paid) / t.amount) * 100 + '%' }} /></i>
      </div>
      {back.map((p) => (
        <div className="kv" key={p.id}>
          <span>{p.name}<span className="m">, {shortDate(p.date)}</span></span>
          <span style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <span className="n">{usd(-p.amount, true)}</span>
            <button className="lk" onClick={() => change(p, { paybackFor: null }, 'Payback removed')}>Remove</button>
          </span>
        </div>
      ))}
      {likely.length > 0 && (
        <div>
          <span className="m">Was one of these a payback?</span>
          {likely.map((p) => (
            <div className="kv" key={p.id}>
              <span>{p.name}<span className="m">, {shortDate(p.date)}</span></span>
              <button className="bt" onClick={() => change(p, { paybackFor: t.id, reviewed: true }, `${usd(-p.amount, true)} matched to ${t.name}`)}>
                <Icon name="check" size={16} />{usd(-p.amount, true)}
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="acts" style={{ flexWrap: 'wrap', justifyContent: 'flex-start' }}>
        {owed > 0 && <button className="bt pri" onClick={() => change(t, { settled: true }, 'Marked as paid back')}>They paid me back</button>}
        {owed > 0 && <button className="bt" onClick={() => change(t, { split: { people, share: Math.max(0, t.amount - paid) } }, 'The rest now counts as yours')}>Count the rest as mine</button>}
        {t.split!.settled && <button className="bt" onClick={() => change(t, { settled: false }, 'Marked as still owed')}>Not paid back yet</button>}
        <button className="bt" onClick={onEdit}>Change split</button>
        <button className="bt" onClick={() => change(t, { split: null }, 'Split removed')}>Undo split</button>
      </div>
    </div>
  );
}

/** For a deposit: says which purchase it pays back, so it doesn't look like income. */
export function PaybackPicker({ t }: { t: Transaction }) {
  const { data, change } = useStore();
  const target = data.transactions.find((x) => x.id === t.paybackFor);
  if (target)
    return (
      <div className="kv">
        <span>This paid you back for {target.name}, {shortDate(target.date)}. It doesn't count as income.</span>
        <button className="lk" onClick={() => change(t, { paybackFor: null }, 'Payback removed')}>Remove</button>
      </div>
    );
  const splits = openSplits(data.transactions).slice(0, 6);
  if (!splits.length) return null;
  return (
    <div className="split">
      <span style={{ fontWeight: 500 }}>Did this pay you back for something?</span>
      <div className="chips">
        {splits.map((s) => (
          <button type="button" className="chip" key={s.id} onClick={() => change(t, { paybackFor: s.id, reviewed: true }, `Matched to ${s.name}`)}>
            {s.name}<span className="m n">{usd(owedOn(data.transactions, s), true)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Everything other people still owe, in one place. */
export function OwedToYou() {
  const { data } = useStore();
  const [shown, setShown] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const open = openSplits(data.transactions);
  if (!open.length) return null;
  return (
    <section className="card" style={{ gap: 8 }}>
      <div className="hd">
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 9 }}><span style={{ display: 'flex', color: 'var(--green)' }}><Icon name="people" size={18} /></span>Owed to you</h2>
        <span className="n" style={{ fontWeight: 600 }}>{usd(open.reduce((a, t) => a + owedOn(data.transactions, t), 0), true)}</span>
      </div>
      <div className="list">
        {open.map((t) => {
          const n = likelyPaybacks(data.transactions, t).filter((p) => p.exact).length;
          return (
            <div key={t.id}>
              <button className="row" aria-expanded={shown === t.id} onClick={() => { setShown(shown === t.id ? null : t.id); setEditing(false); }}>
                <Tile icon="people" color="var(--green)" size={38} />
                <span className="x">
                  <span className="t">{t.name}{n > 0 && <span className="bdg w">{n === 1 ? 'Possible payback' : n + ' possible paybacks'}</span>}</span>
                  <span className="m">{shortDate(t.date)}, {usd(t.amount, true)} in total</span>
                </span>
                <span className="n">{usd(owedOn(data.transactions, t), true)}</span>
              </button>
              {shown === t.id && <div className="box">{editing ? <SplitForm t={t} onDone={() => setEditing(false)} /> : <SplitStatus t={t} onEdit={() => setEditing(true)} />}</div>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
