import {
  ArrowLeftRight, Banknote, Bitcoin, CalendarClock, Car, CarTaxiFront, ChartLine, ChartPie, Check, ChevronLeft, ChevronRight, CircleQuestionMark, CreditCard, Ellipsis, Fuel, Gem,
  GraduationCap, HandCoins, HeartPulse, House, Landmark, Layers, LayoutDashboard, Minus, Moon, Pencil, PiggyBank, Pill, Plane, Plus, Receipt, RefreshCw, ScrollText, Search, Shapes, ShoppingBag, ShoppingCart, SlidersVertical,
  Sparkles, Sprout, Sun, Ticket, TrendingUp, Tv, UsersRound, Utensils, X, type LucideIcon,
} from 'lucide-react';
import type { Account, Group } from '../shared/types';

const ICONS = {
  rent: House, online: ShoppingBag, groceries: ShoppingCart, dining: Utensils, travel: Plane, bills: Receipt, gas: Fuel, transport: CarTaxiFront,
  health: HeartPulse, fun: Ticket, streaming: Tv, drugstore: Pill, other: Shapes, income: Banknote, transfer: ArrowLeftRight,
  fund: Layers, mixed: SlidersVertical, bond: ScrollText, crypto: Bitcoin, people: UsersRound, minus: Minus, invest: Sprout, left: PiggyBank, rest: Ellipsis, unknown: CircleQuestionMark,
  home: LayoutDashboard, flow: ChartPie, worth: TrendingUp, cards: CreditCard,
  prev: ChevronLeft, next: ChevronRight, recap: Sparkles, sun: Sun, moon: Moon, refresh: RefreshCw, plus: Plus, search: Search, check: Check, close: X, edit: Pencil, calendar: CalendarClock,
  cash: Landmark, savings: PiggyBank, card: CreditCard, investment: ChartLine, loan: HandCoins, auto: Car, student: GraduationCap, mortgage: House, asset: Gem,
} satisfies Record<string, LucideIcon>;
export type IconName = keyof typeof ICONS;

export const Icon = ({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) => {
  const I = ICONS[name];
  return <I className={className} aria-hidden="true" size={size} strokeWidth={1.9} />;
};

export const groupIcon = (g: Group): IconName => (g === 'other' ? 'asset' : g);
export const accountIcon = (a: Account): IconName => {
  const s = a.subtype ?? '';
  if (a.group === 'cash' && s !== 'checking') return 'savings';
  if (s === 'auto' || (a.group === 'other' && /\b(car|truck|suv|van)\b/i.test(a.name))) return 'auto';
  if (s === 'student') return 'student';
  if (s === 'mortgage' || s === 'home equity' || (a.group === 'other' && /\b(home|house|condo)\b/i.test(a.name))) return 'mortgage';
  return groupIcon(a.group);
};
