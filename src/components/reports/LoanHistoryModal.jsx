import { useState } from 'react'
import { useCompanyProfile } from '../useCompanyProfile'
import { useAuth } from '../../context/AuthContext'
import { companyAddressLine } from '../../lib/companyProfile'
import { formatThaiDate } from '../../lib/accounting'
import { createDefaultAccountingDateFilter, formatAccountingDateFilterLabel, matchesAccountingDateFilter } from '../../lib/accountingDateFilter'
import { localToday } from '../../lib/dates'
import { printElement } from '../../lib/printElement'
import { baht } from '../../lib/projects'
import { formatIntQty } from '../../lib/store'
import { LOAN_DIRECTION, loanEvents, loanRent, loanSigners, loanStatusText, loansOfTab } from '../../lib/stockLoans'
import Modal from '../common/Modal'
import Select from '../common/Select'
import PrintModalHeader, { PRINT_FIELD, PRINT_OPTIONS_BAR, PrintModeSwitch, PrintOptionRow, PrintResetAction, PrintTextAction, PrintToggleChip } from './PrintModalHeader'
import PrintPeriodPicker from './PrintPeriodPicker'
import { REPORT_HEAD_ROW, ReportBoxes, ReportHead, ReportSigners, reportPaper } from './StoreReportPaper'

const STATUSES = [['owed', 'ค้างคืน'], ['waiting', 'รอรับของ'], ['overdue', 'เกินกำหนด'], ['closed', 'ปิดแล้ว'], ['cancelled', 'ยกเลิก']]
const TH = 'px-1.5 py-2 text-left'
const TD = 'px-1.5 py-1.5 align-top'
const signed = (n) => (n ? `${n > 0 ? '+' : '-'}${formatIntQty(Math.abs(n))}` : '-')

/** One row per movement, oldest first. `single` = all rows are of one loan, whose number and party are in the heading. */
function EventsTable({ rows, single = false }) {
  return (
    <table className="w-full border-collapse text-xs">
      <thead><tr className={single ? 'border-b border-black font-bold' : REPORT_HEAD_ROW}>
        {!single && <th className={TH}>ลำดับ</th>}<th className={TH}>วันที่</th>{!single && <th className={TH}>เลขที่</th>}<th className={TH}>รายการ</th>{!single && <th className={TH}>ยืมกับ</th>}<th className={TH}>วัสดุ</th>
        <th className={`${TH} text-right`}>จำนวน</th><th className={`${TH} text-right`}>สต็อก</th><th className={TH}>ผู้บันทึก</th>
      </tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.key} className={`break-inside-avoid ${single ? '' : 'border-b border-neutral-200'}`}>
            {!single && <td className={TD}>{i + 1}</td>}
            <td className={`${TD} whitespace-nowrap`}>{formatThaiDate(r.date)}</td>
            {!single && <td className={`${TD} whitespace-nowrap font-mono`}>{r.loan_no}</td>}
            <td className={`${TD} whitespace-nowrap font-semibold`}>{r.label}{r.cancelled && ' (ยกเลิก)'}</td>
            {!single && <td className={TD}>{r.party_name}</td>}
            <td className={TD}>{r.item?.item_name}</td>
            <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>{formatIntQty(r.qty)} {r.item?.unit}</td>
            <td className={`${TD} whitespace-nowrap text-right font-semibold tabular-nums`}>{signed(r.stock)}</td>
            <td className={TD}>{r.by || '-'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** One block per loan: its items, what is still owed and the rent up to `today`. `single` = one loan: leaves out what the heading says and empty columns. */
function LoansTable({ views, today, single = false, showRent = true }) {
  const rents = views.map((v) => loanRent(v, today))
  const hasRent = showRent && (!single || rents.some((r) => r.hasRate || r.total > 0))
  const hasLost = !single || views.some((v) => v.lost > 0)
  const totalOf = (dir) => views.reduce((s, v, i) => s + (v.direction === dir ? rents[i].total : 0), 0)
  return (
    <>
      <table className="w-full border-collapse text-xs">
        <thead><tr className={single ? 'border-b border-black font-bold' : REPORT_HEAD_ROW}>
          {!single && <><th className={TH}>ลำดับ</th><th className={TH}>เลขที่</th><th className={TH}>ประเภท</th><th className={TH}>ยืมกับ</th></>}<th className={TH}>วันที่ยืม</th><th className={TH}>กำหนดคืน</th><th className={TH}>วัสดุ</th>
          <th className={`${TH} text-right`}>จำนวน</th><th className={`${TH} text-right`}>คืนแล้ว</th>{hasLost && <th className={`${TH} text-right`}>ไม่ได้คืน</th>}<th className={`${TH} text-right`}>ค้าง</th>
          {hasRent && <><th className={`${TH} text-right`}>ค่าเช่า/วัน</th><th className={`${TH} text-right`}>ค่าเช่ารวม</th></>}<th className={TH}>สถานะ</th>
        </tr></thead>
        {views.map((v, i) => (
          <tbody key={v.id} className={`break-inside-avoid ${single ? '' : 'border-b border-neutral-300'}`}>
            {v.lines.map((l, n) => (
              <tr key={l.id}>
                {n === 0 && (
                  <>
                    {!single && <>
                      <td rowSpan={v.lines.length} className={TD}>{i + 1}</td>
                      <td rowSpan={v.lines.length} className={`${TD} whitespace-nowrap font-mono`}>{v.loan_no}</td>
                      <td rowSpan={v.lines.length} className={`${TD} whitespace-nowrap`}>{LOAN_DIRECTION[v.direction]}</td>
                      <td rowSpan={v.lines.length} className={TD}>{v.party_name}</td>
                    </>}
                    <td rowSpan={v.lines.length} className={`${TD} whitespace-nowrap`}>{formatThaiDate(v.loan_date)}{v.received_date && v.received_date !== v.loan_date && <span className="block">รับ {formatThaiDate(v.received_date)}</span>}</td>
                    <td rowSpan={v.lines.length} className={`${TD} whitespace-nowrap`}>{formatThaiDate(v.due_date)}</td>
                  </>
                )}
                <td className={TD}>{l.inventory_items?.item_name}</td>
                <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>{formatIntQty(l.quantity)} {l.inventory_items?.unit}</td>
                <td className={`${TD} text-right tabular-nums`}>{formatIntQty(l.returned)}</td>
                {hasLost && <td className={`${TD} text-right tabular-nums`}>{formatIntQty(l.lost)}</td>}
                <td className={`${TD} text-right font-semibold tabular-nums`}>{formatIntQty(v.status === 'cancelled' ? 0 : l.owed)}</td>
                {hasRent && <td className={`${TD} text-right tabular-nums`}>{Number(l.daily_rate) > 0 ? baht(l.daily_rate) : '-'}</td>}
                {n === 0 && (
                  <>
                    {hasRent && <td rowSpan={v.lines.length} className={`${TD} text-right font-semibold tabular-nums`}>
                      {rents[i].total > 0 ? baht(rents[i].total) : '-'}
                      {rents[i].total > 0 && Number(v.fee) > 0 && <span className="block font-normal">รวมเหมา {baht(v.fee)}</span>}
                    </td>}
                    <td rowSpan={v.lines.length} className={`${TD} ${single ? 'whitespace-nowrap' : ''}`}>{loanStatusText(v)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <dl className="ml-auto mt-3 grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1 text-xs break-inside-avoid">
        {[['in', 'ค่าเช่าที่เราต้องจ่ายเขา'], ['out', 'ค่าเช่าที่เขาต้องจ่ายเรา']].filter(([dir]) => showRent && totalOf(dir) > 0).map(([dir, label]) => (
          <div key={dir} className="contents"><dt className="font-bold">{label} ถึงวันที่ {formatThaiDate(today)}</dt><dd className="text-right font-bold tabular-nums">{baht(totalOf(dir))} บาท</dd></div>
        ))}
      </dl>
    </>
  )
}

/** Lender and borrower sign side by side, kept on one sheet. The number is repeated: a long loan is signed on a later sheet. */
function Signatures({ signers, loanNo }) {
  return (
    <div className="relative grid grid-cols-2 gap-6 pt-12 text-center break-inside-avoid">
      <p className="absolute left-0 top-1">ลงนามใบเลขที่ <b>{loanNo}</b></p>
      {signers.map((s) => (
        <div key={s}>
          <div className="mx-auto w-3/5 border-b border-dotted border-black" />
          <p className="mt-2">(............................................................)</p>
          <p className="font-semibold">{s}</p>
          <p>วันที่ ..... / ..... / .........</p>
        </div>
      ))}
    </div>
  )
}

/** History of borrowing and lending, on screen and on A4. `views` = loanView rows; `docNos` = only those documents, each on its own sheet with both tables and the places to sign; `initial` = { date, direction, search } to start from. */
export default function LoanHistoryModal({ views, docNos = [], initial = {}, onClose }) {
  const company = useCompanyProfile()
  const { profile } = useAuth()
  const today = localToday()
  const [mode, setMode] = useState('events')
  const [date, setDate] = useState(() => initial.date || createDefaultAccountingDateFilter())
  const [direction, setDirection] = useState(initial.direction || '')
  const [search, setSearch] = useState(initial.search || '')
  const [projectId, setProjectId] = useState('')
  const [status, setStatus] = useState('')
  const [orientation, setOrientation] = useState('landscape')
  const [showRent, setShowRent] = useState(true)
  const [withCancelled, setWithCancelled] = useState(false)
  const [signatures, setSignatures] = useState(true)

  const inPeriod = (d) => matchesAccountingDateFilter(d, date)
  const q = search.trim().toLowerCase()
  const docs = docNos.map((no) => views.find((v) => v.loan_no === no)).filter(Boolean)
  const isDocs = docNos.length > 0
  const matched = (status ? loansOfTab(views, status) : views).filter((v) => (!direction || v.direction === direction) && (!projectId || v.project_id === projectId)
    && (!q || `${v.loan_no} ${v.party_name} ${v.lines.map((l) => `${l.inventory_items?.item_code} ${l.inventory_items?.item_name}`).join(' ')}`.toLowerCase().includes(q)))
  const cancelledToo = withCancelled || status === 'cancelled'
  const events = loanEvents(matched).filter((e) => inPeriod(e.date) && (cancelledToo || !e.cancelled))
  const loans = matched.filter((v) => inPeriod(v.loan_date) && (cancelledToo || v.status !== 'cancelled'))
    .sort((a, b) => a.loan_date.localeCompare(b.loan_date) || a.loan_no.localeCompare(b.loan_no))
  const count = isDocs ? docs.length : mode === 'loans' ? loans.length : events.length
  const titleOf = (doc) => `ใบ${LOAN_DIRECTION[doc.direction]}วัสดุ`
  const title = isDocs ? (docs.length === 1 ? titleOf(docs[0]) : 'ใบยืม-คืนวัสดุ') : mode === 'loans' ? 'รายงานสรุปใบยืม-คืนวัสดุ' : 'รายงานประวัติยืม-คืนวัสดุ'
  const projects = [...new Map(views.filter((v) => v.project_id).map((v) => [v.project_id, `${v.projects?.project_code || ''} ${v.projects?.project_name || ''}`.trim()]))].sort((a, b) => a[1].localeCompare(b[1], 'th'))
  const hasFilters = Boolean(direction || projectId || status || search)
  const clearFilters = () => { setDirection(''); setProjectId(''); setStatus(''); setSearch('') }
  const reset = () => {
    setMode('events')
    clearFilters()
    setDate(createDefaultAccountingDateFilter())
    setOrientation('landscape')
    setShowRent(true)
    setWithCancelled(false)
    setSignatures(true)
  }
  const listed = mode === 'loans' ? loans : events
  const countOf = (dir) => `${(dir ? listed.filter((x) => x.direction === dir) : listed).length.toLocaleString('th-TH')} ${mode === 'loans' ? 'ใบ' : 'รายการ'}`
  const paperHead = (heading, line) => (
    <div className="pb-3 text-center">
      <h1 className="text-base font-bold">{company.name}</h1>
      <p>{companyAddressLine(company)}</p>
      <h2 className="mt-2 text-lg font-bold">{heading}</h2>
      <p className="mt-1">{line}</p>
      <p className="mt-1">พิมพ์เมื่อ {formatThaiDate(today)} · ผู้พิมพ์ {profile?.full_name || '-'}</p>
    </div>
  )

  return (
    <Modal onClose={onClose} size="xl" label={title} className="flex max-h-[96vh] flex-col overflow-hidden">
      <PrintModalHeader title={title} docNo={docs.length === 1 ? docs[0].loan_no : undefined}
        subtitle={!isDocs ? `พบ ${count.toLocaleString('th-TH')} รายการตามตัวกรอง` : docs.length === 1 ? docs[0].party_name : `${docs.length} ใบ พิมพ์แยกแผ่นละใบ`}
        onPrint={() => printElement('printable-report', docs.length === 1 ? docs[0].loan_no : title, { orientation: isDocs ? 'landscape' : orientation })} printDisabled={count === 0} onClose={onClose} />

      <div className={`${PRINT_OPTIONS_BAR} space-y-2`}>
        {!isDocs && (
          <>
            <PrintOptionRow label="แบบเอกสาร" aside={<PrintResetAction onClick={reset} />}>
              <PrintModeSwitch value={mode} onChange={setMode} options={[
                { value: 'events', label: 'ประวัติทุกครั้ง', hint: 'ยืม คืน และไม่ได้คืน เรียงตามวันที่' },
                { value: 'loans', label: 'สรุปรายใบ', hint: 'ยอดค้างและค่าเช่าของแต่ละใบ' },
              ]} />
              <span className="ml-3 text-xs font-bold text-slate-700">กระดาษ</span>
              <PrintModeSwitch value={orientation} onChange={setOrientation} options={[{ value: 'landscape', label: 'แนวนอน' }, { value: 'portrait', label: 'แนวตั้ง' }]} />
            </PrintOptionRow>
            <PrintOptionRow label={mode === 'loans' ? 'วันที่ยืม' : 'ช่วงเวลา'}>
              <PrintPeriodPicker value={date} onChange={setDate} />
            </PrintOptionRow>
            <PrintOptionRow label="ตัวกรอง">
              <Select aria-label="ประเภท" className={PRINT_FIELD} value={direction} onChange={(e) => setDirection(e.target.value)}>
                <option value="">ทุกประเภท</option>
                <option value="in">{LOAN_DIRECTION.in}</option>
                <option value="out">{LOAN_DIRECTION.out}</option>
              </Select>
              <Select aria-label="โครงการ" className={`${PRINT_FIELD} max-w-64`} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">ทุกโครงการ</option>
                {projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </Select>
              <Select aria-label="สถานะ" className={PRINT_FIELD} value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">ทุกสถานะ</option>
                {STATUSES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </Select>
              <input type="search" aria-label="ค้นหา" placeholder="ค้นหาเลขที่ ชื่อ หรือวัสดุ..." className={`${PRINT_FIELD} min-w-48 flex-1`} value={search} onChange={(e) => setSearch(e.target.value)} />
              {hasFilters && <PrintTextAction onClick={clearFilters}>ล้างตัวกรอง</PrintTextAction>}
            </PrintOptionRow>
          </>
        )}
        {(!isDocs || docs.some((d) => d.status !== 'cancelled')) && (
          <PrintOptionRow label="ส่วนที่แสดง">
            {!isDocs && mode === 'loans' && <PrintToggleChip checked={showRent} onChange={setShowRent}>ค่าเช่า</PrintToggleChip>}
            {!isDocs && <PrintToggleChip checked={cancelledToo} disabled={status === 'cancelled'} onChange={setWithCancelled}>รายการที่ยกเลิก</PrintToggleChip>}
            <PrintToggleChip checked={signatures} onChange={setSignatures}>ช่องลงนาม</PrintToggleChip>
          </PrintOptionRow>
        )}
      </div>

      <div className="flex-1 overflow-auto bg-slate-100 p-4">
        <div id="printable-report" className={isDocs ? "mx-auto w-full min-w-[960px] max-w-6xl space-y-4 rounded border border-slate-200 bg-white p-6 text-xs text-black shadow-lg" : reportPaper(orientation)}>
          {isDocs ? docs.map((doc, i) => {
            const signers = loanSigners(doc)
            return (
              <div key={doc.id} className={`space-y-4 ${i > 0 ? 'break-before-page border-t-2 border-dashed border-neutral-400 pt-6 print:border-0 print:pt-0' : ''}`}>
                {paperHead(titleOf(doc), <>เลขที่ <b>{doc.loan_no}</b> · {doc.direction === 'in' ? 'ยืมจาก' : 'ให้ยืมแก่'} <b>{doc.party_name}</b>{doc.projects && ` · โครงการ ${doc.projects.project_code} ${doc.projects.project_name}`}</>)}
                <LoansTable views={[doc]} today={today} single />
                <h3 className="font-bold leading-6 break-after-avoid">ประวัติของใบนี้</h3>
                <EventsTable rows={loanEvents([doc])} single />
                {signatures && signers.length > 0 && <Signatures signers={signers} loanNo={doc.loan_no} />}
              </div>
            )
          }) : (
            <>
              <ReportHead title={title} period={date.mode === 'all' ? 'ทุกช่วงเวลา' : formatAccountingDateFilterLabel(date)} facts={[
                ['ประเภท', direction ? LOAN_DIRECTION[direction] : 'ยืมเข้า, ให้ยืม'],
                ['โครงการ', projects.find(([id]) => id === projectId)?.[1]],
                ['สถานะใบ', STATUSES.find(([key]) => key === status)?.[1]],
                ['ค้นหา', search.trim()],
              ]} />
              <ReportBoxes boxes={[['ทั้งหมด', countOf()], ...['in', 'out'].filter((d) => !direction || d === direction).map((d) => [LOAN_DIRECTION[d], countOf(d)])]} />
              {count === 0 && <p className="py-8 text-center">ไม่มีรายการตามตัวเลือกนี้</p>}
              {count > 0 && (mode === 'loans' ? <LoansTable views={loans} today={today} showRent={showRent} /> : <EventsTable rows={events} />)}
              {signatures && <ReportSigners />}
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
