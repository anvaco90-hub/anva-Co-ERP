import { useCompanyProfile } from '../useCompanyProfile'
import { companyTaxLine, companyAddressLine } from '../../lib/companyProfile'
import { useState, useMemo } from 'react'
import {
  Printer,
  X,
  SlidersHorizontal,
  Check,
  RotateCcw,
  Receipt,
  FileText,
  Eye,
  Info,
} from 'lucide-react'
import { baht } from '../../lib/projects'
import {
  buildCustomerPrintGroups,
  buildCustomerQuotationSummary,
  buildCustomerScopeGroups,
  buildInternalPrintGroups,
  buildQuotationTaxUpdatePayload,
  getCustomerPrintItems,
  getCustomerPrintMode,
  resolveQuotationType,
} from '../../lib/quotationPrintUtils'
import { inferQuotationTaxType, QUOTATION_TYPES, round2 } from '../../lib/tax'
import { getCustomerApprovalDisplay } from '../../lib/salesFlowUtils'
import { printElement } from '../../lib/printElement'
import R2Image from '../R2Image'
import Modal from '../common/Modal'
import CustomerQuotationPaper from './CustomerQuotationPaper'

const VAT_OPTIONS = [
  { value: 'vat_excluded', label: 'แยก VAT +7%', desc: 'ราคาก่อนภาษี + VAT 7%' },
  { value: 'vat_included', label: 'รวม VAT 7% แล้ว', desc: 'ราคาสุทธิรวม VAT' },
  { value: 'vat_exempt', label: 'ไม่มี VAT (0%)', desc: 'ยกเว้นภาษีมูลค่าเพิ่ม' },
]

// แบบเอกสารเหมือนหน้าพิมพ์ BOQ ค่าเริ่มต้นเป็นแบบลูกค้า เพื่อไม่ให้ต้นทุนหลุดออกไปโดยไม่ตั้งใจ
const DOC_MODES = [
  { value: 'customer', label: 'ส่งลูกค้า', hint: 'ไม่มีราคาทุนและกำไร' },
  { value: 'internal', label: 'ใช้ภายใน', hint: 'แค่หัวข้อ มีราคาทุนและกำไร' },
]

export default function QuotationPrintModal({
  quotation,
  items,
  onClose,
  onChangeTaxType = null,
  updatingVat = false,
}) {
  const company = useCompanyProfile()
  if (!quotation) return null

  // 1. ตรวจสอบประเภทเอกสารและโหมดภาษีเริ่มต้น
  const docType = resolveQuotationType(quotation)
  const isProjectType = docType === QUOTATION_TYPES.PROJECT
  const initialTaxType = inferQuotationTaxType(quotation)
  const basePrintMode = getCustomerPrintMode(quotation)

  const [docMode, setDocMode] = useState('customer')
  const internal = docMode === 'internal'

  // 2. Local State สำหรับปรับแต่งเลย์เอาต์ก่อนพิมพ์/พรีวิว
  const [selectedTaxType, setSelectedTaxType] = useState(initialTaxType)
  const [priceDisplayMode, setPriceDisplayMode] = useState(
    initialTaxType === 'vat_included' ? 'post_vat' : 'pre_vat'
  )
  const [showQuantity, setShowQuantity] = useState(true)
  const [showUnit, setShowUnit] = useState(true)
  const [showUnitPrice, setShowUnitPrice] = useState(basePrintMode.showUnitPrice)
  const [showLineTotal, setShowLineTotal] = useState(basePrintMode.showLineTotal)
  const [showDiscountCol, setShowDiscountCol] = useState(basePrintMode.showPerItemDiscount)

  // หมวด BOQ: ค่าเริ่มต้นมาจากปุ่มตาที่บันทึกไว้ การเปลี่ยนในหน้านี้ไม่บันทึก
  const [showCategories, setShowCategories] = useState(true)
  const [showCategoryTotal, setShowCategoryTotal] = useState(true)
  const [showSubItems, setShowSubItems] = useState(false) // แบบใช้ภายใน: ปกติแค่หัวข้อ
  const [openCategories, setOpenCategories] = useState({})

  // คำนวณ quotation และ summary จำลองแบบเรียลไทม์ตามโหมดภาษีที่เลือก
  const effectiveQuotation = useMemo(() => {
    if (selectedTaxType === initialTaxType) return quotation
    const updatedPayload = buildQuotationTaxUpdatePayload(quotation, selectedTaxType)
    return {
      ...quotation,
      ...updatedPayload,
    }
  }, [quotation, selectedTaxType, initialTaxType])

  const summary = useMemo(() => {
    return buildCustomerQuotationSummary(effectiveQuotation)
  }, [effectiveQuotation])

  // รายการสินค้าที่ปลอดภัยสำหรับส่งลูกค้า (ไม่เปิดเผยต้นทุนหรือสต็อกในทุกกรณี)
  const printableItems = useMemo(() => {
    return getCustomerPrintItems(items, effectiveQuotation, {
      includePricing: showUnitPrice || showLineTotal,
      priceDisplayMode: selectedTaxType === 'vat_exempt' ? 'pre_vat' : priceDisplayMode,
      vatRate: summary.vatRate,
    })
  }, [items, effectiveQuotation, showUnitPrice, showLineTotal, priceDisplayMode, selectedTaxType, summary.vatRate])

  const printGroups = useMemo(() => {
    if (!isProjectType) return []
    return buildCustomerPrintGroups(items, effectiveQuotation, {
      includePricing: showUnitPrice || showLineTotal,
      priceDisplayMode: selectedTaxType === 'vat_exempt' ? 'pre_vat' : priceDisplayMode,
      vatRate: summary.vatRate,
      open: openCategories,
    })
  }, [items, effectiveQuotation, isProjectType, showUnitPrice, showLineTotal, priceDisplayMode, selectedTaxType, summary.vatRate, openCategories])
  const scopeGroups = isProjectType ? buildCustomerScopeGroups(items, effectiveQuotation, openCategories) : []
  const internalGroups = internal
    ? buildInternalPrintGroups(items, effectiveQuotation, {
        priceDisplayMode: selectedTaxType === 'vat_exempt' ? 'pre_vat' : priceDisplayMode,
        vatRate: summary.vatRate,
      })
    : []
  const namedCategories = printGroups.filter((g) => g.category)
  const hasCategories = namedCategories.length > 0
  // ส่งลูกค้า + มีหมวด = แบบงานเหมา: หนึ่งบรรทัด ราคาก้อนเดียว หัวข้องานอยู่ในรายละเอียด
  const scopeLayout = !internal && hasCategories
  const headingsOnly = internal && hasCategories && !showSubItems
  const grouped = internal && hasCategories && showCategories
  const flatRows = internal ? internalGroups.flatMap((g) => g.rows) : printableItems
  const totalCost = round2(
    (items || []).reduce((sum, it) => sum + Number(it.base_cost || 0) * (Number(it.quantity) || 0), 0) || quotation.total_cost || 0
  )
  const profit = round2(summary.amountBeforeVat - totalCost)
  const scopePrice = summary.discountAmount > 0 ? summary.subtotal : summary.amountBeforeVat

  const setAllCategories = (value) =>
    setOpenCategories(Object.fromEntries(scopeGroups.filter((g) => g.category).map((g) => [g.category, value])))

  const changeDocMode = (mode) => {
    setDocMode(mode)
    setShowUnitPrice(mode === 'internal' || basePrintMode.showUnitPrice)
    setShowLineTotal(mode === 'internal' || basePrintMode.showLineTotal)
  }

  // สลับโหมดภาษี
  const handleTaxChange = (nextTaxType) => {
    setSelectedTaxType(nextTaxType)
    if (nextTaxType === 'vat_included') {
      setPriceDisplayMode('post_vat')
    } else if (nextTaxType === 'vat_excluded') {
      setPriceDisplayMode('pre_vat')
    }
    if (onChangeTaxType) {
      onChangeTaxType(nextTaxType)
    }
  }

  // รีเซ็ตตัวเลือกกลับเป็นค่าเริ่มต้นตามประเภทใบเสนอราคา
  const handleReset = () => {
    setSelectedTaxType(initialTaxType)
    setPriceDisplayMode(initialTaxType === 'vat_included' ? 'post_vat' : 'pre_vat')
    setShowQuantity(true)
    setShowUnit(true)
    setShowUnitPrice(internal || basePrintMode.showUnitPrice)
    setShowLineTotal(internal || basePrintMode.showLineTotal)
    setShowDiscountCol(basePrintMode.showPerItemDiscount)
    setShowCategories(true)
    setShowCategoryTotal(true)
    setShowSubItems(false)
    setOpenCategories({})
  }

  const renderRow = (it, no) => (
    <tr key={it.id || no} className="border-b border-neutral-200">
      <td className="py-2.5 px-2 text-center text-neutral-500 font-mono">{no}</td>
      <td className="py-2.5 px-3">
        <div className="font-semibold text-neutral-900">{it.item_name}</div>
        {it.description && (
          <div className="text-[10px] text-neutral-600 mt-1 whitespace-pre-line leading-relaxed">
            {it.description}
          </div>
        )}
      </td>
      {showQuantity && (
        <td className="py-2.5 px-3 text-right font-semibold font-mono">
          {Number(it.quantity || 0).toLocaleString('th-TH')}
        </td>
      )}
      {showUnit && (
        <td className="py-2.5 px-3 text-center text-neutral-600">{it.unit || '-'}</td>
      )}
      {internal && (
        <td className="py-2.5 px-3 text-right font-mono text-neutral-600">{baht(it.base_cost || 0)}</td>
      )}
      {showUnitPrice && (
        <td className="py-2.5 px-3 text-right font-mono font-medium">
          {baht(it.unit_price || 0)}
        </td>
      )}
      {showDiscountCol && (
        <td className="py-2.5 px-2 text-right font-mono text-neutral-600">
          {Number(it.discount_percent || 0) > 0 ? `${it.discount_percent}%` : '-'}
        </td>
      )}
      {showLineTotal && (
        <td className="py-2.5 px-3 text-right font-mono font-bold text-neutral-900">
          {baht(it.total_amount || 0)}
        </td>
      )}
    </tr>
  )

  const handlePrint = () => {
    printElement('printable-report', `ใบเสนอราคา-${quotation.quotation_no}${internal ? '-ใช้ภายใน' : ''}`)
  }

  const issueDateStr = quotation.issue_date
    ? new Date(quotation.issue_date).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })
    : '-'

  const expiryDateStr = quotation.expiry_date
    ? new Date(quotation.expiry_date).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })
    : '-'

  const currency = quotation.currency || 'THB'

  // คำนวณจำนวนคอลัมน์ในตารางแบบไดนามิกเพื่อจัด colSpan ให้ตรงเป๊ะ
  const activeColSpan =
    2 +
    (showQuantity ? 1 : 0) +
    (showUnit ? 1 : 0) +
    (internal ? 1 : 0) +
    (showUnitPrice ? 1 : 0) +
    (showDiscountCol ? 1 : 0) +
    (showLineTotal ? 1 : 0)

  const tableHead = (
    <thead>
      <tr className="border-y-2 border-black bg-neutral-100 font-bold">
        <th className="py-2 px-2 text-center w-12">ลำดับ</th>
        <th className="py-2 px-3 text-left">รายการสินค้า / รายละเอียด</th>
        {showQuantity && (
          <th className="py-2 px-3 text-right w-20">จำนวน</th>
        )}
        {showUnit && (
          <th className="py-2 px-3 text-center w-20">หน่วย</th>
        )}
        {internal && (
          <th className="py-2 px-3 text-right w-24">ทุน/หน่วย</th>
        )}
        {showUnitPrice && (
          <th className="py-2 px-3 text-right w-28">
            {summary.taxType === 'vat_exempt'
              ? 'ราคา/หน่วย'
              : priceDisplayMode === 'post_vat'
              ? 'ราคา/หน่วย (รวม VAT)'
              : 'ราคา/หน่วย (ก่อน VAT)'}
          </th>
        )}
        {showDiscountCol && (
          <th className="py-2 px-2 text-right w-20">ส่วนลด %</th>
        )}
        {showLineTotal && (
          <th className="py-2 px-3 text-right w-28">
            {summary.taxType === 'vat_exempt'
              ? `จำนวนเงิน (${currency})`
              : priceDisplayMode === 'post_vat'
              ? `จำนวนเงินรวม VAT (${currency})`
              : `จำนวนเงินก่อน VAT (${currency})`}
          </th>
        )}
      </tr>
    </thead>
  )

  const flatTable = (
    <table className="w-full border-collapse text-xs">
      {tableHead}
      <tbody>
        {flatRows.length > 0 ? (
          flatRows.map((it, idx) => renderRow(it, idx + 1))
        ) : (
          <tr className="border-b border-neutral-200">
            <td
              colSpan={activeColSpan}
              className="py-4 px-3 text-center text-neutral-500"
            >
              งานบริการและติดตั้งตามรายละเอียดโครงการ
            </td>
          </tr>
        )}
      </tbody>
    </table>
  )

  // ใบส่งลูกค้าแบบตารางรายการ: หน้าตาตามตัวอย่าง FlowAccount (เส้นบาง จำนวนรวมหน่วย ไม่มีตัวหนา)
  const customerTable = (
    <table className="w-full border-collapse">
      <thead>
        <tr className="border-y border-neutral-300">
          <th className="w-12 px-2 py-1.5 text-center font-normal">#</th>
          <th className="px-2 py-1.5 text-center font-normal">รายละเอียด</th>
          {showQuantity && <th className="w-24 px-2 py-1.5 text-center font-normal">จำนวน</th>}
          {showUnitPrice && <th className="w-28 px-2 py-1.5 text-right font-normal">ราคาต่อหน่วย</th>}
          {showDiscountCol && <th className="w-16 px-2 py-1.5 text-right font-normal">ส่วนลด</th>}
          {showLineTotal && <th className="w-28 px-2 py-1.5 text-right font-normal">ยอดรวม</th>}
        </tr>
      </thead>
      <tbody>
        {printableItems.length > 0 ? printableItems.map((it, idx) => (
          <tr key={it.id || idx} className="border-b border-neutral-300">
            <td className="px-2 py-1.5 text-center !align-top">{idx + 1}</td>
            <td className="px-2 py-1.5 !align-top">
              <div>{it.item_name}</div>
              {it.description && <div className="whitespace-pre-line">{it.description}</div>}
            </td>
            {showQuantity && (
              <td className="whitespace-nowrap px-2 py-1.5 text-center tabular-nums !align-top">
                {Number(it.quantity || 0).toLocaleString('th-TH')}{showUnit && it.unit ? ` ${it.unit}` : ''}
              </td>
            )}
            {showUnitPrice && <td className="px-2 py-1.5 text-right tabular-nums !align-top">{baht(it.unit_price || 0)}</td>}
            {showDiscountCol && (
              <td className="px-2 py-1.5 text-right tabular-nums !align-top">{Number(it.discount_percent || 0) > 0 ? `${it.discount_percent}%` : '-'}</td>
            )}
            {showLineTotal && <td className="px-2 py-1.5 text-right tabular-nums !align-top">{baht(it.total_amount || 0)}</td>}
          </tr>
        )) : (
          <tr className="border-b border-neutral-300">
            <td colSpan={activeColSpan} className="px-2 py-4 text-center">งานบริการและติดตั้งตามรายละเอียดโครงการ</td>
          </tr>
        )}
      </tbody>
    </table>
  )

  return (
    <Modal onClose={onClose} size="lg" className="flex max-h-[96vh] flex-col bg-slate-100 overflow-hidden">
      {/* กล่องโมดัลหลัก */}
        {/* หัวโมดัล (Header Bar) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-700 border border-sky-100">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-slate-900 text-sm sm:text-base">
                  พิมพ์ / ส่งออกใบเสนอราคา
                </span>
                <span className="font-mono text-xs font-bold text-sky-800 bg-sky-100 px-2.5 py-0.5 rounded-md">
                  {quotation.quotation_no}
                </span>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                    isProjectType
                      ? 'bg-amber-100 text-amber-800 border border-amber-200'
                      : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                  }`}
                >
                  {isProjectType ? 'งานโครงการ' : 'งานขายสินค้า'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                ลูกค้า: <span className="font-medium text-slate-700">{quotation.customer_name || '-'}</span>
                {quotation.projects ? ` • โครงการ: ${quotation.projects.project_code || ''} ${quotation.projects.project_name || ''}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="inline-flex items-center gap-2 rounded-lg bg-[var(--primary)] px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-sm hover:bg-[var(--primary-hover)] active:bg-sky-900 transition cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>พิมพ์เอกสาร / บันทึก PDF</span>
            </button>
            <button
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition cursor-pointer"
              title="ปิดหน้าต่าง"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* แถบปรับแต่งเลย์เอาต์ก่อนพรีวิว (Modern ERP Customizer Ribbon) */}
        <div className="no-print border-b border-slate-200 bg-slate-50/80 px-6 py-3">
          <div className="mb-2.5 flex items-center gap-2">
            <span className="text-xs font-bold text-slate-700">แบบเอกสาร</span>
            <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 shadow-2xs">
              {DOC_MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  title={m.hint}
                  aria-pressed={docMode === m.value}
                  onClick={() => changeDocMode(m.value)}
                  className={`rounded-md px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                    docMode === m.value ? 'bg-[var(--primary)] text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-center">
            {/* ส่วนที่ 1: เลือกคอลัมน์ที่ต้องการแสดงในตาราง (แบบงานเหมาไม่มีคอลัมน์ให้เลือก) */}
            {!scopeLayout && !headingsOnly && (
            <div className="md:col-span-6 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-sky-600" />
                  <span>คอลัมน์ที่ต้องการแสดงในตาราง:</span>
                </span>
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 font-medium cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>รีเซ็ต</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {/* ปุ่มเปิด/ปิด: จำนวน */}
                <button
                  type="button"
                  onClick={() => setShowQuantity(!showQuantity)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                    showQuantity
                      ? 'border-sky-300 bg-sky-50 text-sky-800 font-semibold shadow-2xs'
                      : 'border-slate-300 bg-white text-slate-500 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className={`flex h-3.5 w-3.5 items-center justify-center rounded-xs text-[10px] ${
                      showQuantity ? 'bg-sky-600 text-white' : 'border border-slate-400'
                    }`}
                  >
                    {showQuantity && <Check className="h-3 w-3" />}
                  </span>
                  <span>จำนวน</span>
                </button>

                {/* ปุ่มเปิด/ปิด: หน่วย */}
                <button
                  type="button"
                  onClick={() => setShowUnit(!showUnit)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                    showUnit
                      ? 'border-sky-300 bg-sky-50 text-sky-800 font-semibold shadow-2xs'
                      : 'border-slate-300 bg-white text-slate-500 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className={`flex h-3.5 w-3.5 items-center justify-center rounded-xs text-[10px] ${
                      showUnit ? 'bg-sky-600 text-white' : 'border border-slate-400'
                    }`}
                  >
                    {showUnit && <Check className="h-3 w-3" />}
                  </span>
                  <span>หน่วย</span>
                </button>

                {/* ปุ่มเปิด/ปิด: ราคาต่อหน่วย */}
                <button
                  type="button"
                  onClick={() => setShowUnitPrice(!showUnitPrice)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                    showUnitPrice
                      ? 'border-sky-300 bg-sky-50 text-sky-800 font-semibold shadow-2xs'
                      : 'border-slate-300 bg-white text-slate-500 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className={`flex h-3.5 w-3.5 items-center justify-center rounded-xs text-[10px] ${
                      showUnitPrice ? 'bg-sky-600 text-white' : 'border border-slate-400'
                    }`}
                  >
                    {showUnitPrice && <Check className="h-3 w-3" />}
                  </span>
                  <span>ราคา/หน่วย</span>
                </button>

                {/* ปุ่มเปิด/ปิด: จำนวนเงินรวม */}
                <button
                  type="button"
                  onClick={() => setShowLineTotal(!showLineTotal)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                    showLineTotal
                      ? 'border-sky-300 bg-sky-50 text-sky-800 font-semibold shadow-2xs'
                      : 'border-slate-300 bg-white text-slate-500 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className={`flex h-3.5 w-3.5 items-center justify-center rounded-xs text-[10px] ${
                      showLineTotal ? 'bg-sky-600 text-white' : 'border border-slate-400'
                    }`}
                  >
                    {showLineTotal && <Check className="h-3 w-3" />}
                  </span>
                  <span>จำนวนเงิน</span>
                </button>

                {/* ปุ่มเปิด/ปิด: ส่วนลด % (ถ้ามี) */}
                {basePrintMode.showPerItemDiscount && (
                  <button
                    type="button"
                    onClick={() => setShowDiscountCol(!showDiscountCol)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                      showDiscountCol
                        ? 'border-sky-300 bg-sky-50 text-sky-800 font-semibold shadow-2xs'
                        : 'border-slate-300 bg-white text-slate-500 hover:bg-slate-100'
                    }`}
                  >
                    <span
                      className={`flex h-3.5 w-3.5 items-center justify-center rounded-xs text-[10px] ${
                        showDiscountCol ? 'bg-sky-600 text-white' : 'border border-slate-400'
                      }`}
                    >
                      {showDiscountCol && <Check className="h-3 w-3" />}
                    </span>
                    <span>ส่วนลด %</span>
                  </button>
                )}
              </div>
            </div>
            )}

            {/* ส่วนที่ 2: รูปแบบภาษี และราคาก่อน/หลังภาษี */}
            <div className="md:col-span-6 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                  <Receipt className="h-3.5 w-3.5 text-sky-600" />
                  <span>รูปแบบภาษีมูลค่าเพิ่ม (VAT Mode):</span>
                </span>
                {updatingVat && (
                  <span className="text-[10px] text-sky-600 font-medium animate-pulse">กำลังบันทึก...</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* กลุ่มปุ่มสลับโหมดภาษี */}
                <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs shadow-2xs">
                  {VAT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={updatingVat}
                      onClick={() => handleTaxChange(opt.value)}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
                        summary.taxType === opt.value
                          ? 'bg-[var(--primary)] text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                      title={opt.desc}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* สวิตช์สลับราคาก่อน/หลังภาษีในตาราง (เมื่อเปิดแสดงราคา) */}
                {(showUnitPrice || showLineTotal) && summary.taxType !== 'vat_exempt' && (
                  <div className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white p-0.5 text-xs shadow-2xs">
                    <button
                      type="button"
                      onClick={() => setPriceDisplayMode('pre_vat')}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition cursor-pointer ${
                        priceDisplayMode === 'pre_vat'
                          ? 'bg-[var(--primary)] text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      ราคาก่อนภาษี
                    </button>
                    <button
                      type="button"
                      onClick={() => setPriceDisplayMode('post_vat')}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition cursor-pointer ${
                        priceDisplayMode === 'post_vat'
                          ? 'bg-[var(--primary)] text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      ราคารวมภาษี
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {hasCategories && (
            <div className="mt-2.5 space-y-1.5 text-xs text-slate-700">
              {internal && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-bold">
                  <input type="checkbox" checked={showSubItems} onChange={(e) => setShowSubItems(e.target.checked)} />
                  แสดงรายการย่อย
                </label>
                {showSubItems && (
                <>
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-bold">
                  <input type="checkbox" checked={showCategories} onChange={(e) => setShowCategories(e.target.checked)} />
                  แสดงหมวด
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-bold">
                  <input type="checkbox" checked={showCategoryTotal} disabled={!showCategories} onChange={(e) => setShowCategoryTotal(e.target.checked)} />
                  ราคารวมหมวด
                </label>
                </>
                )}
              </div>
              )}
              {scopeLayout && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="font-bold">รายการย่อย:</span>
                  <button type="button" onClick={() => setAllCategories(true)} className="font-medium text-sky-700 hover:underline cursor-pointer">เลือกทั้งหมด</button>
                  <button type="button" onClick={() => setAllCategories(false)} className="font-medium text-sky-700 hover:underline cursor-pointer">ล้าง</button>
                  {scopeGroups.filter((g) => g.category).map((g) => (
                    <label key={g.category} className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={g.rows.length > 0}
                        onChange={(e) => setOpenCategories((prev) => ({ ...prev, [g.category]: e.target.checked }))}
                      />
                      {g.category}
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-500">
            <Info className="h-3.5 w-3.5 text-sky-600 shrink-0" />
            <span>
              ตัวอย่างเอกสาร A4 ด้านล่างจะปรับเปลี่ยนตามตัวเลือกของคุณทันที เมื่อสั่งพิมพ์หรือบันทึก PDF จะใช้เลย์เอาต์ตามนี้
            </span>
          </div>
        </div>

        {/* ส่วนเอกสารที่พิมพ์ (A4 Standard Format — แบบส่งลูกค้าไม่มีต้นทุน/สต็อก) */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-8 bg-slate-200/70">
          <div
            id="printable-report"
            className="mx-auto max-w-[210mm] bg-white p-8 sm:p-10 shadow-md border border-slate-300 rounded-sm text-black font-sans leading-relaxed text-xs"
          >
            {!internal ? (
              <CustomerQuotationPaper
                quotation={quotation}
                company={company}
                summary={summary}
                scopeGroups={scopeLayout ? scopeGroups : null}
                scopePrice={scopePrice}
              >
                {customerTable}
              </CustomerQuotationPaper>
            ) : (
            <>
            {/* หัวบริษัทและชื่อเอกสาร */}
            <div className="flex justify-between items-start border-b-2 border-black pb-4">
              <div>
                <h1 className="text-lg font-bold">{company.name}</h1>
                <p className="text-[11px] text-neutral-500 mt-1">{companyAddressLine(company)}</p>
                <p className="text-[11px] text-neutral-500">{companyTaxLine(company)}</p>
              </div>
              <div className="text-right">
                <div className="rounded border-2 border-black bg-neutral-100 px-4 py-2 inline-block text-center">
                  <h2 className="text-base font-extrabold uppercase tracking-wider">ใบเสนอราคา</h2>
                  <p className="text-[10px] font-bold">ใช้ภายใน ห้ามส่งลูกค้า</p>
                </div>
                <div className="mt-2 text-xs space-y-0.5">
                  <div>เลขที่: <b className="font-mono text-sm">{quotation.quotation_no}</b></div>
                  <div>วันที่: <b>{issueDateStr}</b></div>
                  <div>ยืนราคาถึง: <b>{expiryDateStr}</b> ({quotation.validity_days || 30} วัน)</div>
                </div>
              </div>
            </div>

            {/* ข้อมูลลูกค้า และ ข้อมูลการขาย */}
            <div className="my-4 grid grid-cols-2 gap-4 rounded border border-neutral-300 p-3 text-xs">
              <div className="space-y-1">
                <span className="font-bold text-neutral-700 underline">เรียน / CUSTOMER:</span>
                <div className="font-bold text-sm">{quotation.customer_name}</div>
                {quotation.customer_tax_id && (
                  <div>เลขประจำตัวผู้เสียภาษี: <span className="font-mono">{quotation.customer_tax_id}</span> ({quotation.customer_branch || 'สำนักงานใหญ่'})</div>
                )}
                {quotation.customer_address && (
                  <div className="text-neutral-600">
                    ที่อยู่: {quotation.customer_address} {quotation.customer_postal_code}
                  </div>
                )}
              </div>

              <div className="space-y-1 border-l border-neutral-200 pl-4">
                <span className="font-bold text-neutral-700 underline">ข้อมูลโครงการและการเสนอราคา:</span>
                <div>โครงการ: <b>{quotation.projects ? `${quotation.projects.project_code} ${quotation.projects.project_name}` : 'ทั่วไป / ไม่ระบุโครงการ'}</b></div>
                {quotation.ref_no && <div>เลขที่อ้างอิง: <span className="font-mono font-semibold">{quotation.ref_no}</span></div>}
                <div>พนักงานขาย: <b>{quotation.sales_person || 'เจ้าหน้าที่ฝ่ายขาย'}</b></div>
                <div>สกุลเงิน: <b>{currency}</b></div>
                {(() => {
                  const approval = getCustomerApprovalDisplay(quotation)
                  if (!approval.isApproved) return null
                  return (
                    <div className="rounded bg-emerald-50 border border-emerald-300 p-1.5 text-emerald-900 text-[11px] font-bold mt-1">
                      {approval.isDirectQt ? (
                        <span>ลูกค้าเซ็นอนุมัติตามใบเสนอราคาแล้ว</span>
                      ) : (
                        <span>เลขที่ PO ลูกค้า: <span className="font-mono">{approval.refNo}</span></span>
                      )}{' '}
                      {quotation.customer_po_date ? `(ลงวันที่ ${new Date(quotation.customer_po_date).toLocaleDateString('th-TH')})` : ''}
                    </div>
                  )
                })()}
              </div>
            </div>

            {/* ตารางรายการสินค้า / ขอบเขตงาน (ปรับแต่งคอลัมน์และราคาก่อน/หลังภาษีตามที่ผู้ใช้เลือก) */}
            {headingsOnly ? (
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-y-2 border-black bg-neutral-100 font-bold">
                    <th className="py-2 px-3 text-left">รายการ</th>
                    <th className="py-2 px-3 text-right w-32">ต้นทุน</th>
                    <th className="py-2 px-3 text-right w-32">ราคาขาย</th>
                  </tr>
                </thead>
                <tbody>
                  {internalGroups.map((g) => (
                    <tr key={g.category ?? ''} className="border-b border-neutral-200 break-inside-avoid">
                      <td className="py-2 px-3 font-semibold">{g.category || 'รายการอื่นๆ'}</td>
                      <td className="py-2 px-3 text-right font-mono text-neutral-600">{baht(g.cost)}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold">{baht(g.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : grouped ? (
              // แบ่งกล่องตามหมวด เลขลำดับรายการย่อยเริ่มใหม่ทุกหมวด
              <div className="space-y-3">
                {internalGroups.map((g) => (
                  <div key={g.category ?? ''} className="border border-neutral-400">
                    <div className="flex items-center gap-2 border-b border-neutral-300 bg-neutral-50 px-2 py-1.5 break-after-avoid">
                      <span className="font-bold text-neutral-900">{g.category || 'รายการอื่นๆ'}</span>
                      {g.rows.length > 0 && <span className="text-[10px] text-neutral-500">({g.rows.length} รายการ)</span>}
                      {showCategoryTotal && (
                        <span className="ml-auto">รวมเฉพาะหมวดนี้: <b className="font-mono">{baht(g.total)}</b></span>
                      )}
                    </div>
                    {g.rows.length > 0 && (
                      <>
                        <table className="w-full border-collapse text-xs">
                          {tableHead}
                          <tbody>{g.rows.map((it, idx) => renderRow(it, idx + 1))}</tbody>
                        </table>
                        {showCategoryTotal && (
                          <div className="bg-neutral-50 px-3 py-1.5 text-right font-bold">
                            รวมเฉพาะหมวด ({g.category || 'รายการอื่นๆ'}): <span className="ml-2 font-mono">{baht(g.total)}</span>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </div>
            ) : flatTable}

            {/* ส่วนสรุปยอดรวมและเงื่อนไข (แสดงยอดรวมทั้งสิ้น พร้อมระบุชัดเจนว่ามี VAT หรือไม่มี) */}
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-12 gap-4 border-t-2 border-black pt-4">
              <div className="sm:col-span-7 space-y-2.5 text-[11px] text-neutral-700 pr-2">
                <div>
                  <p className="font-bold text-black">เงื่อนไขและข้อกำหนด (Terms &amp; Conditions):</p>
                  <p className="whitespace-pre-line mt-1">{quotation.customer_notes || 'กำหนดยืนราคาตามที่ระบุในเอกสาร'}</p>
                </div>

                <div className="inline-flex items-center gap-2 rounded border border-neutral-300 bg-neutral-50 px-3 py-1.5 text-xs">
                  <span className="font-bold text-neutral-700">เงื่อนไขภาษีมูลค่าเพิ่ม:</span>
                  <span className="font-extrabold text-black">{summary.vatStatusLabel}</span>
                </div>
              </div>

              <div className="sm:col-span-5 rounded border border-neutral-300 bg-neutral-50/70 p-3 space-y-1.5 text-xs">
                {showLineTotal && (
                  <div className="flex justify-between gap-2 text-neutral-700">
                    <span>มูลค่ารวมรายการสินค้า:</span>
                    <span className="font-mono font-semibold">{baht(summary.subtotal)} {currency}</span>
                  </div>
                )}
                {summary.discountAmount > 0 && (
                  <>
                    {!showLineTotal && (
                      <div className="flex justify-between gap-2 text-neutral-700">
                        <span>มูลค่ารวมก่อนส่วนลด:</span>
                        <span className="font-mono font-semibold">{baht(summary.subtotal)} {currency}</span>
                      </div>
                    )}
                    <div className="flex justify-between gap-2 text-red-700">
                      <span>ส่วนลด{quotation.discount_mode === 'whole_bill' ? 'ทั้งใบ' : 'รวม'}:</span>
                      <span className="font-mono font-semibold">- {baht(summary.discountAmount)} {currency}</span>
                    </div>
                  </>
                )}

                {summary.hasVat ? (
                  <>
                    <div className="flex justify-between gap-2 text-neutral-700">
                      <span>มูลค่าสินค้า/บริการ (ก่อน VAT):</span>
                      <span className="font-mono font-semibold">{baht(summary.amountBeforeVat)} {currency}</span>
                    </div>
                    <div className="flex justify-between gap-2 text-neutral-700">
                      <span>
                        ภาษีมูลค่าเพิ่ม (VAT {summary.vatRate}%
                        {summary.taxType === 'vat_included' ? ' รวมในยอด' : ''}):
                      </span>
                      <span className="font-mono font-semibold">
                        {summary.taxType === 'vat_included' ? '' : '+ '}{baht(summary.vatAmount)} {currency}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-between gap-2 text-neutral-700">
                    <span>ภาษีมูลค่าเพิ่ม (VAT):</span>
                    <span className="font-bold">ไม่มี VAT (0%)</span>
                  </div>
                )}

                {summary.whtAmount > 0 && (
                  <div className="flex justify-between gap-2 text-amber-800">
                    <span>หัก ณ ที่จ่าย ({summary.whtRate}%):</span>
                    <span className="font-mono font-semibold">{baht(summary.whtAmount)} {currency}</span>
                  </div>
                )}

                {internal && (
                  <div className="border-t border-neutral-300 pt-1.5 space-y-1.5 text-neutral-700">
                    <div className="flex justify-between gap-2">
                      <span>ต้นทุนรวม:</span>
                      <span className="font-mono font-semibold">{baht(totalCost)} {currency}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span>กำไร{totalCost > 0 ? ` (${round2((profit / totalCost) * 100)}%)` : ''}:</span>
                      <span className="font-mono font-semibold">{baht(profit)} {currency}</span>
                    </div>
                  </div>
                )}

                <div className="border-t-2 border-black pt-2 mt-2 flex justify-between items-baseline gap-2">
                  <div>
                    <div className="font-extrabold text-sm text-black">ยอดรวมทั้งสิ้น (สุทธิ)</div>
                    <div className="text-[10px] font-semibold text-neutral-600">{summary.vatShortTag}</div>
                  </div>
                  <div className="font-mono text-base font-extrabold text-sky-900 whitespace-nowrap">
                    {baht(summary.grandTotal)} {currency}
                  </div>
                </div>
              </div>
            </div>

            {/* ช่องลงนาม 2 ฝ่าย */}
            <div className="mt-10 grid grid-cols-2 gap-8 text-center text-xs">
              <div className="rounded border border-neutral-300 p-4 space-y-4">
                <p className="font-bold text-neutral-800">ในนาม {company.name}</p>
                <div className="h-16 flex items-center justify-center">
                  {quotation.signature_url ? (
                    <R2Image fileKey={quotation.signature_url} alt="ตราประทับ/ลายเซ็น" className="max-h-16 object-contain" />
                  ) : (
                    <div className="border-b border-dotted border-black w-3/5" />
                  )}
                </div>
                <div>
                  <p className="font-semibold">({quotation.sales_person || 'ผู้มีอำนาจลงนาม / พนักงานขาย'})</p>
                  <p className="text-[10px] text-neutral-500">วันที่: {issueDateStr}</p>
                </div>
              </div>

              <div className="rounded border border-neutral-300 p-4 space-y-4">
                <p className="font-bold text-neutral-800">ตกลงสั่งจ้าง / สั่งซื้อตามใบเสนอราคานี้</p>
                <div className="h-16 flex items-center justify-center">
                  <div className="border-b border-dotted border-black w-3/5" />
                </div>
                <div>
                  <p className="font-semibold">(...................................................)</p>
                  <p className="text-[10px] text-neutral-500">ผู้มีอำนาจลงนาม / ประทับตราลูกค้า</p>
                  <p className="text-[10px] text-neutral-400">วันที่: ..... / ..... / .........</p>
                </div>
              </div>
            </div>
            </>
            )}
          </div>
        </div>
    </Modal>
  )
}
