import { useCompanyProfile } from '../useCompanyProfile'
import { companyAddressLine } from '../../lib/companyProfile'
import { useState, useMemo } from 'react'
import { baht } from '../../lib/projects'
import { printElement } from '../../lib/printElement'
import SearchableSelect from '../SearchableSelect'
import Modal from '../common/Modal'
import PrintModalHeader, { PRINT_FIELD, PRINT_OPTIONS_BAR, PrintModeSwitch, PrintOptionRow, PrintResetAction, PrintTextAction, PrintToggleChip } from './PrintModalHeader'
import { localYmd } from '../../lib/dates'
import Select from '../common/Select'

const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
]

export default function GoodsReceiptReportModal({
  rows = [],
  projects = [],
  vendors = [],
  onClose,
  sourceModule = 'store', // 'store' | 'purchasing'
  userProfile,
}) {
  const company = useCompanyProfile()
  const now = new Date()
  const currentCEYear = now.getFullYear()
  const currentMonthIdx = now.getMonth()
  const todayStr = localYmd(now)

  // 1. ตัวเลือกช่วงเวลา (Period Type)
  // 'all' | 'daily' | 'monthly' | 'yearly' | 'custom'
  const [periodType, setPeriodType] = useState('monthly')
  const [selectedDate, setSelectedDate] = useState(todayStr)
  const [selectedMonth, setSelectedMonth] = useState(currentMonthIdx)
  const [selectedYear, setSelectedYear] = useState(currentCEYear)
  const [customStart, setCustomStart] = useState(
    localYmd(new Date(currentCEYear, currentMonthIdx, 1))
  )
  const [customEnd, setCustomEnd] = useState(todayStr)

  // 2. ตัวกรองอื่น ๆ (สามารถพิมพ์ค้นหาโครงการและผู้จำหน่ายได้)
  const [filterProject, setFilterProject] = useState('')
  const [filterVendor, setFilterVendor] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [reportNotes, setReportNotes] = useState(
    'รายงานสรุปประวัติการนำเข้าและตรวจรับพัสดุวิศวกรรม'
  )

  // 3. ฟีเจอร์ราคา: ราคาสด (ไม่รวมภาษี) vs ราคาที่ + ภาษี (รวม VAT 7%) vs แสดงทั้งสอง
  // 'net' (ราคาสด) | 'gross' (ราคาที่ + ภาษี) | 'both' (แสดงทั้งคู่)
  const [taxMode, setTaxMode] = useState('net')

  // 4. ตัวเลือกการพิมพ์ (Print Display Options)
  const [paperOrientation, setPaperOrientation] = useState('landscape') // 'landscape' | 'portrait'
  const [showValuation, setShowValuation] = useState(true)

  // แปลงและ normalize ข้อมูลแถวให้เป็น format เดียวกันทั้งจาก Store และ Purchasing
  const normalizedRows = useMemo(() => {
    return (rows || []).map((r, idx) => {
      // โครงสร้างจาก Store (stock_lots) หรือ Purchasing (receivedMaterialsList)
      const gri = Array.isArray(r.goods_receipt_items) ? r.goods_receipt_items[0] : r.goods_receipt_items
      const grnObj = gri?.goods_receipts
      const poObj = grnObj?.purchase_orders

      const dateRaw = r.received_date || r.created_at || (poObj ? poObj.order_date : '') || ''
      const dateStr = dateRaw ? String(dateRaw).slice(0, 10) : ''

      const itemCode = r.inventory_items?.item_code || r.item_code || '-'
      const itemName = r.inventory_items?.item_name || r.item_name || 'วัสดุ/อุปกรณ์'
      const unit = r.inventory_items?.unit || r.unit || 'หน่วย'

      // จำนวนสั่งซื้อ (Ordered) vs จำนวนรับเข้าจริง (Received)
      const qtyReceived = Number(r.quantity ?? r.qty_received ?? r.qty ?? 0)
      const qtyOrdered = Number(r.ordered_qty || gri?.purchase_order_items?.quantity || qtyReceived)
      const unitCost = Number(r.unit_cost ?? r.unit_price ?? 0)
      const totalCost = Number(r.total_value ?? r.total_price ?? (qtyReceived * unitCost))

      const prjCode = r.projects?.project_code || ''
      const prjName = r.projects?.project_name || r.project_name || (prjCode ? `${prjCode}` : 'สต็อกกลางบริษัท')
      const fullProject = prjCode && prjName && !prjName.includes(prjCode) ? `[${prjCode}] ${prjName}` : prjName

      const poNo = r.po_no || poObj?.po_no || ''
      const grnNo = r.grn_no || grnObj?.grn_no || (poNo ? `รับตาม ${poNo}` : 'รับเข้าสโตร์')

      const vendorName =
        r.vendor_name ||
        poObj?.custom_vendor_name ||
        poObj?.vendors?.vendor_name ||
        poObj?.vendor_name ||
        'ผู้จำหน่ายทั่วไป'

      const lotType = r.lot_type || (poNo ? 'po_receive' : 'direct_in')

      // ประวัติการรับของแต่ละรอบ (เช่น รับรอบ 1 วันที่ 11/11 จำนวน 2 และ รอบ 2 วันที่ 21/11 จำนวน 3)
      let receiptHistory = Array.isArray(r.receipt_history) ? [...r.receipt_history] : []
      let grnList = Array.isArray(r.grn_list)
        ? [...r.grn_list]
        : (receiptHistory.length > 0 ? receiptHistory.map((h) => h.grn_no).filter(Boolean) : [])

      // ถ้าไม่มี receiptHistory แต่ grnNo มีหลายเลขคั่นด้วยจุลภาค ให้แยกออกมา
      if (receiptHistory.length <= 1 && grnNo.includes(',')) {
        const parts = grnNo.split(',').map((s) => s.replace(/\s*\(\d+\s*รอบ\)/g, '').trim()).filter(Boolean)
        if (parts.length > 1) {
          grnList = parts
          if (receiptHistory.length === 0) {
            receiptHistory = parts.map((g) => ({
              grn_no: g,
              date: dateStr,
              quantity: qtyReceived / parts.length,
            }))
          }
        }
      }

      // ตรวจสอบให้แน่ใจว่าแต่ละรอบใน receiptHistory มีเลข grn_no กำกับ
      if (receiptHistory.length > 0) {
        receiptHistory = receiptHistory.map((h, hIdx) => ({
          ...h,
          grn_no: h.grn_no || grnList[hIdx] || grnNo,
        }))
      }

      return {
        id: r.id || `${idx}`,
        date: dateStr,
        itemCode,
        itemName,
        unit,
        qtyOrdered,
        qtyReceived,
        unitCost,
        totalCost,
        projectName: fullProject,
        poNo,
        grnNo,
        grnList,
        vendorName,
        lotType,
        receiptHistory,
      }
    })
  }, [rows])

  // คำนวณช่วงวันที่และข้อความกำกับ (Date Range Description)
  const dateRangeInfo = useMemo(() => {
    if (periodType === 'daily') {
      const d = new Date(selectedDate)
      const dText = isNaN(d)
        ? selectedDate
        : d.toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })
      return {
        start: selectedDate,
        end: selectedDate,
        label: `ประจำวันที่ ${dText}`,
      }
    }
    if (periodType === 'monthly') {
      const start = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-01`
      const lastDay = new Date(selectedYear, selectedMonth + 1, 0).getDate()
      const end = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
      return {
        start,
        end,
        label: `ประจำเดือน ${THAI_MONTHS[selectedMonth]} ${selectedYear + 543} (1 - ${lastDay} ${THAI_MONTHS[selectedMonth]} ${selectedYear + 543})`,
      }
    }
    if (periodType === 'yearly') {
      return {
        start: `${selectedYear}-01-01`,
        end: `${selectedYear}-12-31`,
        label: `ประจำปี ${selectedYear + 543} (1 มกราคม - 31 ธันวาคม ${selectedYear + 543})`,
      }
    }
    if (periodType === 'custom') {
      return {
        start: customStart,
        end: customEnd,
        label: `ช่วงวันที่ ${customStart} ถึง ${customEnd}`,
      }
    }
    return {
      start: null,
      end: null,
      label: 'ข้อมูลทั้งหมดทุกช่วงเวลา (All Time Inbound History)',
    }
  }, [periodType, selectedDate, selectedMonth, selectedYear, customStart, customEnd])

  // รายการโครงการและผู้จำหน่ายที่มีในข้อมูล (สำหรับ Datalist แนะนำการพิมพ์)
  const projectSuggestions = useMemo(() => {
    const set = new Set()
    normalizedRows.forEach((r) => {
      if (r.projectName && r.projectName !== '-') set.add(r.projectName)
    })
    return Array.from(set).sort()
  }, [normalizedRows])

  const vendorSuggestions = useMemo(() => {
    const set = new Set()
    normalizedRows.forEach((r) => {
      if (r.vendorName && r.vendorName !== '-') set.add(r.vendorName)
    })
    return Array.from(set).sort()
  }, [normalizedRows])

  // กรองรายการตามเงื่อนไขที่เลือกหรือพิมพ์
  const filteredRows = useMemo(() => {
    return normalizedRows.filter((r) => {
      // 1. กรองตามวันที่
      if (dateRangeInfo.start && dateRangeInfo.end) {
        if (!r.date) return false
        if (r.date < dateRangeInfo.start || r.date > dateRangeInfo.end) return false
      }

      // 2. กรองตามโครงการ (สามารถพิมพ์ค้นหาได้ทั้งแบบพิมพ์ตรงและบางส่วน)
      if (filterProject.trim() && filterProject.trim() !== 'all') {
        const pTerm = filterProject.trim().toLowerCase()
        if (!r.projectName.toLowerCase().includes(pTerm)) return false
      }

      // 3. กรองตามผู้จำหน่าย (สามารถพิมพ์ค้นหาได้ทั้งแบบพิมพ์ตรงและบางส่วน)
      if (filterVendor.trim() && filterVendor.trim() !== 'all') {
        const vTerm = filterVendor.trim().toLowerCase()
        if (!r.vendorName.toLowerCase().includes(vTerm)) return false
      }

      // 4. ค้นหาคำ
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim()
        const match =
          r.itemName.toLowerCase().includes(q) ||
          r.itemCode.toLowerCase().includes(q) ||
          r.poNo.toLowerCase().includes(q) ||
          r.grnNo.toLowerCase().includes(q) ||
          r.projectName.toLowerCase().includes(q) ||
          r.vendorName.toLowerCase().includes(q)
        if (!match) return false
      }

      return true
    })
  }, [normalizedRows, dateRangeInfo, filterProject, filterVendor, searchQuery])

  // คำนวณยอดสรุป (Totals)
  const totalQtyOrdered = useMemo(() => {
    return filteredRows.reduce((sum, r) => sum + r.qtyOrdered, 0)
  }, [filteredRows])

  const totalQtyReceived = useMemo(() => {
    return filteredRows.reduce((sum, r) => sum + r.qtyReceived, 0)
  }, [filteredRows])

  // ราคาสด (ไม่รวมภาษี)
  const totalNetCost = useMemo(() => {
    return filteredRows.reduce((sum, r) => sum + r.totalCost, 0)
  }, [filteredRows])

  // ภาษี VAT 7%
  const totalVat = useMemo(() => {
    return Math.round(totalNetCost * 0.07 * 100) / 100
  }, [totalNetCost])

  // ราคาที่ + ภาษี (รวม VAT 7%)
  const totalGrossCost = useMemo(() => {
    return Math.round((totalNetCost + totalVat) * 100) / 100
  }, [totalNetCost, totalVat])

  // ฟังก์ชันสั่งพิมพ์ผ่าน Isolated iframe ไม่เกิดหน้ากระดาษเปล่า 100%
  const handlePrint = () => {
    printElement('printable-receipts-report', 'รายงานประวัติการนำเข้าและตรวจรับพัสดุ', {
      orientation: paperOrientation,
    })
  }

  const handleReset = () => {
    setTaxMode('net')
    setPaperOrientation('landscape')
    setPeriodType('monthly')
    setSelectedDate(todayStr)
    setSelectedMonth(currentMonthIdx)
    setSelectedYear(currentCEYear)
    setFilterProject('')
    setFilterVendor('')
    setSearchQuery('')
    setShowValuation(true)
  }

  const printDateStr = now.toLocaleDateString('th-TH', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

  return (
    <Modal onClose={onClose} size="xl" className="modal-container relative flex max-h-[96vh] flex-col overflow-hidden">
        <PrintModalHeader
          title="พิมพ์รายงานนำเข้าและตรวจรับพัสดุ"
          subtitle={`พบ ${filteredRows.length.toLocaleString('th-TH')} รายการตามตัวกรอง`}
          onPrint={handlePrint}
          onClose={onClose}
        />

        {/* ตัวเลือกก่อนพิมพ์ */}
        <div className={`${PRINT_OPTIONS_BAR} space-y-2`}>
          <PrintOptionRow label="แบบเอกสาร" aside={<PrintResetAction onClick={handleReset} />}>
            <PrintModeSwitch
              value={taxMode}
              onChange={setTaxMode}
              options={[{ value: 'net', label: 'ราคาสด', hint: 'ไม่รวมภาษี' }, { value: 'gross', label: 'รวม VAT 7%' }, { value: 'both', label: 'แสดงทั้งสองราคา' }]}
            />
            <span className="ml-3 text-xs font-bold text-slate-700">กระดาษ</span>
            <PrintModeSwitch value={paperOrientation} onChange={setPaperOrientation} options={[{ value: 'landscape', label: 'แนวนอน' }, { value: 'portrait', label: 'แนวตั้ง' }]} />
          </PrintOptionRow>
          <PrintOptionRow label="ช่วงเวลา">
            <PrintModeSwitch value={periodType} onChange={setPeriodType} options={[{ value: 'daily', label: 'รายวัน' }, { value: 'monthly', label: 'รายเดือน' }, { value: 'yearly', label: 'รายปี' }, { value: 'custom', label: 'กำหนดเอง' }, { value: 'all', label: 'ทั้งหมด' }]} />
            {periodType === 'daily' && (
              <>
                <input type="date" aria-label="วันที่" className={PRINT_FIELD} value={selectedDate} onChange={(e) => setSelectedDate(e.target.value)} />
                <PrintTextAction onClick={() => setSelectedDate(todayStr)}>วันนี้</PrintTextAction>
              </>
            )}
            {periodType === 'monthly' && (
              <Select aria-label="เดือน" className={PRINT_FIELD} value={selectedMonth} onChange={(e) => setSelectedMonth(Number(e.target.value))}>
                {THAI_MONTHS.map((m, idx) => <option key={m} value={idx}>{m}</option>)}
              </Select>
            )}
            {(periodType === 'monthly' || periodType === 'yearly') && (
              <Select aria-label="ปี" className={PRINT_FIELD} value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))}>
                {[currentCEYear - 3, currentCEYear - 2, currentCEYear - 1, currentCEYear, currentCEYear + 1].map((y) => <option key={y} value={y}>พ.ศ. {y + 543}</option>)}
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
            <div className="w-full sm:w-56">
              <SearchableSelect
                size="sm"
                allowCustom
                placeholder="ทุกโครงการ"
                value={filterProject}
                onChange={setFilterProject}
                onCustomChange={setFilterProject}
                options={projectSuggestions}
              />
            </div>
            <div className="w-full sm:w-56">
              <SearchableSelect
                size="sm"
                allowCustom
                placeholder="ทุกผู้จำหน่าย"
                value={filterVendor}
                onChange={setFilterVendor}
                onCustomChange={setFilterVendor}
                options={vendorSuggestions}
              />
            </div>
            <input type="search" aria-label="ค้นหาในรายงาน" placeholder="ค้นหาชื่อวัสดุ, เลข PO, GRN..." className={`${PRINT_FIELD} min-w-48 flex-1 py-2`} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
            {(filterProject || filterVendor || searchQuery) && (
              <PrintTextAction onClick={() => { setFilterProject(''); setFilterVendor(''); setSearchQuery('') }}>ล้างตัวกรอง</PrintTextAction>
            )}
          </PrintOptionRow>
          <PrintOptionRow label="ส่วนที่แสดง">
            <PrintToggleChip checked={showValuation} onChange={setShowValuation}>ราคาและมูลค่า</PrintToggleChip>
          </PrintOptionRow>
        </div>

        {/* ตัวกระดาษรายงานตัวอย่าง (Printable Document Body - กระดาษขาว กระชับ พอดีข้อความ) */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-200/60 dark:bg-slate-900/50">
          <div
            id="printable-receipts-report"
            className="mx-auto bg-white text-black p-6 sm:p-8 rounded-none shadow-sm border border-slate-300"
            style={{ width: '100%', maxWidth: '1080px', backgroundColor: '#ffffff' }}
          >
            {/* 1. ส่วนหัวเอกสาร (Header ขาวสะอาด กึ่งกลางสมดุล) */}
            <div className="border-b-2 border-black pb-3 mb-3 text-center">
              <div className="flex justify-between items-start gap-4">
                <div className="text-left">
                  <div className="flex items-center gap-2">
                    <h1 className="text-lg font-black text-black">
                      {company.name}
                    </h1>
                  </div>
                  <p className="text-[11px] text-neutral-600 mt-0.5">
                    {companyAddressLine(company)}
                  </p>
                </div>

                <div className="text-right text-xs space-y-1 shrink-0">
                  <div className="inline-block px-2 py-0.5 font-mono text-[11px] font-bold text-black border border-black">
                    Doc Ref: ANVA-REP-GR-{now.getFullYear()}{String(now.getMonth() + 1).padStart(2, '0')}
                  </div>
                  <div className="text-[11px] text-neutral-600">
                    พิมพ์เมื่อ: <span className="font-mono text-black">{printDateStr}</span>
                  </div>
                  <div className="text-[11px] text-neutral-600">
                    ผู้จัดทำ: <span className="font-semibold text-black">{userProfile?.full_name || 'เจ้าหน้าที่คลังพัสดุ'}</span>
                  </div>
                </div>
              </div>

              <div className="mt-2 text-center border-t border-b border-black py-1.5">
                <h2 className="text-base font-black text-black tracking-wide">
                  รายงานประวัติการนำเข้าและตรวจรับพัสดุ (Goods Receipts & Inbound History Report)
                </h2>
                <div className="text-xs text-neutral-800 mt-0.5 flex items-center justify-center gap-4 flex-wrap">
                  <span>ช่วงเวลา: <b>{dateRangeInfo.label}</b></span>
                  <span>โครงการ: <b>{filterProject.trim() ? filterProject : 'ทุกโครงการ'}</b></span>
                  <span>ผู้จำหน่าย: <b>{filterVendor.trim() ? filterVendor : 'ทุกราย'}</b></span>
                  <span>
                    การคิดราคา:{' '}
                    <b>
                      {taxMode === 'net'
                        ? 'ราคาสด (ไม่รวมภาษี)'
                        : taxMode === 'gross'
                        ? 'ราคาที่ + ภาษี (รวม VAT 7%)'
                        : 'แสดงทั้งราคาสด และ + ภาษี 7%'}
                    </b>
                  </span>
                </div>
              </div>
            </div>

            {/* 2. ตารางรายการรับเข้าพัสดุ (ช่องกระชับ พอดีชื่อข้อความ ข้อความต่อเนื่อง ไม่เว้นกว้างเกินไป) */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse text-center" style={{ tableLayout: 'auto' }}>
                <thead>
                  <tr className="border-t-2 border-b-2 border-black bg-white text-black font-bold">
                    <th className="py-2 px-1 text-center align-middle w-7 border border-black">#</th>
                    <th className="py-2 px-2 text-center align-middle w-44 border border-black">วันที่ตรวจรับ & รอบรับ</th>
                    <th className="py-2 px-2 text-center align-middle w-32 border border-black">เลขที่ PO / รับ</th>
                    <th className="py-2 px-2 text-center align-middle w-28 border border-black">โครงการ</th>
                    <th className="py-2 px-2 text-center align-middle w-28 border border-black">ผู้จำหน่าย</th>
                    <th className="py-2 px-2 text-center align-middle max-w-[200px] border border-black">รายการวัสดุ / อุปกรณ์</th>
                    <th className="py-2 px-1 text-center align-middle w-14 whitespace-nowrap border border-black">สั่งซื้อ</th>
                    <th className="py-2 px-1 text-center align-middle w-18 whitespace-nowrap border border-black">รับแล้ว</th>
                    <th className="py-2 px-1 text-center align-middle w-12 whitespace-nowrap border border-black">หน่วย</th>
                    {showValuation && (
                      <>
                        {taxMode === 'net' && (
                          <>
                            <th className="py-2 px-2 text-center align-middle w-20 whitespace-nowrap border border-black">ราคา/หน่วย (สด)</th>
                            <th className="py-2 px-2 text-center align-middle w-24 whitespace-nowrap border border-black">รวมเงินสด (บาท)</th>
                          </>
                        )}
                        {taxMode === 'gross' && (
                          <>
                            <th className="py-2 px-2 text-center align-middle w-20 whitespace-nowrap border border-black">ราคา/หน่วย (+ภาษี)</th>
                            <th className="py-2 px-2 text-center align-middle w-24 whitespace-nowrap border border-black">รวมเงิน (+ภาษี 7%)</th>
                          </>
                        )}
                        {taxMode === 'both' && (
                          <>
                            <th className="py-2 px-1.5 text-center align-middle w-18 whitespace-nowrap border border-black">ราคาสด/หน่วย</th>
                            <th className="py-2 px-1.5 text-center align-middle w-20 whitespace-nowrap border border-black">รวมราคาสด</th>
                            <th className="py-2 px-1.5 text-center align-middle w-16 whitespace-nowrap border border-black">VAT 7%</th>
                            <th className="py-2 px-2 text-center align-middle w-22 whitespace-nowrap border border-black">รวมสุทธิ (+ภาษี)</th>
                          </>
                        )}
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-300">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={showValuation ? (taxMode === 'both' ? 13 : 11) : 9}
                        className="py-10 text-center align-middle text-neutral-500 italic text-xs border border-black"
                      >
                        ไม่พบข้อมูลประวัตินำเข้าพัสดุตามเงื่อนไขที่เลือก
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row, idx) => {
                      const hasMultiRounds = row.receiptHistory && row.receiptHistory.length > 1
                      const isComplete = row.qtyReceived >= row.qtyOrdered && row.qtyOrdered > 0

                      // การคิดคำนวณราคาสด และราคาที่ + ภาษี
                      const netUnitPrice = row.unitCost
                      const netTotal = row.totalCost
                      const vatItemTotal = Math.round(netTotal * 0.07 * 100) / 100
                      const grossItemTotal = Math.round((netTotal + vatItemTotal) * 100) / 100
                      const grossUnitPrice = row.qtyReceived > 0 ? Math.round((grossItemTotal / row.qtyReceived) * 100) / 100 : Math.round(netUnitPrice * 1.07 * 100) / 100

                      return (
                        <tr key={row.id || idx} className="text-[11px] bg-white hover:bg-slate-50">
                          {/* ลำดับ */}
                          <td className="py-1.5 px-1 text-center align-middle font-mono text-neutral-600 border border-black">
                            {idx + 1}
                          </td>

                          {/* วันที่ตรวจรับ & ประวัติรอบรับ (รับกี่รอบขึ้นบรรทัดใหม่ตามด้วยวันที่ล่าสุด) */}
                          <td className="py-2 px-2 text-center align-middle font-mono text-black border border-black leading-tight">
                            {!hasMultiRounds ? (
                              <div className="font-semibold text-xs">
                                {row.date ? new Date(row.date).toLocaleDateString('th-TH', { year: '2-digit', month: 'short', day: 'numeric' }) : '-'}
                              </div>
                            ) : (
                              <div>
                                <div className="inline-block border border-neutral-300 bg-neutral-100 rounded px-2 py-0.5 text-center leading-tight">
                                  <div className="font-bold text-black text-[10px]">
                                    รับ {row.receiptHistory.length} รอบ
                                  </div>
                                  <div className="text-[9px] text-neutral-600 font-sans font-normal">
                                    (ล่าสุด: {row.date ? new Date(row.date).toLocaleDateString('th-TH', { year: '2-digit', month: 'short', day: 'numeric' }) : '-'})
                                  </div>
                                </div>
                                <div className="text-[10px] text-neutral-800 font-mono space-y-1 mt-1">
                                  {row.receiptHistory.map((h, hIdx) => {
                                    const hDateStr = h.date ? new Date(h.date).toLocaleDateString('th-TH', { year: '2-digit', month: 'short', day: 'numeric' }) : '-'
                                    return (
                                      <div key={hIdx} className="whitespace-nowrap h-5 flex items-center justify-center text-neutral-700">
                                        ครั้งที่ {hIdx + 1} ({hDateStr}): <span className="font-bold text-black ml-1">{Number(h.quantity || 0).toLocaleString()}</span>&nbsp;{row.unit}
                                      </div>
                                    )
                                  })}
                                </div>
                              </div>
                            )}
                          </td>

                          {/* เลขที่ PO / รับ (PO ให้ตัวหนาชัดเจน ส่วน RI ให้เป็นตัวปกติ) */}
                          <td className="py-2 px-2 text-center align-middle font-mono border border-black leading-tight">
                            {!hasMultiRounds ? (
                              <div className="space-y-0.5">
                                {row.poNo && (
                                  <div className="font-black text-black text-xs">
                                    {row.poNo}
                                  </div>
                                )}
                                {row.grnNo && row.grnNo !== row.poNo && (
                                  <div className={`text-[10px] ${/^po/i.test(row.grnNo) ? 'font-black text-black text-xs' : 'font-normal text-neutral-700'}`}>
                                    {row.grnNo}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div>
                                <div className="min-h-[30px] flex items-center justify-center">
                                  {row.poNo ? (
                                    <div className="font-black text-black text-xs tracking-tight">
                                      {row.poNo}
                                    </div>
                                  ) : (
                                    <div className="text-neutral-400 text-xs">-</div>
                                  )}
                                </div>
                                <div className="text-[10px] font-mono space-y-1 mt-1">
                                  {row.receiptHistory.map((h, hIdx) => {
                                    const grnText = h.grn_no || (row.grnList && row.grnList[hIdx]) || `รอบที่ ${hIdx + 1}`
                                    const isPO = /^po/i.test(grnText)
                                    return (
                                      <div
                                        key={hIdx}
                                        className={`whitespace-nowrap h-5 flex items-center justify-center ${
                                          isPO ? 'font-black text-black' : 'font-normal text-neutral-700'
                                        }`}
                                      >
                                        {grnText}
                                      </div>
                                    )
                                  })}
                                </div>
                              </div>
                            )}
                          </td>

                          {/* โครงการ (กว้างพอดีข้อความ) */}
                          <td className="py-1.5 px-2 text-center align-middle text-black border border-black leading-tight">
                            {row.projectName}
                          </td>

                          {/* ผู้จำหน่าย (กว้างพอดีข้อความ) */}
                          <td className="py-1.5 px-2 text-center align-middle text-black border border-black leading-tight">
                            {row.vendorName}
                          </td>

                          {/* รายการพัสดุ / อุปกรณ์ (กว้างพอดีชื่อข้อความ) */}
                          <td className="py-1.5 px-2.5 text-center align-middle border border-black leading-tight">
                            <div className="font-bold text-black">{row.itemName}</div>
                            {row.itemCode && row.itemCode !== '-' && (
                              <div className="text-[10px] font-mono text-neutral-500">{row.itemCode}</div>
                            )}
                          </td>

                          {/* สั่งซื้อ */}
                          <td className="py-1.5 px-1 text-center align-middle font-mono font-bold text-neutral-800 border border-black">
                            {Number(row.qtyOrdered).toLocaleString()}
                          </td>

                          {/* รับแล้วจริง */}
                          <td className="py-1.5 px-1 text-center align-middle font-mono font-bold text-black border border-black leading-tight">
                            <div>{Number(row.qtyReceived).toLocaleString()}</div>
                            <div className="text-[9px] font-sans font-normal">
                              {isComplete ? (
                                <span className="text-black">(ครบ)</span>
                              ) : (
                                <span className="text-neutral-700">(ค้าง {Math.max(0, row.qtyOrdered - row.qtyReceived)})</span>
                              )}
                            </div>
                          </td>

                          {/* หน่วย */}
                          <td className="py-1.5 px-1 text-center align-middle text-black border border-black">
                            {row.unit}
                          </td>

                          {/* ราคาและมูลค่าเงิน (ราคาสด vs + ภาษี 7%) */}
                          {showValuation && (
                            <>
                              {taxMode === 'net' && (
                                <>
                                  <td className="py-1.5 px-2 text-center align-middle font-mono text-black border border-black">
                                    {baht(netUnitPrice)}
                                  </td>
                                  <td className="py-1.5 px-2 text-center align-middle font-mono font-bold text-black border border-black">
                                    {baht(netTotal)}
                                  </td>
                                </>
                              )}
                              {taxMode === 'gross' && (
                                <>
                                  <td className="py-1.5 px-2 text-center align-middle font-mono text-black border border-black">
                                    {baht(grossUnitPrice)}
                                  </td>
                                  <td className="py-1.5 px-2 text-center align-middle font-mono font-bold text-black border border-black">
                                    {baht(grossItemTotal)}
                                  </td>
                                </>
                              )}
                              {taxMode === 'both' && (
                                <>
                                  <td className="py-1.5 px-1.5 text-center align-middle font-mono text-black border border-black">
                                    {baht(netUnitPrice)}
                                  </td>
                                  <td className="py-1.5 px-1.5 text-center align-middle font-mono font-semibold text-black border border-black">
                                    {baht(netTotal)}
                                  </td>
                                  <td className="py-1.5 px-1.5 text-center align-middle font-mono text-neutral-600 border border-black">
                                    {baht(vatItemTotal)}
                                  </td>
                                  <td className="py-1.5 px-2 text-center align-middle font-mono font-bold text-black border border-black">
                                    {baht(grossItemTotal)}
                                  </td>
                                </>
                              )}
                            </>
                          )}
                        </tr>
                      )
                    })
                  )}
                </tbody>

                {/* แถวสรุปผลรวมท้ายตาราง (Summary Row) */}
                {filteredRows.length > 0 && (
                  <tfoot>
                    <tr className="border-t-2 border-b-2 border-black bg-white font-bold text-xs text-black">
                      <td colSpan={6} className="py-2 px-2 text-center align-middle border border-black">
                        รวมทั้งสิ้น ({filteredRows.length} รายการ):
                      </td>
                      <td className="py-2 px-1 text-center align-middle font-mono font-black text-black border border-black">
                        {totalQtyOrdered.toLocaleString()}
                      </td>
                      <td className="py-2 px-1 text-center align-middle font-mono font-black text-black border border-black">
                        {totalQtyReceived.toLocaleString()}
                      </td>
                      <td className="py-2 px-1 text-center align-middle text-black border border-black">ชิ้น/ชุด</td>
                      {showValuation && (
                        <>
                          {taxMode === 'net' && (
                            <>
                              <td className="py-2 px-2 text-center align-middle text-neutral-500 font-normal text-[11px] border border-black">-</td>
                              <td className="py-2 px-2 text-center align-middle font-mono font-black text-black text-sm border border-black">
                                {baht(totalNetCost)}
                              </td>
                            </>
                          )}
                          {taxMode === 'gross' && (
                            <>
                              <td className="py-2 px-2 text-center align-middle text-neutral-500 font-normal text-[11px] border border-black">-</td>
                              <td className="py-2 px-2 text-center align-middle font-mono font-black text-black text-sm border border-black">
                                {baht(totalGrossCost)}
                              </td>
                            </>
                          )}
                          {taxMode === 'both' && (
                            <>
                              <td className="py-2 px-1.5 text-center align-middle text-neutral-500 font-normal text-[11px] border border-black">-</td>
                              <td className="py-2 px-1.5 text-center align-middle font-mono font-black text-black border border-black">
                                {baht(totalNetCost)}
                              </td>
                              <td className="py-2 px-1.5 text-center align-middle font-mono font-black text-neutral-700 border border-black">
                                {baht(totalVat)}
                              </td>
                              <td className="py-2 px-2 text-center align-middle font-mono font-black text-black text-sm border border-black">
                                {baht(totalGrossCost)}
                              </td>
                            </>
                          )}
                        </>
                      )}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            {/* แถบสรุปมูลค่าชัดเจน (ราคาสด, VAT 7%, ราคารวมภาษี) */}
            {showValuation && filteredRows.length > 0 && (
              <div className="mt-3 p-2.5 border border-black bg-white flex flex-wrap items-center justify-between text-xs">
                <div className="flex items-center gap-4 flex-wrap">
                  <span>
                    ยอดรวมราคาสด (ไม่รวมภาษี): <b className="font-mono text-black text-sm">{baht(totalNetCost)}</b> บาท
                  </span>
                  <span>
                    ภาษีมูลค่าเพิ่ม (VAT 7%): <b className="font-mono text-neutral-700 text-sm">{baht(totalVat)}</b> บาท
                  </span>
                  <span>
                    รวมมูลค่าสุทธิ (+ ภาษี): <b className="font-mono text-black text-base font-black">{baht(totalGrossCost)}</b> บาท
                  </span>
                </div>
                <div className="text-[11px] text-neutral-600">
                  คำนวณตามอัตราภาษีมูลค่าเพิ่ม 7%
                </div>
              </div>
            )}

            {/* 3. หมายเหตุท้ายรายงาน */}
            <div className="mt-3 pt-2 border-t border-black flex justify-between items-start text-[11px] text-neutral-600">
              <div className="max-w-xl text-left">
                <span className="font-bold text-black">หมายเหตุ: </span>
                <span>{reportNotes}</span>
              </div>
              <div className="text-right text-[10px] text-neutral-500">
                ระบบบริหารคลังพัสดุและจัดซื้อ ANVA & CO. ERP v2.0
              </div>
            </div>
          </div>
        </div>

        {/* แถบล่าง Modal (ซ่อนเวลาพิมพ์) */}
        <div className="no-print flex items-center justify-between border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-5 py-3 rounded-b-2xl text-xs">
          <div className="text-slate-600 dark:text-slate-400">
            แสดงข้อมูล <b>{filteredRows.length}</b> รายการ · ราคาสด <b>{baht(totalNetCost)}</b> บ. · รวม + ภาษี (VAT 7%){' '}
            <b className="text-black dark:text-white font-mono font-bold">{baht(totalGrossCost)}</b> บาท
          </div>
        </div>
    </Modal>
  )
}
