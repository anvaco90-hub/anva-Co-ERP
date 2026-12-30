import { useMemo, useRef, useState } from 'react'
import { formatThaiDate } from '../../lib/accounting'
import { createDefaultAccountingDateFilter, formatAccountingDateFilterLabel } from '../../lib/accountingDateFilter'
import { printElement } from '../../lib/printElement'
import { baht } from '../../lib/projects'
import { formatIntQty } from '../../lib/store'
import { HISTORY_PLACES, filterHistory, historyLabel, historyPlace, historyPlaceKind, historyStatus, historyStatusText, historyTotals } from '../../lib/storeHistory'
import Modal from '../common/Modal'
import Select from '../common/Select'
import PrintModalHeader, { PRINT_FIELD, PRINT_OPTIONS_BAR, PrintModeSwitch, PrintOptionRow, PrintResetAction, PrintTextAction, PrintToggleChip } from './PrintModalHeader'
import PrintPeriodPicker from './PrintPeriodPicker'
import { REPORT_HEAD_ROW, ReportBoxes, ReportHead, ReportSigners, reportPaper } from './StoreReportPaper'

const KINDS = [['issue', 'เบิกของ'], ['return', 'คืนของ'], ['loan', 'ยืม-คืน'], ['adjust', 'ตัดชำรุด / ปรับยอด']]
const STATUSES = [['waiting_approval', 'รออนุมัติ'], ['approved', 'อนุมัติแล้ว'], ['rejected', 'ไม่อนุมัติ'], ['cancelled', 'ยกเลิก']]
const TH = 'px-2 py-2.5 text-left whitespace-nowrap'
const TD = 'px-2 py-2 align-top'

/**
 * รายงานประวัติสโตร์ หน้าต่างเดียวกับรายงานสต็อก (InventoryReportModal)
 * records = ทุกรายการของหน้านั้น (เลือกช่วงเวลา/ประเภทในหน้าต่างนี้) · kinds = ประเภทที่หน้านั้นมี · initial = ตัวกรองที่เลือกไว้บนหน้าจอ
 */
export default function StoreHistoryPrintModal({ records, kinds = KINDS.map(([k]) => k), initial = {}, onClose }) {
  const paper = useRef(null)
  const [picked, setPicked] = useState(() => (initial.kind === 'pending' ? ['issue'] : initial.kind === 'back' ? ['return', 'adjust'] : kinds.includes(initial.kind) ? [initial.kind] : kinds))
  const [status, setStatus] = useState(initial.kind === 'pending' ? 'waiting_approval' : '')
  const [place, setPlace] = useState('')
  const [date, setDate] = useState(() => initial.date || createDefaultAccountingDateFilter())
  const [projectId, setProjectId] = useState(initial.projectId || '')
  const [search, setSearch] = useState(initial.search || '')
  const [orientation, setOrientation] = useState('landscape')
  const [showValue, setShowValue] = useState(true)
  const [signatures, setSignatures] = useState(true)

  const projects = useMemo(() => {
    const map = new Map(records.filter((r) => r.projectId).map((r) => [r.projectId, `${r.projectCode} ${r.projectName}`.trim()]))
    return [...map].sort((a, b) => a[1].localeCompare(b[1], 'th'))
  }, [records])
  const shown = useMemo(
    () => filterHistory(records.filter((r) => picked.includes(r.kind) && (!status || historyStatus(r) === status) && (!place || historyPlaceKind(r) === place)), { projectId, date, search, sort: initial.sort }),
    [records, picked, status, place, projectId, date, search, initial.sort]
  )
  const totals = historyTotals(shown)
  const available = KINDS.filter(([k]) => kinds.includes(k))
  const chosen = available.filter(([k]) => picked.includes(k))
  const kindText = chosen.map(([, label]) => label).join(', ') || '-'
  const title = chosen.length === 1 ? `รายงานประวัติ${chosen[0][1]}` : 'รายงานประวัติเบิก คืน และยืมวัสดุ'
  const hasFilters = Boolean(projectId || status || place || search)
  const clearFilters = () => { setProjectId(''); setStatus(''); setPlace(''); setSearch('') }
  const reset = () => {
    setPicked(kinds)
    clearFilters()
    setDate(createDefaultAccountingDateFilter())
    setOrientation('landscape')
    setShowValue(true)
    setSignatures(true)
  }
  const columns = 8 + (showValue ? 1 : 0)

  return (
    <Modal onClose={onClose} size="xl" label="พิมพ์ประวัติสโตร์" className="flex max-h-[96vh] flex-col overflow-hidden">
      <PrintModalHeader title="พิมพ์ประวัติสโตร์" subtitle={`พบ ${shown.length.toLocaleString('th-TH')} รายการตามตัวกรอง`}
        onPrint={() => printElement(paper.current, title, { orientation })} printDisabled={shown.length === 0} onClose={onClose} />

      <div className={`${PRINT_OPTIONS_BAR} space-y-2`}>
        <PrintOptionRow label="รายการ" aside={<PrintResetAction onClick={reset} />}>
          {available.length > 1 && available.map(([key, label]) => (
            <PrintToggleChip key={key} checked={picked.includes(key)} onChange={(on) => setPicked(on ? [...picked, key] : picked.filter((k) => k !== key))}>{label}</PrintToggleChip>
          ))}
          {available.length === 1 && <span className="text-xs text-slate-700">{available[0][1]}</span>}
          <span className="ml-3 text-xs font-bold text-slate-700">กระดาษ</span>
          <PrintModeSwitch value={orientation} onChange={setOrientation} options={[{ value: 'landscape', label: 'แนวนอน' }, { value: 'portrait', label: 'แนวตั้ง' }]} />
        </PrintOptionRow>
        <PrintOptionRow label="ช่วงเวลา"><PrintPeriodPicker value={date} onChange={setDate} /></PrintOptionRow>
        <PrintOptionRow label="ตัวกรอง">
          {kinds.some((k) => k !== 'loan') && (
            <Select aria-label="ประเภท" className={PRINT_FIELD} value={place} onChange={(e) => setPlace(e.target.value)}>
              <option value="">{kinds.includes('issue') ? 'ทุกประเภทการใช้' : 'ทุกแหล่งที่มา'}</option>
              {HISTORY_PLACES.filter(([key]) => key !== 'customer' || kinds.includes('issue')).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select>
          )}
          <Select aria-label="โครงการ" className={`${PRINT_FIELD} max-w-64`} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">ทุกโครงการ</option>
            {projectId && !projects.some(([id]) => id === projectId) && <option value={projectId}>โครงการที่เลือก (ไม่มีรายการ)</option>}
            {projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
          {(kinds.includes('issue') || kinds.includes('loan')) && (
            <Select aria-label="สถานะ" className={PRINT_FIELD} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">ทุกสถานะ</option>
              {STATUSES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select>
          )}
          <input type="search" aria-label="ค้นหา" placeholder="ค้นหาเลขที่ วัสดุ หรือชื่อคนยืม..." className={`${PRINT_FIELD} min-w-48 flex-1`} value={search} onChange={(e) => setSearch(e.target.value)} />
          {hasFilters && <PrintTextAction onClick={clearFilters}>ล้างตัวกรอง</PrintTextAction>}
        </PrintOptionRow>
        <PrintOptionRow label="ส่วนที่แสดง">
          <PrintToggleChip checked={showValue} onChange={setShowValue}>มูลค่า</PrintToggleChip>
          <PrintToggleChip checked={signatures} onChange={setSignatures}>ช่องลงนาม</PrintToggleChip>
        </PrintOptionRow>
      </div>

      <div className="flex-1 overflow-auto bg-slate-100 p-4 sm:p-6">
        <div ref={paper} id="printable-report" className={reportPaper(orientation)}>
          <ReportHead title={title} period={date.mode === 'all' ? 'ทุกช่วงเวลา' : formatAccountingDateFilterLabel(date)} facts={[
            ['รายการ', kindText],
            ['ประเภท', HISTORY_PLACES.find(([key]) => key === place)?.[1]],
            ['โครงการ', projectId && (projects.find(([id]) => id === projectId)?.[1] || '-')],
            ['สถานะ', STATUSES.find(([key]) => key === status)?.[1]],
            ['ค้นหา', search.trim()],
          ]} />
          <ReportBoxes boxes={[['all', 'รายการทั้งหมด'], ...chosen].map(([key, label]) => [
            label,
            `${(key === 'all' ? shown : shown.filter((r) => r.kind === key)).length.toLocaleString('th-TH')} รายการ`,
            showValue && totals[key] > 0 && `${baht(totals[key])} บาท`,
          ])} />

          <table className="w-full border-collapse">
            <thead><tr className={REPORT_HEAD_ROW}>
              <th className={`${TH} !text-center`}>ลำดับ</th><th className={TH}>วันที่</th><th className={TH}>เลขที่</th><th className={TH}>รายการ</th>
              <th className={TH}>โครงการ / ปลายทาง / ยืมกับ</th><th className={TH}>วัสดุ</th><th className={`${TH} !text-right`}>จำนวน</th>
              {showValue && <th className={`${TH} !text-right`}>มูลค่า (บาท)</th>}<th className={TH}>สถานะ</th>
            </tr></thead>
            {shown.length === 0 && <tbody><tr><td colSpan={columns} className="py-10 text-center text-neutral-500">ไม่มีรายการตามตัวเลือกนี้</td></tr></tbody>}
            {shown.map((r, index) => {
              const items = r.items.length ? r.items : [null]
              const span = items.length
              return (
                <tbody key={r.id} className="break-inside-avoid border-b border-neutral-200">
                  {items.map((it, n) => (
                    <tr key={n}>
                      {n === 0 && (
                        <>
                          <td rowSpan={span} className={`${TD} text-center`}>{index + 1}</td>
                          <td rowSpan={span} className={`${TD} whitespace-nowrap`}>{formatThaiDate(r.dateStr)}</td>
                          <td rowSpan={span} className={`${TD} whitespace-nowrap font-mono font-bold`}>{r.code}</td>
                          <td rowSpan={span} className={TD}>{historyLabel(r)}</td>
                          <td rowSpan={span} className={TD}>{historyPlace(r)}</td>
                        </>
                      )}
                      <td className={`${TD} font-semibold`}>{it?.name || '-'}</td>
                      <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>{it ? `${formatIntQty(it.quantity)} ${it.unit}` : '-'}</td>
                      {n === 0 && (
                        <>
                          {showValue && <td rowSpan={span} className={`${TD} whitespace-nowrap text-right tabular-nums`}>{r.totalAmount > 0 ? baht(r.totalAmount) : '-'}</td>}
                          <td rowSpan={span} className={`${TD} whitespace-nowrap`}>{historyStatusText(r) || '-'}</td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              )
            })}
          </table>

          {showValue && chosen.some(([key]) => totals[key] > 0) && (
            <div className="ml-auto mt-3 w-fit break-inside-avoid text-right">
              {chosen.filter(([key]) => totals[key] > 0).map(([key, label]) => <p key={key} className="font-bold tabular-nums">มูลค่า{label}รวม {baht(totals[key])} บาท</p>)}
              <p>ไม่รวมใบที่ไม่อนุมัติหรือยกเลิก · ยืม-คืนไม่คิดมูลค่า</p>
            </div>
          )}
          {signatures && <ReportSigners />}
        </div>
      </div>
    </Modal>
  )
}
