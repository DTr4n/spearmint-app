import { useState } from 'react';
import { addMonths, daysBetween } from '../shared/dates';
import type { Account } from '../shared/types';
import { api } from './api';
import { BankLogo } from './BankLogo';
import { Investing } from './Contributions';
import { GROUP_COLOR, GROUPS } from './Home';
import { accountIcon, groupIcon, Icon } from './icons';
import { axisLabel, monthOf, netHistory, shortDate, shortMonth, ticks, totals, usd } from './model';
import { useStore } from './store';
import { LineChart, More, Segments, Stat, Tile } from './ui';

const dateIn = (date: string, today: string) => shortDate(date) + (date.slice(0, 4) === today.slice(0, 4) ? '' : ', ' + date.slice(0, 4));

function History() {
  const { data } = useStore();
  const [range, setRange] = useState(12);
  const [hover, setHover] = useState<number | null>(null);
  const t = totals(data.accounts);
  const h = netHistory(data.snapshots, data.today, t.net, range);
  const scale = ticks(Math.min(...h.map((s) => s.net)), Math.max(...h.map((s) => s.net)));
  const span = Math.max(1, daysBetween(h[0].date, data.today));
  const x = (d: string) => (h.length === 1 ? 100 : (daysBetween(h[0].date, d) / span) * 100);
  const y = (v: number) => 100 - ((v - scale.lo) / (scale.hi - scale.lo)) * 100;
  const at = h[Math.min(hover ?? h.length - 1, h.length - 1)];
  const diff = at.net - h[0].net;
  const every = span > 400 ? 6 : span > 200 ? 3 : 1;
  const marks: { at: number; label: string }[] = [];
  if (span < 45) {
    marks.push({ at: x(data.today), label: 'Today' });
    if (h.length > 1) marks.unshift({ at: 0, label: shortDate(h[0].date) });
  } else
    for (let m = monthOf(data.today) + '-01'; m >= h[0].date; m = addMonths(m, -every))
      marks.unshift({ at: x(m), label: shortMonth(monthOf(m)) + (span > 400 ? ' ' + m.slice(0, 4) : '') });
  return (
    <section className="card">
      <div className="hd" style={{ flexWrap: 'wrap' }}>
        <div>
          <div className="d n" style={{ fontSize: 38 }}>{usd(at.net)}</div>
          <p className="m" style={{ marginTop: 6 }}>
            {h.length === 1
              ? 'Banks only share current balances, so your history starts today.'
              : at === h[0]
                ? 'On ' + dateIn(at.date, data.today)
                : `${diff < 0 ? 'Down' : 'Up'} ${usd(Math.abs(diff))} since ${dateIn(h[0].date, data.today)}${hover != null ? ', as of ' + dateIn(at.date, data.today) : ''}`}
          </p>
        </div>
        <Segments label="Time range" value={range} onPick={(v) => { setRange(v); setHover(null); }} options={[[6, '6M'], [12, '1Y'], [24, '2Y']]} />
      </div>
      <LineChart
        label={`Net worth from ${usd(h[0].net)} to ${usd(t.net)}`} height={260} hover={hover} onHover={setHover}
        line={h.map((s) => [x(s.date), y(s.net)])} ys={scale.at.map((v) => ({ at: y(v), label: axisLabel(v) }))} xs={marks}
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 40px', borderTop: '1px solid var(--line)', paddingTop: 14 }}>
        <Stat label="Assets" value={usd(t.assets)} size={20} icon="worth" color="var(--c3)" />
        <Stat label="Debts" value={usd(t.debts)} size={20} icon="loan" color="var(--c2)" />
      </div>
    </section>
  );
}

function Details({ a }: { a: Account }) {
  const { data, connect, run } = useStore();
  const [value, setValue] = useState((Math.abs(a.balance) / 100).toFixed(2));
  const [sure, setSure] = useState(false);
  const item = data.items.find((i) => i.id === a.itemId);
  if (!item) {
    const cents = Math.round(Number(value.replace(/[$,\s]/g, '')) * 100);
    const ok = value.trim() !== '' && Number.isFinite(cents);
    return (
      <div className="box form">
        <label>
          {a.group === 'loan' ? 'Amount owed' : 'Value'}
          <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="bt pri" disabled={!ok} onClick={() => run(() => api('PATCH', 'accounts/' + a.id, { balance: Math.abs(cents) }), a.name + ' updated')}>Save</button>
          <button className="bt danger" onClick={() => (sure ? run(() => api('DELETE', 'accounts/' + a.id), a.name + ' removed') : setSure(true))}>{sure ? 'Yes, remove it' : 'Remove'}</button>
        </div>
      </div>
    );
  }
  const facts: [string, string | null][] = [
    ['Available now', a.available != null && a.available !== a.balance && a.group === 'cash' ? usd(a.available, true) : null],
    ['Credit limit', a.limit != null ? usd(a.limit) : null],
    ['Payment due', a.dueDate && a.dueDate >= data.today ? `${a.dueAmount != null ? usd(a.dueAmount, true) + ' on ' : ''}${shortDate(a.dueDate)}` : null],
    ['Minimum due', a.minDue != null ? usd(a.minDue, true) : null],
    ['Interest rate', a.apr != null ? a.apr + '%' : null],
    ['Last updated', item.syncedAt ? when(item.syncedAt) : 'Not yet'],
  ];
  const others = data.accounts.filter((x) => x.itemId === item.id && !x.closed && x.id !== a.id).length;
  return (
    <div className="box">
      {item.status === 'login_required' && (
        <>
          <p>{item.name} stopped sharing updates, so this balance may be out of date.</p>
          <button className="bt pri" style={{ alignSelf: 'flex-start' }} onClick={() => connect({ kind: item.kind, itemId: item.id })}>Sign in again</button>
        </>
      )}
      {facts.map(([k, v]) => v && (
        <div className="kv" key={k}>
          <span className="m">{k}</span>
          <span className="n">{v}</span>
        </div>
      ))}
      {sure ? (
        <>
          <p>
            This disconnects {item.name}{others > 0 && ` and its ${others} other ${others === 1 ? 'account' : 'accounts'}`}. Your past spending stays.
            {data.env === 'production' && ' It does not free up one of your 10 bank logins.'}
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="bt danger" onClick={() => run(() => api('DELETE', 'items/' + item.id), item.name + ' disconnected')}>Disconnect</button>
            <button className="bt" onClick={() => setSure(false)}>Keep it</button>
          </div>
        </>
      ) : (
        <button className="lk" style={{ alignSelf: 'flex-start', color: 'var(--mute)' }} onClick={() => setSure(true)}>Disconnect {item.name}</button>
      )}
      {data.env !== 'production' && item.status === 'ok' && (
        <button className="lk" style={{ alignSelf: 'flex-start', color: 'var(--mute)' }} onClick={() => run(async () => {
          await api('POST', 'break-login/' + item.id);
          await api('POST', 'sync/' + item.id).catch(() => {});
        })}>Test an expired sign-in</button>
      )}
    </div>
  );
}

export const when = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return (d.toDateString() === new Date().toDateString() ? 'Today' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) + ', ' + time;
};

export function Worth() {
  const { data, focus, open, go } = useStore();
  const [shown, setShown] = useState<string | null>(focus);
  return (
    <>
      <History />
      <div className="g2">
        {GROUPS.map(([g, label]) => {
          const list = data.accounts.filter((a) => a.group === g && !a.closed);
          if (!list.length) return null;
          return (
            <section key={g} className="card" style={{ gap: 8 }}>
              <div className="hd">
                <h2 style={{ display: 'flex', alignItems: 'center', gap: 9 }}><span style={{ display: 'flex', color: GROUP_COLOR[g] }}><Icon name={groupIcon(g)} size={18} /></span>{label}</h2>
                <span className="n" style={{ fontWeight: 600 }}>{usd(list.reduce((a, x) => a + x.balance, 0))}</span>
              </div>
              {g === 'investment' && <More onClick={() => go('invest')}>See what it's in</More>}
              <div className="list">
                {list.map((a) => {
                  const item = data.items.find((i) => i.id === a.itemId);
                  return (
                    <div key={a.id}>
                      <button className="row" aria-expanded={shown === a.id} onClick={() => setShown(shown === a.id ? null : a.id)}>
                        {item ? <BankLogo item={item} /> : <Tile icon={accountIcon(a)} color={GROUP_COLOR[g]} size={38} />}
                        <span className="x">
                          <span className="t">
                            {a.name}
                            {item?.status === 'login_required' && <span className="bdg w">Sign in again</span>}
                          </span>
                          <span className="m">{item ? item.name + (a.mask ? ' •••• ' + a.mask : '') : 'Typed in by you'}</span>
                        </span>
                        <span className="n">{usd(a.balance, true)}</span>
                      </button>
                      {shown === a.id && <Details key={a.id + a.balance} a={a} />}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
        <Investing />
      </div>
      <div>
        <button className="bt" onClick={() => open({ name: 'add' })}>
          <Icon name="plus" size={15} />
          Add an account
        </button>
      </div>
    </>
  );
}
