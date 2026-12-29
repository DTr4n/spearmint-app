import { useState } from 'react';
import { categoryName, merchantOf, SPEND_CATEGORIES, type Category } from '../shared/categories';
import type { Transaction } from '../shared/types';
import { useStore } from './store';
import { CategoryIcon } from './ui';

const OPTIONS: Category[] = [...SPEND_CATEGORIES, 'invest', 'income', 'transfer'];
export const pickName = (c: Category) => (c === 'transfer' ? 'Not spending' : c === 'other' ? 'Something else' : categoryName(c));
/** Words a bank uses for many different places, so remembering them would lump unrelated purchases together. */
const VAGUE = /^(check|atm|withdrawal|deposit|payment|transfer|venmo|zelle|paypal|cash ?app|sent to)\b/i;

/** Lets the person say what a purchase was, and have the app remember it. */
export function Identify({ t, onDone }: { t: Transaction; onDone?(): void }) {
  const { data, identify, forget } = useStore();
  const bankText = t.original ?? t.name;
  const place = merchantOf(bankText);
  const same = place ? data.transactions.filter((x) => !x.fromPay && x.id !== t.id && merchantOf(x.original ?? x.name) === place).length : 0;
  const [name, setName] = useState(t.original ? t.name : '');
  const [category, setCategory] = useState<Category | null>(t.unsure ? null : t.category);
  const [always, setAlways] = useState(!!place && !VAGUE.test(bankText));
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="identify"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!category || busy) return;
        setBusy(true);
        if (await identify(t, { name: name.trim() || null, category, always: always && !!place })) onDone?.();
        setBusy(false);
      }}
    >
      <label>
        {t.unsure ? 'What was this?' : 'Name'}
        <input maxLength={80} placeholder={t.unsure ? 'Coffee cart, haircut, birthday gift…' : bankText} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {t.original && <p className="m">Your bank calls it “{t.original}”.</p>}
      <div className="pick" role="group" aria-label="Category">
        {OPTIONS.map((c) => (
          <button type="button" key={c} className={c === category ? 'on' : ''} aria-pressed={c === category} onClick={() => setCategory(c)}>
            <CategoryIcon of={c} size={34} />
            {pickName(c)}
          </button>
        ))}
      </div>
      {place && (
        <label className="switch">
          <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
          <span>
            Remember this for next time
            <span className="m">{same ? `Also updates ${same} other ${same === 1 ? 'purchase' : 'purchases'} from the same place` : 'Future purchases from the same place will match'}</span>
          </span>
        </label>
      )}
      <div className="acts">
        <button className="bt pri" disabled={!category || busy}>Save</button>
        {t.remembered && (
          <button type="button" className="bt" onClick={() => forget(t)}>Stop remembering</button>
        )}
      </div>
    </form>
  );
}
