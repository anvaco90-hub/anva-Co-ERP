import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { toast } from '../../lib/toast'
import { baht } from '../../lib/projects'
import { requireWrite, errorMessage } from '../../lib/permissions'
import { useAuth } from '../../context/AuthContext'
import { COST_BUCKETS, buildJobCostSheet } from '../../lib/jobCostSheet'
import { allocateOfficeCost, allocateSalaries, officeCost } from '../../lib/siteAllocation'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import Button from '../../components/common/Button'
import { formatThaiDate } from '../../lib/accounting'
import PageHeader from '../../components/common/PageHeader'
import { Building2, Calculator, Calendar, FileText, Receipt, Save, Store, Wallet } from 'lucide-react'

const card = 'rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm'
const h2 = 'flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200'
const ico = 'h-4 w-4 text-slate-400'
const maxDate = (...ds) => ds.flat().filter(Boolean).map((d) => String(d).slice(0, 10)).sort().pop() || ''

// one source failing (e.g. a migration not applied yet) must not blank the whole sheet
async function safe(label, q, warn) {
  const { data, error } = await q
  if (error) warn.push(`${label}: ${error.message}`)
  return data || []
}

export default function JobCostSheetPage() {
  const { profile } = useAuth()
  const [params, setParams] = useSearchParams()
  const projectId = params.get('project') || ''
  const [projects, setProjects] = useState([])
  const [raw, setRaw] = useState(null)
  const [loading, setLoading] = useState(false)
  const [warnings, setWarnings] = useState([])
  const [extension, setExtension] = useState('')

  useEffect(() => {
    supabase.from('projects').select('id, project_code, project_name').order('project_name').then(({ data }) => setProjects(data || []))
  }, [])

  const load = useCallback(async () => {
    if (!projectId) return setRaw(null)
    setLoading(true)
    const warn = []
    const eq = (t, sel) => supabase.from(t).select(sel).eq('project_id', projectId)
    const [projectRows, quotations, billings, receipts, pos, expenses, fleet, labor, retention, logs] = await Promise.all([
      safe('โครงการ', supabase.from('projects').select('*').eq('id', projectId), warn),
      safe('ใบเสนอราคา', eq('quotations', 'id, quotation_no, status, subtotal, after_discount, vat_amount, grand_total, total_amount, issue_date, created_at'), warn),
      safe('ใบวางบิล', eq('sales_invoices', 'id, invoice_no, installment_seq, issue_date, subtotal, vat_amount, total_amount, status'), warn),
      safe('ใบเสร็จ', eq('tax_receipts', 'billing_id, status, issue_date, subtotal, total_amount, wht_amount, wht_rate, net_received'), warn),
      safe('ใบ PO', eq('purchase_orders', 'id, po_no, order_date, status, subtotal, total_amount, custom_vendor_name, vendors(vendor_name)'), warn),
      safe('ค่าใช้จ่าย', eq('expenses', 'id, expense_date, status, po_id, subtotal, total_amount, expense_category, description'), warn),
      safe('ฟีดการ์ด', eq('fleet_card_expenses', 'amount, transaction_date'), warn),
      safe('ค่าแรงรายวัน', eq('daily_labor_lines', 'amount, end_date, daily_labor_sheets(status)'), warn),
      safe('ค่าประกันงาน', eq('retention_guarantees', 'id, retention_payments(amount, pay_date)'), warn),
      safe('ลงหน้างาน', supabase.from('staff_site_logs').select('staff_id, month, project_id, days'), warn),
    ])
    const qIds = quotations.map((q) => q.id)
    const planned = qIds.length ? await safe('แผนงวด', supabase.from('quotation_installments').select('quotation_id, seq').in('quotation_id', qIds), warn) : []

    // office cost share for each month this project has site days
    const months = [...new Set(logs.filter((l) => l.project_id === projectId).map((l) => l.month))]
    let officeAllocated = 0
    let salaryAllocated = 0
    if (months.length) {
      const officeExp = await safe('ค่าใช้จ่ายออฟฟิศ', supabase.from('expenses').select('expense_date, status, is_asset, subtotal, total_amount, project_id').is('project_id', null), warn)
      for (const m of months) {
        const cost = officeCost(officeExp.filter((e) => String(e.expense_date).startsWith(m)))
        const row = allocateOfficeCost(cost, logs.filter((l) => l.month === m)).find((r) => r.key === projectId)
        officeAllocated += row?.amount || 0
      }
      const sal = await safe('เงินเดือนออฟฟิศ', supabase.from('staff_salaries').select('staff_id, month, amount').in('month', months), warn)
      for (const m of months) {
        const salaries = Object.fromEntries(sal.filter((s) => s.month === m).map((s) => [s.staff_id, s.amount]))
        salaryAllocated += allocateSalaries(salaries, logs.filter((l) => l.month === m)).find((r) => r.key === projectId)?.amount || 0
      }
    }

    setRaw({
      project: projectRows[0] || {},
      quotations,
      planned,
      billings,
      receipts,
      pos,
      expenses,
      fleet,
      laborLines: labor.map((l) => ({ ...l, sheet_status: l.daily_labor_sheets?.status })),
      retentionPayments: retention.flatMap((r) => r.retention_payments || []),
      officeAllocated,
      salaryAllocated,
    })
    setExtension(projectRows[0]?.contract_extension_end || '')
    setWarnings(warn)
    setLoading(false)
  }, [projectId])
  useEffect(() => { load() }, [load])

  const sheet = useMemo(
    () => raw && buildJobCostSheet({ ...raw, plannedInstallments: raw.planned }),
    [raw]
  )
  const lastUpdate = raw
    ? maxDate(
        raw.quotations.map((q) => q.issue_date || q.created_at),
        raw.billings.map((b) => b.issue_date),
        raw.receipts.map((r) => r.issue_date),
        raw.pos.map((p) => p.order_date),
        raw.expenses.map((e) => e.expense_date),
        raw.fleet.map((f) => f.transaction_date),
        raw.laborLines.map((l) => l.end_date),
        raw.retentionPayments.map((p) => p.pay_date)
      )
    : ''

  const saveExtension = async () => {
    if (!requireWrite(profile?.role, 'accounting')) return
    const { error } = await supabase.rpc('set_project_extension', { p_id: projectId, p_date: extension || null })
    if (error) return toast(errorMessage(error), 'error')
    toast('บันทึกวันต่อสัญญาแล้ว', 'success')
    load()
  }

  const p = raw?.project || {}
  const Row = ({ k, v, bold, tone = '' }) => (
    <div className={`flex justify-between gap-3 py-1 ${bold ? 'font-bold' : ''} ${tone}`}><span>{k}</span><span className="tabular-nums">{v}</span></div>
  )

  return (
    <div className="space-y-4 text-sm">
      <PageHeader
        icon={Calculator}
        title="ต้นทุนงานรายโครงการ"
        subtitle="ยอดรับตามงวด ค่าของ ค่าแรง ค่าน้ำมัน ค่าใช้จ่ายออฟฟิศที่ปันส่วน และยอดคงเหลือ"
        actions={
          <div className="w-full sm:w-96">
            <SearchableProjectSelect projects={projects} value={projectId} onChange={(v) => setParams(v ? { project: v } : {})} />
          </div>
        }
      />

      {warnings.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 p-3 text-amber-800 dark:text-amber-300">
          อ่านข้อมูลบางส่วนไม่สำเร็จ ยอดอาจไม่ครบ: {warnings.join(' · ')}
        </div>
      )}
      {!projectId && <div className={`${card} erp-empty`}>เลือกโครงการเพื่อดูต้นทุนงาน</div>}
      {projectId && loading && <div className={`${card} erp-empty`}>กำลังโหลดข้อมูล...</div>}

      {sheet && !loading && (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className={`${card} space-y-1 p-4 lg:col-span-2`}>
              <div className={h2}><Building2 className={ico} />{p.project_code ? `${p.project_code} · ` : ''}{p.project_name}</div>
              <div className="text-slate-500">{p.site_address || 'ไม่ระบุที่อยู่โครงการ'}</div>
              <div className="grid grid-cols-1 gap-x-6 pt-2 sm:grid-cols-2">
                <Row k="วันที่เริ่ม - สิ้นสุดโครงการ" v={`${formatThaiDate(p.start_date)} ถึง ${formatThaiDate(p.end_date)}`} />
                <Row k="อัปเดตงานล่าสุด" v={lastUpdate || '-'} />
              </div>
              <div className="flex flex-wrap items-end gap-2 pt-2">
                <label>
                  <span className="erp-label inline-flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />ต่อสัญญาถึงวันที่</span>
                  <input type="date" className="erp-field w-48" value={extension} onChange={(e) => setExtension(e.target.value)} />
                </label>
                <Button variant="secondary" icon={<Save className="h-4 w-4" />} onClick={saveExtension}>บันทึก</Button>
                {p.end_date && extension && extension > p.end_date && <span className="pb-2 text-amber-600">เลยกำหนดเดิม {formatThaiDate(p.end_date)}</span>}
              </div>
            </div>
            <div className={`${card} p-4`}>
              <div className={h2}><FileText className={ico} />มูลค่าสัญญา</div>
              <div className="pt-2">
                <Row k="ยอดก่อน VAT 7%" v={baht(sheet.contract.subtotal)} />
                <Row k="VAT 7%" v={baht(sheet.contract.vat)} />
                <Row k="ยอดรวม VAT 7%" v={baht(sheet.contract.total)} bold />
                {sheet.contract.source && <div className="pt-1 text-sm text-slate-400">อ้างอิง: {sheet.contract.source}</div>}
              </div>
            </div>
          </div>

          <div className={`${card} overflow-x-auto`}>
            <div className={`${h2} px-4 pt-4 pb-2`}><Receipt className={ico} />การเบิกเงินตามงวด</div>
            <table className="w-full text-left text-sm">
              <thead className="erp-thead">
                <tr>
                  <th className="py-3 px-4">งวด</th>
                  <th className="py-3 px-4">เลขที่</th>
                  <th className="py-3 px-4 text-right">% ที่เบิก</th>
                  <th className="py-3 px-4 text-right">ก่อน VAT 7%</th>
                  <th className="py-3 px-4 text-right">VAT 7%</th>
                  <th className="py-3 px-4 text-right">รวม VAT 7%</th>
                  <th className="py-3 px-4 text-right">รับแล้ว</th>
                  <th className="py-3 px-4 text-right">หัก ณ ที่จ่าย</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {sheet.installments.length === 0 && <tr><td colSpan={8} className="erp-empty">ยังไม่มีการวางบิล</td></tr>}
                {sheet.installments.map((x) => (
                  <tr key={x.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-3 px-4">งวดที่ {x.seq}</td>
                    <td className="py-3 px-4">{x.no || '-'}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{x.pct.toFixed(2)}%</td>
                    <td className="py-3 px-4 text-right tabular-nums">{baht(x.subtotal)}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{baht(x.vat)}</td>
                    <td className="py-3 px-4 text-right tabular-nums font-semibold">{baht(x.total)}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{baht(x.received)}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{x.wht ? `${baht(x.wht)} (${x.whtRate}%)` : '-'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-slate-200 dark:border-slate-700 font-bold">
                <tr>
                  <td className="py-3 px-4" colSpan={2}>รวม {sheet.billed.count} งวด{sheet.billed.planned > sheet.billed.count ? ` (จากแผน ${sheet.billed.planned} งวด)` : ''}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{sheet.billed.pct.toFixed(2)}%</td>
                  <td className="py-3 px-4 text-right tabular-nums">{baht(sheet.billed.subtotal)}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{baht(sheet.billed.vat)}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{baht(sheet.billed.total)}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{baht(sheet.received.total)}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{baht(sheet.received.wht)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className={`${card} p-4`}>
              <div className={h2}><Store className={ico} />ค่าของแยกตามร้าน / บริษัท</div>
              <div className="pt-2">
                {sheet.vendors.length === 0 && <div className="text-slate-400">ยังไม่มีรายการซื้อ</div>}
                {sheet.vendors.map((v) => <Row key={v.name} k={v.name} v={baht(v.amount)} />)}
              </div>
            </div>
            <div className={`${card} p-4`}>
              <div className={h2}><Wallet className={ico} />ค่าใช้จ่ายจริง (ก่อน VAT)</div>
              <div className="pt-2">
                {COST_BUCKETS.map(([k, label]) => <Row key={k} k={label} v={baht(sheet.buckets[k])} />)}
                <Row k="รวมยอดค่าใช้จ่ายทั้งหมด" v={baht(sheet.totalCost)} bold />
                {sheet.laborPending > 0 && <div className="pt-1 text-sm text-amber-600">ค่าแรงรายวันที่ยังไม่จ่าย {baht(sheet.laborPending)} (ไม่นับรวม)</div>}
              </div>
            </div>
            <div className={`${card} p-4`}>
              <div className={h2}><Calculator className={ico} />สรุป</div>
              <div className="pt-2">
                <Row k="ยอดที่เบิกเงินแล้ว (ก่อน VAT)" v={baht(sheet.received.subtotal)} />
                <Row k="ยอดรับรวม VAT" v={baht(sheet.received.total)} />
                <Row k="หัก ณ ที่จ่าย" v={baht(sheet.received.wht)} />
                <Row k="รับเงินสุทธิ" v={baht(sheet.received.net)} />
                <Row k="รวมยอดค่าใช้จ่าย" v={baht(sheet.totalCost)} />
                <Row
                  k="คงเหลือหลังหักค่าใช้จ่าย"
                  v={baht(sheet.leftAfterCost)}
                  bold
                  tone={sheet.leftAfterCost < 0 ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'}
                />
                <Row k="กำไรคาดการณ์ทั้งสัญญา" v={baht(sheet.projectedMargin)} />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
