import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useSearchParams, useParams } from 'react-router-dom'
import ProtectedRoute from './components/ProtectedRoute'
import Layout from './components/Layout'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import { NAV_ITEMS, ROLE_LABELS } from './lib/roles'

// one file per page, so opening the app does not download every module
const PurchasingLayout = lazy(() => import('./pages/purchasing/PurchasingLayout'))
const PurchasingHub = lazy(() => import('./pages/purchasing/PurchasingHub'))
const PRForm = lazy(() => import('./pages/purchasing/PRForm'))
const PRDetail = lazy(() => import('./pages/purchasing/PRDetail'))
const POForm = lazy(() => import('./pages/purchasing/POForm'))
const PODetail = lazy(() => import('./pages/purchasing/PODetail'))
const StoreLayout = lazy(() => import('./pages/store/StoreLayout'))
const StoreActions = lazy(() => import('./pages/store/StoreActions'))
const StockList = lazy(() => import('./pages/store/StockList'))
const IssueForm = lazy(() => import('./pages/store/IssueForm'))
const IssueList = lazy(() => import('./pages/store/IssueList'))
const ReceiptsList = lazy(() => import('./pages/store/ReceiptsList'))
const AdjustStock = lazy(() => import('./pages/store/AdjustStock'))
const LoansPage = lazy(() => import('./pages/store/LoansPage'))
const ItemsMaster = lazy(() => import('./pages/store/ItemsMaster'))
const ProjectList = lazy(() => import('./pages/projects/ProjectList'))
const ProjectForm = lazy(() => import('./pages/projects/ProjectForm'))
const ProjectDetail = lazy(() => import('./pages/projects/ProjectDetail'))
const SalesLayout = lazy(() => import('./pages/quotations/SalesLayout'))
const QuotationList = lazy(() => import('./pages/quotations/QuotationList'))
const QuotationForm = lazy(() => import('./pages/quotations/QuotationForm'))
const QuotationDetail = lazy(() => import('./pages/quotations/QuotationDetail'))
const BOQList = lazy(() => import('./pages/boq/BOQList'))
const BOQForm = lazy(() => import('./pages/boq/BOQForm'))
const BOQDetail = lazy(() => import('./pages/boq/BOQDetail'))
const AccountingDashboard = lazy(() => import('./pages/accounting/AccountingDashboard'))
const AccountingLayout = lazy(() => import('./pages/accounting/AccountingLayout'))
const JournalEntriesPage = lazy(() => import('./pages/accounting/JournalEntriesPage'))
const ArAgingPage = lazy(() => import('./pages/accounting/ArAgingPage'))
const SalesDocListPage = lazy(() => import('./pages/sales/SalesDocListPage'))
const SalesDocFormPage = lazy(() => import('./pages/sales/SalesDocFormPage'))
const SalesDocDetailPage = lazy(() => import('./pages/sales/SalesDocDetailPage'))
const LegacySalesRedirect = lazy(() => import('./pages/sales/LegacySalesRedirect'))
const ApAgingPage = lazy(() => import('./pages/accounting/ApAgingPage'))
const ExpensesPage = lazy(() => import('./pages/accounting/ExpensesPage'))
const ExpenseModalFormPage = lazy(() => import('./pages/accounting/ExpenseModalFormPage'))
const InternalExpensesPage = lazy(() => import('./pages/accounting/InternalExpensesPage'))
const ExpenseFormPage = lazy(() => import('./pages/expenses/ExpenseFormPage'))
const ExpenseDetailPage = lazy(() => import('./pages/expenses/ExpenseDetailPage'))
const WithholdingTaxPage = lazy(() => import('./pages/accounting/WithholdingTaxPage'))
const PaymentPreparationPage = lazy(() => import('./pages/accounting/PaymentPreparationPage'))
const AssetManagementPage = lazy(() => import('./pages/accounting/AssetManagementPage'))
const JobCostReportPage = lazy(() => import('./pages/accounting/JobCostReportPage'))
const DailyLaborPage = lazy(() => import('./pages/accounting/DailyLaborPage'))
const FleetCardPage = lazy(() => import('./pages/accounting/FleetCardPage'))
const RetentionPage = lazy(() => import('./pages/accounting/RetentionPage'))
const PoTaxFilingPage = lazy(() => import('./pages/accounting/PoTaxFilingPage'))
const ApByPoPage = lazy(() => import('./pages/accounting/ApByPoPage'))
const SiteAllocationPage = lazy(() => import('./pages/accounting/SiteAllocationPage'))
const JobCostSheetPage = lazy(() => import('./pages/accounting/JobCostSheetPage'))
const ExpenseLayout = lazy(() => import('./pages/expenses/ExpenseLayout'))
const ExpenseModuleDashboardPage = lazy(() => import('./pages/expenses/ExpenseModuleDashboardPage'))
const TaxReportsPage = lazy(() => import('./pages/accounting/TaxReportsPage'))
const ChartOfAccountsPage = lazy(() => import('./pages/accounting/ChartOfAccountsPage'))
const AccountSettingsPage = lazy(() => import('./pages/accounting/AccountSettingsPage'))
const AuditLogPage = lazy(() => import('./pages/accounting/AuditLogPage'))
const PeriodLockPage = lazy(() => import('./pages/accounting/PeriodLockPage'))
const TrialBalancePage = lazy(() => import('./pages/accounting/TrialBalancePage'))
const FinancialStatementPage = lazy(() => import('./pages/accounting/FinancialStatementPage'))
const HRDashboard = lazy(() => import('./pages/hr/HRDashboard'))
const ContactsPage = lazy(() => import('./pages/contacts/ContactsPage'))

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

export default function App() {
  return (
    <Suspense fallback={<div className="p-8 text-slate-500 dark:text-slate-400">กำลังโหลด...</div>}>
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
          <Route path="vendors" element={<Navigate to="/contacts?role=vendor" replace />} />
        </Route>
        <Route path="store" element={<ProtectedRoute roles={ALL_ROLES}><StoreLayout /></ProtectedRoute>}>
          <Route index element={<StockList />} />
          <Route path="receipts" element={<ReceiptsList />} />
          <Route path="actions" element={<StoreActions />} />
          <Route path="issue/new" element={<ProtectedRoute write="stock_issue" fallback="/store/issues"><IssueForm /></ProtectedRoute>} />
          <Route path="issues" element={<IssueList />} />
          <Route path="adjust" element={<ProtectedRoute write="stock_master" fallback="/store"><AdjustStock /></ProtectedRoute>} />
          <Route path="loans" element={<LoansPage />} />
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
          <Route path="trial-balance" element={guard('/accounting/trial-balance', <TrialBalancePage />)} />
          <Route path="income-statement" element={guard('/accounting/income-statement', <FinancialStatementPage key="income" kind="income" />)} />
          <Route path="balance-sheet" element={guard('/accounting/balance-sheet', <FinancialStatementPage key="balance" kind="balance" />)} />
        </Route>
        <Route path="audit-log" element={guard('/audit-log', <AuditLogPage />)} />
        <Route path="hr" element={guard('/hr', <HRDashboard />)} />
        <Route path="contacts" element={guard('/contacts', <ContactsPage />)} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  )
}
