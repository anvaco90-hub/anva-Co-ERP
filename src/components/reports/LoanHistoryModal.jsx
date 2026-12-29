import { useState } from 'react'
import { useCompanyProfile } from '../useCompanyProfile'
import { useAuth } from '../../context/AuthContext'
import { companyAddressLine } from '../../lib/companyProfile'
import { formatThaiDate } from '../../lib/accounting'
import { localToday } from '../../lib/dates'
import { printElement } from '../../lib/printElement'
import { baht } from '../../lib/projects'
import { formatIntQty } from '../../lib/store'
import { LOAN_DIRECTION, loanEvents, loanRent, loanSigners, loanStatusText } from '../../lib/stockLoans'
import Modal from '../common/Modal'
import Select from '../common/Select'
import PrintModalHeader, { PRINT_FIELD, PRINT_OPTIONS_BAR, PrintModeSwitch, PrintOptionRow, PrintToggleChip } from './PrintModalHeader'

const TH = 'px-1.5 py-2 text-left'
const TD = 'px-1.5 py-1.5 align-top'
const signed = (n) => (n ? `${n > 0 ? '+' : '-'}${formatIntQty(Math.abs(n))}` : '-')

/** One row per movement, oldest first. `single` = all rows are of one loan, whose number and party are in the heading. */
function EventsTable({ rows, single = false }) {
  const hasNotes = !single || rows.some((r) => r.notes)
  return (
    <table className="w-full border-collapse text-xs">
      <thead><tr className="border-b border-black font-bold">
        <th className={TH}>วันที่</th>{!single && <th className={TH}>เลขที่</th>}<th className={TH}>รายการ</th>{!single && <th className={TH}>ยืมกับ</th>}<th className={TH}>วัสดุ</th>
        <th className={`${TH} text-right`}>จำนวน</th><th className={`${TH} text-right`}>สต็อก</th><th className={TH}>ผู้บันทึก</th>{hasNotes && <th className={TH}>หมายเหตุ</th>}
      </tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="break-inside-avoid">
            <td className={`${TD} whitespace-nowrap`}>{formatThaiDate(r.date)}</td>
            {!single && <td className={`${TD} whitespace-nowrap font-mono`}>{r.loan_no}</td>}
            <td className={`${TD} whitespace-nowrap font-semibold`}>{r.label}{r.cancelled && ' (ยกเลิก)'}</td>
            {!single && <td className={TD}>{r.party_name}</td>}
            <td className={TD}>{r.item?.item_name}</td>
            <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>{formatIntQty(r.qty)} {r.item?.unit}</td>
            <td className={`${TD} whitespace-nowrap text-right font-semibold tabular-nums`}>{signed(r.stock)}</td>
            <td className={TD}>{r.by || '-'}</td>
            {hasNotes && <td className={TD}>{r.notes || ''}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** One block per loan: its items, what is still owed and the rent up to `today`. `single` = one loan: leaves out what the heading says and empty columns. */
function LoansTable({ views, today, single = false }) {
  const rents = views.map((v) => loanRent(v, today))
  const hasRent = !single || rents.some((r) => r.hasRate || r.total > 0)
  const hasLost = !single || views.some((v) => v.lost > 0)
  const totalOf = (dir) => views.reduce((s, v, i) => s + (v.direction === dir ? rents[i].total : 0), 0)
  return (
    <>
      <table className="w-full border-collapse text-xs">
        <thead><tr className="border-b border-black font-bold">
          {!single && <><th className={TH}>เลขที่</th><th className={TH}>ประเภท</th><th className={TH}>ยืมกับ</th></>}<th className={TH}>วันที่ยืม</th><th className={TH}>กำหนดคืน</th><th className={TH}>วัสดุ</th>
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
        {[['in', 'ค่าเช่าที่เราต้องจ่ายเขา'], ['out', 'ค่าเช่าที่เขาต้องจ่ายเรา']].filter(([dir]) => totalOf(dir) > 0).map(([dir, label]) => (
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

/** History of borrowing and lending, on screen and on A4. `views` = loanView rows; `docNos` = only those documents, each on its own sheet with both tables and the places to sign. */
export default function LoanHistoryModal({ views, docNos = [], onClose }) {
  const company = useCompanyProfile()
  const { profile } = useAuth()
  const today = localToday()
  const [mode, setMode] = useState('events')
  const [period, setPeriod] = useState('all')
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const [direction, setDirection] = useState('')
  const [search, setSearch] = useState('')
  const [withCancelled, setWithCancelled] = useState(false)
  const [signatures, setSignatures] = useState(true)

  const [start, end] = { all: ['', ''], month: [`${today.slice(0, 7)}-01`, today], year: [`${today.slice(0, 4)}-01-01`, today], custom: [from, to] }[period]
  const inPeriod = (date) => (!start || date >= start) && (!end || date <= end)
  const q = search.trim().toLowerCase()
  const docs = docNos.map((no) => views.find((v) => v.loan_no === no)).filter(Boolean)
  const isDocs = docNos.length > 0
  const matched = views.filter((v) => (!direction || v.direction === direction)
    && (!q || `${v.loan_no} ${v.party_name} ${v.lines.map((l) => `${l.inventory_items?.item_code} ${l.inventory_items?.item_name}`).join(' ')}`.toLowerCase().includes(q)))
  const events = loanEvents(matched).filter((e) => inPeriod(e.date) && (withCancelled || !e.cancelled))
  const loans = matched.filter((v) => inPeriod(v.loan_date) && (withCancelled || v.status !== 'cancelled'))
    .sort((a, b) => a.loan_date.localeCompare(b.loan_date) || a.loan_no.localeCompare(b.loan_no))
  const count = isDocs ? docs.length : mode === 'loans' ? loans.length : events.length
  const titleOf = (doc) => `ใบ${LOAN_DIRECTION[doc.direction]}วัสดุ`
  const title = isDocs ? (docs.length === 1 ? titleOf(docs[0]) : 'ใบยืม-คืนวัสดุ') : mode === 'loans' ? 'สรุปใบยืม-คืนวัสดุ' : 'ประวัติยืม-คืนวัสดุ'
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
        onPrint={() => printElement('printable-report', docs.length === 1 ? docs[0].loan_no : title, { orientation: 'landscape' })} printDisabled={count === 0} onClose={onClose} />

      <div className={`${PRINT_OPTIONS_BAR} space-y-2`}>
        {!isDocs && (
          <>
            <PrintOptionRow label="แบบเอกสาร">
              <PrintModeSwitch value={mode} onChange={setMode} options={[
                { value: 'events', label: 'ประวัติทุกครั้ง', hint: 'ยืม คืน และไม่ได้คืน เรียงตามวันที่' },
                { value: 'loans', label: 'สรุปรายใบ', hint: 'ยอดค้างและค่าเช่าของแต่ละใบ' },
              ]} />
            </PrintOptionRow>
            <PrintOptionRow label={mode === 'loans' ? 'วันที่ยืม' : 'ช่วงเวลา'}>
              <PrintModeSwitch value={period} onChange={setPeriod} options={[{ value: 'all', label: 'ทั้งหมด' }, { value: 'month', label: 'เดือนนี้' }, { value: 'year', label: 'ปีนี้' }, { value: 'custom', label: 'กำหนดเอง' }]} />
              {period === 'custom' && (
                <>
                  <input type="date" aria-label="ตั้งแต่วันที่" className={PRINT_FIELD} value={from} onChange={(e) => setFrom(e.target.value)} />
                  <span className="text-xs text-slate-500">ถึง</span>
                  <input type="date" aria-label="ถึงวันที่" className={PRINT_FIELD} value={to} onChange={(e) => setTo(e.target.value)} />
                </>
              )}
            </PrintOptionRow>
            <PrintOptionRow label="ตัวกรอง">
              <Select aria-label="ประเภท" className={PRINT_FIELD} value={direction} onChange={(e) => setDirection(e.target.value)}>
                <option value="">ทุกประเภท</option>
                <option value="in">{LOAN_DIRECTION.in}</option>
                <option value="out">{LOAN_DIRECTION.out}</option>
              </Select>
              <input type="search" aria-label="ค้นหา" placeholder="ค้นหาเลขที่ ชื่อ หรือวัสดุ..." className={`${PRINT_FIELD} min-w-48 flex-1`} value={search} onChange={(e) => setSearch(e.target.value)} />
            </PrintOptionRow>
          </>
        )}
        {(!isDocs || docs.some((d) => d.status !== 'cancelled')) && (
          <PrintOptionRow label="ส่วนที่แสดง">
            {isDocs
              ? <PrintToggleChip checked={signatures} onChange={setSignatures}>ช่องลงนาม</PrintToggleChip>
              : <PrintToggleChip checked={withCancelled} onChange={setWithCancelled}>รายการที่ยกเลิก</PrintToggleChip>}
          </PrintOptionRow>
        )}
      </div>

      <div className="flex-1 overflow-auto bg-slate-100 p-4">
        <div id="printable-report" className="mx-auto w-full min-w-[960px] max-w-6xl space-y-4 rounded border border-slate-200 bg-white p-6 text-xs text-black shadow-lg">
          {isDocs ? docs.map((doc, i) => {
            const signers = loanSigners(doc)
            return (
              <div key={doc.id} className={`space-y-4 ${i > 0 ? 'break-before-page border-t-2 border-dashed border-neutral-400 pt-6 print:border-0 print:pt-0' : ''}`}>
                {paperHead(titleOf(doc), <>เลขที่ <b>{doc.loan_no}</b> · {doc.direction === 'in' ? 'ยืมจาก' : 'ให้ยืมแก่'} <b>{doc.party_name}</b>{doc.projects && ` · โครงการ ${doc.projects.project_code} ${doc.projects.project_name}`}</>)}
                <LoansTable views={[doc]} today={today} single />
                <h3 className="font-bold leading-6 break-after-avoid">ประวัติของใบนี้</h3>
                {/* the note of the loan itself is printed once, below */}
                <EventsTable rows={loanEvents([doc]).map((r) => (doc.lines.some((l) => l.id === r.key) ? { ...r, notes: null } : r))} single />
                {doc.notes && <p><b>หมายเหตุ:</b> {doc.notes}</p>}
                {signatures && signers.length > 0 && <Signatures signers={signers} loanNo={doc.loan_no} />}
              </div>
            )
          }) : (
            <>
              {paperHead(title, <>{start || end ? `${start ? formatThaiDate(start) : 'เริ่มต้น'} ถึง ${end ? formatThaiDate(end) : 'วันนี้'}` : 'ทุกช่วงเวลา'}{direction && ` · เฉพาะ${LOAN_DIRECTION[direction]}`}{q && ` · ค้นหา "${search.trim()}"`} · {count.toLocaleString('th-TH')} รายการ</>)}
              {count === 0 && <p className="py-8 text-center">ไม่มีรายการตามตัวกรองนี้</p>}
              {count > 0 && (mode === 'loans' ? <LoansTable views={loans} today={today} /> : <EventsTable rows={events} />)}
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
