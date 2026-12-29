import { useState } from 'react';
import { EVERY, nextDate, type Every } from '../shared/contributions';
import type { Contribution } from '../shared/types';
import { api } from './api';
import { Icon } from './icons';
import { flowOf, monthName, monthOf, shortDate, usd } from './model';
import { useStore } from './store';
import { Dialog, Tile } from './ui';

const toCents = (v: string) => Math.round(Number(v.replace(/[$,\s]/g, '')) * 100);

export function AddContribution({ onClose }: { onClose(): void }) {
  const { data, run, open } = useStore();
  const places = data.accounts.filter((a) => a.group === 'investment' && !a.closed);
  const [name, setName] = useState('401(k)');
  const [amount, setAmount] = useState('');
  const [match, setMatch] = useState('');
  const [every, setEvery] = useState<Every>('2weeks');
  const [payday, setPayday] = useState('');
  const [since, setSince] = useState('month');
  const [accountId, setAccountId] = useState('');
  const cents = toCents(amount);
  const matched = match.trim() ? toCents(match) : 0;
  const needsDay = every !== 'twice';
  const ok = name.trim() && cents > 0 && Number.isFinite(matched) && matched >= 0 && (!needsDay || payday);
  const place = places.find((a) => a.id === accountId);
  return (
    <Dialog title="Add a contribution from your pay" onClose={onClose}>
      <p className="m">For money invested before it reaches your bank, like a 401(k). Skip this for transfers from your bank account. Spearmint counts those from your transactions.</p>
      <form className="form" onSubmit={(e) => {
        e.preventDefault();
        if (ok) run(() => api('POST', 'contributions', { name, amount: cents, match: matched, every, anchor: needsDay ? payday : data.today, since, accountId: accountId || null }), name.trim() + ' added').then((done) => done && onClose());
      }}>
        <label>Name<input maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <div className="two">
          <label>From each paycheck<input autoFocus inputMode="decimal" placeholder="250" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label>Employer adds<input inputMode="decimal" placeholder="Optional" value={match} onChange={(e) => setMatch(e.target.value)} /></label>
        </div>
        <label>How often
          <select value={every} onChange={(e) => setEvery(e.target.value as Every)}>
            {Object.entries(EVERY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        {needsDay && <label>Any recent payday<input type="date" max={data.today} value={payday} onChange={(e) => setPayday(e.target.value)} /></label>}
        <label>Start counting
          <select value={since} onChange={(e) => setSince(e.target.value)}>
            <option value="month">From the start of this month</option>
            <option value="year">For the past year too, at this amount</option>
            <option value="next">From my next paycheck</option>
          </select>
        </label>
        <label>Goes into
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">No account in Spearmint</option>
            {places.map((a) => <option key={a.id} value={a.id}>{a.name}{a.itemId ? '' : ' (typed in)'}</option>)}
          </select>
        </label>
        <p className="m">
          {place
            ? place.itemId
              ? 'Its balance comes from the bank, so this only changes your cash flow.'
              : `Each future contribution will also be added to ${place.name}. Market gains and losses won't be, so correct its value now and then.`
            : <>If the account isn't here yet, <button type="button" className="lk" onClick={() => open({ name: 'manual' })}>type it in first</button> to count its value in your net worth.</>}
        </p>
        <button className="bt pri" disabled={!ok}>Add it</button>
      </form>
    </Dialog>
  );
}

function Details({ c }: { c: Contribution }) {
  const { run } = useStore();
  const [sure, setSure] = useState(false);
  const url = 'contributions/' + encodeURIComponent(c.id);
  return (
    <div className="box">
      <p>{c.endOn ? 'This has stopped. Past contributions still count.' : 'If the amount changes, stop this one, then add a new one from your next paycheck.'}</p>
      <div className="acts">
        {!c.endOn && <button className="bt" onClick={() => run(() => api('PATCH', url, { stop: true }), c.name + ' stopped')}>Stop it</button>}
        <button className="bt danger" onClick={() => (sure ? run(() => api('DELETE', url), c.name + ' removed') : setSure(true))}>{sure ? 'Yes, remove its history' : 'Remove'}</button>
      </div>
    </div>
  );
}

/** Everything that goes into investing, whether it comes from pay or from a bank account. */
export function Investing() {
  const { data, open } = useStore();
  const [shown, setShown] = useState<string | null>(null);
  const month = monthOf(data.today);
  const total = flowOf(data.transactions, month).invested;
  const pay = data.transactions.filter((t) => t.fromPay && t.category === 'invest' && monthOf(t.date) === month).reduce((a, t) => a + t.amount, 0);
  return (
    <section className="card" style={{ gap: 8 }}>
      <div className="hd">
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 9 }}><span style={{ display: 'flex', color: 'var(--inv)' }}><Icon name="invest" size={18} /></span>Money you invest</h2>
        <span className="n" style={{ fontWeight: 600 }}>{usd(total)}</span>
      </div>
      <p className="m">
        {total ? `So far in ${monthName(month)}: ${usd(pay)} from your pay and ${usd(total - pay)} from your bank accounts.` : `Nothing counted in ${monthName(month)} yet.`}
      </p>
      <div className="list">
        {data.contributions.map((c) => {
          const next = nextDate(c, data.today);
          return (
            <div key={c.id}>
              <button className="row" aria-expanded={shown === c.id} onClick={() => setShown(shown === c.id ? null : c.id)}>
                <Tile icon="invest" color="var(--inv)" size={38} />
                <span className="x">
                  <span className="t">{c.name}{c.endOn && <span className="bdg">Stopped</span>}</span>
                  <span className="m">{EVERY[c.every].replace(/ \(.*/, '')}{next && `, next ${shortDate(next)}`}{c.match > 0 && `. Includes ${usd(c.match)} from your employer`}</span>
                </span>
                <span className="n">{usd(c.amount + c.match, true)}</span>
              </button>
              {shown === c.id && <Details c={c} />}
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 'auto', paddingTop: 6 }}>
        <button className="bt" onClick={() => open({ name: 'contribution' })}><Icon name="plus" size={15} />Add a contribution from your pay</button>
      </div>
    </section>
  );
}
