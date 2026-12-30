import { useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, CheckCircle2, Search } from 'lucide-react'
import { formatThaiDate } from '../../lib/accounting'
import { loansOfTab } from '../../lib/stockLoans'
import { formatIntQty } from '../../lib/store'
import LoadError from '../../components/common/LoadError'
import { ReturnForm } from './LoanDetailModal'
import { ChoiceCard, FormStep } from './StoreFormParts'

const itemsOwed = (v) => v.lines.filter((l) => l.owed > 0).map((l) => `${l.inventory_items?.item_name} ${formatIntQty(l.owed)} ${l.inventory_items?.unit || ''}`.trim()).join(', ')

/** Return in three steps: who returns to whom, which loan, how many. `views` = loanView rows. */
export default function LoanReturnPanel({ views, loading, error, onRetry, onChanged }) {
  const owed = loansOfTab(views, 'owed')
  const count = (d) => owed.filter((v) => v.direction === d).length
  const [picked, setPicked] = useState('')
  const [loanId, setLoanId] = useState(null)
  const [search, setSearch] = useState('')
  const dir = picked || (count('in') === 0 && count('out') > 0 ? 'out' : 'in')
  const choose = (d) => { setPicked(d); setLoanId(null); setSearch('') }

  const q = search.trim().toLowerCase()
  const rows = owed
    .filter((v) => v.direction === dir && (!q || `${v.loan_no} ${v.party_name} ${itemsOwed(v)}`.toLowerCase().includes(q)))
    .sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999')) // most urgent first, no due date last
  const loan = owed.find((v) => v.id === loanId && v.direction === dir)

  return (
    <div className="space-y-3 pb-10 text-sm">
      <FormStep no={1} title="ใครคืนให้ใคร" hint={dir === 'in' ? 'คืนแล้วสต็อกลด' : 'รับคืนแล้วสต็อกเพิ่ม'}>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <ChoiceCard icon={ArrowUpFromLine} label={`เราคืนของให้เขา (${count('in')} ใบ)`} selected={dir === 'in'} onSelect={() => choose('in')} />
          <ChoiceCard icon={ArrowDownToLine} label={`เขาคืนของให้เรา (${count('out')} ใบ)`} selected={dir === 'out'} onSelect={() => choose('out')} />
        </div>
      </FormStep>

      <FormStep no={2} title="เลือกใบที่จะคืน" hint="ใบที่ถึงกำหนดก่อนอยู่บนสุด">
        <LoadError error={error} onRetry={onRetry} loading={loading} />
        {count(dir) > 0 && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="input pl-9" aria-label="ค้นหาใบที่จะคืน" placeholder="ค้นหาชื่อ วัสดุ หรือเลขที่ใบ" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        )}
        {rows.length > 0 ? (
          <div className="max-h-64 space-y-2 overflow-y-auto">
            {rows.map((v) => {
              const on = v.id === loan?.id
              return (
                <button key={v.id} type="button" aria-pressed={on} onClick={() => setLoanId(v.id)}
                  className={`flex w-full cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border px-3 py-2 text-left transition-colors ${on ? 'border-[color:var(--mod)] bg-[var(--mod-soft)] ring-1 ring-[color:var(--mod)]' : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'}`}>
                  <span className="min-w-0 flex-1 basis-60">
                    <span className="block font-bold text-slate-900 dark:text-slate-100">{v.party_name}</span>
                    <span className="block text-slate-600 dark:text-slate-300">ค้าง {itemsOwed(v)}</span>
                  </span>
                  <span className="text-xs text-slate-500 sm:text-right dark:text-slate-400">
                    <span className="block">{v.loan_no}</span>
                    {v.status === 'overdue'
                      ? <span className="block font-semibold text-rose-700 dark:text-rose-400">เกินกำหนด {v.overdueDays} วัน</span>
                      : <span className="block">{v.due_date ? `กำหนดคืน ${formatThaiDate(v.due_date)}` : 'ไม่ได้กำหนดวันคืน'}</span>}
                  </span>
                  <CheckCircle2 aria-hidden="true" className={`h-5 w-5 shrink-0 text-[color:var(--mod)] ${on ? '' : 'invisible'}`} />
                </button>
              )
            })}
          </div>
        ) : !error && (
          <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-500 dark:border-slate-700 dark:text-slate-400">
            {loading ? 'กำลังโหลด...' : q ? 'ไม่พบใบที่ค้นหา' : dir === 'in' ? 'ไม่มีของที่เราต้องคืนเขา' : 'ไม่มีของที่เขาต้องคืนเรา'}
          </p>
        )}
      </FormStep>

      <FormStep no={3} title="ใส่จำนวนที่คืน">
        {loan
          ? <ReturnForm key={loan.id} page loan={loan} kind="return" onCancel={() => setLoanId(null)} onDone={() => { setLoanId(null); onChanged() }} />
          : <p className="text-slate-500 dark:text-slate-400">เลือกใบในขั้นที่ 2 ก่อน</p>}
      </FormStep>
    </div>
  )
}
