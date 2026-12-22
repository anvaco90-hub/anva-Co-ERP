import {
  BookOpen, Boxes, Building2, Calculator, CreditCard, FileCheck2, FileMinus2, FileSpreadsheet, FileText, Fuel, HardHat, History, Landmark, Lock,
  LayoutDashboard, MapPin, Network, Package, Percent, Receipt, ClipboardList, Settings, ShieldCheck, ShoppingCart, TrendingUp, Users, Wallet, Workflow,
} from 'lucide-react'
import { NAV_ITEMS } from '../../lib/roles'
import { isNavChildActive } from '../../lib/navigation'

// One icon per menu page, shared by the sidebar and the module tabs.
export const NAV_ICONS = {
  '/quotations': FileText,
  '/sales/billing': Receipt,
  '/sales/receipts': FileCheck2,
  '/sales/credit-notes': FileMinus2,
  '/boq': Calculator,
  '/contacts?role=customer': Users,
  '/purchasing?tab=pipeline': Workflow,
  '/purchasing?tab=pr': ClipboardList,
  '/purchasing?tab=po': ShoppingCart,
  '/purchasing?tab=receipts': Package,
  '/contacts?role=vendor': Building2,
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
  '/accounting/audit-log': History,
  '/accounting/period-lock': Lock,
  '/accounting/ar-aging': Users,
  '/accounting/ap-aging': Building2,
  '/accounting/ap-by-po': ShoppingCart,
  '/accounting/job-cost-report': TrendingUp,
  '/accounting/job-cost-sheet': FileSpreadsheet,
  '/accounting/dashboard': Boxes,
  '/accounting/daily-labor': HardHat,
  '/accounting/fleet-card': Fuel,
  '/accounting/retention': ShieldCheck,
  '/accounting/site-allocation': MapPin,
}

/** Tabs of one sidebar module: same pages, names, icons and active rule as its sidebar children. */
export function moduleTabs(sectionPath, { pathname, search }) {
  return NAV_ITEMS.find((i) => i.path === sectionPath).children.map((c) => ({
    to: c.path,
    label: c.label,
    icon: NAV_ICONS[c.path],
    isActive: isNavChildActive(c.path, pathname, search),
  }))
}
