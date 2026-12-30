import { useState } from 'react';
import { KINDS, type HoldingKind } from '../shared/holdings';
import type { Account } from '../shared/types';
import { api } from './api';
import { Icon } from './icons';
import { allocation, groupPieces, usd, type Piece, type SplitBy } from './model';
import { useStore } from './store';
import { Ring, Segments, Tile, useCount } from './ui';

const KIND_COLOR: Record<HoldingKind | 'unknown', string> = { fund: 'var(--c1)', stock: 'var(--c7)', mixed: 'var(--c4)', bond: 'var(--c3)', cash: 'var(--mint)', crypto: 'var(--c2)', other: 'var(--c5)', unknown: 'var(--c8)' };
const KIND_ICON = { fund: 'fund', stock: 'worth', mixed: 'mixed', bond: 'bond', cash: 'income', crypto: 'crypto', other: 'other', unknown: 'unknown' } as const;
const kindName = (k: Piece['kind']) => (k === 'unknown' ? 'Not broken down' : KINDS[k]);
const RANKED = ['var(--c1)', 'var(--c7)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c2)'];
const pct = (v: number, of: number) => (v / of < 0.01 ? '<1%' : Math.round((v / of) * 100) + '%');

/** For an account with no list of holdings: the person says roughly what it's in. */
function MixForm({ a, onDone }: { a: Account; onDone(): void }) {
  const { data, run } = useStore();
  const [mix, setMix] = useState<Partial<Record<HoldingKind, string>>>(() => Object.fromEntries(Object.entries(data.mixes.find((m) => m.accountId === a.id)?.mix ?? {}).map(([k, v]) => [k, String(v)])));
  const parts = Object.entries(mix).map(([k, v]) => [k, Number(v) || 0] as const).filter(([, v]) => v !== 0);
  const sum = parts.reduce((t, [, v]) => t + v, 0);
  const ok = parts.every(([, v]) => Number.isInteger(v) && v > 0) && sum <= 100;
  return (
    <form className="split" onSubmit={async (e) => {
      e.preventDefault();
      if (ok && (await run(() => api('PUT', 'mixes/' + encodeURIComponent(a.id), { mix: Object.fromEntries(parts) }), a.name + ' saved'))) onDone();
    }}>
      <p>Your plan's website lists this, often under "Investments" or "Holdings". A rough guess is fine.</p>
      <div className="chips">
        <button type="button" className="chip" onClick={() => setMix({ mixed: '100' })}>All in a target-date fund</button>
        <button type="button" className="chip" onClick={() => setMix({ fund: '100' })}>All in stock funds</button>
      </div>
      {(Object.keys(KINDS) as HoldingKind[]).map((k) => (
        <label key={k} className="mixrow">
          <span><Tile icon={KIND_ICON[k]} color={KIND_COLOR[k]} size={32} />{KINDS[k]}</span>
          <span><input inputMode="numeric" placeholder="0" value={mix[k] ?? ''} onChange={(e) => setMix({ ...mix, [k]: e.target.value })} />%</span>
        </label>
      ))}
      <p className="m" aria-live="polite">{sum > 100 ? `That adds up to ${sum}%. Take off ${sum - 100}%.` : !ok ? 'Use whole numbers.' : sum < 100 ? `${100 - sum}% not placed yet.` : 'That adds up to 100%.'}</p>
      <div className="acts"><button className="bt pri" disabled={!ok}>Save</button></div>
    </form>
  );
}

function PieceRow({ p, total, open, onToggle }: { p: Piece; total: number; open: boolean; onToggle(): void }) {
  const { data, run } = useStore();
  const [mixing, setMixing] = useState<string | null>(null);
  const bank = (a: Account) => data.items.find((i) => i.id === a.itemId)?.name ?? 'Typed in by you';
  const gain = p.cost ? p.value - p.cost : null;
  const only = p.parts.length === 1 ? p.parts[0].account : null;
  return (
    <div>
      <button className="row" aria-expanded={open} onClick={onToggle}>
        <Tile icon={KIND_ICON[p.kind]} color={KIND_COLOR[p.kind]} size={38} />
        <span className="x">
          <span className="t">{p.name}{p.ticker && p.ticker !== p.name && <span className="bdg">{p.ticker}</span>}</span>
          <span className="m">{kindName(p.kind)}{only ? `, ${p.name.startsWith(only.name) ? bank(only) : only.name}` : `, ${p.parts.length} accounts`}</span>
        </span>
        <span className="n" style={{ textAlign: 'right' }}>{usd(p.value)}<span className="m" style={{ display: 'block', fontWeight: 400 }}>{pct(p.value, total)}</span></span>
      </button>
      {open && (
        <div className="box">
          {p.parts.map(({ account, value }) => (
            <div className="kv" key={account.id}><span>{account.name}<span className="m">, {bank(account)}</span></span><span className="n">{usd(value, true)}</span></div>
          ))}
          {gain != null && p.kind !== 'cash' && (
            <div className="kv"><span className="m">Gain or loss, from your brokerage's records</span><span className="n" style={{ color: gain >= 0 ? 'var(--green)' : undefined }}>{gain >= 0 ? '+' : ''}{usd(gain, true)} ({Math.round((gain / p.cost!) * 100)}%)</span></div>
          )}
          {p.securityId && (
            <label className="kv"><span className="m">Counts as</span>
              <select value={p.kind} onChange={(e) => run(() => api('PUT', 'kinds/' + encodeURIComponent(p.securityId!), { kind: e.target.value }), `${p.name} now counts as ${KINDS[e.target.value as HoldingKind].toLowerCase()}`)}>
                {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          )}
          {p.canMix && only && (mixing === only.id ? <MixForm a={only} onDone={() => setMixing(null)} /> : (
            <button className="bt" style={{ alignSelf: 'flex-start' }} onClick={() => setMixing(only.id)}><Icon name="edit" size={16} />{p.kind === 'unknown' ? "Say what it's in" : "Change what it's in"}</button>
          ))}
          {p.kind === 'unknown' && !p.canMix && <p className="m">Your brokerage reports this much in the account but doesn't say what it is.</p>}
        </div>
      )}
    </div>
  );
}

export function Investments() {
  const { data, open: openDialog } = useStore();
  const [by, setBy] = useState<SplitBy>('kind');
  const [bank, setBank] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [limit, setLimit] = useState(12);
  const all = allocation(data, bank);
  const total = all.reduce((a, p) => a + p.value, 0);
  const groups = groupPieces(all, by).map((g, i) => ({
    ...g,
    name: by === 'kind' ? kindName(g.key as Piece['kind']) : g.name,
    color: g.key === 'rest' ? 'var(--c8)' : by === 'kind' ? KIND_COLOR[g.key as Piece['kind']] : RANKED[i % RANKED.length],
    icon: by === 'kind' ? KIND_ICON[g.key as Piece['kind']] : g.key === 'rest' ? ('rest' as const) : by === 'account' ? ('investment' as const) : KIND_ICON[g.kind],
  }));
  const sel = groups.find((g) => g.key === pick) ?? null;
  const count = useCount(sel ? sel.value : total);
  if (!data.accounts.some((a) => a.group === 'investment' && !a.closed))
    return (
      <section className="card empty" style={{ minHeight: 260 }}>
        <p className="m">Connect a brokerage or retirement account, or type one in, to see where your money is invested.</p>
        <button className="bt pri" onClick={() => openDialog({ name: 'add' })}>Add an account</button>
      </section>
    );
  const list = sel ? all.filter((p) => sel.keys.includes(p.key)) : all;
  const rows = sel && by === 'account' && sel.key !== 'rest' ? list.map((p) => ({ ...p, parts: p.parts.filter((x) => x.account.id === sel.key) })).map((p) => ({ ...p, value: p.parts.reduce((a, x) => a + x.value, 0), cost: null })).sort((a, b) => b.value - a.value) : list;
  const known = all.filter((p) => p.cost && p.kind !== 'cash');
  const paid = known.reduce((a, p) => a + p.cost!, 0);
  const gain = known.reduce((a, p) => a + p.value, 0) - paid;
  const top = all.filter((p) => p.kind !== 'unknown' && p.kind !== 'cash')[0];
  const unknown = all.filter((p) => p.kind === 'unknown').reduce((a, p) => a + p.value, 0);
  const toggle = (k: string) => { setPick(pick === k ? null : k); setLimit(12); setShown(null); };
  return (
    <>
      <section className="card">
        <div className="hd" style={{ flexWrap: 'wrap' }}>
          <h2>Where it's invested</h2>
          <Segments<SplitBy> label="Group by" value={by} onPick={(v) => { setBy(v); setPick(null); setShown(null); }} options={[['kind', 'Type'], ['account', 'Account'], ['holding', 'Holding']]} />
        </div>
        {total <= 0 ? <p className="m">Nothing invested yet.</p> : (
          <div className="ringrow">
            <Ring parts={groups} total={total} hit={(k) => k === sel?.key} dim={!!sel} onPick={toggle}>
              <span className="m">{sel ? sel.name : bank ? 'Invested and in the bank' : 'Invested'}</span>
              <span className="d n" style={total >= 1e8 ? { fontSize: 32 } : undefined}>{usd(count)}</span>
              <span className="m">{sel ? pct(sel.value, total) + ' of the total' : known.length ? `${gain >= 0 ? 'Up' : 'Down'} ${usd(Math.abs(gain))}` : `${groups.length} ${groups.length === 1 ? 'part' : 'parts'}`}</span>
            </Ring>
            <div>
              {groups.map((g) => (
                <button key={g.key} className={'leg' + (sel?.key === g.key ? ' on' : '')} aria-pressed={sel?.key === g.key} onClick={() => toggle(g.key)}>
                  <Tile icon={g.icon} color={g.color} />
                  <span>{g.name}</span>
                  <span className="m n">{pct(g.value, total)}</span>
                  <span className="n">{usd(g.value)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="hd" style={{ borderTop: '1px solid var(--line)', paddingTop: 12, marginTop: 'auto', flexWrap: 'wrap' }}>
          <p className="m">
            {top && `Your largest holding is ${top.name}, at ${pct(top.value, total)}.`}
            {known.length > 0 && ` The ${gain >= 0 ? 'gain' : 'loss'} is against the ${usd(paid)} you paid, for holdings where your brokerage shares that.`}
            {unknown > 0 && ` ${usd(unknown)} isn't broken down yet.`}
          </p>
          <label className="switch"><input type="checkbox" checked={bank} onChange={(e) => { setBank(e.target.checked); setPick(null); }} /><span>Include bank cash</span></label>
        </div>
      </section>
      <section className="card">
        <div className="hd">
          <h2>{sel ? sel.name : 'Everything you hold'}<span className="m" style={{ fontWeight: 400, marginLeft: 10 }}>{rows.length} {rows.length === 1 ? 'item' : 'items'}</span></h2>
          {sel && <button className="lk" onClick={() => toggle(sel.key)}>Show all</button>}
        </div>
        <div className="list">
          {rows.slice(0, limit).map((p) => <PieceRow key={p.key} p={p} total={total} open={shown === p.key} onToggle={() => setShown(shown === p.key ? null : p.key)} />)}
        </div>
        {rows.length > limit && <button className="bt" onClick={() => setLimit(limit + 30)}>Show more</button>}
      </section>
    </>
  );
}
