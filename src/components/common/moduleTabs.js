import {
  ArrowDownToLine, Handshake, History, Layers, PackageCheck, PackageMinus,
  Briefcase, Clock, DollarSign, Gift, KeyRound,
  BookOpen, Boxes, Building2, Calculator, ChartNoAxesCombined, CreditCard, FileCheck2, FileMinus2, FileSpreadsheet, FileText, Fuel, HardHat, Landmark, Lock,
  LayoutDashboard, LayoutGrid, MapPin, Network, Package, Percent, Receipt, ClipboardList, Scale, Settings, ShieldCheck, ShoppingCart, TrendingUp, Users, Wallet, Workflow,
} from 'lucide-react'
import { navItemsFor } from '../../lib/roles'
import { isNavChildActive } from '../../lib/navigation'

// One icon per menu page, shared by the sidebar and the module tabs.
export const NAV_ICONS = {
  '/quotations': FileText,
  '/sales/billing': Receipt,
  '/sales/receipts': FileCheck2,
  '/sales/credit-notes': FileMinus2,
  '/boq': Calculator,
  '/purchasing?tab=pipeline': Workflow,
  '/purchasing?tab=pr': ClipboardList,
  '/purchasing?tab=po': ShoppingCart,
  '/purchasing?tab=receipts': Package,
  '/store/actions': LayoutGrid,
  '/store': Package,
  '/store/items': Layers,
  '/store/receipts': ArrowDownToLine,
  '/store/issue/new': PackageMinus,
  '/store/adjust': PackageCheck,
  '/store/loans': Handshake,
  '/store/issues': History,
  '/expenses': LayoutDashboard,
  '/accounting/expenses': Receipt,
  '/accounting/internal-expenses': Wallet,
  '/expenses/withholding-tax': Percent,
  '/expenses/payment-prep': CreditCard,
  '/expenses/assets': Landmark,
  '/accounting/journals': BookOpen,
  '/accounting/tax-reports': Percent,
  '/accounting/po-tax-filing': Receipt,
  '/accounting/chart-of-accounts': Network,
  '/accounting/account-settings': Settings,
  '/accounting/period-lock': Lock,
  '/accounting/ar-aging': Users,
  '/accounting/ap-aging': Building2,
  '/accounting/ap-by-po': ShoppingCart,
  '/accounting/job-cost-report': TrendingUp,
  '/accounting/job-cost-sheet': FileSpreadsheet,
  '/accounting/trial-balance': Scale,
  '/accounting/income-statement': ChartNoAxesCombined,
  '/accounting/balance-sheet': Landmark,
  '/accounting/dashboard': Boxes,
  '/accounting/daily-labor': HardHat,
  '/accounting/fleet-card': Fuel,
  '/accounting/retention': ShieldCheck,
  '/accounting/site-allocation': MapPin,
  '/hr?tab=employees': Users,
  '/hr?tab=attendance': Clock,
  '/hr?tab=leaves': FileText,
  '/hr?tab=approvals': ShieldCheck,
  '/hr?tab=payroll': DollarSign,
  '/hr?tab=bonus': Gift,
  '/hr?tab=assets': Briefcase,
  '/hr?tab=accounts': KeyRound,
}

/** Tabs of one sidebar module for one role: same pages, names, icons and active rule as its sidebar children. */
export function moduleTabs(sectionPath, { pathname, search }, role) {
  return (navItemsFor(role).find((i) => i.path === sectionPath)?.children || []).map((c) => ({
    to: c.path,
    label: c.label,
    icon: NAV_ICONS[c.path],
    isActive: isNavChildActive(c.path, pathname, search),
  }))
}
