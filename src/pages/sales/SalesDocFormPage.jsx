import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, DollarSign, Save } from 'lucide-react'
import CommercialDiscountCard from '../../components/sales/CommercialDiscountCard'
import SearchableSelect from '../../components/SearchableSelect'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import CustomerSelectField from '../../components/CustomerSelectField'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import WhtRateInput from '../../components/WhtRateInput'
import { parseWhtRate, whtRateToInput } from '../../lib/whtRate'
import { normalizeTaxIdInput } from '../../lib/taxId'
import DocItemsEditor from '../../components/sales/DocItemsEditor'
import CreditNoteModal from '../../components/accounting/CreditNoteModal'
import { DOC_META } from '../../components/sales/docMeta'
import { usePaymentAccounts } from '../../components/usePaymentAccounts'
import { paymentAccountLabel, NO_PAYMENT_ACCOUNTS_MSG } from '../../lib/paymentAccountOptions'
import { ACCEPT_ALL, MAX_SIZE, uploadPaymentSlip } from '../../lib/files'
import { fetchUnifiedCustomers } from '../../lib/contactsSync'
import { normalizeName } from '../../lib/contactsUtils'
import { NO_REFERENCE, buildDocHeader, computeDocTotals, emptyItem, referenceOptions, validateSalesDocForm } from '../../lib/salesDocForm'
import { computeReceiptAmounts, defaultVatPoint, docTitles, effectiveVatPoint } from '../../lib/salesDocuments'
import {
  createBillingForInstallment,
  createBillingNote,
  createCashTaxReceipt,
  createTaxReceipt,
  fetchDocItems,
  fetchQuotationSupplementalDetails,
  fetchReferenceCandidates,
  resolveBillingParties,
} from '../../lib/salesDocumentsApi'
import { loadQuotationInstallments } from '../../lib/salesBilling'
import { supabase, fetchAll } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { round2 } from '../../lib/tax'
import { localToday, localYmd } from '../../lib/dates'

const today = () => localToday()
const addDays = (d, n) => {
  const x = new Date(`${d}T00:00:00`)
  x.setDate(x.getDate() + n)
  return localYmd(x)
}
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000)

const REF_LABEL = { BL: 'ใบเสนอราคา (QT)', INV: 'ใบวางบิล (BL)', CN: 'ใบกำกับภาษี/ใบเสร็จ (INV)' }
const REF_PARAM = { BL: 'quotation_id', INV: 'billing_id', CN: 'tax_receipt_id' }

const input = 'w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-600 dark:focus:border-emerald-400 focus:ring-1 focus:ring-emerald-600/20 disabled:bg-slate-100 dark:disabled:bg-slate-900 disabled:text-slate-500'
const label = 'block text-sm font-bold text-slate-700 dark:text-slate-200 mb-1'

function Step({ n, title, children }) {
  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-2xs space-y-4">
      <div className="flex items-center gap-2">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 dark:bg-amber-500 text-xs font-black text-white dark:text-slate-950">{n}</span>
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">{title}</h3>
      </div>
      {children}
    </section>
  )
}

// group: the child is not one native control (custom picker, table), so a <label for> would point at nothing
function Field({ id, title, error, group = false, children }) {
  if (group) {
    return (
      <div role="group" aria-labelledby={`${id}-label`}>
        <div id={`${id}-label`} className={label}>{title}</div>
        {children}
        <FieldError error={error} />
      </div>
    )
  }
  return (
    <div>
      <label htmlFor={id} className={label}>{title}</label>
      {children}
      <FieldError error={error} />
    </div>
  )
}

export default function SalesDocFormPage({ docType }) {
  const meta = DOC_META[docType]
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const summaryRef = useRef(null)

  const [form, setForm] = useState(() => {
    const issue = today()
    return {
      referenceId: params.get(REF_PARAM[docType]) || '',
      installmentSeq: params.get('seq') ? Number(params.get('seq')) : '',
      issueDate: issue,
      dueDate: addDays(issue, 30),
      receivedDate: issue,
      customerName: '',
      customerTaxId: '',
      customerAddress: '',
      customerBranch: '',
      projectId: '',
      saleType: 'project',
      vatPoint: defaultVatPoint('project'),
      taxType: 'vat_excluded',
      vatRate: 7,
      whtRate: '',
      discountAmount: 0,
      notes: '',
      items: [emptyItem()],
      receiveAccountCode: '',
      slipKeys: [],
    }
  })
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))

  const payAccounts = usePaymentAccounts()
  // receive accounts come from account settings; preselect the first (bank, else cash) once loaded
  useEffect(() => {
    if (payAccounts.loading) return
    const first = (payAccounts.banks[0] || payAccounts.cash[0])?.code || ''
    setForm((f) => (f.receiveAccountCode ? f : { ...f, receiveAccountCode: first }))
  }, [payAccounts.loading, payAccounts.banks, payAccounts.cash])

  const [candidates, setCandidates] = useState([])
  const [projects, setProjects] = useState([])
  const [customers, setCustomers] = useState([])
  const [catalogItems, setCatalogItems] = useState([])
  const [refDoc, setRefDoc] = useState(null)
  const [refItems, setRefItems] = useState([])
  const [installments, setInstallments] = useState([])
  const [installmentsLoaded, setInstallmentsLoaded] = useState(false)
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [cnOpen, setCnOpen] = useState(false)
  const [discountMode, setDiscountMode] = useState('none') // 'none' | 'whole_bill' | 'per_item'
  const [billDiscountType, setBillDiscountType] = useState('amount') // 'amount' | 'percent'
  const [billDiscountValue, setBillDiscountValue] = useState('0')

  const unreferenced = form.referenceId === NO_REFERENCE
  const referenced = Boolean(form.referenceId) && !unreferenced

  useEffect(() => {
    fetchReferenceCandidates(docType).then(setCandidates).catch((e) => setSubmitError(e.message))
    if (docType !== 'CN') {
      supabase.from('projects').select('id, project_code, project_name').order('project_code')
        .then(({ data }) => setProjects(data || []))
      fetchUnifiedCustomers().then((l) => setCustomers(l || [])).catch(() => { })
      fetchAll(() => supabase
        .from('inventory_items')
        .select('id, item_code, item_name, unit, avg_unit_cost, qty_on_hand, item_categories(name)')
        .order('item_name'))
        .then(({ data }) => setCatalogItems(data || []))
    }
  }, [docType])

  // load the referenced doc (from the list, or by id when opened from a shortcut link)
  useEffect(() => {
    let alive = true
    setRefDoc(null)
    setRefItems([])
    setInstallments([])
    setInstallmentsLoaded(false)
    if (!referenced) return undefined
    const table = { BL: 'quotations', INV: 'sales_invoices', CN: 'tax_receipts' }[docType]
      ; (async () => {
        const { data, error } = await supabase.from(table).select('*').eq('id', form.referenceId).maybeSingle()
        if (!alive) return
        if (error || !data) return setSubmitError(error?.message || 'ไม่พบเอกสารอ้างอิง')
        let ref = data
        // INV issued from a BL stores no customer of its own: take it from the BL (CN page showed "ลูกค้าทั่วไป")
        if (docType === 'CN' && !data.customer_name && data.billing_id) {
          const { data: bl } = await supabase.from('sales_invoices')
            .select('customer_name, customer_tax_id, customer_address, customer_branch').eq('id', data.billing_id).maybeSingle()
          if (!alive) return
          if (bl) ref = { ...bl, ...data, customer_name: bl.customer_name }
        }
        setRefDoc(ref)
        if (docType === 'BL') {
          const [{ installments: rows }, supp] = await Promise.all([
            loadQuotationInstallments(data),
            fetchQuotationSupplementalDetails({ quotation: data }),
          ])
          if (!alive) return
          setInstallments(rows)
          setRefItems(supp.quotationItems || [])
          setInstallmentsLoaded(true)
          setForm((f) => {
            const open = rows.filter((r) => r.status === 'ยังไม่วางบิล')
            const keep = open.some((r) => r.seq === Number(f.installmentSeq))
            return { ...f, installmentSeq: keep ? Number(f.installmentSeq) : open[0]?.seq ?? '' }
          })
        } else {
          const items = await fetchDocItems(docType === 'INV' ? 'BL' : 'INV', data)
          if (!alive) return
          setRefItems(items)
          if (docType === 'INV') set({ whtRate: whtRateToInput(data.wht_rate) })
        }
      })().catch((e) => alive && setSubmitError(e.message))
    return () => { alive = false }
  }, [docType, form.referenceId, referenced])

  const options = useMemo(() => {
    const opts = referenceOptions(docType, candidates)
    // a doc opened by link may not be in the candidate list (e.g. filtered status): keep it selectable
    if (refDoc && !opts.some((o) => o.value === refDoc.id)) {
      const no = refDoc.quotation_no || refDoc.invoice_no || refDoc.receipt_no
      opts.push({ value: refDoc.id, badge: no, label: `${no} · ${refDoc.customer_name || ''}`, subLabel: refDoc.status || '' })
    }
    return opts
  }, [docType, candidates, refDoc])

  const selectedInstallment = installments.find((r) => r.seq === Number(form.installmentSeq))
  const whtParsed = parseWhtRate(form.whtRate)
  const unreferencedTotals = computeDocTotals({
    items: form.items,
    taxType: form.taxType,
    vatRate: form.vatRate,
    discountAmount: form.discountAmount,
    whtRate: whtParsed.rate,
  })
  const grossBeforeItemDiscount = useMemo(
    () =>
      round2(
        form.items.reduce(
          (s, it) => s + round2(round2(Number(it.quantity) || 0) * round2(Number(it.unit_price) || 0)),
          0
        )
      ),
    [form.items]
  )
  const perItemDiscountAmount = round2(Math.max(0, grossBeforeItemDiscount - unreferencedTotals.gross))
  const receiptAmounts = docType === 'INV' && referenced && refDoc ? computeReceiptAmounts({ billing: refDoc, whtRate: whtParsed.rate }) : null

  const computeWholeBillDiscountBaht = (mode, type, rawVal, gross) => {
    if (mode !== 'whole_bill') return 0
    const n = Math.max(0, Number(rawVal) || 0)
    if (type === 'percent') return Math.round(gross * Math.min(100, n)) / 100
    return Math.min(gross, Math.round(n * 100) / 100)
  }

  const syncDiscount = (mode, type, rawVal, nextItems = form.items) => {
    const gross = computeDocTotals({ items: nextItems, taxType: form.taxType, vatRate: form.vatRate, discountAmount: 0, whtRate: 0 }).gross
    setDiscountMode(mode)
    setBillDiscountType(type)
    setBillDiscountValue(rawVal)
    set({
      items: mode === 'none' ? nextItems.map((it) => ({ ...it, discount_percent: 0 })) : nextItems,
      discountAmount: computeWholeBillDiscountBaht(mode, type, rawVal, gross),
    })
  }

  const pickCustomer = (name) => {
    const c = customers.find((x) => normalizeName(x.customer_name || x.name) === normalizeName(name))
    set({
      customerName: name || '',
      customerTaxId: c?.tax_id || '',
      customerAddress: c?.address || '',
      customerBranch: c?.branch || '',
    })
  }

  const addSlips = async (files) => {
    setUploading(true)
    setErrors((e) => ({ ...e, slipKeys: '' }))
    try {
      const keys = []
      for (const f of files) {
        if (f.size > MAX_SIZE) throw new Error(`ไฟล์ ${f.name} ใหญ่เกิน 15MB`)
        keys.push(await uploadPaymentSlip(f))
      }
      set({ slipKeys: [...form.slipKeys, ...keys] })
    } catch (e) {
      setErrors((x) => ({ ...x, slipKeys: e.message }))
    } finally {
      setUploading(false)
    }
  }

  const submit = async () => {
    setSubmitError('')
    const check = validateSalesDocForm(docType, form)
    if (docType === 'INV' && !payAccounts.loading && !payAccounts.all.length) {
      check.ok = false
      check.errors = { ...check.errors, receiveAccountCode: NO_PAYMENT_ACCOUNTS_MSG }
    }
    if (!whtParsed.ok) {
      check.ok = false
      check.errors = { ...check.errors, whtRate: whtParsed.error }
    }
    setErrors(check.errors)
    if (!check.ok) {
      requestAnimationFrame(() => summaryRef.current?.focus())
      return
    }
    if (docType === 'CN') return setCnOpen(true)

    setSaving(true)
    try {
      let created
      if (docType === 'BL' && referenced) {
        if (!selectedInstallment) throw new Error('กรุณาเลือกงวด')
        const r = await createBillingForInstallment({
          quotation: refDoc,
          installment: selectedInstallment,
          issueDate: form.issueDate,
          dueDays: Math.max(0, daysBetween(form.issueDate, form.dueDate)),
          customerPoNo: refDoc.customer_po_no || '',
          notes: form.notes || null,
        })
        if (!r.created) throw new Error(`งวดนี้มีใบวางบิลแล้ว (${r.billing.invoice_no})`)
        created = r.billing
      } else if (docType === 'INV' && referenced) {
        created = await createTaxReceipt({
          billingId: refDoc.id,
          issueDate: form.issueDate,
          receivedDate: form.receivedDate,
          receiveAccountCode: form.receiveAccountCode,
          whtRate: whtParsed.rate,
          slipKeys: form.slipKeys,
          notes: form.notes || null,
        })
      } else {
        const { customerId, contactId } = await resolveBillingParties({
          customer_name: form.customerName,
          customer_tax_id: form.customerTaxId,
          customer_address: form.customerAddress,
        })
        const header = { ...buildDocHeader(docType, form), customer_id: customerId, contact_id: contactId }
        const items = form.items.map((it) => ({
          item_id: it.item_id || null,
          item_code: it.item_code || null,
          item_name: it.item_name.trim(),
          description: it.description || null,
          quantity: Number(it.quantity),
          unit: it.unit || null,
          unit_price: Number(it.unit_price) || 0,
          discount_percent: Number(it.discount_percent) || 0,
        }))
        created = docType === 'BL'
          ? await createBillingNote(header, items)
          : await createCashTaxReceipt({
            header,
            items,
            receiveAccountCode: form.receiveAccountCode,
            whtRate: whtParsed.rate,
            slipKeys: form.slipKeys,
          })
      }
      navigate(`${meta.base}/${created.id}`, { replace: true })
    } catch (e) {
      setSubmitError(e.message || 'บันทึกไม่สำเร็จ')
      setSaving(false)
    }
  }

  const errorList = Object.values(errors).filter(Boolean)
  const invTitle = docType === 'INV' && refDoc ? docTitles(effectiveVatPoint(refDoc)).inv : null
  let n = 0

  return (
    <div className="space-y-4 pb-12">
      {/* header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to={meta.base} aria-label="กลับไปหน้ารายการ" className="rounded-xl border border-slate-300 dark:border-slate-700 p-2 hover:bg-slate-50 dark:hover:bg-slate-800">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">{invTitle ? `สร้าง${invTitle}` : meta.createLabel}</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">เลขที่เอกสารออกอัตโนมัติเมื่อบันทึก</p>
          </div>
        </div>
      </div>

      {(errorList.length > 0 || submitError) && (
        <div ref={summaryRef} tabIndex={-1} role="alert" className="rounded-2xl border border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/40 p-4 text-sm text-rose-800 dark:text-rose-200 focus:outline-none focus:ring-2 focus:ring-rose-400">
          <p className="font-bold">{submitError ? 'บันทึกไม่สำเร็จ' : `กรุณาแก้ไข ${errorList.length} จุด`}</p>
          {submitError && <p className="mt-1">{submitError}</p>}
          {errorList.length > 0 && (
            <ul className="mt-1 list-disc pl-5 space-y-0.5">
              {[...new Set(errorList)].map((m) => <li key={m}>{m}</li>)}
            </ul>
          )}
        </div>
      )}

      {/* 1. reference */}
      <Step n={++n} title={`เอกสารอ้างอิง: ${REF_LABEL[docType]}`}>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-2">
          <SearchableSelect
            options={options}
            value={form.referenceId}
            onChange={(v) => { set({ referenceId: v, installmentSeq: '' }); setErrors((e) => ({ ...e, referenceId: '' })) }}
            placeholder={docType === 'CN' ? 'พิมพ์เลขที่ใบกำกับภาษี/ใบเสร็จ...' : `พิมพ์เลขที่${REF_LABEL[docType]} หรือเลือก "ไม่อ้างอิง"...`}
            error={errors.referenceId}
          />
          {unreferenced && (
            <p className="rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 px-3 py-2 text-sm text-sky-900 dark:text-sky-200">
              {docType === 'INV'
                ? 'ขายเงินสด: กรอกลูกค้าและรายการด้านล่าง ระบบลงบัญชีรับเงินและรายได้ในครั้งเดียว ไม่ผ่านลูกหนี้'
                : 'ออกตรง: กรอกลูกค้าและรายการด้านล่างได้ทันที'}
            </p>
          )}
          {docType === 'CN' && (
            <p className="text-xs text-slate-500">ใบลดหนี้ต้องอ้างอิงใบกำกับภาษีเดิมเสมอ (ม.86/10)</p>
          )}
        </div>

        {docType === 'BL' && referenced && (
          <fieldset>
            <legend className={label}>งวดที่วางบิล</legend>
            {!installmentsLoaded ? (
              <p className="text-sm text-slate-500">กำลังโหลดงวด...</p>
            ) : installments.length === 0 ? (
              <p className="text-sm text-amber-700 dark:text-amber-300">ใบเสนอราคานี้ไม่มีงวดที่วางบิลได้</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {installments.map((r) => {
                      const free = r.status === 'ยังไม่วางบิล'
                      return (
                        <tr key={r.seq} className={free ? '' : 'text-slate-400'}>
                          <td className="py-2 px-3 w-10">
                            <input
                              type="radio"
                              name="installment"
                              id={`installment-${r.seq}`}
                              aria-label={`งวดที่ ${r.seq}`}
                              disabled={!free}
                              checked={Number(form.installmentSeq) === r.seq}
                              onChange={() => set({ installmentSeq: r.seq })}
                              className="h-4 w-4 accent-emerald-600"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <label htmlFor={`installment-${r.seq}`} className={free ? 'cursor-pointer' : ''}>
                              งวดที่ {r.seq} {r.label && `· ${r.label}`}
                            </label>
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums font-semibold">{baht(r.amount)}</td>
                          <td className="py-2 px-3 text-right">{free ? 'ยังไม่วางบิล' : `${r.status}${r.billing ? ` (${r.billing.invoice_no})` : ''}`}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {installments.length > 0 && !installments.some((r) => r.status === 'ยังไม่วางบิล') && (
              <p className="mt-1 text-sm text-amber-700 dark:text-amber-300">ใบเสนอราคานี้วางบิลครบทุกงวดแล้ว</p>
            )}
            <FieldError error={errors.installmentSeq} />
          </fieldset>
        )}

        {refDoc && docType !== 'BL' && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div><span className="text-slate-500">ลูกค้า</span><div className="font-semibold">{refDoc.customer_name || '-'}</div></div>
            <div><span className="text-slate-500">วันที่</span><div className="font-semibold tabular-nums">{refDoc.issue_date}</div></div>
            <div><span className="text-slate-500">ยอดรวม</span><div className="font-semibold tabular-nums">{baht(refDoc.total_amount)}</div></div>
            <div><span className="text-slate-500">สถานะ</span><div className="font-semibold">{refDoc.status}</div></div>
          </div>
        )}
      </Step>

      {/* 2. party (unreferenced BL / INV) */}
      {unreferenced && (
        <Step n={++n} title="ลูกค้าและโครงการ">
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field id="customer" group title="ลูกค้า *" error={errors.customerName}>
                <CustomerSelectField id="customer" value={form.customerName} onChange={pickCustomer} className={errors.customerName ? 'ring-2 ring-rose-200 rounded-xl' : ''} />
              </Field>
              <Field id="taxid" title="เลขประจำตัวผู้เสียภาษี">
                <input id="taxid" value={form.customerTaxId} onChange={(e) => set({ customerTaxId: normalizeTaxIdInput(e.target.value) })} className={input} />
              </Field>
            </div>
            <Field id="address" title="ที่อยู่">
              <textarea id="address" rows={2} value={form.customerAddress} onChange={(e) => set({ customerAddress: e.target.value })} className={input} />
            </Field>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field id="branch" title="สาขา">
                <input id="branch" value={form.customerBranch} onChange={(e) => set({ customerBranch: e.target.value })} placeholder="สำนักงานใหญ่" className={input} />
              </Field>
              <Field id="project" group title="โครงการ (ไม่บังคับ)">
                <SearchableProjectSelect id="project" projects={projects} value={form.projectId} onChange={(v) => set({ projectId: v })} />
              </Field>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <fieldset>
                <legend className={label}>ประเภทงาน *</legend>
                <div className="flex gap-2">
                  {[['project', 'งานโครงการ'], ['product', 'ขายสินค้า']].map(([v, t]) => (
                    <label key={v} className={`flex-1 cursor-pointer rounded-xl border px-3 py-2 text-sm font-semibold text-center ${form.saleType === v ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-amber-400 dark:bg-amber-950/30 dark:text-amber-200' : 'border-slate-300 dark:border-slate-700'}`}>
                      <input type="radio" name="saleType" value={v} checked={form.saleType === v} onChange={() => set({ saleType: v, vatPoint: defaultVatPoint(v) })} className="sr-only" />
                      {t}
                    </label>
                  ))}
                </div>
                <FieldError error={errors.saleType} />
              </fieldset>
              {docType === 'BL' && (
                <Field id="vatpoint" title="จุดรับรู้ภาษีขาย">
                  <select id="vatpoint" value={form.vatPoint} onChange={(e) => set({ vatPoint: e.target.value })} className={input}>
                    <option value="inv">ตอนออกใบเสร็จ (ใบแจ้งหนี้/ใบวางบิล)</option>
                    <option value="bl">ตอนวางบิล (ใบแจ้งหนี้/ใบกำกับภาษี)</option>
                  </select>
                </Field>
              )}
            </div>
          </div>
        </Step>
      )}

      {/* 3. items */}
      {docType !== 'CN' && (unreferenced || (referenced && refDoc)) && (
        <Step n={++n} title="รายการ">
          {unreferenced ? (
            <>
              <DocItemsEditor
                items={form.items}
                catalogItems={catalogItems}
                onChange={(items) => {
                  if (discountMode === 'whole_bill') {
                    const gross = computeDocTotals({ items, taxType: form.taxType, vatRate: form.vatRate, discountAmount: 0, whtRate: 0 }).gross
                    set({ items, discountAmount: computeWholeBillDiscountBaht('whole_bill', billDiscountType, billDiscountValue, gross) })
                  } else {
                    set({ items })
                  }
                }}
                errors={errors}
              />
              <FieldError error={errors.items} />
            </>
          ) : docType === 'BL' ? (
            <div className="space-y-4">
              {selectedInstallment && (
                <div className="rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-semibold text-sky-900 dark:text-sky-200">
                    งวดที่วางบิล: งวดที่ {selectedInstallment.seq}{selectedInstallment.label ? ` (${selectedInstallment.label})` : ''} ตามใบเสนอราคา {refDoc.quotation_no}
                  </span>
                  <span className="font-sans tabular-nums font-bold text-sky-900 dark:text-sky-100">
                    ยอดเรียกเก็บงวดนี้ {baht(selectedInstallment.amount)} บาท
                  </span>
                </div>
              )}
              {refItems.length > 0 ? (
                <DocItemsEditor readOnly items={refItems} />
              ) : (
                <DocItemsEditor
                  readOnly
                  items={selectedInstallment ? [{
                    item_name: `งวดที่ ${selectedInstallment.seq}${selectedInstallment.label ? ` (${selectedInstallment.label})` : ''} ตามใบเสนอราคา ${refDoc.quotation_no}`,
                    quantity: 1,
                    unit_price: selectedInstallment.amount,
                    total_amount: selectedInstallment.amount,
                  }] : []}
                />
              )}
            </div>
          ) : (
            <DocItemsEditor readOnly items={refItems} />
          )}
        </Step>
      )}

      {/* 4. dates + discount + tax + totals (QuotationForm separated-line layout) */}
      {docType !== 'CN' && (unreferenced || referenced) && (
        <Step n={++n} title="ส่วนลด ภาษี วันที่ และสรุปยอดเงิน (Pricing, Tax & Summary)">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* ฝั่งซ้าย (7 คอลัมน์): แยกหมวดหมู่คนละบรรทัดอ่านง่าย */}
            <div className="lg:col-span-7 space-y-4">
              {/* 4.1 วันที่เอกสาร (แยกบรรทัดบน) */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="text-sm font-bold text-slate-700 dark:text-slate-200">วันที่เอกสารและกำหนดการ</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field id="issue" title="วันที่ออกเอกสาร *" error={errors.issueDate}>
                    <input id="issue" type="date" value={form.issueDate} onChange={(e) => set({ issueDate: e.target.value })} className={fieldErrorClass(errors.issueDate, input)} />
                  </Field>
                  {docType === 'BL' && (
                    <Field id="due" title="วันครบกำหนด *" error={errors.dueDate}>
                      <input id="due" type="date" value={form.dueDate} min={form.issueDate} onChange={(e) => set({ dueDate: e.target.value })} className={fieldErrorClass(errors.dueDate, input)} />
                    </Field>
                  )}
                </div>
              </div>

              {/* 4.2 ส่วนลดทางการค้า (ใช้คอมโพเนนต์ร่วมกับ QuotationForm) */}
              {unreferenced && (
                <CommercialDiscountCard
                  compact
                  title="ส่วนลดทางการค้า (Commercial Discount)"
                  discountMode={discountMode}
                  discountType={billDiscountType}
                  discountValue={billDiscountValue}
                  subtotal={discountMode === 'per_item' ? grossBeforeItemDiscount : unreferencedTotals.gross}
                  discountAmount={discountMode === 'per_item' ? perItemDiscountAmount : Number(form.discountAmount) || 0}
                  perItemHint="กรอกช่อง “ส่วนลด %” ได้ในแต่ละแถวของตารางรายการด้านบน"
                  onModeChange={(nextMode) => {
                    if (nextMode === 'none') syncDiscount('none', billDiscountType, '0')
                    else if (nextMode === 'whole_bill') syncDiscount('whole_bill', billDiscountType, billDiscountValue)
                    else syncDiscount('per_item', billDiscountType, '0')
                  }}
                  onTypeChange={(nextType) => syncDiscount('whole_bill', nextType, billDiscountValue)}
                  onValueChange={(nextValue) => syncDiscount('whole_bill', billDiscountType, nextValue)}
                />
              )}

              {/* 4.3 ตั้งค่าภาษี VAT และ WHT (แยกบรรทัดชัดเจน) */}
              {(unreferenced || docType === 'INV') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {unreferenced && (
                    <Field id="taxtype" title="ภาษีมูลค่าเพิ่ม (VAT) *">
                      <select id="taxtype" value={form.taxType} onChange={(e) => set({ taxType: e.target.value })} className={input}>
                        <option value="vat_excluded">ราคาแยก VAT +7%</option>
                        <option value="vat_included">ราคารวม VAT 7% แล้ว</option>
                        <option value="vat_exempt">ไม่มี VAT</option>
                      </select>
                    </Field>
                  )}
                  <Field id="wht" title="หักภาษี ณ ที่จ่าย (WHT)">
                    <WhtRateInput id="wht" value={form.whtRate} onChange={(v) => set({ whtRate: v })} className={input} />
                  </Field>
                </div>
              )}

              {/* 4.4 หมายเหตุ (แยกบรรทัดล่าง) */}
              <CollapsibleDetailField value={form.notes} onChange={(v) => set({ notes: v })} addLabel="เพิ่มหมายเหตุ" editLabel="หมายเหตุ" placeholder="ระบุหมายเหตุเพิ่มเติม (ถ้ามี)..." />
            </div>

            {/* ฝั่งขวา (5 คอลัมน์): สรุปยอดเงินสดแบบแยกบรรทัดอ่านง่าย */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-5 text-sm space-y-2.5 shadow-2xs">
                <div className="flex items-center gap-1.5 pb-2 border-b border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200">
                  <DollarSign className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  <span>สรุปยอดเงิน (Summary)</span>
                </div>

                {unreferenced ? (
                  <>
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>รวมเป็นเงินจากทุกบรรทัด (Subtotal):</span>
                      <span className="font-sans tabular-nums font-bold text-slate-800 dark:text-slate-100">{baht(unreferencedTotals.gross)} บาท</span>
                    </div>
                    {Number(form.discountAmount) > 0 && (
                      <div className="flex justify-between text-rose-600 dark:text-rose-400">
                        <span>ส่วนลดทั้งใบ:</span>
                        <span className="font-sans tabular-nums font-bold">- {baht(form.discountAmount)} บาท</span>
                      </div>
                    )}
                    <div className="flex justify-between font-bold text-slate-800 dark:text-slate-100 border-t border-slate-200 dark:border-slate-700 pt-2">
                      <span>{form.taxType === 'vat_included' ? 'ยอดหลังหักส่วนลด (รวม VAT):' : 'มูลค่าสินค้าก่อนภาษี (Before VAT):'}</span>
                      <span className="font-sans tabular-nums">{baht(unreferencedTotals.subtotal)} บาท</span>
                    </div>
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>ภาษีมูลค่าเพิ่ม (VAT {form.taxType === 'vat_exempt' ? '0' : `${form.vatRate}`}%{form.taxType === 'vat_included' ? ' รวมในยอด' : ''}):</span>
                      <span className="font-sans tabular-nums text-emerald-600 dark:text-emerald-400 font-bold">
                        {form.taxType === 'vat_included' ? '' : '+ '}{baht(unreferencedTotals.vat_amount)} บาท
                      </span>
                    </div>
                    <div className="flex justify-between font-extrabold text-base text-sky-900 dark:text-sky-300 border-t-2 border-sky-400 dark:border-sky-600 pt-3">
                      <span>ยอดเงินรวมทั้งสิ้น (Grand Total):</span>
                      <span className="font-sans tabular-nums text-lg">{baht(unreferencedTotals.total_amount)} บาท</span>
                    </div>
                    {unreferencedTotals.wht_amount > 0 && (
                      <>
                        <div className="flex justify-between text-amber-700 dark:text-amber-400 font-semibold border-t border-slate-200 dark:border-slate-700 pt-2">
                          <span>หักภาษี ณ ที่จ่าย ({whtParsed.rate}%):</span>
                          <span className="font-sans tabular-nums font-bold">{baht(unreferencedTotals.wht_amount)} บาท</span>
                        </div>
                        <div className="flex justify-between font-bold text-sm text-emerald-800 dark:text-emerald-300">
                          <span>{docType === 'INV' ? 'ยอดรับเงินสุทธิ:' : 'ยอดชำระสุทธิ:'}</span>
                          <span className="font-sans tabular-nums">{baht(unreferencedTotals.net)} บาท</span>
                        </div>
                      </>
                    )}
                  </>
                ) : docType === 'BL' ? (
                  <div className="flex justify-between font-extrabold text-base text-sky-900 dark:text-sky-300 pt-1">
                    <span>ยอดวางบิลงวดนี้ (รวม VAT):</span>
                    <span className="font-sans tabular-nums text-lg">{baht(selectedInstallment?.amount || 0)} บาท</span>
                  </div>
                ) : receiptAmounts ? (
                  <>
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>มูลค่าก่อน VAT:</span>
                      <span className="font-sans tabular-nums font-bold text-slate-800 dark:text-slate-100">{baht(receiptAmounts.subtotal)} บาท</span>
                    </div>
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>ภาษีมูลค่าเพิ่ม (VAT):</span>
                      <span className="font-sans tabular-nums text-emerald-600 dark:text-emerald-400 font-bold">+ {baht(receiptAmounts.vat_amount)} บาท</span>
                    </div>
                    <div className="flex justify-between font-extrabold text-base text-sky-900 dark:text-sky-300 border-t-2 border-sky-400 dark:border-sky-600 pt-3">
                      <span>ยอดเงินรวมทั้งสิ้น (Grand Total):</span>
                      <span className="font-sans tabular-nums text-lg">{baht(receiptAmounts.total_amount)} บาท</span>
                    </div>
                    {receiptAmounts.wht_amount > 0 && (
                      <div className="flex justify-between text-amber-700 dark:text-amber-400 font-semibold border-t border-slate-200 dark:border-slate-700 pt-2">
                        <span>หัก ณ ที่จ่าย ({whtParsed.rate}%):</span>
                        <span className="font-sans tabular-nums font-bold">{baht(receiptAmounts.wht_amount)} บาท</span>
                      </div>
                    )}
                    <div className="flex justify-between font-bold text-sm text-emerald-800 dark:text-emerald-300 border-t border-slate-200 dark:border-slate-700 pt-2">
                      <span>ยอดรับเงินสุทธิ:</span>
                      <span className="font-sans tabular-nums">{baht(receiptAmounts.net_received)} บาท</span>
                    </div>
                  </>
                ) : null}
              </div>
            </div>
          </div>
        </Step>
      )}

      {/* 5. payment (INV) */}
      {docType === 'INV' && (unreferenced || referenced) && (
        <Step n={++n} title="การรับเงิน">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field id="received" title="วันที่รับเงิน *" error={errors.receivedDate}>
              <input id="received" type="date" value={form.receivedDate} onChange={(e) => set({ receivedDate: e.target.value })} className={fieldErrorClass(errors.receivedDate, input)} />
            </Field>
            <Field id="account" title="บัญชีที่รับเงิน *" error={errors.receiveAccountCode}>
              {!payAccounts.loading && !payAccounts.all.length ? (
                <p className="text-sm text-rose-600">{NO_PAYMENT_ACCOUNTS_MSG}</p>
              ) : (
                <select id="account" value={form.receiveAccountCode} onChange={(e) => set({ receiveAccountCode: e.target.value })} className={fieldErrorClass(errors.receiveAccountCode, input)}>
                  <optgroup label="ธนาคาร">
                    {payAccounts.banks.map((a) => <option key={a.code} value={a.code}>{paymentAccountLabel(a)}</option>)}
                  </optgroup>
                  <optgroup label="เงินสด">
                    {payAccounts.cash.map((a) => <option key={a.code} value={a.code}>{paymentAccountLabel(a)}</option>)}
                  </optgroup>
                </select>
              )}
            </Field>
            <Field id="slips" title="สลิปการโอน * (อย่างน้อย 1 ไฟล์)" error={errors.slipKeys}>
              <input
                id="slips" type="file" multiple accept={ACCEPT_ALL} disabled={uploading}
                onChange={(e) => { addSlips([...e.target.files]); e.target.value = '' }}
                className="block w-full text-sm file:mr-2 file:rounded-lg file:border-0 file:bg-emerald-600 file:px-3 file:py-1.5 file:text-white file:cursor-pointer"
              />
              {uploading && <p className="mt-1 text-sm text-slate-500">กำลังอัปโหลด...</p>}
              {form.slipKeys.length > 0 && (
                <p className="mt-1 text-sm text-emerald-700 dark:text-emerald-300">
                  แนบแล้ว {form.slipKeys.length} ไฟล์{' '}
                  <button type="button" onClick={() => set({ slipKeys: [] })} className="text-rose-600 hover:underline cursor-pointer">ล้าง</button>
                </p>
              )}
            </Field>
          </div>
        </Step>
      )}

      {/* actions */}
      <div className="flex flex-wrap justify-end gap-2">
        <Link to={meta.base} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
          ยกเลิก
        </Link>
        <button
          type="button"
          onClick={submit}
          disabled={saving || uploading}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)]   px-4 py-2 text-sm font-semibold text-white dark:text-slate-950 shadow-xs disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'กำลังบันทึก...' : docType === 'CN' ? 'ถัดไป: กรอกรายละเอียดใบลดหนี้' : 'บันทึก'}
        </button>
      </div>

      {cnOpen && refDoc && (
        <CreditNoteModal
          isOpen
          taxReceipt={refDoc}
          onClose={() => setCnOpen(false)}
          onSuccess={(result) => {
            const id = result?.creditNote?.id
            navigate(id ? `${meta.base}/${id}` : meta.base, { replace: true })
          }}
        />
      )}
    </div>
  )
}
