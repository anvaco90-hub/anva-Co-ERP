import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, DollarSign, Paperclip, Save, X } from 'lucide-react'
import SearchableSelect from '../../components/SearchableSelect'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import WhtRateInput from '../../components/WhtRateInput'
import { parseWhtRate, whtRateToInput } from '../../lib/whtRate'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import DocItemsEditor from '../../components/sales/DocItemsEditor'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { useAuth } from '../../context/AuthContext'
import { ACCEPT_ALL, openFile, uploadFile } from '../../lib/files'
import { ensureLegacyVendorId, ensureVendorByName, fetchEntityType, fetchUnifiedVendors } from '../../lib/contactsSync'
import { computeDocTotals, emptyItem } from '../../lib/salesDocForm'
import { applyDocVatOverride } from '../../lib/expenseFormUtils'
import { detectWhtFormType } from '../../lib/poPaymentAccounting'
import { whtFormWarning } from '../../lib/contactsUtils'
import WarningLine from '../../components/common/WarningLine'
import { getRoleCodes } from '../../lib/accountRoles'
import { buildExpenseFromPo, createExpense, fetchExpense, fetchPoExpense, updateExpense } from '../../lib/expensesApi'
import { PURCHASING_PO_ONLY_MESSAGE } from '../../lib/permissions'
import { supabase } from '../../lib/supabase'
import CurrencyInput from '../../components/CurrencyInput'
import { baht } from '../../lib/projects'
import { round2 } from '../../lib/tax'
import { localToday } from '../../lib/dates'
import { toast } from '../../lib/toast'
import Select from '../../components/common/Select'

const BASE = '/accounting/expenses'
const MAX_FILES = 10
const initcap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s)
// same rule as expense_save_items (058): coalesce(account_category, initcap(account_type)) in (Expense, Asset)
const isExpenseAccount = (a) => a.is_active !== false && ['Expense', 'Asset'].includes(a.account_category ?? initcap(a.account_type))
const blank = (v) => v == null || String(v).trim() === ''

const input = 'w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-600 dark:focus:border-emerald-400 focus:ring-1 focus:ring-emerald-600/20 disabled:bg-slate-100 dark:disabled:bg-slate-900 disabled:text-slate-500'
const label = 'block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1'

function Section({ title, children }) {
  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-2xs space-y-3">
      <h3 className="text-sm font-bold text-slate-900 dark:text-white">{title}</h3>
      {children}
    </section>
  )
}

// group: child is a custom picker, so a <label for> would point at nothing
function Field({ id, title, error, group = false, children }) {
  return group ? (
    <div role="group" aria-labelledby={`${id}-label`}>
      <div id={`${id}-label`} className={label}>{title}</div>
      {children}
      <FieldError error={error} />
    </div>
  ) : (
    <div>
      <label htmlFor={id} className={label}>{title}</label>
      {children}
      <FieldError error={error} />
    </div>
  )
}

function FileSlot({ id, title, keys, onAdd, onRemove, uploading, error }) {
  return (
    <Field id={id} title={`${title} (${keys.length}/${MAX_FILES})`} error={error}>
      <input
        id={id} type="file" multiple accept={ACCEPT_ALL} disabled={uploading || keys.length >= MAX_FILES}
        onChange={(e) => { onAdd([...e.target.files]); e.target.value = '' }}
        className="block w-full text-sm file:mr-2 file:rounded-lg file:border-0 file:bg-emerald-600 file:px-3 file:py-1.5 file:text-white file:cursor-pointer disabled:opacity-60"
      />
      {keys.length > 0 && (
        <ul className="mt-2 space-y-1">
          {keys.map((k, i) => (
            <li key={k} className="flex items-center gap-2 text-sm">
              <Paperclip className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <button type="button" onClick={() => openFile(k).catch(() => {})} className="truncate text-sky-700 dark:text-sky-300 hover:underline cursor-pointer">
                ไฟล์ที่ {i + 1}
              </button>
              <button type="button" aria-label={`ลบไฟล์ที่ ${i + 1}`} onClick={() => onRemove(k)} className="text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg p-0.5 cursor-pointer">
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Field>
  )
}

export default function ExpenseFormPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { profile } = useAuth()
  const poParam = params.get('po') || ''
  const isEdit = Boolean(id)

  const [form, setForm] = useState({
    expenseDate: localToday(),
    dueDate: '',
    vendorPick: '', // unified vendor id chosen in this session
    vendorNew: '', // typed vendor name not in the register; created on save
    vendorId: null, // stored ids (edit / PO mode), kept until the user picks another vendor
    contactId: null,
    projectId: '',
    quotationId: null,
    referenceNo: '',
    taxType: 'vat_excluded',
    vatOverride: '', // hand-adjusted VAT; '' = computed
    discountAmount: 0,
    whtRate: '',
    whtForm: '',
    vendorTaxInvoiceNo: '',
    taxInvoiceDate: '',
    description: '',
    internalNote: '',
    expenseKind: params.get('kind') === 'internal' ? 'internal' : 'general',
    expenseCategory: params.get('kind') === 'internal' ? 'ค่าใช้จ่ายสำนักงานและดำเนินงาน' : 'งานก่อสร้างและดำเนินงาน',
    attachmentKeys: [],
    evidenceKeys: [],
    items: [{ ...emptyItem(), account_code: '' }],
  })
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))

  const [poId, setPoId] = useState(poParam || null)
  const [po, setPo] = useState(null)
  const [blocked, setBlocked] = useState('') // reason the doc cannot be saved here
  const [vendors, setVendors] = useState([])
  const [projects, setProjects] = useState([])
  const [accounts, setAccounts] = useState([])
  const [defaultCode, setDefaultCode] = useState('')
  const [loading, setLoading] = useState(isEdit || Boolean(poParam))
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)

  const locked = Boolean(poId)
  const isPurchasing = profile?.role === 'purchasing'

  // lookups; purchasing may not read roles / COA, so failures only leave the lists empty; a failed vendor register is shown
  useEffect(() => {
    supabase.from('projects').select('id, project_code, project_name').order('project_code').then(({ data }) => setProjects(data || []))
    fetchUnifiedVendors().then((l) => setVendors(l || [])).catch((e) => toast(`โหลดทะเบียนผู้ขายไม่สำเร็จ: ${e.message}`, 'error'))
    supabase
      .from('chart_of_accounts')
      .select('account_code, account_name_th, account_category, account_type, is_active')
      .order('account_code')
      .then(({ data }) => setAccounts((data || []).filter(isExpenseAccount)))
    getRoleCodes().then((r) => setDefaultCode(r?.default_expense || '')).catch(() => {})
  }, [])

  // load the PO (create from PO, or edit of a PO-linked EXP)
  const loadPo = async (pid) => {
    const { data, error } = await supabase.from('purchase_orders').select('*, vendors(vendor_name, tax_id, address)').eq('id', pid).maybeSingle()
    if (error || !data) throw new Error(error?.message || 'ไม่พบใบสั่งซื้อ (PO)')
    setPo(data)
    return data
  }

  useEffect(() => {
    let alive = true
    ;(async () => {
      if (isEdit) {
        const { expense: e, items, payments } = await fetchExpense(id)
        if (!alive) return
        // same guards as update_expense, shown before the user edits anything
        if (e.is_legacy) setBlocked('เอกสารค่าใช้จ่ายเดิมแก้ไขผ่านหน้านี้ไม่ได้')
        else if (e.status === 'ยกเลิก') setBlocked('ใบค่าใช้จ่ายถูกยกเลิกแล้ว')
        else if (!e.po_id && !e.journal_entry_id) setBlocked('EXP นี้ยังไม่ได้ตั้งเจ้าหนี้ แก้ไขผ่านหน้านี้ไม่ได้')
        else if (payments.length > 0) setBlocked('มีการชำระเงินแล้ว ต้องยกเลิกการชำระเงินก่อนแก้ไข')
        setPoId(e.po_id || null)
        // keep a hand-adjusted VAT: update_expense recomputes unless the header carries it (096)
        const autoVat = computeDocTotals({ items, taxType: e.tax_type || 'vat_excluded', vatRate: 7, discountAmount: e.discount_amount }).vat_amount
        const typedVat = !e.po_id && Math.abs(Number(e.vat_amount) - autoVat) >= 0.005 ? String(e.vat_amount) : ''
        setForm((f) => ({
          ...f,
          expenseDate: e.expense_date || localToday(),
          dueDate: e.due_date || '',
          vendorId: e.vendor_id || null,
          contactId: e.contact_id || null,
          projectId: e.project_id || '',
          quotationId: e.quotation_id || null,
          referenceNo: e.reference_no || '',
          taxType: e.tax_type || 'vat_excluded',
          vatOverride: typedVat,
          discountAmount: Number(e.discount_amount) || 0,
          whtRate: whtRateToInput(e.wht_rate),
          whtForm: e.wht_form || '',
          vendorTaxInvoiceNo: e.vendor_tax_invoice_no || '',
          taxInvoiceDate: e.tax_invoice_date || '',
          description: e.description || '',
          internalNote: e.internal_note || '',
          expenseKind: e.expense_kind || 'general',
          expenseCategory: e.expense_category || f.expenseCategory,
          attachmentKeys: Array.isArray(e.attachment_keys) ? e.attachment_keys : [],
          evidenceKeys: Array.isArray(e.evidence_keys) ? e.evidence_keys : [],
          items: items.map((i) => ({
            item_name: i.item_name,
            quantity: Number(i.quantity),
            unit: i.unit || '',
            unit_price: Number(i.unit_price),
            discount_percent: Number(i.discount_percent) || 0,
            account_code: i.account_code || '',
          })),
        }))
        if (e.po_id) await loadPo(e.po_id)
      } else if (poParam) {
        const existing = await fetchPoExpense(poParam)
        if (!alive) return
        if (existing) return navigate(`${BASE}/${existing.id}`, { replace: true })
        const p = await loadPo(poParam)
        const { data: poItems, error } = await supabase.from('purchase_order_items').select('*').eq('po_id', poParam).order('item_name')
        if (error) throw new Error(error.message)
        if (!alive) return
        if (p.status === 'cancelled') setBlocked('PO ถูกยกเลิกแล้ว สร้างค่าใช้จ่ายไม่ได้')
        const { header, items } = buildExpenseFromPo(p, poItems || [])
        const whtRate = Number(p.wht_rate) || 0
        const entityType = whtRate > 0 ? await fetchEntityType(p.vendors?.vendor_name) : ''
        if (!alive) return
        setForm((f) => ({
          ...f,
          vendorId: header.vendor_id,
          contactId: header.contact_id,
          projectId: header.project_id || '',
          quotationId: header.quotation_id,
          referenceNo: header.reference_no || '',
          taxType: header.tax_type,
          vendorTaxInvoiceNo: p.vendor_tax_invoice_no || '',
          whtRate: whtRateToInput(whtRate),
          whtForm: whtRate > 0 ? detectWhtFormType({ vendorName: p.vendors?.vendor_name, taxId: p.vendors?.tax_id, entityType }).taxType : '',
          items,
        }))
      }
    })()
      .catch((e) => alive && setSubmitError(e.message))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [id, isEdit, poParam, navigate])

  // vendor shown: the one picked now, else the stored ids matched against the register
  const vendor = useMemo(
    () =>
      vendors.find((v) => v.id === form.vendorPick) ||
      (!form.vendorPick && vendors.find((v) => (form.vendorId && v.legacyVendorId === form.vendorId) || (form.contactId && v.contactId === form.contactId))) ||
      null,
    [vendors, form.vendorPick, form.vendorId, form.contactId]
  )
  const vendorName = vendor?.vendor_name || po?.vendors?.vendor_name || ''
  const vendorOptions = useMemo(
    () => vendors.map((v) => ({
      value: v.id,
      badge: v.vendor_code,
      label: v.vendor_name,
      subLabel: v.tax_id ? `เลขภาษี: ${v.tax_id}` : '',
      keywords: `${v.vendor_code} ${v.vendor_name} ${v.tax_id || ''}`,
    })),
    [vendors]
  )
  const defaultAccount = accounts.find((a) => a.account_code === defaultCode)
  const accountOptions = useMemo(
    () => [
      { value: '', label: `ค่าเริ่มต้น${defaultCode ? `: ${defaultCode} ${defaultAccount?.account_name_th || ''}` : ' (บัญชีค่าใช้จ่ายเริ่มต้น)'}`, badge: 'ค่าเริ่มต้น' },
      ...accounts.map((a) => ({
        value: a.account_code,
        badge: a.account_code,
        label: `${a.account_code} ${a.account_name_th}`,
        subLabel: (a.account_category ?? initcap(a.account_type)) === 'Asset' ? 'สินทรัพย์' : 'ค่าใช้จ่าย',
        keywords: `${a.account_code} ${a.account_name_th}`,
      })),
    ],
    [accounts, defaultCode, defaultAccount]
  )

  const hasVat = form.taxType !== 'vat_exempt'
  // PO mode follows the PO's rate (vat_exempt is zeroed by taxType); otherwise 7%
  const vatRate = po && Number(po.vat_rate) > 0 ? Number(po.vat_rate) : 7
  const whtParsed = parseWhtRate(form.whtRate)
  const autoTotals = computeDocTotals({ items: form.items, taxType: form.taxType, vatRate, discountAmount: form.discountAmount, whtRate: whtParsed.rate })
  const vatTyped = !locked && hasVat && form.vatOverride !== ''
  const totals = vatTyped ? applyDocVatOverride(autoTotals, form.vatOverride, form.taxType, whtParsed.rate) : autoTotals
  // same rule as create_expense: coalesce(nullif(grand_total, 0), total_amount)
  const poTotal = po ? round2(Number(po.grand_total) || Number(po.total_amount) || 0) : null
  const poMismatch = poTotal != null && Math.abs(totals.total_amount - poTotal) > 0.01

  const pickVendor = (v, opt) => {
    const entry = vendors.find((x) => x.id === v)
    set({
      vendorPick: opt?.isCustom ? '' : v || '',
      vendorNew: opt?.isCustom ? v : '',
      vendorId: null,
      contactId: null,
      whtForm: whtParsed.rate > 0 && v ? detectWhtFormType({ vendorName: entry?.vendor_name || v, taxId: entry?.tax_id, entityType: entry?.entity_type }).taxType : form.whtForm,
    })
  }
  const setWhtRate = (raw) => {
    const r = parseWhtRate(raw).rate
    set({ whtRate: raw, whtForm: r > 0 ? form.whtForm || detectWhtFormType({ vendorName: vendorName || form.vendorNew, taxId: vendor?.tax_id || po?.vendors?.tax_id, entityType: vendor?.entity_type }).taxType : '' })
  }
  const setItemAccount = (i, code) => set({ items: form.items.map((it, j) => (j === i ? { ...it, account_code: code } : it)) })

  const addFiles = async (field, files) => {
    const room = MAX_FILES - form[field].length
    if (files.length > room) return setErrors((e) => ({ ...e, [field]: `แนบได้ไม่เกิน ${MAX_FILES} ไฟล์` }))
    setUploading(true)
    setErrors((e) => ({ ...e, [field]: '' }))
    try {
      // files-common.js: purchasing may upload only 'delivery-notes'; accounting/admin/management 'payment-slips'
      const kind = isPurchasing ? 'delivery-notes' : 'payment-slips'
      const keys = []
      for (const f of files) keys.push((await uploadFile(f, kind)).r2Key)
      setForm((x) => ({ ...x, [field]: [...x[field], ...keys] }))
    } catch (e) {
      setErrors((x) => ({ ...x, [field]: e.message }))
    } finally {
      setUploading(false)
    }
  }
  const removeFile = (field, key) => setForm((x) => ({ ...x, [field]: x[field].filter((k) => k !== key) }))

  const validate = () => {
    const e = {}
    if (blank(form.expenseDate)) e.expenseDate = 'กรุณาระบุวันที่'
    if (!locked && form.expenseKind === 'general' && !vendor && !form.vendorNew && !form.vendorId && !form.contactId) e.vendor = 'กรุณาเลือกผู้จำหน่าย'
    if (form.items.length === 0) e.items = 'ต้องมีรายการอย่างน้อย 1 รายการ'
    form.items.forEach((it, i) => {
      if (blank(it.item_name)) e[`items.${i}.item_name`] = 'กรุณาระบุชื่อรายการ'
      if (!(round2(Number(it.quantity) || 0) > 0)) e[`items.${i}.quantity`] = 'จำนวนต้องมากกว่า 0'
      if (Number(it.unit_price) < 0) e[`items.${i}.unit_price`] = 'ราคาต้องไม่ติดลบ'
      const d = Number(it.discount_percent || 0)
      if (!(d >= 0 && d <= 100)) e[`items.${i}.discount_percent`] = 'ส่วนลดต้องอยู่ระหว่าง 0-100%'
    })
    if (!whtParsed.ok) e.whtRate = whtParsed.error
    if (whtParsed.rate > 0 && !form.whtForm) e.whtForm = 'กรุณาเลือกแบบ ภ.ง.ด. ของหัก ณ ที่จ่าย'
    if (!(totals.total_amount > 0)) e.total = 'ยอดค่าใช้จ่ายต้องมากกว่า 0'
    if (vatTyped && Math.abs(totals.vat_amount - autoTotals.vat_amount) > 1) e.vatOverride = `ยอด VAT ที่ปรับต้องต่างจาก ${baht(autoTotals.vat_amount)} ไม่เกิน 1 บาท`
    return e
  }

  const submit = async () => {
    setSubmitError('')
    const e = validate()
    setErrors(e)
    if (Object.values(e).some(Boolean)) return
    setSaving(true)
    try {
      let vendorId = form.vendorId
      let contactId = form.contactId
      if (form.vendorPick && vendor) {
        vendorId = await ensureLegacyVendorId(vendor)
        contactId = vendor.contactId || null
      } else if (form.vendorNew && !vendor) {
        const created = await ensureVendorByName(form.vendorNew)
        vendorId = created?.legacyVendorId || created?.id || null
        contactId = created?.contactId || null
      }
      // update_expense rewrites every header column, so the full header is always sent
      const header = {
        po_id: poId,
        expense_date: form.expenseDate,
        due_date: form.dueDate || null,
        vendor_id: vendorId || null,
        contact_id: contactId || null,
        project_id: form.projectId || null,
        quotation_id: form.quotationId || null,
        reference_no: form.referenceNo.trim() || null,
        tax_type: form.taxType,
        vat_rate: vatRate,
        vat_override: vatTyped ? totals.vat_amount : null,
        discount_amount: Number(form.discountAmount) || 0,
        wht_rate: whtParsed.rate,
        wht_form: whtParsed.rate > 0 ? form.whtForm : null,
        vendor_tax_invoice_no: hasVat ? form.vendorTaxInvoiceNo.trim() || null : null,
        tax_invoice_date: hasVat ? form.taxInvoiceDate || null : null,
        expense_category: form.expenseCategory,
        description: form.description.trim() || null,
        internal_note: form.internalNote.trim() || null,
        attachment_keys: form.attachmentKeys,
        evidence_keys: form.evidenceKeys,
        expense_kind: form.expenseKind,
      }
      // blank account_code: the RPC takes the default_expense role account
      const items = form.items.map((it) => ({
        item_name: it.item_name.trim(),
        quantity: Number(it.quantity),
        unit: it.unit || null,
        unit_price: Number(it.unit_price) || 0,
        discount_percent: Number(it.discount_percent) || 0,
        account_code: it.account_code || '',
      }))
      const saved = isEdit ? await updateExpense(id, header, items) : await createExpense(header, items)
      navigate(`${BASE}/${saved.id}`, { replace: true })
    } catch (err) {
      setSubmitError(err.message || 'บันทึกไม่สำเร็จ')
      setSaving(false)
    }
  }

  const purchasingBlocked = isPurchasing && !locked && !loading ? PURCHASING_PO_ONLY_MESSAGE : ''
  const stopReason = blocked || purchasingBlocked
  const errorList = [...new Set(Object.values(errors).filter(Boolean))]
  const backTo = isEdit ? `${BASE}/${id}` : isPurchasing ? '/purchasing' : BASE
  const title = isEdit ? 'แก้ไขใบค่าใช้จ่าย' : form.expenseKind === 'internal' ? 'สร้างค่าใช้จ่ายภายใน' : 'สร้างใบค่าใช้จ่าย'

  if (loading) return <p className="p-6 text-sm text-slate-500">กำลังโหลด...</p>

  return (
    <div className="space-y-3 pb-12">
      <div className="flex items-center gap-3">
        <Link to={backTo} aria-label="ย้อนกลับ" className="rounded-xl border border-slate-300 dark:border-slate-700 p-2 hover:bg-slate-50 dark:hover:bg-slate-800">
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">{title}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {po ? `อ้างอิงใบสั่งซื้อ ${po.po_no}` : 'เลขที่เอกสารออกอัตโนมัติเมื่อบันทึก'}
          </p>
        </div>
      </div>

      {(errorList.length > 0 || submitError || stopReason) && (
        <div role="alert" className="rounded-2xl border border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/40 p-4 text-sm text-rose-800 dark:text-rose-200">
          {stopReason && <p className="font-bold">{stopReason}</p>}
          {submitError && <p><span className="font-bold">บันทึกไม่สำเร็จ: </span>{submitError}</p>}
          {errorList.length > 0 && (
            <ul className="mt-1 list-disc pl-5 space-y-0.5">{errorList.map((m) => <li key={m}>{m}</li>)}</ul>
          )}
        </div>
      )}

      {locked && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
          <p><b>ยอดผูกกับ PO แก้ที่ PO</b> · แก้ได้เฉพาะหมวดบัญชีต่อบรรทัด หัก ณ ที่จ่าย ไฟล์แนบ และหมายเหตุ · ค่าใช้จ่ายจาก PO ไม่สร้างสมุดรายวันซ้ำ (PO/GRN บันทึกต้นทุนแล้ว)</p>
          {poMismatch && (
            <p className="mt-1 font-bold text-rose-700 dark:text-rose-300">
              ยอดรวมจากรายการ ({baht(totals.total_amount)}) ไม่เท่ากับยอด PO ({baht(poTotal)}) กรุณาแก้ที่ PO ก่อน
            </p>
          )}
        </div>
      )}

      <Section title="ผู้จำหน่ายและเอกสาร">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          <div className="sm:col-span-2 lg:col-span-4">
          <Field id="vendor" group title={form.expenseKind === 'internal' ? 'ผู้จำหน่าย (ไม่บังคับ)' : 'ผู้จำหน่าย *'} error={errors.vendor}>
            {locked ? (
              <div className={input}>{vendorName || '-'}</div>
            ) : (
              <SearchableSelect
                id="vendor"
                options={vendorOptions}
                value={vendor?.id || form.vendorNew || ''}
                onChange={pickVendor}
                allowCustom
                placeholder="พิมพ์ชื่อหรือเลขภาษีผู้จำหน่าย..."
                error={errors.vendor}
              />
            )}
            <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400" title={vendor?.address || po?.vendors?.address || ''}>
              เลขภาษี <b className="font-mono text-slate-700 dark:text-slate-200">{vendor?.tax_id || po?.vendors?.tax_id || '-'}</b>
              {' · '}ที่อยู่ {vendor?.address || po?.vendors?.address || '-'}
            </p>
          </Field>
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
          <Field id="project" group title="โครงการ (ว่าง = สำนักงานใหญ่)">
            {locked ? (
              <div className={input}>{projects.find((p) => p.id === form.projectId)?.project_name || 'สำนักงานใหญ่'}</div>
            ) : (
              <SearchableProjectSelect id="project" projects={projects} value={form.projectId} onChange={(v) => set({ projectId: v || '' })} />
            )}
          </Field>
          </div>
          <div className="lg:col-span-2">
          <Field id="expdate" title="วันที่ *" error={errors.expenseDate}>
            <input id="expdate" type="date" value={form.expenseDate} onChange={(e) => set({ expenseDate: e.target.value })} className={fieldErrorClass(errors.expenseDate, input)} />
          </Field>
          </div>
          <div className="lg:col-span-2">
          <Field id="duedate" title="ครบกำหนดชำระ">
            <input id="duedate" type="date" value={form.dueDate} min={form.expenseDate} onChange={(e) => set({ dueDate: e.target.value })} className={input} />
          </Field>
          </div>
          <div className="lg:col-span-3">
          <Field id="refno" title="เลขที่อ้างอิง">
            <input id="refno" value={form.referenceNo} disabled={locked} onChange={(e) => set({ referenceNo: e.target.value })} className={input} />
          </Field>
          </div>
          <div className="lg:col-span-3">
          <Field id="taxtype" title="ประเภทราคา">
            <Select id="taxtype" value={form.taxType} disabled={locked} onChange={(e) => set({ taxType: e.target.value })} className={input}>
              <option value="vat_excluded">ราคาแยก VAT 7%</option>
              <option value="vat_included">ราคารวม VAT 7% แล้ว</option>
              <option value="vat_exempt">ไม่มี VAT</option>
            </Select>
          </Field>
          </div>
          <div className="sm:col-span-2 lg:col-span-6 lg:self-end">
            <CollapsibleDetailField value={form.description} onChange={(v) => set({ description: v })} addLabel="เพิ่มรายละเอียด" editLabel="รายละเอียด" placeholder="ว่าง = ใช้ชื่อรายการแรก" />
          </div>
        </div>
      </Section>

      <Section title="รายการ">
        <DocItemsEditor
          items={form.items}
          readOnly={locked}
          errors={errors}
          onChange={(items) => set({ items: items.map((it) => ({ account_code: '', ...it })) })}
        />
        <FieldError error={errors.items} />
        <div>
          <div className={label}>หมวดบัญชีต่อบรรทัด</div>
          <div className="space-y-2">
            {form.items.map((it, i) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-[2rem_1fr_minmax(0,22rem)] items-center gap-2 text-sm">
                <span className="text-slate-500 tabular-nums">{i + 1}</span>
                <span className="truncate text-slate-700 dark:text-slate-200">{it.item_name || '-'}</span>
                <SearchableSelect
                  id={`acct-${i}`}
                  size="sm"
                  options={accountOptions}
                  value={it.account_code || ''}
                  onChange={(v) => setItemAccount(i, v || '')}
                  placeholder="เลือกบัญชีค่าใช้จ่าย/สินทรัพย์..."
                />
              </div>
            ))}
          </div>
        </div>
      </Section>

      <Section title="ภาษี ส่วนลด และสรุปยอด">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field id="discount" title="ส่วนลดทั้งใบ (บาท)">
                <CurrencyInput id="discount" value={form.discountAmount} disabled={locked} showScaleHelper={false} onChange={(v) => set({ discountAmount: v })} />
              </Field>
              <div />
              <Field id="wht" title="หัก ณ ที่จ่าย (WHT)">
                <WhtRateInput id="wht" value={form.whtRate} onChange={setWhtRate} className={`${input} pr-8`} />
              </Field>
              {whtParsed.rate > 0 && (
                <Field id="whtform" title="แบบ ภ.ง.ด. *" error={errors.whtForm}>
                  <Select id="whtform" value={form.whtForm} onChange={(e) => set({ whtForm: e.target.value })} className={fieldErrorClass(errors.whtForm, input)}>
                    <option value="">เลือกแบบ</option>
                    <option value="WHT_3">ภ.ง.ด. 3 (บุคคลธรรมดา)</option>
                    <option value="WHT_53">ภ.ง.ด. 53 (นิติบุคคล)</option>
                  </Select>
                </Field>
              )}
              {whtParsed.rate > 0 && (
                <WarningLine className="sm:col-span-2" text={whtFormWarning(form.whtForm, form.vendorNew ? '' : vendor?.tax_id || po?.vendors?.tax_id)} />
              )}
            </div>
            {hasVat && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field id="taxinvno" title="เลขที่ใบกำกับภาษี">
                  <input id="taxinvno" value={form.vendorTaxInvoiceNo} onChange={(e) => set({ vendorTaxInvoiceNo: e.target.value })} className={input} />
                </Field>
                <Field id="taxinvdate" title="วันที่ใบกำกับภาษี">
                  <input id="taxinvdate" type="date" value={form.taxInvoiceDate} onChange={(e) => set({ taxInvoiceDate: e.target.value })} className={input} />
                </Field>
              </div>
            )}
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-5 text-sm space-y-2.5">
              <div className="flex items-center gap-1.5 pb-2 border-b border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200">
                <DollarSign className="h-4 w-4 text-amber-600 dark:text-amber-400" /> สรุปยอด
              </div>
              <Row k="รวมเป็นเงิน" v={totals.gross} />
              {Number(form.discountAmount) > 0 && <Row k="ส่วนลด" v={-Number(form.discountAmount)} />}
              <Row k={form.taxType === 'vat_included' ? 'มูลค่าก่อน VAT (ถอดจากยอดรวม)' : 'มูลค่าก่อน VAT'} v={totals.subtotal} />
              <Row k={`VAT ${hasVat ? vatRate : 0}%`} v={totals.vat_amount} />
              {!locked && hasVat && (
                <Field id="vatoverride" title="ปรับยอด VAT เอง (ต่างได้ไม่เกิน 1 บาท)" error={errors.vatOverride}>
                  <CurrencyInput
                    id="vatoverride" value={form.vatOverride} showScaleHelper={false}
                    placeholder={String(autoTotals.vat_amount)} onChange={(v) => set({ vatOverride: v })}
                  />
                </Field>
              )}
              <div className="flex justify-between font-extrabold text-base text-sky-900 dark:text-sky-300 border-t-2 border-sky-400 dark:border-sky-600 pt-3">
                <span>ยอดรวมทั้งสิ้น</span>
                <span className="tabular-nums">{baht(totals.total_amount)}</span>
              </div>
              {poTotal != null && <Row k="ยอด PO" v={poTotal} />}
              {totals.wht_amount > 0 && (
                <>
                  <Row k={`หัก ณ ที่จ่าย ${whtParsed.rate}%`} v={-totals.wht_amount} />
                  <div className="flex justify-between font-bold text-emerald-800 dark:text-emerald-300">
                    <span>ยอดชำระสุทธิ</span>
                    <span className="tabular-nums">{baht(totals.net)}</span>
                  </div>
                </>
              )}
              <FieldError error={errors.total} />
            </div>
          </div>
        </div>
      </Section>

      <Section title="หมายเหตุและไฟล์แนบ">
        <CollapsibleDetailField value={form.internalNote} onChange={(v) => set({ internalNote: v })} addLabel="เพิ่มโน้ตภายใน" editLabel="โน้ตภายใน (ไม่แสดงในเอกสาร)" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FileSlot
            id="attachments" title="ไฟล์แนบทั่วไป" keys={form.attachmentKeys} uploading={uploading} error={errors.attachmentKeys}
            onAdd={(f) => addFiles('attachmentKeys', f)} onRemove={(k) => removeFile('attachmentKeys', k)}
          />
          <FileSlot
            id="evidence" title="หลักฐานการเงิน" keys={form.evidenceKeys} uploading={uploading} error={errors.evidenceKeys}
            onAdd={(f) => addFiles('evidenceKeys', f)} onRemove={(k) => removeFile('evidenceKeys', k)}
          />
        </div>
        {uploading && <p className="text-sm text-slate-500">กำลังอัปโหลด...</p>}
      </Section>

      <div className="flex flex-wrap justify-end gap-2">
        <Link to={backTo} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
          ยกเลิก
        </Link>
        <button
          type="button"
          onClick={submit}
          disabled={saving || uploading || Boolean(stopReason) || poMismatch}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)]   px-4 py-2 text-sm font-semibold text-white dark:text-slate-950 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'กำลังบันทึก...' : 'บันทึก'}
        </button>
      </div>
    </div>
  )
}

function Row({ k, v }) {
  return (
    <div className="flex justify-between text-slate-600 dark:text-slate-300">
      <span>{k}</span>
      <span className="tabular-nums font-bold text-slate-800 dark:text-slate-100">{baht(v)}</span>
    </div>
  )
}
