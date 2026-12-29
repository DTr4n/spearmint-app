import { useState } from 'react';
import type { LinkResult } from './api';
import { api } from './api';
import { useStore } from './store';
import { Icon } from './icons';
import { Dialog } from './ui';

export function AddAccount({ onClose }: { onClose(): void }) {
  const { data, connect, open } = useStore();
  const typed = data.accounts.filter((a) => !a.itemId && a.group === 'investment' && !a.closed);
  return (
    <Dialog title="Add an account" onClose={onClose}>
      <p>You sign in through Plaid's window or your bank's own site. Spearmint never sees your password. If your bank also holds investments, pick them in the same sign-in when it offers them.</p>
      <button className="bt pri" onClick={() => connect({ kind: 'bank' })}><Icon name="cash" />Bank, credit card or loan</button>
      <button className="bt" onClick={() => connect({ kind: 'investments' })}><Icon name="investment" />Investment or retirement account</button>
      <button className="bt" onClick={() => open({ name: 'manual' })}><Icon name="asset" />Type one in, like a home, car or 401(k)</button>
      {data.items.length > 0 && (
        <p className="m">
          Already connected: {data.items.map((i) => i.name).join(', ')}. If one stops updating, use "Sign in again" on its account instead of adding it here.
        </p>
      )}
      {typed.length > 0 && <p className="m">You typed in {typed.map((a) => a.name).join(', ')}. If you connect the same account here, remove the typed-in one so it isn't counted twice.</p>}
      {data.env === 'production' && <p className="m">{data.slotsUsed} of 10 free bank logins used. Removing a bank doesn't give its login back.</p>}
    </Dialog>
  );
}

export function ManualAccount({ onClose }: { onClose(): void }) {
  const { run } = useStore();
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [group, setGroup] = useState<'other' | 'investment' | 'loan'>('other');
  const cents = Math.round(Number(value.replace(/[$,\s]/g, '')) * 100);
  const ok = name.trim() && value.trim() && Number.isFinite(cents);
  return (
    <Dialog title="Type in an account" onClose={onClose}>
      <form className="form" onSubmit={(e) => {
        e.preventDefault();
        if (ok) run(() => api('POST', 'accounts', { name, balance: Math.abs(cents), group }), name.trim() + ' added').then((done) => done && onClose());
      }}>
        <label>Name<input autoFocus maxLength={60} placeholder="Car" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Type
          <select value={group} onChange={(e) => setGroup(e.target.value as typeof group)}>
            <option value="other">Something you own</option>
            <option value="investment">Investment or retirement account</option>
            <option value="loan">Money you owe</option>
          </select>
        </label>
        <label>{group === 'loan' ? 'Amount owed' : 'What it is worth'}<input inputMode="decimal" placeholder="9000" value={value} onChange={(e) => setValue(e.target.value)} /></label>
        <button className="bt pri" disabled={!ok}>Add it</button>
      </form>
    </Dialog>
  );
}

const SAMPLE_BANKS = {
  bank: [['harbor', 'Harbor Bank'], ['northline', 'Northline'], ['pinecrest', 'Pinecrest'], ['federal', 'Federal Servicer']],
  investments: [['summit', 'Summit Retirement'], ['lakeview', 'Lakeview Invest']],
};
/** Stands in for Plaid's window when the app runs on made-up banks. */
export function SampleLink({ kind, repair, onDone }: { kind: keyof typeof SAMPLE_BANKS; repair: string | null; onDone(r: LinkResult | null): void }) {
  const pick = (id: string, name: string) => onDone({ publicToken: 'mock-public-' + id, institutionId: id, institutionName: name });
  return (
    <Dialog title={repair ? 'Sign in to ' + repair : 'Pick a sample bank'} onClose={() => onDone(null)}>
      <p className="m">With real banks, Plaid's secure sign-in window opens here.</p>
      {repair ? (
        <button className="bt pri" onClick={() => pick('', repair)}>Sign in (sample)</button>
      ) : (
        SAMPLE_BANKS[kind].map(([id, name]) => <button key={id} className="bt" onClick={() => pick(id, name)}>{name}</button>)
      )}
    </Dialog>
  );
}

export function SameBank({ name, onAnswer }: { name: string; onAnswer(add: boolean): void }) {
  return (
    <Dialog title={name + ' is already connected'} onClose={() => onAnswer(false)}>
      <p>Only add it again if this is a different login, such as a partner's. The same login twice would count everything double.</p>
      <button className="bt pri" onClick={() => onAnswer(false)}>Don't add it</button>
      <button className="bt" onClick={() => onAnswer(true)}>It's a different login</button>
    </Dialog>
  );
}
