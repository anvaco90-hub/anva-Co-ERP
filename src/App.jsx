import { Routes, Route, Navigate, useSearchParams, useParams } from 'react-router-dom'
import ProtectedRoute from './components/ProtectedRoute'
import Layout from './components/Layout'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Placeholder from './pages/Placeholder'
import PurchasingLayout from './pages/purchasing/PurchasingLayout'
import PurchasingHub from './pages/purchasing/PurchasingHub'
import PRList from './pages/purchasing/PRList'
import PRForm from './pages/purchasing/PRForm'
import PRDetail from './pages/purchasing/PRDetail'
import POList from './pages/purchasing/POList'
import POForm from './pages/purchasing/POForm'
import PODetail from './pages/purchasing/PODetail'
import Vendors from './pages/purchasing/Vendors'
import StoreLayout from './pages/store/StoreLayout'
import StockList from './pages/store/StockList'
import IssueForm from './pages/store/IssueForm'
import IssueList from './pages/store/IssueList'
import ReceiptsList from './pages/store/ReceiptsList'
import AdjustStock from './pages/store/AdjustStock'
import ItemsMaster from './pages/store/ItemsMaster'
import ProjectList from './pages/projects/ProjectList'
import ProjectForm from './pages/projects/ProjectForm'
import ProjectDetail from './pages/projects/ProjectDetail'
import SalesLayout from './pages/quotations/SalesLayout'
import QuotationList from './pages/quotations/QuotationList'
import QuotationForm from './pages/quotations/QuotationForm'
import QuotationDetail from './pages/quotations/QuotationDetail'
import BOQList from './pages/boq/BOQList'
import BOQForm from './pages/boq/BOQForm'
import BOQDetail from './pages/boq/BOQDetail'
import AccountingDashboard from './pages/accounting/AccountingDashboard'
import AccountingLayout from './pages/accounting/AccountingLayout'
import JournalEntriesPage from './pages/accounting/JournalEntriesPage'
import ArAgingPage from './pages/accounting/ArAgingPage'
import SalesDocListPage from './pages/sales/SalesDocListPage'
import SalesDocFormPage from './pages/sales/SalesDocFormPage'
import SalesDocDetailPage from './pages/sales/SalesDocDetailPage'
import LegacySalesRedirect from './pages/sales/LegacySalesRedirect'
import ApAgingPage from './pages/accounting/ApAgingPage'
import ExpensesPage from './pages/accounting/ExpensesPage'
import ExpenseModalFormPage from './pages/accounting/ExpenseModalFormPage'
import InternalExpensesPage from './pages/accounting/InternalExpensesPage'
import ExpenseListPage from './pages/expenses/ExpenseListPage'
import ExpenseFormPage from './pages/expenses/ExpenseFormPage'
import ExpenseDetailPage from './pages/expenses/ExpenseDetailPage'
import WithholdingTaxPage from './pages/accounting/WithholdingTaxPage'
import PaymentPreparationPage from './pages/accounting/PaymentPreparationPage'
import AssetManagementPage from './pages/accounting/AssetManagementPage'
import JobCostReportPage from './pages/accounting/JobCostReportPage'
import DailyLaborPage from './pages/accounting/DailyLaborPage'
import FleetCardPage from './pages/accounting/FleetCardPage'
import RetentionPage from './pages/accounting/RetentionPage'
import PoTaxFilingPage from './pages/accounting/PoTaxFilingPage'
import ApByPoPage from './pages/accounting/ApByPoPage'
import SiteAllocationPage from './pages/accounting/SiteAllocationPage'
import JobCostSheetPage from './pages/accounting/JobCostSheetPage'
import ExpenseLayout from './pages/expenses/ExpenseLayout'
import ExpenseModuleDashboardPage from './pages/expenses/ExpenseModuleDashboardPage'
import TaxReportsPage from './pages/accounting/TaxReportsPage'
import ChartOfAccountsPage from './pages/accounting/ChartOfAccountsPage'
import AccountSettingsPage from './pages/accounting/AccountSettingsPage'
import AuditLogPage from './pages/accounting/AuditLogPage'
import PeriodLockPage from './pages/accounting/PeriodLockPage'
import HRDashboard from './pages/hr/HRDashboard'
import ContactsPage from './pages/contacts/ContactsPage'
import ContactsLayout from './pages/contacts/ContactsLayout'
import { NAV_ITEMS, ROLE_LABELS } from './lib/roles'

const ALL_ROLES = Object.keys(ROLE_LABELS)
const rolesOf = (path) => {
  for (const item of NAV_ITEMS) {
    if (item.path === path) return item.roles
    if (item.children) {
      const child = item.children.find((c) => c.path === path || c.path.split('?')[0] === path)
      if (child) return child.roles || item.roles
    }
  }
  return ALL_ROLES
}
// detail page's Edit button links to /accounting/expenses/:id?edit=1
function ExpenseDetailOrEdit() {
  const [params] = useSearchParams()
  const { id } = useParams()
  if (params.get('edit') !== '1') return <ExpenseDetailPage />
  return <ProtectedRoute write="expenses" fallback={`/accounting/expenses/${id}`}><ExpenseFormPage /></ProtectedRoute>
}
const guard = (path, el) => <ProtectedRoute roles={rolesOf(path)}>{el}</ProtectedRoute>
const guarded = (path, title, step) => (
  <ProtectedRoute roles={rolesOf(path)}>
    <Placeholder title={title} step={step} />
  </ProtectedRoute>
)

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<ProtectedRoute><Layout /></ProtectedRoute>}>
        <Route index element={<Dashboard />} />
        <Route path="projects" element={guard('/projects', <ProjectList />)} />
        {/* สร้าง/แก้ไขจำกัดเฉพาะ admin + management (ตรงกับ RLS) */}
        <Route path="projects/new" element={<ProtectedRoute write="projects" fallback="/projects"><ProjectForm /></ProtectedRoute>} />
        <Route path="projects/:id" element={guard('/projects', <ProjectDetail />)} />
        <Route path="projects/:id/edit" element={<ProtectedRoute write="projects" fallback="/projects"><ProjectForm /></ProtectedRoute>} />
        <Route element={<SalesLayout />}>
          <Route path="quotations" element={guard('/quotations', <QuotationList />)} />
          <Route path="quotations/new" element={guard('/quotations', <QuotationForm />)} />
          <Route path="quotations/:id" element={guard('/quotations', <QuotationDetail />)} />
          <Route path="quotations/:id/edit" element={guard('/quotations', <QuotationForm />)} />
          
          {/* ระบบ BOQ (Bill of Quantities) */}
          <Route path="boq" element={guard('/boq', <BOQList />)} />
          <Route path="boq/new" element={guard('/boq', <BOQForm />)} />
          <Route path="boq/:id" element={guard('/boq', <BOQDetail />)} />
          <Route path="boq/:id/edit" element={guard('/boq', <BOQForm />)} />

          {[['billing', 'BL'], ['receipts', 'INV'], ['credit-notes', 'CN']].flatMap(([seg, t]) => [
            <Route key={`${t}-list`} path={`sales/${seg}`} element={guard(`/sales/${seg}`, <SalesDocListPage key={t} docType={t} />)} />,
            <Route key={`${t}-new`} path={`sales/${seg}/new`} element={guard(`/sales/${seg}`, <ProtectedRoute write="sales_docs" fallback={`/sales/${seg}`}><SalesDocFormPage key={t} docType={t} /></ProtectedRoute>)} />,
            <Route key={`${t}-id`} path={`sales/${seg}/:id`} element={guard(`/sales/${seg}`, <SalesDocDetailPage key={t} docType={t} />)} />,
          ])}
        </Route>
        <Route path="purchasing" element={guard('/purchasing', <PurchasingLayout />)}>
          <Route index element={<PurchasingHub />} />
          <Route path="pr" element={<Navigate to="/purchasing?tab=pr" replace />} />
          <Route path="pr/new" element={<PRForm />} />
          <Route path="pr/:id" element={<PRDetail />} />
          <Route path="pr/:id/edit" element={<ProtectedRoute write="purchasing" fallback="/purchasing"><PRForm /></ProtectedRoute>} />
          <Route path="po" element={<Navigate to="/purchasing?tab=po" replace />} />
          <Route path="po/new" element={<POForm />} />
          <Route path="po/:id" element={<PODetail />} />
          <Route path="po/:id/edit" element={<ProtectedRoute write="purchasing" fallback="/purchasing"><POForm /></ProtectedRoute>} />
          <Route path="vendors" element={<Vendors />} />
        </Route>
        <Route path="store" element={<ProtectedRoute roles={ALL_ROLES}><StoreLayout /></ProtectedRoute>}>
          <Route index element={<StockList />} />
          <Route path="receipts" element={<ReceiptsList />} />
          <Route path="issue/new" element={<ProtectedRoute write="stock_issue" fallback="/store/issues"><IssueForm /></ProtectedRoute>} />
          <Route path="issues" element={<IssueList />} />
          <Route path="adjust" element={<ProtectedRoute write="stock_master" fallback="/store"><AdjustStock /></ProtectedRoute>} />
          <Route path="items" element={<ItemsMaster />} />
        </Route>
        {/* EXP form/detail sit outside AccountingLayout so purchasing (PO -> EXP) can reach them */}
        {/* แถบแท็บบัญชีครอบไว้ให้รู้ว่าอยู่โมดูลไหน (ไม่มี guard ของ /accounting เพื่อให้จัดซื้อยังเข้าได้) */}
        <Route element={<AccountingLayout />}>
          <Route path="accounting/expenses/new" element={<ProtectedRoute roles={ALL_ROLES}><ProtectedRoute write="expenses" fallback="/accounting/expenses"><ExpenseFormPage /></ProtectedRoute></ProtectedRoute>} />
          <Route path="accounting/expenses/:id" element={<ProtectedRoute roles={ALL_ROLES}><ExpenseDetailOrEdit /></ProtectedRoute>} />
        </Route>
        <Route path="expenses" element={guard('/expenses', <ExpenseLayout />)}>
          <Route index element={<ExpenseModuleDashboardPage />} />
          <Route path="withholding-tax" element={<WithholdingTaxPage />} />
          <Route path="payment-prep" element={<PaymentPreparationPage />} />
          <Route path="assets" element={<AssetManagementPage />} />
        </Route>
        <Route path="accounting" element={guard('/accounting', <AccountingLayout />)}>
          <Route index element={<Navigate to="/accounting/journals" replace />} />
          <Route path="journals" element={<JournalEntriesPage />} />
          <Route path="billing/*" element={<LegacySalesRedirect />} />
          <Route path="tax-invoices/*" element={<LegacySalesRedirect />} />
          <Route path="credit-notes/*" element={<LegacySalesRedirect />} />
          <Route path="ar-aging" element={<ArAgingPage />} />
          <Route path="ap-aging" element={<ApAgingPage />} />
          <Route path="expenses" element={<ExpensesPage />} />
          <Route path="expenses/list" element={<ExpenseListPage />} />
          <Route path="expenses/form" element={<ProtectedRoute write="expenses" fallback="/accounting/expenses"><ExpenseModalFormPage /></ProtectedRoute>} />
          <Route path="internal-expenses" element={<InternalExpensesPage />} />
          <Route path="withholding-tax" element={<Navigate to="/expenses/withholding-tax" replace />} />
          <Route path="payment-prep" element={<Navigate to="/expenses/payment-prep" replace />} />
          <Route path="assets" element={<Navigate to="/expenses/assets" replace />} />
          <Route path="job-cost-report" element={<JobCostReportPage />} />
          <Route path="daily-labor" element={<DailyLaborPage />} />
          <Route path="fleet-card" element={<FleetCardPage />} />
          <Route path="retention" element={<RetentionPage />} />
          <Route path="po-tax-filing" element={<PoTaxFilingPage />} />
          <Route path="ap-by-po" element={<ApByPoPage />} />
          <Route path="site-allocation" element={<SiteAllocationPage />} />
          <Route path="job-cost-sheet" element={<JobCostSheetPage />} />
          <Route path="tax-reports" element={<TaxReportsPage />} />
          <Route path="chart-of-accounts" element={<ChartOfAccountsPage />} />
          <Route path="account-settings" element={guard('/accounting/account-settings', <AccountSettingsPage />)} />
          <Route path="dashboard" element={<AccountingDashboard />} />
          {/* old URL from before audit log became its own module */}
          <Route path="audit-log" element={<Navigate to="/audit-log" replace />} />
          <Route path="period-lock" element={<PeriodLockPage />} />
        </Route>
        <Route path="audit-log" element={guard('/audit-log', <AuditLogPage />)} />
        <Route path="hr" element={guard('/hr', <HRDashboard />)} />
        <Route path="contacts" element={guard('/contacts', <ContactsLayout />)}>
          <Route index element={<ContactsPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
