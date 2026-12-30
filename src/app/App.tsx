import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppData, Transaction } from '../shared/types';
import { AddAccount, ManualAccount, SameBank, SampleLink } from './AddAccount';
import { api, ApiError, loadData, openLink, returningFromBank, syncItem, type LinkRequest, type LinkResult } from './api';
import { Cards } from './Cards';
import { AddContribution } from './Contributions';
import { Home } from './Home';
import { Investments } from './Investments';
import { monthOf, ratedCards, shiftMonth, type SliceKey } from './model';
import { Recap } from './Recap';
import { Spending } from './Spending';
import { StoreContext, type DialogName, type Store, type View } from './store';
import { Icon, type IconName } from './icons';
import { pickName } from './Identify';
import { Leaf } from './ui';
import { when, Worth } from './Worth';

const TABS: [View, string, IconName][] = [
  ['home', 'Home', 'home'],
  ['spending', 'Spending', 'flow'],
  ['worth', 'Net worth', 'worth'],
  ['invest', 'Investments', 'investment'],
  ['cards', 'Cards', 'cards'],
];
const startDark = () => {
  const saved = localStorage.getItem('spearmint-theme');
  return saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};
const greeting = (h = new Date().getHours()) => (h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
interface Toast {
  text: string;
  undo?: () => void;
}
type Ask =
  | { type: 'sample'; req: LinkRequest; repair: string | null; answer(r: LinkResult | null): void }
  | { type: 'same'; name: string; answer(add: boolean): void };

export function App() {
  const [data, setData] = useState<AppData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [dark, setDark] = useState(startDark);
  const [view, setView] = useState<View>('home');
  const [focus, setFocus] = useState<string | null>(null);
  const [month, setMonthState] = useState('');
  const [slice, setSlice] = useState<SliceKey | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [recap, setRecap] = useState(false);
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [syncing, setSyncing] = useState<string | null>(null);
  const main = useRef<HTMLElement>(null);
  const timer = useRef(0);

  const say = useCallback((t: Toast | null) => {
    clearTimeout(timer.current);
    setToast(t);
    if (t) timer.current = window.setTimeout(() => setToast(null), 6000);
  }, []);
  const reload = useCallback(async () => {
    let d = await loadData();
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && d.timezone !== tz) {
      // So "today" on the server matches the person's day, including for the nightly sync.
      await api('PUT', 'settings', { timezone: tz });
      d = await loadData();
    }
    setData(d);
    setMonthState((m) => m || monthOf(d.today));
    return d;
  }, []);
  const first = useCallback(() => {
    setFailed(null);
    reload().catch((e) => setFailed(message(e)));
  }, [reload]);

  useEffect(first, [first]);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#08110d' : '#eef5f1');
  }, [dark]);

  const run = useCallback(
    async (work: () => Promise<unknown>, done?: string) => {
      try {
        await work();
        await reload();
        if (done) say({ text: done });
        return true;
      } catch (e) {
        say({ text: message(e) });
        return false;
      }
    },
    [reload, say],
  );

  const sync = useCallback(
    async (items: { id: string; name: string }[]) => {
      let problem = '';
      for (const i of items) {
        try {
          await syncItem(i.id, () => setSyncing(`Updating ${i.name}…`));
        } catch (e) {
          problem = e instanceof ApiError && e.code === 'ITEM_LOGIN_REQUIRED' ? `${i.name} needs you to sign in again` : `${i.name} didn't update. ${message(e)}`;
        }
      }
      setSyncing(null);
      await reload().catch((e) => (problem ||= message(e)));
      say({ text: problem || (items.length === 1 ? items[0].name + ' is up to date' : 'Everything is up to date') });
    },
    [reload, say],
  );

  const link = useCallback(
    async (req: LinkRequest, known: AppData, resume?: { token: string }) => {
      setDialog(null);
      const repair = req.itemId ? known.items.find((i) => i.id === req.itemId) : undefined;
      try {
        let result: LinkResult | null;
        if (known.env === 'mock') {
          result = await new Promise((answer) => setAsk({ type: 'sample', req, repair: repair?.name ?? null, answer }));
          setAsk(null);
          if (result && repair) await api('POST', 'link-token', req);
        } else result = await openLink(req, resume);
        if (!result) return;
        if (repair) return await sync([repair]);
        const { institutionId, institutionName } = result;
        if (institutionId && known.items.some((i) => i.institutionId === institutionId)) {
          const add = await new Promise<boolean>((answer) => setAsk({ type: 'same', name: institutionName, answer }));
          setAsk(null);
          if (!add) return;
        }
        setSyncing(`Connecting ${institutionName}…`);
        const { id } = await api<{ id: string }>('POST', 'items', { ...result, kind: req.kind });
        await sync([{ id, name: institutionName }]);
      } catch (e) {
        setSyncing(null);
        setAsk(null);
        say({ text: message(e) });
      }
    },
    [say, sync],
  );

  // A bank that was just connected can take a minute to send its history, so look again a few times.
  const looks = useRef(0);
  useEffect(() => {
    const waiting = data?.items.filter((i) => i.status === 'ok' && !i.historyReady) ?? [];
    if (!waiting.length) looks.current = 0;
    if (!waiting.length || syncing || looks.current >= 6) return;
    const t = window.setTimeout(async () => {
      looks.current++;
      for (const i of waiting) await syncItem(i.id).catch(() => {});
      await reload().catch(() => {});
    }, 15000);
    return () => clearTimeout(t);
  }, [data, syncing, reload]);

  // Finish connecting when a bank has sent the person back from its own site.
  const resumed = useRef(false);
  useEffect(() => {
    if (!data || resumed.current) return;
    resumed.current = true;
    const back = returningFromBank();
    if (back) link(back.req, data, { token: back.token }).finally(() => history.replaceState(null, '', '/'));
  }, [data, link]);

  const store = useMemo<Store | null>(() => {
    if (!data) return null;
    const oldest = data.transactions.reduce((a, t) => (t.date < a ? t.date : a), data.today);
    const patch = (id: string, change: Partial<Transaction>) => setData((d) => d && { ...d, transactions: d.transactions.map((t) => (t.id === id ? { ...t, ...change } : t)) });
    const store: Store = {
      data,
      cards: ratedCards(data),
      month,
      firstMonth: monthOf(oldest) < shiftMonth(monthOf(data.today), -11) ? shiftMonth(monthOf(data.today), -11) : monthOf(oldest),
      slice,
      setSlice,
      setMonth: (m) => { setMonthState(m); setSlice(null); },
      view,
      focus,
      go: (v, f) => { setView(v); setFocus(f ?? null); setToast(null); main.current?.scrollTo(0, 0); },
      approve(t) {
        patch(t.id, { reviewed: true });
        const url = 'transactions/' + encodeURIComponent(t.id);
        say({ text: t.name + ' reviewed', undo: () => { say(null); patch(t.id, { reviewed: false }); api('PATCH', url, { reviewed: false }).catch((e) => { patch(t.id, { reviewed: true }); say({ text: message(e) }); }); } });
        api('PATCH', url, { reviewed: true }).catch((e) => { patch(t.id, { reviewed: false }); say({ text: message(e) }); });
      },
      async identify(t, { name, category, always }) {
        const id = encodeURIComponent(t.id);
        type Before = { transaction: object; rule: { category: string; name: string | null } | null };
        try {
          let undo: () => Promise<unknown>;
          if (always) {
            const before = await api<Before>('PUT', 'rules/' + id, { name, category });
            undo = async () => {
              await (before.rule ? api('PUT', 'rules/' + id, before.rule) : api('DELETE', 'rules/' + id));
              await api('PATCH', 'transactions/' + id, before.transaction);
            };
          } else {
            const { before } = await api<{ before: object }>('PATCH', 'transactions/' + id, { name, category, reviewed: true });
            undo = () => api('PATCH', 'transactions/' + id, before);
          }
          await reload();
          say({ text: `Saved as ${name ?? pickName(category)}`, undo: () => { say(null); void run(undo); } });
          return true;
        } catch (e) {
          say({ text: message(e) });
          return false;
        }
      },
      async change(t, body, done) {
        const url = 'transactions/' + encodeURIComponent(t.id);
        try {
          const { before } = await api<{ before: object }>('PATCH', url, body);
          await reload();
          say({ text: done, undo: () => { say(null); void run(() => api('PATCH', url, before)); } });
          return true;
        } catch (e) {
          say({ text: message(e) });
          return false;
        }
      },
      forget: (t) => void run(() => api('DELETE', 'rules/' + encodeURIComponent(t.id)), `Spearmint won't remember ${t.name} any more`),
      saveCard(card) {
        const before = data.cards;
        setData((d) => d && { ...d, cards: [...d.cards.filter((c) => c.accountId !== card.accountId), card] });
        api('PUT', 'cards/' + encodeURIComponent(card.accountId), card).catch((e) => { setData((d) => d && { ...d, cards: before }); say({ text: message(e) }); });
      },
      run,
      connect: (req) => void link(req, data),
      syncAll: () => void sync(data.items.filter((i) => i.status === 'ok')),
      syncing,
      open: setDialog,
    };
    return store;
  }, [data, month, slice, view, focus, syncing, run, say, link, sync, reload]);

  const shell = 'app' + (dark ? ' dark' : '');
  if (!store || !data)
    return (
      <div className={shell}>
        <div className="center">
          {failed ? (
            <div className="welcome">
              <p>{failed}</p>
              <button className="bt" onClick={first}>Try again</button>
            </div>
          ) : (
            <span className="m" role="status">Opening Spearmint…</span>
          )}
        </div>
      </div>
    );

  const empty = !data.accounts.some((a) => !a.closed) && !data.transactions.length;
  const synced = data.items.map((i) => i.syncedAt).filter((s) => s != null).sort();
  const stamp = syncing ?? (data.items.some((i) => !i.historyReady) ? 'Still bringing in older transactions' : synced.length ? 'Updated ' + when(synced[0]).replace(/^T/, 't') : 'No banks connected');
  const [status, detail] =
    data.env === 'mock' ? ['Sample data', 'No real accounts connected'] : data.env === 'sandbox' ? ['Test banks', "Plaid's fake accounts"] : [`${data.slotsUsed} of 10`, 'free bank logins used'];

  return (
    <StoreContext.Provider value={store}>
      <div className={shell}>
        {empty ? (
          <div className="center">
            <div className="welcome">
              <Leaf size={72} />
              <h1>Welcome to Spearmint</h1>
              <p className="m">{syncing ?? 'Connect an account to see your cash flow, net worth and best cards in one place.'}</p>
              <div className="acts">
                {data.env === 'mock' && <button className="bt pri" onClick={() => run(async () => {
                  setSyncing('Loading sample data…');
                  try {
                    await api('POST', 'sample');
                    for (const i of (await loadData()).items) await syncItem(i.id);
                  } finally {
                    setSyncing(null);
                  }
                })} disabled={!!syncing}>Load sample data</button>}
                <button className={'bt' + (data.env === 'mock' ? '' : ' pri')} disabled={!!syncing} onClick={() => setDialog({ name: 'add' })}>Add an account</button>
              </div>
            </div>
          </div>
        ) : (
          <div className="shell">
            <nav className="side" aria-label="Main">
              <div className="brand"><Leaf size={26} />Spearmint</div>
              {TABS.map(([v, label, icon]) => (
                <button key={v} className={'nav' + (v === view ? ' on' : '')} aria-current={v === view ? 'page' : undefined} onClick={() => store.go(v)}>
                  <Icon name={icon} size={20} />
                  <span className="long">{label}</span>
                  <span className="short">{v === 'invest' ? 'Invest' : label}</span>
                </button>
              ))}
              <div className="wide m" style={{ marginTop: 'auto', padding: '0 10px' }}>
                <span style={{ display: 'block', color: 'var(--ink)', fontWeight: 500 }}>{status}</span>
                {detail}
              </div>
            </nav>
            <main className="main" ref={main}>
              <div className="wrap">
                <div className="only-s m" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 17, fontWeight: 600, color: 'var(--ink)' }}><Leaf size={23} />Spearmint</span>
                  {data.env !== 'production' && <span>{status}</span>}
                </div>
                <div className="top">
                  <div>
                    <h1>{view === 'home' ? greeting() : TABS.find(([v]) => v === view)![1]}</h1>
                    <p className="m" style={{ marginTop: 3 }} role="status">{stamp}</p>
                  </div>
                  <div className="acts">
                    {view === 'home' && <button className="bt recapbtn" aria-label="Recap" onClick={() => setRecap(true)}><Icon name="recap" size={16} /><span>Recap</span></button>}
                    {data.items.length > 0 && <button className="bt sq" aria-label="Update accounts now" title="Update accounts now" disabled={!!syncing} onClick={store.syncAll}><Icon name="refresh" className={syncing ? 'spin' : undefined} /></button>}
                    <button className="bt sq" aria-label={dark ? 'Switch to light' : 'Switch to dark'} onClick={() => { localStorage.setItem('spearmint-theme', dark ? 'light' : 'dark'); setDark(!dark); }}>
                      <Icon name={dark ? 'sun' : 'moon'} />
                    </button>
                  </div>
                </div>
                <div className="page" key={view}>{view === 'home' ? <Home /> : view === 'spending' ? <Spending /> : view === 'worth' ? <Worth /> : view === 'invest' ? <Investments /> : <Cards />}</div>
              </div>
            </main>
          </div>
        )}
        {recap && <Recap onClose={() => setRecap(false)} />}
        {dialog?.name === 'add' && <AddAccount onClose={() => setDialog(null)} />}
        {dialog?.name === 'manual' && <ManualAccount onClose={() => setDialog(null)} />}
        {dialog?.name === 'contribution' && <AddContribution onClose={() => setDialog(null)} />}
        {ask?.type === 'sample' && <SampleLink kind={ask.req.kind} repair={ask.repair} onDone={ask.answer} />}
        {ask?.type === 'same' && <SameBank name={ask.name} onAnswer={ask.answer} />}
        {toast && (
          <div className="toast" role="status">
            <span>{toast.text}</span>
            {toast.undo ? <button onClick={toast.undo}>Undo</button> : <button onClick={() => say(null)}>OK</button>}
          </div>
        )}
      </div>
    </StoreContext.Provider>
  );
}
