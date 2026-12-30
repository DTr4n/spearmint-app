/** What an investment really is, in plain words. */
export const KINDS = {
  fund: 'Stock funds',
  stock: 'Individual stocks',
  mixed: 'Target-date funds',
  bond: 'Bonds',
  cash: 'Cash',
  crypto: 'Crypto',
  other: 'Other',
} as const;
export type HoldingKind = keyof typeof KINDS;
export const isKind = (v: unknown): v is HoldingKind => typeof v === 'string' && Object.hasOwn(KINDS, v);

/** Plaid says "ETF" or "mutual fund" but not what's inside, so a fund is sorted by its name. The person can correct it. */
export function kindOf(type: string | null, name: string, cashLike: boolean): HoldingKind {
  if (type === 'cryptocurrency') return 'crypto';
  if (type === 'cash') return 'cash';
  if (type === 'fixed income') return 'bond';
  if (type === 'equity') return 'stock';
  if (type === 'derivative' || type === 'loan') return 'other';
  if (cashLike || /money (market|mkt)|\bcash\b|settlement fund|sweep/i.test(name)) return 'cash';
  if (/bitcoin|ethereum|crypto/i.test(name)) return 'crypto';
  if (/\b(target|freedom|lifepath|lifestrategy|lifecycle|balanced|allocation|retirement)\b|\b20[2-7][05]\b/i.test(name)) return 'mixed';
  if (/\b(bonds?|bd|fixed inc(ome)?|treas(ury|uries)?|muni(cipal)?|tips)\b/i.test(name)) return 'bond';
  if (/\b(gold|silver|commodit(y|ies))\b/i.test(name)) return 'other';
  return type === 'etf' || type === 'mutual fund' || /\b(index|equity|s&p|stock)\b/i.test(name) ? 'fund' : 'other';
}
