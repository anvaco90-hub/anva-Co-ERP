import { useCompanyProfile } from '../useCompanyProfile'
import { companyAddressLine } from '../../lib/companyProfile'
import { Fragment, useEffect, useState, useMemo } from 'react'
import { baht } from '../../lib/projects'
import { supabase, fetchAll } from '../../lib/supabase'
import { loadErrorOf } from '../../lib/loadError'
import { round2 } from '../../lib/tax'
import { stockMovementsOf } from '../../lib/stockMovements'
import { needsReorder } from '../../lib/lowStock'
import R2Image from '../R2Image'
import Modal from '../common/Modal'
import PrintModalHeader, { PRINT_FIELD, PRINT_OPTIONS_BAR, PrintModeSwitch, PrintOptionRow, PrintResetAction, PrintTextAction, PrintToggleChip } from './PrintModalHeader'
import { printElement } from '../../lib/printElement'
import { localYmd } from '../../lib/dates'
import { balanceByItem, balanceDate, bookComparison, itemsAtBalance } from '../../lib/stockBalance'
import LoadError from '../common/LoadError'
import Select from '../common/Select'

const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
]

const thaiDate = (ymd) => new Date(`${ymd}T00:00:00`).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' })

const DEFAULT_NOTES = 'รายงานสินค้าคงเหลือและสถานะการใช้วัสดุในคลังสโตร์'

export default function InventoryReportModal({
  items: rawItems,
  categories: propCategories = [],
  cats = [],
  categoryName: initialCategoryName = '',
  selectedCategory: initialCategory = '',
  onClose,
  userProfile
}) {
  const company = useCompanyProfile()
  const categories = (propCategories && propCategories.length > 0) ? propCategories : (cats || [])
  const now = new Date()
  const currentCEYear = now.getFullYear()
  const currentMonthIdx = now.getMonth()

  // 1. ตัวเลือกช่วงเวลา (Period Selector)
  const [periodType, setPeriodType] = useState('current') // 'current' | 'monthly' | 'yearly' | 'custom'
  const [selectedMonth, setSelectedMonth] = useState(currentMonthIdx)
  const [selectedYear, setSelectedYear] = useState(currentCEYear)
  const [customStart, setCustomStart] = useState(
    localYmd(new Date(currentCEYear, currentMonthIdx, 1))
  )
  const [customEnd, setCustomEnd] = useState(localYmd(now))

  // 2. ตัวเลือกโหมดรายงาน (Report Type)
  const [reportType, setReportType] = useState('balance') // 'balance' (ยอดคงเหลือ) | 'movement' (ความเคลื่อนไหว) | 'reorder' (จุดสั่งซื้อ)

  // 3. ตัวกรองข้อมูล (Filters)
  const [catFilter, setCatFilter] = useState(initialCategory || '')
  const [statusFilter, setStatusFilter] = useState('all') // 'all' | 'in_stock' | 'low' | 'out'
  const [searchQuery, setSearchQuery] = useState('')
  const [reportNotes, setReportNotes] = useState(DEFAULT_NOTES)

  // 4. ตัวเลือกการพิมพ์ (Print Display Options)
  const [showImages, setShowImages] = useState(false) // เริ่มต้นปิดรูปภาพเพื่อให้ตารางกว้างเต็มหน้ากระดาษ
  const [showValuation, setShowValuation] = useState(true)
  const [showReorderPoint, setShowReorderPoint] = useState(true)
  const [showSignatures, setShowSignatures] = useState(true)
  const [paperOrientation, setPaperOrientation] = useState('landscape') // 'landscape' (เต็มหน้ากระดาษ) | 'portrait'

  // 5. ข้อมูลความเคลื่อนไหว (Movements: รับเข้า / เบิกจ่าย / ปรับยอด)
  const [movements, setMovements] = useState({})
  const [loadingMovements, setLoadingMovements] = useState(false)
  const [movementsError, setMovementsError] = useState('')

  // คำนวณช่วงวันที่ตามตัวเลือก
  const dateRange = useMemo(() => {
    if (periodType === 'monthly') {
      const start = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-01`
      const lastDay = new Date(selectedYear, selectedMonth + 1, 0).getDate()
      const end = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
      return { start, end, label: `ประจำเดือน ${THAI_MONTHS[selectedMonth]} ${selectedYear + 543} (1 - ${lastDay} ${THAI_MONTHS[selectedMonth]} ${selectedYear + 543})` }
    }
    if (periodType === 'yearly') {
      return {
        start: `${selectedYear}-01-01`,
        end: `${selectedYear}-12-31`,
        label: `ประจำปี ${selectedYear + 543} (1 มกราคม - 31 ธันวาคม ${selectedYear + 543})`
      }
    }
    if (periodType === 'custom') {
      return {
        start: customStart,
        end: customEnd,
        label: `ช่วงวันที่ ${customStart} ถึง ${customEnd}`
      }
    }
    return {
      start: null,
      end: null,
      label: `สถานะปัจจุบัน (ณ วันที่ ${now.toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })})`
    }
  }, [periodType, selectedMonth, selectedYear, customStart, customEnd])

  // ยอดคงเหลือรายล็อต ณ วันสิ้นงวด (223): the item table only knows today's quantity
  const today = localYmd(now)
  const { date: asOf, isFuture } = balanceDate({ end: dateRange.end, today })
  const [balance, setBalance] = useState(null) // { date, start_date, lots, gl }
  const [balanceError, setBalanceError] = useState('')
  const [balanceTry, setBalanceTry] = useState(0)
  const [loanValue, setLoanValue] = useState(0) // lot value moved by ยืม-คืน (244), which has no journals
  useEffect(() => {
    let isMounted = true
    setBalance(null)
    setBalanceError('')
    Promise.all([
      supabase.rpc('stock_balance_at', { p_date: asOf }),
      fetchAll(() => supabase.from('stock_loan_lots').select('value').lte('move_date', asOf)),
    ]).then(([{ data, error }, loans]) => {
      if (!isMounted) return
      const failed = error || loans.error
      if (failed || !data) return setBalanceError(failed?.message || 'ไม่มีข้อมูลยอดคงเหลือ')
      setLoanValue(round2(loans.data.reduce((s, m) => s + Number(m.value || 0), 0)))
      setBalance({ date: asOf, ...data })
    })
    return () => { isMounted = false }
  }, [asOf, balanceTry])
  const beforeStart = Boolean(balance) && balanceDate({ end: asOf, today, startDate: balance.start_date }).beforeStart
  // the date check covers the one render between a new date and the effect above
  const balanceReady = Boolean(balance) && balance.date === asOf && !beforeStart

  // โหลดข้อมูลความเคลื่อนไหวเมื่อเลือกโหมด Movement หรือเลือกดูรายเดือน/รายปี
  useEffect(() => {
    if (!dateRange.start || !dateRange.end) {
      setMovements({})
      return
    }

    let isMounted = true
    async function fetchMovements() {
      setLoadingMovements(true)
      setMovementsError('')
      try {
        // paged (a long period passes 1000 rows) and checked: a failed load must not print as zero movement (audit G3)
        const [lotsRes, issuesRes, adjRes, loanRes] = await Promise.all([
          fetchAll(() => supabase
            .from('stock_lots')
            .select('id, item_id, lot_type, qty_received, received_date')
            .gte('received_date', dateRange.start)
            .lte('received_date', dateRange.end)),
          fetchAll(() => supabase
            .from('stock_issues')
            .select('id, issue_date, approval_status, stock_issue_items(item_id, quantity)')
            .gte('issue_date', dateRange.start)
            .lte('issue_date', dateRange.end)),
          fetchAll(() => supabase
            .from('stock_adjustments')
            .select('id, item_id, qty_before, qty_after, created_at')
            .gte('created_at', dateRange.start)
            .lte('created_at', dateRange.end + 'T23:59:59')),
          fetchAll(() => supabase
            .from('stock_loan_lots')
            .select('item_id, qty, is_shortage')
            .gte('move_date', dateRange.start)
            .lte('move_date', dateRange.end)),
        ])
        const failed = loadErrorOf(lotsRes, issuesRes, adjRes, loanRes)
        if (failed) throw new Error(failed)
        if (isMounted) setMovements(stockMovementsOf({ lots: lotsRes.data, issues: issuesRes.data, adjustments: adjRes.data, loanMoves: loanRes.data }))
      } catch (err) {
        console.error('Error loading movements:', err)
        if (isMounted) {
          setMovements({})
          setMovementsError(err.message || 'โหลดความเคลื่อนไหวสต็อกไม่สำเร็จ')
        }
      } finally {
        if (isMounted) setLoadingMovements(false)
      }
    }

    fetchMovements()
    return () => { isMounted = false }
  }, [dateRange.start, dateRange.end])

  // กรองรายการสินค้าที่จะแสดงในตารางรายงาน
  const byItem = useMemo(() => balanceByItem(balanceReady ? balance.lots : []), [balanceReady, balance])
  const filteredItems = useMemo(() => {
    if (!rawItems || !balanceReady) return []
    const q = searchQuery.trim().toLowerCase()

    return itemsAtBalance(rawItems, byItem).filter((it) => {
      // กรองหมวดหมู่
      if (catFilter && it.category_id !== catFilter) return false

      const isLow = needsReorder(it)
      const isOut = Number(it.qty_on_hand) <= 0

      // กรองโหมด Reorder
      if (reportType === 'reorder' && (it.is_active === false || (!isLow && !isOut))) return false

      // กรองสถานะ
      if (statusFilter === 'in_stock' && Number(it.qty_on_hand) <= 0) return false
      if (statusFilter === 'low' && !isLow) return false
      if (statusFilter === 'out' && !isOut) return false

      // กรองคำค้นหา
      if (q) {
        const text = `${it.item_code} ${it.item_name} ${it.item_categories?.name || ''}`.toLowerCase()
        if (!text.includes(q)) return false
      }

      return true
    })
  }, [rawItems, balanceReady, byItem, catFilter, statusFilter, reportType, searchQuery])

  // คำนวณยอดรวมต่างๆ
  const totalValue = useMemo(() => {
    return filteredItems.reduce((s, i) => s + (byItem[i.id]?.value || 0), 0)
  }, [filteredItems, byItem])

  // the account holds the whole store, so a filtered total is never compared with it
  const isWholeStore = !catFilter && statusFilter === 'all' && !searchQuery.trim() && reportType !== 'reorder'
  const book = balanceReady && isWholeStore ? bookComparison(totalValue, balance.gl) : null

  const totalInPeriod = useMemo(() => {
    return filteredItems.reduce((s, i) => s + Number(movements[i.id]?.inQty || 0), 0)
  }, [filteredItems, movements])

  const totalOutPeriod = useMemo(() => {
    return filteredItems.reduce((s, i) => s + Number(movements[i.id]?.outQty || 0), 0)
  }, [filteredItems, movements])

  const lowCount = filteredItems.filter(needsReorder).length

  const outCount = filteredItems.filter((i) => Number(i.qty_on_hand) <= 0).length

  const handlePrint = () => {
    printElement('printable-report', 'รายงานสินค้าคงเหลือ', {
      orientation: paperOrientation,
    })
  }

  const handleReset = () => {
    setReportType('balance')
    setPaperOrientation('landscape')
    setPeriodType('current')
    setSelectedMonth(currentMonthIdx)
    setSelectedYear(currentCEYear)
    setCatFilter(initialCategory || '')
    setStatusFilter('all')
    setSearchQuery('')
    setShowImages(false)
    setShowValuation(true)
    setShowReorderPoint(true)
    setShowSignatures(true)
    setReportNotes(DEFAULT_NOTES)
  }

  const printDateStr = now.toLocaleDateString('th-TH', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

  const activeCategoryObj = categories.find((c) => c.id === catFilter)
  const categoryTitle = activeCategoryObj ? activeCategoryObj.name : initialCategoryName || 'ทุกหมวดหมู่วัสดุ'
  // แนวตั้งกว้างได้ ~733px: ตารางต้องบีบให้พอดี และซ่อนหมวดหมู่เมื่อกรองหมวดเดียว (ค่าซ้ำทุกแถว)
  const isPortrait = paperOrientation === 'portrait'
  const hideCategoryCol = isPortrait && !!catFilter

  return (
    <Modal onClose={onClose} size="xl" className="flex max-h-[96vh] flex-col overflow-hidden text-steel-800 dark:text-slate-100">
      {/* Stylesheet พิเศษสำหรับการพิมพ์ A4 เต็มหน้ากระดาษ ต่อเนื่อง และหัวตารางซ้ำทุกหน้า */}
      <style>{`
        @media print {
          @page {
            size: A4 ${paperOrientation};
            margin: ${paperOrientation === 'landscape' ? '8mm 6mm' : '10mm 8mm'};
          }
          html, body {
            background: white !important;
            color: black !important;
            height: auto !important;
            overflow: visible !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .no-print {
            display: none !important;
          }
          .fixed, .overflow-y-auto, .max-h-\\[96vh\\] {
            position: static !important;
            max-height: none !important;
            height: auto !important;
            overflow: visible !important;
            border: none !important;
            box-shadow: none !important;
            padding: 0 !important;
            margin: 0 !important;
            background: transparent !important;
          }
          #printable-report {
            box-shadow: none !important;
            border: none !important;
            padding: 0 !important;
            margin: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            min-height: auto !important;
          }
          thead {
            display: table-header-group !important;
          }
          tfoot {
            display: table-footer-group !important;
          }
          tr {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          table {
            width: 100% !important;
            border-collapse: collapse !important;
            table-layout: auto !important;
          }
          .break-inside-avoid {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
        }
      `}</style>

      {/* Modal Container */}

        <PrintModalHeader
          title="พิมพ์รายงานสต็อก"
          subtitle={`พบ ${filteredItems.length.toLocaleString('th-TH')} รายการตามตัวกรอง`}
          onPrint={handlePrint}
          printDisabled={!balanceReady || loadingMovements}
          onClose={onClose}
        />

        {/* ตัวเลือกก่อนพิมพ์ */}
        <div className={`${PRINT_OPTIONS_BAR} space-y-2`}>
          <PrintOptionRow label="แบบเอกสาร" aside={<PrintResetAction onClick={handleReset} />}>
            <PrintModeSwitch
              value={reportType}
              onChange={setReportType}
              options={[
                { value: 'balance', label: 'ยอดคงเหลือ', hint: 'ยอดคงเหลือและมูลค่าสต็อก' },
                { value: 'movement', label: 'ความเคลื่อนไหว', hint: 'สรุปรับ/จ่าย' },
                { value: 'reorder', label: 'ต้องสั่งซื้อ', hint: 'รายการใกล้หมด' },
              ]}
            />
            <span className="ml-3 text-xs font-bold text-slate-700">กระดาษ</span>
            <PrintModeSwitch value={paperOrientation} onChange={setPaperOrientation} options={[{ value: 'landscape', label: 'แนวนอน' }, { value: 'portrait', label: 'แนวตั้ง' }]} />
          </PrintOptionRow>
          <PrintOptionRow label="ช่วงเวลา">
            <PrintModeSwitch value={periodType} onChange={setPeriodType} options={[{ value: 'current', label: 'ณ วันนี้' }, { value: 'monthly', label: 'รายเดือน' }, { value: 'yearly', label: 'รายปี' }, { value: 'custom', label: 'กำหนดเอง' }]} />
            {periodType === 'monthly' && (
              <Select aria-label="เดือน" className={PRINT_FIELD} value={selectedMonth} onChange={(e) => setSelectedMonth(Number(e.target.value))}>
                {THAI_MONTHS.map((m, idx) => <option key={m} value={idx}>{m}</option>)}
              </Select>
            )}
            {(periodType === 'monthly' || periodType === 'yearly') && (
              <Select aria-label="ปี" className={PRINT_FIELD} value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))}>
                {[currentCEYear - 2, currentCEYear - 1, currentCEYear, currentCEYear + 1, currentCEYear + 2].map((y) => <option key={y} value={y}>พ.ศ. {y + 543}</option>)}
              </Select>
            )}
            {periodType === 'custom' && (
              <>
                <input type="date" aria-label="ตั้งแต่วันที่" className={PRINT_FIELD} value={customStart} onChange={(e) => setCustomStart(e.target.value)} />
                <span className="text-xs text-slate-500">ถึง</span>
                <input type="date" aria-label="ถึงวันที่" className={PRINT_FIELD} value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} />
              </>
            )}
          </PrintOptionRow>
          <PrintOptionRow label="ตัวกรอง">
            <Select aria-label="หมวดหมู่" className={PRINT_FIELD} value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
              <option value="">ทุกหมวดหมู่ ({rawItems?.length || 0})</option>
              {categories.map((c) => {
                const countInCat = (rawItems || []).filter((i) => i.category_id === c.id).length
                return <option key={c.id} value={c.id}>{c.name} {countInCat > 0 ? `(${countInCat})` : ''}</option>
              })}
            </Select>
            <Select aria-label="สถานะคงเหลือ" className={PRINT_FIELD} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">ทุกสถานะคงเหลือ</option>
              <option value="in_stock">มีของในสโตร์</option>
              <option value="low">ใกล้หมด ถึงจุดสั่งซื้อ</option>
              <option value="out">หมดสต็อก</option>
            </Select>
            <input type="search" aria-label="ค้นหาวัสดุ" placeholder="ค้นหารหัส หรือชื่อวัสดุ..." className={`${PRINT_FIELD} min-w-48 flex-1`} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
            {(catFilter || statusFilter !== 'all' || searchQuery) && (
              <PrintTextAction onClick={() => { setCatFilter(''); setStatusFilter('all'); setSearchQuery('') }}>ล้างตัวกรอง</PrintTextAction>
            )}
          </PrintOptionRow>
          <PrintOptionRow label="ส่วนที่แสดง">
            <PrintToggleChip checked={showImages} onChange={setShowImages}>รูปภาพ</PrintToggleChip>
            <PrintToggleChip checked={showValuation} onChange={setShowValuation}>ต้นทุนและมูลค่า</PrintToggleChip>
            <PrintToggleChip checked={showReorderPoint} onChange={setShowReorderPoint}>จุดสั่งซื้อ</PrintToggleChip>
            <PrintToggleChip checked={showSignatures} onChange={setShowSignatures}>ช่องลงนาม</PrintToggleChip>
            <input type="text" aria-label="หมายเหตุท้ายรายงาน" placeholder="หมายเหตุท้ายรายงาน..." className={`${PRINT_FIELD} min-w-48 flex-1`} value={reportNotes} onChange={(e) => setReportNotes(e.target.value)} />
          </PrintOptionRow>
        </div>

        {/* ส่วนเอกสารที่พิมพ์ (A4 Page View - ปรับให้เต็มหน้ากระดาษและต่อเนื่อง) */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-steel-100 flex justify-center">
          <div
            id="printable-report"
            className={`w-full ${paperOrientation === 'landscape' ? 'max-w-6xl' : 'max-w-[210mm]'
              } min-h-[297mm] bg-white p-6 sm:p-8 shadow-lg border border-steel-200 rounded text-black font-sans leading-relaxed text-xs`}
          >
            {/* 1. ส่วนหัวบริษัท */}
            <div className="border-b-2 border-black pb-4 text-center">
              <h1 className="text-base font-bold tracking-wide">{company.name}</h1>
              <p className="text-[11px] text-neutral-500">{companyAddressLine(company)}</p>

              <div className="mt-3 inline-block border-y border-black py-1 px-4">
                <h2 className="text-lg font-bold tracking-wider">
                  {reportType === 'movement'
                    ? 'รายงานสรุปความเคลื่อนไหวรับ-จ่ายสินค้าสโตร์ (Stock Movement Report)'
                    : reportType === 'reorder'
                      ? 'รายงานวัสดุใกล้หมดและจุดสั่งซื้อเร่งด่วน (Reorder Alert Report)'
                      : 'รายงานสินค้าคงเหลือและมูลค่าสต็อกสโตร์ (Inventory Stock & Valuation Report)'}
                </h2>
              </div>

              {/* ข้อมูลประจำงวด */}
              <div className="mt-2 text-xs font-semibold text-neutral-800">
                <span>{dateRange.label}</span>
                {dateRange.end && balanceReady && <span className="block font-normal">ยอดคงเหลือ ณ วันที่ {thaiDate(asOf)}{isFuture && ' (งวดนี้ยังไม่จบ แสดงยอด ณ วันนี้)'}</span>}
              </div>

              <div className="mt-2 flex flex-wrap justify-between text-[11px] text-neutral-600 border-t border-neutral-200 pt-1">
                <span>หมวดหมู่: <b>{categoryTitle}</b></span>
                <span>รายการที่แสดง: <b>{filteredItems.length} รายการ</b></span>
                <span>พิมพ์เมื่อ: <b>{printDateStr}</b></span>
                <span>ผู้จัดทำ: <b>{userProfile?.full_name || 'เจ้าหน้าที่สโตร์'}</b></span>
              </div>
            </div>

            {!balanceReady && (
              <div className="my-6 text-center text-sm">
                {balanceError ? (
                  <LoadError error={balanceError} onRetry={() => setBalanceTry((n) => n + 1)} />
                ) : beforeStart ? (
                  <p className="font-semibold text-amber-800">ระบบเริ่มเก็บต้นทุนตามล็อตวันที่ {thaiDate(balance.start_date)} จึงไม่มียอดก่อนหน้านั้น</p>
                ) : (
                  <p className="text-neutral-500">กำลังโหลดยอดคงเหลือ...</p>
                )}
              </div>
            )}

            {balanceReady && (<>
            {/* 2. การ์ดสรุปยอดสำคัญ (Summary KPI Boxes) */}
            <div className="my-4 grid grid-cols-4 gap-2 text-center text-xs">
              <div className="rounded border border-neutral-300 bg-neutral-50 p-2">
                <span className="text-neutral-500 text-[10px] block">รายการทั้งหมด</span>
                <span className="font-bold text-sm text-neutral-900">{filteredItems.length} รายการ</span>
              </div>

              {showValuation && (
                <div className="rounded border border-neutral-300 bg-neutral-50 p-2">
                  <span className="text-neutral-500 text-[10px] block">มูลค่าคงเหลือรวม</span>
                  <span className="font-bold text-sm text-neutral-900 font-mono">{baht(totalValue)} บ.</span>
                </div>
              )}

              {dateRange.start && dateRange.end ? (
                <>
                  <div className="rounded border border-neutral-300 bg-emerald-50/50 p-2">
                    <span className="text-emerald-700 text-[10px] block">ยอดรับเข้ารวมในงวด</span>
                    <span className="font-bold text-sm text-emerald-800 font-mono">{totalInPeriod}</span>
                  </div>
                  <div className="rounded border border-neutral-300 bg-rose-50/50 p-2">
                    <span className="text-rose-700 text-[10px] block">ยอดเบิกจ่ายในงวด</span>
                    <span className="font-bold text-sm text-rose-800 font-mono">{totalOutPeriod}</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="rounded border border-neutral-300 bg-neutral-50 p-2">
                    <span className="text-neutral-500 text-[10px] block">รายการใกล้หมด</span>
                    <span className={`font-bold text-sm font-mono ${lowCount > 0 ? 'text-amber-700' : 'text-neutral-800'}`}>{lowCount} รายการ</span>
                  </div>
                  <div className="rounded border border-neutral-300 bg-neutral-50 p-2">
                    <span className="text-neutral-500 text-[10px] block">รายการหมดสต็อก</span>
                    <span className={`font-bold text-sm font-mono ${outCount > 0 ? 'text-rose-700' : 'text-neutral-800'}`}>{outCount} รายการ</span>
                  </div>
                </>
              )}
            </div>

            {loadingMovements && (
              <div className="text-center py-2 text-xs text-neutral-500 no-print">
                กำลังคำนวณยอดรับเข้าและเบิกจ่ายประจำงวด...
              </div>
            )}
            {movementsError && (
              <div className="my-2 rounded border border-rose-300 bg-rose-50 p-2 text-center text-xs font-semibold text-rose-700">
                โหลดยอดรับเข้า/เบิกจ่ายไม่สำเร็จ ตัวเลขความเคลื่อนไหวด้านล่างไม่ครบ: {movementsError}
              </div>
            )}

            {/* 3. ตารางข้อมูลวัสดุ (จัดบรรทัดสวยงาม ไม่ตัดบรรทัดแคบ เต็มหน้ากระดาษ) */}
            <div className="overflow-x-auto">
              <table className={`w-full border-collapse ${isPortrait ? 'text-xs [&_th]:!px-1 [&_td]:!px-1' : 'text-xs min-w-[800px]'}`}>
                <thead>
                  <tr className="border-y-2 border-black bg-neutral-100 text-neutral-900 font-bold">
                    <th className="py-2.5 px-1.5 text-center w-8 whitespace-nowrap">ลำดับ</th>
                    <th className="py-2.5 px-2 text-left w-24 whitespace-nowrap">รหัสวัสดุ</th>
                    {showImages && <th className="py-2.5 px-1 text-center w-10 whitespace-nowrap">รูป</th>}
                    <th className={`py-2.5 px-3 text-left ${isPortrait ? 'min-w-[120px]' : 'min-w-[200px]'}`}>ชื่อรายการวัสดุ / อุปกรณ์</th>
                    {!hideCategoryCol && <th className="py-2.5 px-2 text-left whitespace-nowrap">หมวดหมู่</th>}

                    {/* ถ้าโหมด movement แสดงยอดรับ/จ่าย/ปรับ */}
                    {reportType === 'movement' && (
                      <>
                        <th className="py-2.5 px-2 text-right whitespace-nowrap text-emerald-800">รับเข้า</th>
                        <th className="py-2.5 px-2 text-right whitespace-nowrap text-rose-800">เบิกจ่าย</th>
                        <th className="py-2.5 px-2 text-right whitespace-nowrap text-purple-800">ปรับยอด</th>
                      </>
                    )}

                    <th className="py-2.5 px-2 text-right whitespace-nowrap">คงเหลือ</th>
                    <th className="py-2.5 px-1.5 text-center whitespace-nowrap">หน่วย</th>

                    {showValuation && (
                      <>
                        <th className="py-2.5 px-2 text-right whitespace-nowrap">ต้นทุน/หน่วย</th>
                        <th className="py-2.5 px-2.5 text-right whitespace-nowrap">มูลค่ารวม (บ.)</th>
                      </>
                    )}

                    {showReorderPoint && <th className="py-2.5 px-1.5 text-center whitespace-nowrap">จุดสั่งซื้อ</th>}
                    <th className="py-2.5 px-2 text-center whitespace-nowrap">สถานะ</th>
                  </tr>
                </thead>

                <tbody>
                  {filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="py-10 text-center text-neutral-400">
                        ไม่พบข้อมูลวัสดุตามเงื่อนไขที่เลือก
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((it, idx) => {
                      const isLow = needsReorder(it)
                      const isOut = Number(it.qty_on_hand) <= 0
                      const lots = byItem[it.id]?.lots ?? []
                      const itemMove = movements[it.id] || { inQty: 0, outQty: 0, adjQty: 0 }

                      return (
                        <Fragment key={it.id || idx}>
                        <tr className="border-b border-neutral-200 hover:bg-neutral-50/50">
                          <td className="py-2 px-1.5 text-center text-neutral-500 whitespace-nowrap">{idx + 1}</td>
                          <td className="py-2 px-2 font-mono font-bold text-neutral-900 whitespace-nowrap">{it.item_code}</td>

                          {showImages && (
                            <td className="py-2 px-1 text-center whitespace-nowrap">
                              {it.image_url ? (
                                <R2Image fileKey={it.image_url} alt="" className="mx-auto h-7 w-7 rounded object-cover border border-neutral-300" />
                              ) : (
                                <span className="text-neutral-300 text-[10px]">-</span>
                              )}
                            </td>
                          )}

                          <td className={`py-2 px-3 font-semibold text-neutral-900 leading-normal ${isPortrait ? 'min-w-[120px]' : 'min-w-[200px]'}`}>
                            {it.item_name}
                          </td>

                          {!hideCategoryCol && (
                            <td className="py-2 px-2 text-neutral-600 whitespace-nowrap">
                              {it.item_categories?.name || '-'}
                            </td>
                          )}

                          {/* คอลัมน์เฉพาะโหมด Movement */}
                          {reportType === 'movement' && (
                            <>
                              <td className="py-2 px-2 text-right font-mono text-emerald-700 whitespace-nowrap font-bold">
                                {itemMove.inQty > 0 ? itemMove.inQty : '-'}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-rose-700 whitespace-nowrap font-bold">
                                {itemMove.outQty > 0 ? itemMove.outQty : '-'}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-purple-700 whitespace-nowrap font-bold">
                                {itemMove.adjQty !== 0 ? `${itemMove.adjQty > 0 ? 'เพิ่ม' : 'ลด'} ${Math.abs(itemMove.adjQty)}` : '-'}
                              </td>
                            </>
                          )}

                          <td className="py-2 px-2 text-right font-mono font-bold text-neutral-900 whitespace-nowrap">
                            {it.qty_on_hand}
                          </td>

                          <td className="py-2 px-1.5 text-center text-neutral-600 whitespace-nowrap">{it.unit || '-'}</td>

                          {showValuation && (
                            <>
                              <td className="py-2 px-2 text-right font-mono text-neutral-700 whitespace-nowrap">
                                {lots.length === 1 ? baht(lots[0].unitCost) : lots.length === 0 ? '-' : ''}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono font-bold text-neutral-900 whitespace-nowrap">
                                {baht(byItem[it.id]?.value ?? 0)}
                              </td>
                            </>
                          )}

                          {showReorderPoint && (
                            <td className="py-2 px-1.5 text-center font-mono text-neutral-500 whitespace-nowrap">
                              {it.reorder_point || '-'}
                            </td>
                          )}

                          <td className="py-2 px-2 text-center whitespace-nowrap">
                            {isOut ? (
                              <span className="font-bold text-red-700 text-[10px]">
                                หมดสต็อก
                              </span>
                            ) : isLow ? (
                              <span className="font-bold text-amber-700 text-[10px]">
                                ใกล้หมด
                              </span>
                            ) : (
                              <span className="text-emerald-700 text-[10px] font-semibold">
                                ปกติ
                              </span>
                            )}
                          </td>
                        </tr>
                        {showValuation && lots.length > 1 && lots.map((l) => (
                          <tr key={l.lotId} className="border-b border-neutral-100 text-neutral-600">
                            <td colSpan={3 + (showImages ? 1 : 0) + (hideCategoryCol ? 0 : 1) + (reportType === 'movement' ? 3 : 0)} className="py-1 px-3 text-right whitespace-nowrap">รับ {thaiDate(l.receivedDate)}</td>
                            <td className="py-1 px-2 text-right font-mono whitespace-nowrap">{l.qty}</td>
                            <td className="py-1 px-1.5 text-center whitespace-nowrap">{it.unit || '-'}</td>
                            <td className="py-1 px-2 text-right font-mono whitespace-nowrap">{baht(l.unitCost)}</td>
                            <td className="py-1 px-2.5 text-right font-mono whitespace-nowrap">{baht(l.value)}</td>
                            <td colSpan={showReorderPoint ? 2 : 1}></td>
                          </tr>
                        ))}
                        </Fragment>
                      )
                    })
                  )}
                </tbody>

                <tfoot>
                  <tr className="border-t-2 border-black font-bold bg-neutral-50">
                    <td colSpan={showImages ? 4 : 3} className="py-2.5 px-3 text-right whitespace-nowrap">
                      รวมทั้งสิ้น ({filteredItems.length} รายการ):
                    </td>
                    {!hideCategoryCol && <td className="whitespace-nowrap"></td>}
                    {reportType === 'movement' && (
                      <>
                        <td className="py-2.5 px-2 text-right font-mono text-emerald-800 whitespace-nowrap">{totalInPeriod}</td>
                        <td className="py-2.5 px-2 text-right font-mono text-rose-800 whitespace-nowrap">{totalOutPeriod}</td>
                        <td className="whitespace-nowrap"></td>
                      </>
                    )}
                    {!showValuation && <td colSpan={2}></td>}
                    {showValuation && (
                      <>
                        <td colSpan={3} className="py-2.5 px-2 text-right text-xs text-neutral-700 whitespace-nowrap font-bold">มูลค่าสต็อกรวม (บาท):</td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-black text-sm text-neutral-900 whitespace-nowrap min-w-[120px]">{baht(totalValue)}</td>
                      </>
                    )}
                    {showReorderPoint && <td className="whitespace-nowrap"></td>}
                    <td className="whitespace-nowrap"></td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {showValuation && (
              <dl className="mt-3 ml-auto grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1 text-xs break-inside-avoid">
                <dt className="font-bold">มูลค่าสต็อกรวม ณ {thaiDate(asOf)}</dt>
                <dd className="text-right font-mono font-bold">{baht(totalValue)}</dd>
                {book && (
                  <>
                    <dt>ยอดบัญชี 1140-01 ณ วันเดียวกัน{book.pending !== 0 && ` (รวมรายการที่รออนุมัติ ${book.pending > 0 ? 'เพิ่ม' : 'ลด'} ${baht(Math.abs(book.pending))})`}</dt>
                    <dd className="text-right font-mono">{baht(book.book)}</dd>
                    <dt>ผลต่าง{book.difference !== 0 && (book.difference > 0 ? ' (สต็อกมากกว่าบัญชี)' : ' (สต็อกน้อยกว่าบัญชี)')}</dt>
                    <dd className="text-right font-mono">{baht(Math.abs(book.difference))}</dd>
                    {loanValue !== 0 && (
                      <>
                        <dt>ในผลต่างนี้ ผลจากของยืม-คืน (ไม่ลงบัญชี){loanValue > 0 ? ' เพิ่มสต็อก' : ' ลดสต็อก'}</dt>
                        <dd className="text-right font-mono">{baht(Math.abs(loanValue))}</dd>
                      </>
                    )}
                  </>
                )}
              </dl>
            )}
            </>)}

            {/* 4. หมายเหตุเพิ่มเติม */}
            {reportNotes && (
              <div className="mt-4 p-2.5 rounded bg-neutral-50 border border-neutral-200 text-[10px] text-neutral-600">
                <span className="font-bold text-neutral-800">หมายเหตุประกอบรายงาน: </span>
                <span>{reportNotes}</span>
              </div>
            )}

            {/* 5. ช่องลงนาม 3 ฝ่าย */}
            {showSignatures && (
              <div className="mt-10 grid grid-cols-3 gap-6 text-center text-xs break-inside-avoid">
                <div className="space-y-10">
                  <div className="border-b border-dotted border-black w-3/4 mx-auto" />
                  <div>
                    <p className="font-semibold text-neutral-900">({userProfile?.full_name || '...................................................'})</p>
                    <p className="text-[11px] text-neutral-600 font-medium">ผู้จัดทำรายงาน (สโตร์)</p>
                    <p className="text-[10px] text-neutral-400">วันที่: ..... / ..... / .........</p>
                  </div>
                </div>

                <div className="space-y-10">
                  <div className="border-b border-dotted border-black w-3/4 mx-auto" />
                  <div>
                    <p className="font-semibold text-neutral-900">(...................................................)</p>
                    <p className="text-[11px] text-neutral-600 font-medium">ผู้ตรวจสอบสต็อก (ฝ่ายบัญชี / การเงิน)</p>
                    <p className="text-[10px] text-neutral-400">วันที่: ..... / ..... / .........</p>
                  </div>
                </div>

                <div className="space-y-10">
                  <div className="border-b border-dotted border-black w-3/4 mx-auto" />
                  <div>
                    <p className="font-semibold text-neutral-900">(...................................................)</p>
                    <p className="text-[11px] text-neutral-600 font-medium">ผู้อนุมัติรับทราบ (ผู้จัดการ / ผู้บริหาร)</p>
                    <p className="text-[10px] text-neutral-400">วันที่: ..... / ..... / .........</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
    </Modal>
  )
}
