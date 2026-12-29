import { useState } from 'react'
import { useCompanyProfile } from '../useCompanyProfile'
import { useAuth } from '../../context/AuthContext'
import { companyAddressLine } from '../../lib/companyProfile'
import { formatThaiDate } from '../../lib/accounting'
import { localToday } from '../../lib/dates'
import { printElement } from '../../lib/printElement'
import { baht } from '../../lib/projects'
import { formatIntQty } from '../../lib/store'
import { LOAN_DIRECTION, loanEvents, loanRent, loanStatusText } from '../../lib/stockLoans'
import Modal from '../common/Modal'
import Select from '../common/Select'
import PrintModalHeader, { PRINT_FIELD, PRINT_OPTIONS_BAR, PrintModeSwitch, PrintOptionRow, PrintToggleChip } from './PrintModalHeader'

const TH = 'px-1.5 py-2 text-left'
const TD = 'px-1.5 py-1.5 align-top'
const signed = (n) => (n ? `${n > 0 ? '+' : '-'}${formatIntQty(Math.abs(n))}` : '-')

/** One row per movement, oldest first. */
function EventsTable({ rows }) {
  return (
    <table className="w-full border-collapse text-xs">
      <thead><tr className="border-y-2 border-black bg-neutral-100 font-bold">
        <th className={TH}>วันที่</th><th className={TH}>เลขที่</th><th className={TH}>รายการ</th><th className={TH}>ยืมกับ</th><th className={TH}>วัสดุ</th>
        <th className={`${TH} text-right`}>จำนวน</th><th className={`${TH} text-right`}>สต็อก</th><th className={TH}>ผู้บันทึก</th><th className={TH}>หมายเหตุ</th>
      </tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-b border-neutral-200 break-inside-avoid">
            <td className={`${TD} whitespace-nowrap`}>{formatThaiDate(r.date)}</td>
            <td className={`${TD} whitespace-nowrap font-mono`}>{r.loan_no}</td>
            <td className={`${TD} whitespace-nowrap font-semibold`}>{r.label}{r.cancelled && ' (ยกเลิก)'}</td>
            <td className={TD}>{r.party_name}</td>
            <td className={TD}>{r.item?.item_name}</td>
            <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>{formatIntQty(r.qty)} {r.item?.unit}</td>
            <td className={`${TD} whitespace-nowrap text-right font-semibold tabular-nums`}>{signed(r.stock)}</td>
            <td className={TD}>{r.by || '-'}</td>
            <td className={TD}>{r.notes || ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** One block per loan: its items, what is still owed and the rent up to `today`. */
function LoansTable({ views, today }) {
  const rents = views.map((v) => loanRent(v, today))
  const totalOf = (dir) => views.reduce((s, v, i) => s + (v.direction === dir ? rents[i].total : 0), 0)
  return (
    <>
      <table className="w-full border-collapse text-xs">
        <thead><tr className="border-y-2 border-black bg-neutral-100 font-bold">
          <th className={TH}>เลขที่</th><th className={TH}>ประเภท</th><th className={TH}>ยืมกับ</th><th className={TH}>วันที่ยืม</th><th className={TH}>กำหนดคืน</th><th className={TH}>วัสดุ</th>
          <th className={`${TH} text-right`}>จำนวน</th><th className={`${TH} text-right`}>คืนแล้ว</th><th className={`${TH} text-right`}>ไม่ได้คืน</th><th className={`${TH} text-right`}>ค้าง</th>
          <th className={`${TH} text-right`}>ค่าเช่า/วัน</th><th className={`${TH} text-right`}>ค่าเช่ารวม</th><th className={TH}>สถานะ</th>
        </tr></thead>
        {views.map((v, i) => (
          <tbody key={v.id} className="border-b border-neutral-300 break-inside-avoid">
            {v.lines.map((l, n) => (
              <tr key={l.id}>
                {n === 0 && (
                  <>
                    <td rowSpan={v.lines.length} className={`${TD} whitespace-nowrap font-mono`}>{v.loan_no}</td>
                    <td rowSpan={v.lines.length} className={`${TD} whitespace-nowrap`}>{LOAN_DIRECTION[v.direction]}</td>
                    <td rowSpan={v.lines.length} className={TD}>{v.party_name}</td>
                    <td rowSpan={v.lines.length} className={`${TD} whitespace-nowrap`}>{formatThaiDate(v.loan_date)}{v.received_date && v.received_date !== v.loan_date && <span className="block">รับ {formatThaiDate(v.received_date)}</span>}</td>
                    <td rowSpan={v.lines.length} className={`${TD} whitespace-nowrap`}>{formatThaiDate(v.due_date)}</td>
                  </>
                )}
                <td className={TD}>{l.inventory_items?.item_name}</td>
                <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>{formatIntQty(l.quantity)} {l.inventory_items?.unit}</td>
                <td className={`${TD} text-right tabular-nums`}>{formatIntQty(l.returned)}</td>
                <td className={`${TD} text-right tabular-nums`}>{formatIntQty(l.lost)}</td>
                <td className={`${TD} text-right font-semibold tabular-nums`}>{formatIntQty(v.status === 'cancelled' ? 0 : l.owed)}</td>
                <td className={`${TD} text-right tabular-nums`}>{Number(l.daily_rate) > 0 ? baht(l.daily_rate) : '-'}</td>
                {n === 0 && (
                  <>
                    <td rowSpan={v.lines.length} className={`${TD} text-right font-semibold tabular-nums`}>
                      {rents[i].total > 0 ? baht(rents[i].total) : '-'}
                      {rents[i].total > 0 && Number(v.fee) > 0 && <span className="block font-normal">รวมเหมา {baht(v.fee)}</span>}
                    </td>
                    <td rowSpan={v.lines.length} className={TD}>{loanStatusText(v)}</td>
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

/** History of borrowing and lending, on screen and on A4. `views` = loanView rows; `docNo` = only that document, with both tables. */
export default function LoanHistoryModal({ views, docNo = '', onClose }) {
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
  const doc = docNo ? views.find((v) => v.loan_no === docNo) : null
  const matched = doc ? [doc] : views.filter((v) => (!direction || v.direction === direction)
    && (!q || `${v.loan_no} ${v.party_name} ${v.lines.map((l) => `${l.inventory_items?.item_code} ${l.inventory_items?.item_name}`).join(' ')}`.toLowerCase().includes(q)))
  const events = loanEvents(matched).filter((e) => inPeriod(e.date) && (withCancelled || Boolean(doc) || !e.cancelled))
  const loans = matched.filter((v) => inPeriod(v.loan_date) && (withCancelled || Boolean(doc) || v.status !== 'cancelled'))
    .sort((a, b) => a.loan_date.localeCompare(b.loan_date) || a.loan_no.localeCompare(b.loan_no))
  const showLoans = Boolean(doc) || mode === 'loans'
  const showEvents = Boolean(doc) || mode === 'events'
  const count = showEvents && !doc ? events.length : loans.length
  const title = doc ? `ใบ${LOAN_DIRECTION[doc.direction]}วัสดุ` : mode === 'loans' ? 'สรุปใบยืม-คืนวัสดุ' : 'ประวัติยืม-คืนวัสดุ'
  const signers = doc ? (doc.direction === 'in' ? ['ผู้ยืม (บริษัท)', 'ผู้ให้ยืม'] : ['ผู้ให้ยืม (บริษัท)', 'ผู้ยืม']) : ['ผู้จัดทำ', 'ผู้ตรวจสอบ']

  return (
    <Modal onClose={onClose} size="xl" label={title} className="flex max-h-[96vh] flex-col overflow-hidden">
      <PrintModalHeader title={title} docNo={doc?.loan_no} subtitle={doc ? doc.party_name : `พบ ${count.toLocaleString('th-TH')} รายการตามตัวกรอง`}
        onPrint={() => printElement('printable-report', doc ? doc.loan_no : title, { orientation: 'landscape' })} printDisabled={count === 0} onClose={onClose} />

      <div className={`${PRINT_OPTIONS_BAR} space-y-2`}>
        {!doc && (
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
        <PrintOptionRow label="ส่วนที่แสดง">
          {!doc && <PrintToggleChip checked={withCancelled} onChange={setWithCancelled}>รายการที่ยกเลิก</PrintToggleChip>}
          <PrintToggleChip checked={signatures} onChange={setSignatures}>ช่องลงนาม</PrintToggleChip>
        </PrintOptionRow>
      </div>

      <div className="flex-1 overflow-auto bg-slate-100 p-4">
        <div id="printable-report" className="mx-auto w-full min-w-[960px] max-w-6xl space-y-4 rounded border border-slate-200 bg-white p-6 text-xs text-black shadow-lg">
          <div className="border-b-2 border-black pb-3 text-center">
            <h1 className="text-base font-bold">{company.name}</h1>
            <p>{companyAddressLine(company)}</p>
            <h2 className="mt-2 text-lg font-bold">{title}</h2>
            {doc ? (
              <p className="mt-1">เลขที่ <b>{doc.loan_no}</b> · {doc.direction === 'in' ? 'ยืมจาก' : 'ให้ยืมแก่'} <b>{doc.party_name}</b>{doc.projects && ` · โครงการ ${doc.projects.project_code} ${doc.projects.project_name}`}</p>
            ) : (
              <p className="mt-1">{start || end ? `${start ? formatThaiDate(start) : 'เริ่มต้น'} ถึง ${end ? formatThaiDate(end) : 'วันนี้'}` : 'ทุกช่วงเวลา'}{direction && ` · เฉพาะ${LOAN_DIRECTION[direction]}`}{q && ` · ค้นหา "${search.trim()}"`} · {count.toLocaleString('th-TH')} รายการ</p>
            )}
            <p className="mt-1">พิมพ์เมื่อ {formatThaiDate(today)} · ผู้พิมพ์ {profile?.full_name || '-'}</p>
          </div>

          {count === 0 && <p className="py-8 text-center">ไม่มีรายการตามตัวกรองนี้</p>}
          {showLoans && loans.length > 0 && <LoansTable views={loans} today={today} />}
          {doc && <h3 className="font-bold">ประวัติของใบนี้</h3>}
          {showEvents && events.length > 0 && <EventsTable rows={events} />}
          {doc?.notes && <p><b>หมายเหตุ:</b> {doc.notes}</p>}

          {signatures && count > 0 && (
            <div className="grid grid-cols-2 gap-6 pt-10 text-center break-inside-avoid">
              {signers.map((s) => (
                <div key={s}>
                  <div className="mx-auto w-2/3 border-b border-dotted border-black" />
                  <p className="mt-2">(...................................................)</p>
                  <p className="font-semibold">{s}</p>
                  <p>วันที่ ..... / ..... / .........</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
