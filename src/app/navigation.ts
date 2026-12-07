import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChartColumnBig,
  History,
  Layers,
  LayoutGrid,
  Package,
  ReceiptText,
  Settings2,
  PackageX,
  type LucideIcon,
} from 'lucide-react';
import type { RouteId } from './router';

export interface NavItem {
  id: RouteId;
  label: string;
  /** Short label for compact tiles. */
  short?: string;
  icon: LucideIcon;
  /** Operational meaning (shown only on hover / active). */
  tone?: 'in' | 'out' | 'waste';
  /** Extra words for the quick-jump search. */
  keywords?: string;
}

export interface NavGroup {
  id: 'overview' | 'inventory' | 'operations' | 'management';
  label: string;
  /** Operations render as a compact tile row. */
  layout: 'list' | 'tiles';
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'overview',
    label: 'نظرة عامة',
    layout: 'list',
    items: [{ id: 'dashboard', label: 'لوحة التحكم', icon: LayoutGrid, keywords: 'الرئيسية ملخص اليوم' }],
  },
  {
    id: 'inventory',
    label: 'المخزون',
    layout: 'list',
    items: [
      { id: 'balances', label: 'أرصدة المخزون', icon: Layers, keywords: 'رصيد لفات جرد تسوية' },
      { id: 'products', label: 'الأصناف', icon: Package, keywords: 'مواد تصنيفات وحدات' },
      { id: 'movements', label: 'سجل الحركات', icon: History, keywords: 'تاريخ تصحيح' },
      { id: 'reports', label: 'التقارير', icon: ChartColumnBig, keywords: 'يومي أسبوعي pdf excel' },
    ],
  },
  {
    id: 'operations',
    label: 'العمليات',
    layout: 'tiles',
    items: [
      { id: 'incoming', label: 'تسجيل وارد', short: 'وارد', icon: ArrowDownToLine, tone: 'in', keywords: 'استلام إضافة' },
      { id: 'outgoing', label: 'تسجيل خارج', short: 'خارج', icon: ArrowUpFromLine, tone: 'out', keywords: 'استهلاك صرف' },
      { id: 'waste', label: 'تسجيل هالك', short: 'هالك', icon: PackageX, tone: 'waste', keywords: 'تالف قص خاطئ' },
    ],
  },
  {
    id: 'management',
    label: 'الإدارة',
    layout: 'list',
    items: [
      { id: 'closing', label: 'الإغلاق اليومي', icon: ReceiptText, keywords: 'مبيعات فواتير طباعة' },
      { id: 'settings', label: 'الإعدادات', icon: Settings2, keywords: 'نسخ احتياطي استعادة وحدات' },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

export const ROUTE_TITLES: Record<RouteId, string> = {
  dashboard: 'لوحة التحكم',
  products: 'الأصناف',
  balances: 'أرصدة المخزون',
  incoming: 'تسجيل وارد',
  outgoing: 'تسجيل خارج',
  waste: 'تسجيل هالك',
  movements: 'سجل الحركات',
  reports: 'التقارير',
  closing: 'الإغلاق اليومي',
  settings: 'الإعدادات',
};
