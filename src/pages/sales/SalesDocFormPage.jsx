import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Save } from 'lucide-react'
import SearchableSelect from '../../components/SearchableSelect'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import CustomerSelectField from '../../components/CustomerSelectField'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import DocItemsEditor from '../../components/sales/DocItemsEditor'
import CreditNoteModal from '../../components/accounting/CreditNoteModal'
import { DOC_META } from '../../components/sales/docMeta'
import { COMPANY_BANKS, CASH_SOURCES } from '../../lib/companyAccounts'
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
  fetchReferenceCandidates,
  resolveBillingParties,
} from '../../lib/salesDocumentsApi'
import { loadQuotationInstallments } from '../../lib/salesBilling'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'

const today = () => new Date().toISOString().split('T')[0]
const addDays = (d, n) => {
  const x = new Date(`${d}T00:00:00`)
  x.setDate(x.getDate() + n)
  return x.toISOString().split('T')[0]
}
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000)

const REF_LABEL = { BL: 'ใบเสนอราคา (QT)', INV: 'ใบวางบิล (BL)', CN: 'ใบกำกับภาษี/ใบเสร็จ (INV)' }
const REF_PARAM = { BL: 'quotation_id', INV: 'billing_id', CN: 'tax_receipt_id' }

const input = 'w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-600 dark:focus:border-emerald-400 focus:ring-1 focus:ring-emerald-600/20 disabled:bg-slate-100 dark:disabled:bg-slate-900 disabled:text-slate-500'
const label = 'block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1'

function Step({ n, title, children }) {
  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-2xs space-y-4">
      <div className="flex items-center gap-2">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 dark:bg-amber-500 text-[11px] font-black text-white dark:text-slate-950">{n}</span>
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

function TotalRow({ k, v, strong }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? 'border-t border-slate-200 dark:border-slate-700 pt-2 text-sm font-black text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-300'}`}>
      <span>{k}</span>
      <span className="tabular-nums">{baht(v)}</span>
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
      whtRate: 0,
      discountAmount: 0,
      notes: '',
      items: [emptyItem()],
      receiveAccountCode: COMPANY_BANKS[0]?.code || '',
      slipKeys: [],
    }
  })
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))

  const [candidates, setCandidates] = useState([])
  const [projects, setProjects] = useState([])
  const [customers, setCustomers] = useState([])
  const [refDoc, setRefDoc] = useState(null)
  const [refItems, setRefItems] = useState([])
  const [installments, setInstallments] = useState([])
  const [installmentsLoaded, setInstallmentsLoaded] = useState(false)
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [cnOpen, setCnOpen] = useState(false)

  const unreferenced = form.referenceId === NO_REFERENCE
  const referenced = Boolean(form.referenceId) && !unreferenced

  useEffect(() => {
    fetchReferenceCandidates(docType).then(setCandidates).catch((e) => setSubmitError(e.message))
    if (docType !== 'CN') {
      supabase.from('projects').select('id, project_code, project_name').order('project_code')
        .then(({ data }) => setProjects(data || []))
      fetchUnifiedCustomers().then((l) => setCustomers(l || [])).catch(() => {})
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
    ;(async () => {
      const { data, error } = await supabase.from(table).select('*').eq('id', form.referenceId).maybeSingle()
      if (!alive) return
      if (error || !data) return setSubmitError(error?.message || 'ไม่พบเอกสารอ้างอิง')
      setRefDoc(data)
      if (docType === 'BL') {
        const { installments: rows } = await loadQuotationInstallments(data)
        if (!alive) return
        setInstallments(rows)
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
        if (docType === 'INV') set({ whtRate: Number(data.wht_rate) || 0 })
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
  const unreferencedTotals = computeDocTotals({
    items: form.items,
    taxType: form.taxType,
    vatRate: form.vatRate,
    discountAmount: form.discountAmount,
    whtRate: form.whtRate,
  })
  const receiptAmounts = docType === 'INV' && referenced && refDoc ? computeReceiptAmounts({ billing: refDoc, whtRate: form.whtRate }) : null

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
          whtRate: Number(form.whtRate) || 0,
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
            whtRate: Number(form.whtRate) || 0,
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
            <p className="text-xs text-slate-500 dark:text-slate-400">เลขที่เอกสารออกอัตโนมัติเมื่อบันทึก</p>
          </div>
        </div>
      </div>

      {(errorList.length > 0 || submitError) && (
        <div ref={summaryRef} tabIndex={-1} role="alert" className="rounded-2xl border border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/40 p-4 text-xs text-rose-800 dark:text-rose-200 focus:outline-none focus:ring-2 focus:ring-rose-400">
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
            <p className="rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
              {docType === 'INV'
                ? 'ขายเงินสด: กรอกลูกค้าและรายการด้านล่าง ระบบลงบัญชีรับเงินและรายได้ในครั้งเดียว ไม่ผ่านลูกหนี้'
                : 'ออกตรง: กรอกลูกค้าและรายการด้านล่างได้ทันที'}
            </p>
          )}
          {docType === 'CN' && (
            <p className="text-[11px] text-slate-500">ใบลดหนี้ต้องอ้างอิงใบกำกับภาษีเดิมเสมอ (ม.86/10)</p>
          )}
        </div>

        {docType === 'BL' && referenced && (
          <Field id="installment" group title="งวดที่วางบิล" error={errors.installmentSeq}>
            {!installmentsLoaded ? (
              <p className="text-xs text-slate-500">กำลังโหลดงวด...</p>
            ) : installments.length === 0 ? (
              <p className="text-xs text-amber-700 dark:text-amber-300">ใบเสนอราคานี้ไม่มีงวดที่วางบิลได้</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {installments.map((r) => {
                      const free = r.status === 'ยังไม่วางบิล'
                      return (
                        <tr key={r.seq} className={free ? '' : 'text-slate-400'}>
                          <td className="py-2 px-3 w-10">
                            <input
                              type="radio"
                              name="installment"
                              id={r.seq === Number(form.installmentSeq) ? 'installment' : undefined}
                              aria-label={`งวดที่ ${r.seq}`}
                              disabled={!free}
                              checked={Number(form.installmentSeq) === r.seq}
                              onChange={() => set({ installmentSeq: r.seq })}
                              className="h-4 w-4 accent-emerald-600"
                            />
                          </td>
                          <td className="py-2 px-3">งวดที่ {r.seq} {r.label && `· ${r.label}`}</td>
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
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">ใบเสนอราคานี้วางบิลครบทุกงวดแล้ว</p>
            )}
          </Field>
        )}

        {refDoc && docType !== 'BL' && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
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
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field id="customer" group title="ลูกค้า *" error={errors.customerName}>
              <CustomerSelectField value={form.customerName} onChange={pickCustomer} className={errors.customerName ? 'ring-2 ring-rose-200 rounded-xl' : ''} />
            </Field>
            <Field id="taxid" title="เลขประจำตัวผู้เสียภาษี">
              <input id="taxid" value={form.customerTaxId} onChange={(e) => set({ customerTaxId: e.target.value })} className={input} />
            </Field>
            <Field id="address" title="ที่อยู่">
              <textarea id="address" rows={2} value={form.customerAddress} onChange={(e) => set({ customerAddress: e.target.value })} className={input} />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field id="branch" title="สาขา">
                <input id="branch" value={form.customerBranch} onChange={(e) => set({ customerBranch: e.target.value })} placeholder="สำนักงานใหญ่" className={input} />
              </Field>
              <Field id="project" group title="โครงการ (ไม่บังคับ)">
                <SearchableProjectSelect projects={projects} value={form.projectId} onChange={(v) => set({ projectId: v })} />
              </Field>
            </div>
            <fieldset>
              <legend className={label}>ประเภทงาน *</legend>
              <div className="flex gap-2">
                {[['project', 'งานโครงการ'], ['product', 'ขายสินค้า']].map(([v, t]) => (
                  <label key={v} className={`flex-1 cursor-pointer rounded-xl border px-3 py-2 text-xs font-semibold text-center ${form.saleType === v ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-amber-400 dark:bg-amber-950/30 dark:text-amber-200' : 'border-slate-300 dark:border-slate-700'}`}>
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
        </Step>
      )}

      {/* 3. items */}
      {docType !== 'CN' && (unreferenced || (referenced && refDoc)) && (
        <Step n={++n} title="รายการ">
          {unreferenced ? (
            <>
              <DocItemsEditor items={form.items} onChange={(items) => set({ items })} errors={errors} />
              <FieldError error={errors.items} />
            </>
          ) : docType === 'BL' ? (
            <DocItemsEditor
              readOnly
              items={selectedInstallment ? [{
                item_name: `งวดที่ ${selectedInstallment.seq}${selectedInstallment.label ? ` (${selectedInstallment.label})` : ''} ตามใบเสนอราคา ${refDoc.quotation_no}`,
                quantity: 1,
                unit_price: selectedInstallment.amount,
                total_amount: selectedInstallment.amount,
              }] : []}
            />
          ) : (
            <DocItemsEditor readOnly items={refItems} />
          )}
        </Step>
      )}

      {/* 4. dates + totals */}
      {docType !== 'CN' && (unreferenced || referenced) && (
        <Step n={++n} title="วันที่และสรุปยอด">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="grid grid-cols-2 gap-4 content-start">
              <Field id="issue" title="วันที่ออกเอกสาร *" error={errors.issueDate}>
                <input id="issue" type="date" value={form.issueDate} onChange={(e) => set({ issueDate: e.target.value })} className={fieldErrorClass(errors.issueDate, input)} />
              </Field>
              {docType === 'BL' && (
                <Field id="due" title="วันครบกำหนด *" error={errors.dueDate}>
                  <input id="due" type="date" value={form.dueDate} min={form.issueDate} onChange={(e) => set({ dueDate: e.target.value })} className={fieldErrorClass(errors.dueDate, input)} />
                </Field>
              )}
              {unreferenced && (
                <>
                  <Field id="taxtype" title="รูปแบบภาษี">
                    <select id="taxtype" value={form.taxType} onChange={(e) => set({ taxType: e.target.value })} className={input}>
                      <option value="vat_excluded">ราคาไม่รวม VAT</option>
                      <option value="vat_included">ราคารวม VAT แล้ว</option>
                      <option value="vat_exempt">ยกเว้น VAT</option>
                    </select>
                  </Field>
                  <Field id="discount" title="ส่วนลดท้ายบิล (บาท)">
                    <input id="discount" type="number" min="0" step="any" value={form.discountAmount} onChange={(e) => set({ discountAmount: e.target.value })} className={`${input} text-right tabular-nums`} />
                  </Field>
                </>
              )}
              {(unreferenced || docType === 'INV') && (
                <Field id="wht" title="หัก ณ ที่จ่าย (%)">
                  <input id="wht" type="number" min="0" max="100" step="0.5" value={form.whtRate} onChange={(e) => set({ whtRate: e.target.value })} className={`${input} text-right tabular-nums`} />
                </Field>
              )}
              <div className="col-span-2">
                <Field id="notes" title="หมายเหตุ">
                  <textarea id="notes" rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} className={input} />
                </Field>
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-4 text-xs space-y-1.5 self-start">
              {unreferenced ? (
                <>
                  <TotalRow k="รวมรายการ" v={unreferencedTotals.gross} />
                  {Number(form.discountAmount) > 0 && <TotalRow k="ส่วนลดท้ายบิล" v={-Number(form.discountAmount)} />}
                  <TotalRow k="ยอดก่อน VAT" v={unreferencedTotals.subtotal} />
                  <TotalRow k={`VAT ${form.taxType === 'vat_exempt' ? '(ยกเว้น)' : `${form.vatRate}%`}`} v={unreferencedTotals.vat_amount} />
                  <TotalRow k="ยอดรวม" v={unreferencedTotals.total_amount} strong />
                  {unreferencedTotals.wht_amount > 0 && <TotalRow k={`หัก ณ ที่จ่าย ${form.whtRate}%`} v={-unreferencedTotals.wht_amount} />}
                  {unreferencedTotals.wht_amount > 0 && <TotalRow k={docType === 'INV' ? 'ยอดรับสุทธิ' : 'ยอดชำระสุทธิ'} v={unreferencedTotals.net} />}
                </>
              ) : docType === 'BL' ? (
                <TotalRow k="ยอดงวดนี้ (รวม VAT)" v={selectedInstallment?.amount || 0} strong />
              ) : receiptAmounts ? (
                <>
                  <TotalRow k="ยอดก่อน VAT" v={receiptAmounts.subtotal} />
                  <TotalRow k="VAT" v={receiptAmounts.vat_amount} />
                  <TotalRow k="ยอดรวม" v={receiptAmounts.total_amount} strong />
                  <TotalRow k="หัก ณ ที่จ่าย" v={-receiptAmounts.wht_amount} />
                  <TotalRow k="ยอดรับสุทธิ" v={receiptAmounts.net_received} />
                </>
              ) : null}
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
              <select id="account" value={form.receiveAccountCode} onChange={(e) => set({ receiveAccountCode: e.target.value })} className={fieldErrorClass(errors.receiveAccountCode, input)}>
                <optgroup label="ธนาคาร">
                  {COMPANY_BANKS.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}
                </optgroup>
                <optgroup label="เงินสด">
                  {CASH_SOURCES.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}
                </optgroup>
              </select>
            </Field>
            <Field id="slips" title="สลิปการโอน * (อย่างน้อย 1 ไฟล์)" error={errors.slipKeys}>
              <input
                id="slips" type="file" multiple accept={ACCEPT_ALL} disabled={uploading}
                onChange={(e) => { addSlips([...e.target.files]); e.target.value = '' }}
                className="block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-emerald-600 file:px-3 file:py-1.5 file:text-white file:cursor-pointer"
              />
              {uploading && <p className="mt-1 text-xs text-slate-500">กำลังอัปโหลด...</p>}
              {form.slipKeys.length > 0 && (
                <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">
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
        <Link to={meta.base} className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
          ยกเลิก
        </Link>
        <button
          type="button"
          onClick={submit}
          disabled={saving || uploading}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 dark:bg-amber-500 dark:hover:bg-amber-400 px-4 py-2 text-xs font-semibold text-white dark:text-slate-950 shadow-xs disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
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
