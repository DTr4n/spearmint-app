export const CATEGORIES = {
  rent: 'Housing',
  groceries: 'Groceries',
  dining: 'Restaurants',
  online: 'Shopping',
  gas: 'Gas',
  travel: 'Travel',
  streaming: 'Streaming',
  drugstore: 'Drugstore',
  bills: 'Bills',
  other: 'Everything else',
} as const;

export type SpendCategory = keyof typeof CATEGORIES;
/** `transfer` is money moving between your own accounts. It never counts as income or spending. */
export type Category = SpendCategory | 'income' | 'transfer';

export const SPEND_CATEGORIES = Object.keys(CATEGORIES) as SpendCategory[];
export const isSpend = (c: string): c is SpendCategory => c in CATEGORIES;
export const isCategory = (c: unknown): c is Category =>
  typeof c === 'string' && (Object.hasOwn(CATEGORIES, c) || c === 'income' || c === 'transfer');
export const categoryName = (c: Category) =>
  c === 'income' ? 'Income' : c === 'transfer' ? 'Transfer' : CATEGORIES[c];

const EXACT: Record<string, Category> = {
  FOOD_AND_DRINK_GROCERIES: 'groceries',
  TRANSPORTATION_GAS: 'gas',
  MEDICAL_PHARMACIES_AND_SUPPLEMENTS: 'drugstore',
  ENTERTAINMENT_TV_AND_MOVIES: 'streaming',
  ENTERTAINMENT_MUSIC_AND_AUDIO: 'streaming',
  RENT_AND_UTILITIES_RENT: 'rent',
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: 'rent',
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: 'transfer',
  TRANSFER_IN_DEPOSIT: 'income',
  TRANSFER_OUT_WITHDRAWAL: 'other',
  GENERAL_SERVICES_INSURANCE: 'bills',
};
const BY_PRIMARY: [string, Category][] = [
  ['INCOME', 'income'],
  ['TRANSFER_', 'transfer'],
  ['LOAN_DISBURSEMENTS', 'transfer'],
  ['LOAN_PAYMENTS', 'bills'],
  ['FOOD_AND_DRINK', 'dining'],
  ['GENERAL_MERCHANDISE', 'online'],
  ['RENT_AND_UTILITIES', 'bills'],
  ['TRAVEL', 'travel'],
];

/** Turns Plaid's detailed category into one of the app's. */
export function fromPlaid(detailed: string | null | undefined): Category {
  if (!detailed) return 'other';
  return EXACT[detailed] ?? BY_PRIMARY.find(([p]) => detailed.startsWith(p))?.[1] ?? 'other';
}
