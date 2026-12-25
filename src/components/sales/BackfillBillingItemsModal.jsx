import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, CheckCircle2, FileText, Link2, Package, X } from 'lucide-react'
import SearchableSelect from '../SearchableSelect'
import DocItemsEditor from './DocItemsEditor'
import { baht } from '../../lib/projects'
import { lineTotal, zeroPriceWarning } from '../../lib/salesDocForm'
import { confirmDialog } from '../../lib/confirmDialog'
import { backfillBillingItems } from '../../lib/salesDocumentsApi'
import { supabase, fetchAll } from '../../lib/supabase'
import { round2 } from '../../lib/tax'
import Modal from '../common/Modal'

const EMPTY_ROW = {
  item_id: '',
  item_code: '',
  item_name: '',
  description: '',
  quantity: 1,
  unit: '',
  unit_price: 0,
  discount_percent: 0,
}

/**
 * Modal for attaching real itemized lines (or linking an existing Quotation)
 * to a pre-053 / itemless billing document without altering financial totals.
 */
export default function BackfillBillingItemsModal({
  open,
  doc,
  docTitleNo = '',
  partyName = '',
  onClose,
  onSaved,
}) {
  const [quotations, setQuotations] = useState([])
  const [catalogItems, setCatalogItems] = useState([])
  const [selectedQtId, setSelectedQtId] = useState('')
  const [linkQuotation, setLinkQuotation] = useState(true)
  const [items, setItems] = useState([{ ...EMPTY_ROW }])
  const [itemErrors, setItemErrors] = useState({})
  const [loadingOpts, setLoadingOpts] = useState(false)
  const [loadingQtItems, setLoadingQtItems] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const expectedRaw = useMemo(() => {
    if (!doc) return 0
    const base = doc.tax_type === 'vat_included' ? round2(doc.total_amount) : round2(doc.subtotal)
    return round2(base + Number(doc.discount_amount || 0))
  }, [doc])

  const itemsSum = useMemo(
    () => round2(items.reduce((sum, it) => sum + lineTotal(it), 0)),
    [items]
  )
  const diff = round2(itemsSum - expectedRaw)
  const sumMatches = Math.abs(diff) <= 0.05

  useEffect(() => {
    if (!open || !doc) return
    let active = true
    setError('')
    setItemErrors({})
    setSelectedQtId('')
    setLinkQuotation(true)
    setItems([
      {
        ...EMPTY_ROW,
        item_name: doc.notes && !/^ตามเอกสาร\b/.test(doc.notes) ? doc.notes : '',
        unit_price: expectedRaw,
      },
    ])

    setLoadingOpts(true)
    Promise.all([
      supabase
        .from('quotations')
        .select('id, quotation_no, customer_id, customer_name, subtotal, grand_total, discount_amount, payment_plan, status, issue_date')
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false })
        .limit(200),
      fetchAll(() => supabase
        .from('inventory_items')
        .select('*, item_categories(name)') // '*' so is_active arrives once migration 161 is applied (an explicit column fails before)
        .order('item_name')),
    ])
      .then(([qtRes, itemRes]) => {
        if (!active) return
        setQuotations(qtRes.data || [])
        setCatalogItems(itemRes.data || [])
      })
      .finally(() => active && setLoadingOpts(false))

    return () => {
      active = false
    }
  }, [open, doc, expectedRaw])

  const quotationOptions = useMemo(() => {
    const norm = (v) => String(v || '').trim().toLowerCase()
    const targetName = norm(partyName || doc?.customer_name)
    const sorted = [...quotations].sort((a, b) => {
      const aMatch =
        (doc?.customer_id && a.customer_id === doc.customer_id) ||
        (targetName && norm(a.customer_name) === targetName)
      const bMatch =
        (doc?.customer_id && b.customer_id === doc.customer_id) ||
        (targetName && norm(b.customer_name) === targetName)
      return Number(bMatch) - Number(aMatch)
    })
    return sorted.map((q) => {
      const sameCustomer =
        (doc?.customer_id && q.customer_id === doc.customer_id) ||
        (targetName && norm(q.customer_name) === targetName)
      return {
        value: q.id,
        badge: q.quotation_no,
        label: `${q.quotation_no} · ${q.customer_name || '-'} (${baht(q.grand_total || q.subtotal || 0)} บาท)`,
        subLabel: [sameCustomer ? 'ลูกค้าเดียวกัน' : '', q.issue_date || '', q.status || ''].filter(Boolean).join(' · '),
        keywords: `${q.quotation_no} ${q.customer_name || ''}`,
      }
    })
  }, [quotations, doc, partyName])

  const handleSelectQuotation = async (qtId) => {
    setSelectedQtId(qtId || '')
    setError('')
    if (!qtId) return
    setLoadingQtItems(true)
    try {
      const { data, error: qErr } = await supabase
        .from('quotation_items')
        .select('id, item_id, item_code, item_name, description, quantity, unit, unit_price, discount_percent, total_amount')
        .eq('quotation_id', qtId)
        .order('id', { ascending: true })
      if (qErr) throw qErr
      const mapped = (data || []).map((row) => ({
        item_id: row.item_id || '',
        item_code: row.item_code || '',
        item_name: row.item_name || '',
        description: row.description || '',
        quantity: Number(row.quantity) || 1,
        unit: row.unit || '',
        unit_price: round2(row.unit_price),
        discount_percent: Number(row.discount_percent) || 0,
      }))
      if (mapped.length > 0) {
        setItems(mapped)
        setLinkQuotation(true)
        setItemErrors({})
      } else {
        setError('ใบเสนอราคาที่เลือกยังไม่มีรายการสินค้า')
      }
    } catch (e) {
      setError(e.message || 'ดึงรายการจากใบเสนอราคาไม่สำเร็จ')
    } finally {
      setLoadingQtItems(false)
    }
  }

  const validateAndBuildItems = () => {
    const errs = {}
    if (!items.length) {
      setError('ต้องมีรายการอย่างน้อย 1 รายการ')
      return null
    }
    items.forEach((it, i) => {
      if (!String(it.item_name || '').trim()) errs[`items.${i}.item_name`] = 'กรุณาระบุชื่อรายการ'
      if (!(round2(Number(it.quantity) || 0) > 0)) errs[`items.${i}.quantity`] = 'จำนวนต้องมากกว่า 0'
      if (Number(it.unit_price) < 0) errs[`items.${i}.unit_price`] = 'ราคาต้องไม่ติดลบ'
      const d = Number(it.discount_percent || 0)
      if (d < 0 || d > 100) errs[`items.${i}.discount_percent`] = 'ส่วนลดต้องอยู่ระหว่าง 0-100%'
    })
    setItemErrors(errs)
    if (Object.keys(errs).length > 0) return null
    if (!sumMatches) {
      setError(`ยอดรวมรายการ (${baht(itemsSum)} บาท) ต้องตรงกับยอดเอกสารเดิม (${baht(expectedRaw)} บาท)`)
      return null
    }
    return items.map((it) => ({
      item_id: it.item_id || null,
      item_code: it.item_code || null,
      item_name: String(it.item_name).trim(),
      description: it.description ? String(it.description).trim() : null,
      quantity: round2(it.quantity),
      unit: it.unit ? String(it.unit).trim() : null,
      unit_price: round2(it.unit_price),
      discount_percent: Number(it.discount_percent) || 0,
    }))
  }

  const saveErrorMessage = (e) => {
    const msg = e?.message || 'บันทึกรายการไม่สำเร็จ'
    if (e?.code === 'PGRST202' || /backfill_sales_invoice_items/i.test(msg)) {
      return 'กรุณารันไฟล์ migration 056_backfill_sales_invoice_items.sql ใน Supabase SQL Editor ก่อนใช้งานการบันทึกรายการย้อนหลัง'
    }
    return msg
  }

  const handleSaveItems = async () => {
    setError('')
    const payload = validateAndBuildItems()
    if (!payload) return
    const zeroPrice = zeroPriceWarning(payload)
    if (zeroPrice && !(await confirmDialog(zeroPrice, { title: 'ราคาต่อหน่วยเป็น 0', confirmLabel: 'บันทึกต่อ', cancelLabel: 'กลับไปแก้' }))) return
    setSaving(true)
    try {
      await backfillBillingItems({
        billingId: doc.id,
        items: payload,
        quotationId: linkQuotation && selectedQtId ? selectedQtId : null,
      })
      await onSaved?.()
      onClose?.()
    } catch (e) {
      setError(saveErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const handleLinkQuotationOnly = async () => {
    if (!selectedQtId) return
    setError('')
    setSaving(true)
    try {
      await backfillBillingItems({
        billingId: doc.id,
        items: [],
        quotationId: selectedQtId,
      })
      await onSaved?.()
      onClose?.()
    } catch (e) {
      setError(saveErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  if (!open || !doc) return null

  return (
    <Modal onClose={onClose} size="lg" label={`ระบุรายการสินค้าสำหรับ ${docTitleNo}`} className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4 bg-slate-50 dark:bg-slate-800/60">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="rounded-xl bg-sky-100 dark:bg-sky-950/70 p-2 text-sky-700 dark:text-sky-300 shrink-0">
              <Package className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                ระบุรายละเอียดรายการสินค้า — {docTitleNo}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                ลูกค้า: {partyName || '-'} · ยอดสินค้าตามเอกสารเดิม {baht(expectedRaw)} บาท
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* ทางเลือกที่ 1: ดึงรายการจากใบเสนอราคา (QT) */}
          <div className="rounded-xl border border-sky-200/80 dark:border-sky-800/60 bg-sky-50/50 dark:bg-sky-950/20 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-bold text-sky-900 dark:text-sky-200">
                <FileText className="h-3.5 w-3.5" />
                <span>ดึงรายการจากใบเสนอราคาที่มีอยู่ (ไม่บังคับ)</span>
              </div>
              {selectedQtId && (
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-800 dark:text-sky-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={linkQuotation}
                    onChange={(e) => setLinkQuotation(e.target.checked)}
                    className="rounded border-slate-300 text-sky-700"
                  />
                  <span>เชื่อมโยงใบเสนอราคานี้กับเอกสาร</span>
                </label>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex-1 min-w-[240px]">
                <SearchableSelect
                  options={quotationOptions}
                  value={selectedQtId}
                  onChange={handleSelectQuotation}
                  disabled={loadingOpts || loadingQtItems}
                  placeholder={loadingOpts ? 'กำลังโหลดรายการใบเสนอราคา...' : 'เลือกใบเสนอราคา (QT) เพื่อดึงรายการสินค้ามาเติมอัตโนมัติ...'}
                />
              </div>
              {selectedQtId && linkQuotation && !sumMatches && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleLinkQuotationOnly}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white px-3.5 py-2 text-sm font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>เชื่อม QT เพื่อแสดงรายการจากใบเสนอราคา (คงยอดบิลเดิม)</span>
                </button>
              )}
            </div>
          </div>

          {/* ทางเลือกที่ 2: ตารางรายการสินค้า/บริการ */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-bold text-slate-800 dark:text-slate-100">
                รายการสินค้า / บริการ (เลือกจากคลังสินค้าหรือกรอกเอง)
              </span>
              <span className="text-xs text-slate-500">
                เพิ่มสินค้าจากสโตร์เพื่อให้แสดงรหัสสินค้า หน่วย และรายละเอียดครบเหมือนใบเสนอราคา
              </span>
            </div>
            <DocItemsEditor
              items={items}
              onChange={(next) => {
                setItems(next)
                if (error) setError('')
              }}
              catalogItems={catalogItems}
              errors={itemErrors}
            />
          </div>

          {/* ตัวเทียบยอดกับเอกสารเดิม */}
          <div
            className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm ${
              sumMatches
                ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                : 'border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              {sumMatches ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
              )}
              <span>
                {sumMatches
                  ? 'ยอดรวมรายการตรงกับเอกสารเดิมพอดี (ไม่กระทบสมุดรายวันและลูกหนี้)'
                  : `ยอดรวมรายการยังไม่ตรงกับเอกสารเดิม (${diff > 0 ? `เกิน +${baht(diff)}` : `ขาด ${baht(Math.abs(diff))}`} บาท)`}
              </span>
            </div>
            <div className="font-sans tabular-nums text-sm">
              รวมรายการ <strong className="font-bold">{baht(itemsSum)}</strong> / เป้าหมายเอกสาร{' '}
              <strong className="font-bold">{baht(expectedRaw)}</strong> บาท
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-sm text-rose-800 dark:text-rose-200">
              {error}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 dark:border-slate-800 px-5 py-3.5 bg-slate-50/70 dark:bg-slate-800/40">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 cursor-pointer"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={saving || !sumMatches}
            onClick={handleSaveItems}
            className="rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white px-4 py-2 text-sm font-semibold shadow-2xs transition cursor-pointer disabled:opacity-50"
          >
            {saving ? 'กำลังบันทึกรายการ...' : 'บันทึกรายการลงเอกสาร'}
          </button>
        </div>
    </Modal>
  )
}
