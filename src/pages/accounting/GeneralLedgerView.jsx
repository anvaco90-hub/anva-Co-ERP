import { useState, useEffect, Fragment } from 'react'
import { rowClick } from '../../lib/rowClick'
import { X } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import { baht } from '../../lib/projects'
import SearchableSelect from '../../components/SearchableSelect'
import SourceItemsBreakdown from '../../components/accounting/SourceItemsBreakdown'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'
import { approveJournalEntry } from '../../lib/journalGuards'
import { confirmDialog } from '../../lib/confirmDialog'
import Modal from '../../components/common/Modal'

export default function GeneralLedgerView() {
  const { profile } = useAuth()
  const [subTab, setSubTab] = useState('journals') // 'journals' | 'coa'
  const [entries, setEntries] = useState([])
  const [coaList, setCoaList] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [expandedId, setExpandedId] = useState(null)
  const [selectedEntry, setSelectedEntry] = useState(null)
  const [selectedCoa, setSelectedCoa] = useState(null)
  const [filterType, setFilterType] = useState('ALL')
  const [actionLoading, setActionLoading] = useState(null)
  const [msg, setMsg] = useState({ text: '', type: '' })

  const loadData = async () => {
    setLoading(true)
    try {
      const [jvRes, coaRes] = await Promise.all([
        fetchAll(() => supabase
          .from('journal_entries')
          .select(`
            *,
            projects(project_code, project_name),
            journal_entry_lines(
              id, account_id, contact_id, debit, credit, line_description,
              chart_of_accounts(account_code, account_name_th, account_category)
            )
          `)
          .order('entry_date', { ascending: false })
          .order('created_at', { ascending: false })
          .order('entry_no', { ascending: false })),
        supabase
          .from('chart_of_accounts')
          .select('*')
          .order('account_code', { ascending: true }),
      ])

      setEntries(jvRes.data || [])
      setCoaList(coaRes.data || [])
      setLoadError(loadErrorOf(jvRes, coaRes))
    } catch (err) {
      console.error('Error loading GL:', err)
      setLoadError(loadErrorOf({ error: err }))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  // Approve Journal Entry (Post GL)
  const handleApproveEntry = async (entry) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    if (!(await confirmDialog(`อนุมัติ ${entry.entry_no} ลงบัญชี?\nอนุมัติแล้วรายการจะถูกล็อก แก้ไขไม่ได้`))) return
    setActionLoading(entry.id)
    setMsg({ text: '', type: '' })
    try {
      await approveJournalEntry(supabase, entry.id, profile?.id)

      setMsg({ text: `ผ่านรายการสมุดรายวัน ${entry.entry_no} เรียบร้อยแล้ว`, type: 'success' })
      loadData()
    } catch (err) {
      console.error('Error approving entry:', err)
      setMsg({ text: err.message || 'ไม่สามารถอนุมัติรายการได้ (โปรดตรวจสอบความสมดุลเดบิต-เครดิต)', type: 'error' })
    } finally {
      setActionLoading(null)
    }
  }

  // Filter entries
  const filteredEntries = entries.filter((e) => {
    if (filterType === 'ALL') return true
    return e.reference_type === filterType
  })

  // Category badge colors for Chart of Accounts
  const getCategoryBadge = (cat) => {
    switch (cat) {
      case 'Asset':
        return <span className="bg-sky-100 text-sky-800 text-xs px-2 py-0.5 rounded-md font-bold">1 สินทรัพย์ (Asset)</span>
      case 'Liability':
        return <span className="bg-rose-100 text-rose-800 text-xs px-2 py-0.5 rounded-md font-bold">2 หนี้สิน (Liability)</span>
      case 'Equity':
        return <span className="bg-purple-100 text-purple-800 text-xs px-2 py-0.5 rounded-md font-bold">3 ส่วนของเจ้าของ (Equity)</span>
      case 'Revenue':
        return <span className="bg-emerald-100 text-emerald-800 text-xs px-2 py-0.5 rounded-md font-bold">4 รายได้ (Revenue)</span>
      case 'Expense':
        return <span className="bg-amber-100 text-amber-800 text-xs px-2 py-0.5 rounded-md font-bold">5 ค่าใช้จ่าย (Expense)</span>
      default:
        return <span className="bg-slate-100 text-slate-700 text-xs px-2 py-0.5 rounded-md font-medium dark:text-slate-300 dark:bg-slate-800">{cat}</span>
    }
  }

  return (
    <div className="space-y-4">
      <LoadError error={loadError} onRetry={loadData} loading={loading} />
      {/* Sub-Tabs: Journals vs COA */}
      <div className="flex items-center justify-between border-b border-slate-200 pb-2 dark:border-slate-700">
        <div className="flex gap-2">
          <button
            onClick={() => setSubTab('journals')}
            className={`px-3 py-1.5 text-sm font-semibold rounded-lg transition ${subTab === 'journals'
                ? 'bg-[var(--primary)] text-white shadow-sm'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 dark:text-slate-400 dark:bg-slate-900 dark:border-slate-700'
              }`}
          >
            รายการสมุดรายวันทั่วไป (Journal Entries - Double-Entry)
          </button>
          <button
            onClick={() => setSubTab('coa')}
            className={`px-3 py-1.5 text-sm font-semibold rounded-lg transition ${subTab === 'coa'
                ? 'bg-[var(--primary)] text-white shadow-sm'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 dark:text-slate-400 dark:bg-slate-900 dark:border-slate-700'
              }`}
          >
            ผังบัญชีมาตรฐาน (Chart of Accounts - 33 หมวด)
          </button>
        </div>

        {subTab === 'journals' && (
          <div className="flex items-center gap-2 min-w-[240px]">
            <span className="text-sm text-slate-500 font-medium shrink-0 dark:text-slate-400">ประเภทเอกสาร:</span>
            <SearchableSelect
              value={filterType}
              onChange={(val) => setFilterType(val)}
              size="sm"
              options={[
                { value: 'ALL', label: 'ทั้งหมด (All)' },
                { value: 'INV', label: 'INV - ใบแจ้งหนี้/ขาย', badge: 'INV' },
                { value: 'RI', label: 'RI - ใบรับของเข้าคลัง', badge: 'RI' },
                { value: 'ISS', label: 'ISS - เบิกวัสดุเข้าหน้างาน/โครงการ', badge: 'ISS' },
                { value: 'ADJ', label: 'ADJ - คืนวัสดุ/ปรับปรุงสต็อก', badge: 'ADJ' },
                { value: 'STK-IN', label: 'STK-IN - รับวัสดุเข้าสโตร์ตรง (ไม่ผ่าน PO)', badge: 'STK-IN' },
                { value: 'EXP', label: 'EXP - ค่าใช้จ่าย', badge: 'EXP' },
                { value: 'RC', label: 'RC - ใบเสร็จรับเงิน', badge: 'RC' },
                { value: 'PAY', label: 'PAY - ใบสำคัญจ่าย', badge: 'PAY' },
              ]}
            />
          </div>
        )}
      </div>

      {msg.text && (
        <div className={`p-2.5 rounded-lg text-sm font-medium ${msg.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}>
          {msg.text}
        </div>
      )}

      {loading ? (
        <div className="p-12 text-center text-slate-400 dark:text-slate-500">กำลังโหลดข้อมูลบัญชีและสมุดรายวัน...</div>
      ) : subTab === 'journals' ? (
        /* JOURNAL ENTRIES TABLE */
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:bg-slate-900 dark:border-slate-700">
          <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 dark:bg-slate-800/60 dark:border-slate-700">
            <span className="font-bold text-slate-900 text-sm dark:text-slate-100">
              สมุดรายวันทั่วไป (General Ledger Journal) - รวม {filteredEntries.length} รายการ
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              หลักความจริงชุดเดียว (Single Entry of Truth) เชื่อมโยงระบบจัดซื้อ ขาย และสโตร์
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
              <thead className="erp-thead">
                <tr>
                  <th className="px-3 py-2 whitespace-nowrap">เลขที่ JV</th>
                  <th className="px-3 py-2 whitespace-nowrap">วันที่</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">ประเภท</th>
                  <th className="px-3 py-2 whitespace-nowrap">โครงการ</th>
                  <th className="px-3 py-2">คำอธิบายรายการ</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">เดบิต (Dr.)</th>
                  <th className="px-3 py-2 text-right whitespace-nowrap">เครดิต (Cr.)</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">สถานะบัญชี</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan="9" className="erp-empty">
                      ไม่พบรายการสมุดรายวันตามเงื่อนไข
                    </td>
                  </tr>
                ) : (
                  filteredEntries.map((entry) => {
                    const lines = entry.journal_entry_lines || []
                    const totalDr = lines.reduce((sum, l) => sum + Number(l.debit || 0), 0)
                    const totalCr = lines.reduce((sum, l) => sum + Number(l.credit || 0), 0)
                    const isBalanced = Math.abs(totalDr - totalCr) < 0.01 && totalDr > 0
                    const isExpanded = expandedId === entry.id

                    return (
                      <Fragment key={entry.id}>
                          <tr
                            {...rowClick(() => setSelectedEntry(entry))}
                            className="hover:bg-slate-50 transition-colors cursor-pointer"
                            title="คลิกเพื่อดูรายละเอียดใบสำคัญรายวัน"
                          >
                            <td className="px-3 py-1.5 font-mono font-bold text-sky-800 whitespace-nowrap">
                              {entry.entry_no}
                            </td>
                            <td className="px-3 py-1.5 font-mono whitespace-nowrap">{entry.entry_date}</td>
                            <td className="px-3 py-1.5 text-center whitespace-nowrap">
                              <span className="whitespace-nowrap font-mono font-semibold text-slate-700 text-xs dark:text-slate-300">
                                {entry.reference_type}
                              </span>
                            </td>
                            <td className="px-3 py-1.5 font-medium text-slate-700 whitespace-nowrap dark:text-slate-300">
                              {entry.projects?.project_code || 'ส่วนกลาง'}
                            </td>
                            <td className="px-3 py-1.5 text-slate-900 min-w-[200px] max-w-[320px] truncate dark:text-slate-100" title={entry.description}>
                              {entry.description}
                            </td>
                            <td className="px-3 py-1.5 text-right font-sans tabular-nums font-bold text-slate-900 whitespace-nowrap dark:text-slate-100">
                              {baht(totalDr)}
                            </td>
                            <td className="px-3 py-1.5 text-right font-sans tabular-nums font-bold text-slate-900 whitespace-nowrap dark:text-slate-100">
                              {baht(totalCr)}
                            </td>
                            <td className="px-3 py-1.5 text-center whitespace-nowrap">
                              {entry.accounting_status === 'อนุมัติแล้ว' ? (
                                <span className="inline-block whitespace-nowrap bg-emerald-100 text-emerald-800 text-xs px-2.5 py-0.5 rounded-md font-bold">
                                  บันทึกแล้ว
                                </span>
                              ) : (
                                <span className="inline-block whitespace-nowrap bg-amber-100 text-amber-800 text-xs px-2.5 py-0.5 rounded-md font-bold">
                                  รอดำเนินการ
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-center whitespace-nowrap">
                              <div className="flex items-center justify-center gap-2">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setExpandedId(isExpanded ? null : entry.id)
                                  }}
                                  className="text-sky-700 hover:text-sky-900 font-medium text-xs underline whitespace-nowrap cursor-pointer"
                                >
                                  {isExpanded ? 'ซ่อน' : 'ผัง Dr/Cr'}
                                </button>
                                {entry.accounting_status === 'รอดำเนินการ' && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      handleApproveEntry(entry)
                                    }}
                                    disabled={actionLoading === entry.id || !isBalanced}
                                    title={isBalanced ? 'ผ่านรายการสมุดรายวัน' : 'เดบิตและเครดิตไม่สมดุล'}
                                    className="px-2.5 py-0.5 bg-[var(--primary)] text-white rounded-lg text-xs font-semibold hover:bg-[var(--primary-hover)] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                                  >
                                    {actionLoading === entry.id ? '...' : 'อนุมัติ'}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {/* Expandable Double-Entry Details */}
                          {isExpanded && (
                            <tr className="bg-slate-50/80 dark:bg-slate-800/60">
                              <td colSpan="9" className="px-6 py-1.5">
                                <div className="p-3 bg-white rounded-lg border border-slate-200 space-y-2 dark:bg-slate-900 dark:border-slate-700">
                                  <div className="flex justify-between items-center text-sm border-b border-slate-100 pb-1.5 font-bold text-slate-700 dark:text-slate-300 dark:border-slate-700">
                                    <span>คู่บัญชี (Double-Entry Posting Details)</span>
                                    <span className={isBalanced ? 'text-emerald-700' : 'text-rose-700 font-bold'}>
                                      {isBalanced ? 'เดบิต = เครดิต สมดุลเรียบร้อย' : 'ยอดเดบิตและเครดิตไม่สมดุล'}
                                    </span>
                                  </div>
                                  <table className="w-full text-left text-sm">
                                    <thead className="erp-thead">
                                      <tr>
                                        <th className="py-1">รหัสบัญชี</th>
                                        <th className="py-1">ชื่อบัญชี</th>
                                        <th className="py-1">คำอธิบาย</th>
                                        <th className="py-1 text-right">เดบิต (Dr.)</th>
                                        <th className="py-1 text-right">เครดิต (Cr.)</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-50 dark:divide-slate-800">
                                      {lines.map((line) => (
                                        <tr key={line.id} className="hover:bg-slate-50">
                                          <td className="py-1 font-mono font-bold text-sky-800">
                                            {line.chart_of_accounts?.account_code}
                                          </td>
                                          <td className="py-1 text-slate-800 font-medium dark:text-slate-200">
                                            {line.chart_of_accounts?.account_name_th}
                                          </td>
                                          <td className="py-1 text-slate-500 text-xs dark:text-slate-400">
                                            {line.line_description}
                                          </td>
                                          <td className="py-1 text-right tabular-nums font-mono font-bold text-slate-900 dark:text-slate-100">
                                            {Number(line.debit) > 0 ? baht(line.debit) : '-'}
                                          </td>
                                          <td className="py-1 text-right tabular-nums font-mono font-bold text-slate-900 dark:text-slate-100">
                                            {Number(line.credit) > 0 ? baht(line.credit) : '-'}
                                          </td>
                                        </tr>
                                      ))}
                                      <tr className="font-bold border-t border-slate-200 bg-slate-50/50 dark:bg-slate-800/60 dark:border-slate-700">
                                        <td colSpan="3" className="py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-400">
                                          ยอดรวมทั้งสิ้น:
                                        </td>
                                        <td className="py-1.5 text-right tabular-nums font-mono text-slate-900 dark:text-slate-100">
                                          {baht(totalDr)}
                                        </td>
                                        <td className="py-1.5 text-right tabular-nums font-mono text-slate-900 dark:text-slate-100">
                                          {baht(totalCr)}
                                        </td>
                                      </tr>
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                      </Fragment>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* CHART OF ACCOUNTS TABLE */
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:bg-slate-900 dark:border-slate-700">
          <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 dark:bg-slate-800/60 dark:border-slate-700">
            <span className="font-bold text-slate-900 text-sm dark:text-slate-100">
              ผังบัญชีมาตรฐานสำหรับธุรกิจก่อสร้างและพัฒนาโครงการ (SME Thai Chart of Accounts)
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              33 บัญชีหลักจัดหมวดหมู่ตามมาตรฐานการรายงานทางการเงิน
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
              <thead className="erp-thead">
                <tr>
                  <th className="px-3 py-2 whitespace-nowrap">รหัสบัญชี</th>
                  <th className="px-3 py-2 whitespace-nowrap">ชื่อบัญชี (ภาษาไทย)</th>
                  <th className="px-3 py-2 whitespace-nowrap">ชื่อบัญชี (English)</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">หมวดหมู่บัญชี</th>
                  <th className="px-3 py-2 text-center whitespace-nowrap">ระบบกำหนด</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {coaList.map((item) => (
                    <tr
                      key={item.id}
                      {...rowClick(() => setSelectedCoa(item))}
                      className="hover:bg-slate-50 transition-colors cursor-pointer"
                      title="คลิกเพื่อดูรายละเอียดผังบัญชี"
                    >
                      <td className="px-3 py-1.5 font-mono font-bold text-sky-800 whitespace-nowrap">
                        {item.account_code}
                      </td>
                      <td className="px-3 py-1.5 font-semibold text-slate-900 dark:text-slate-100">
                        {item.account_name_th}
                      </td>
                      <td className="px-3 py-1.5 text-slate-500 font-mono text-xs dark:text-slate-400">
                        {item.account_name_en || '-'}
                      </td>
                      <td className="px-3 py-1.5 text-center whitespace-nowrap">
                        {getCategoryBadge(item.account_category)}
                      </td>
                      <td className="px-3 py-1.5 text-center whitespace-nowrap">
                        {item.is_system_default ? (
                          <span className="text-emerald-700 text-xs font-bold whitespace-nowrap">ค่าเริ่มต้น</span>
                        ) : (
                          <span className="text-slate-400 text-xs dark:text-slate-500">-</span>
                        )}
                      </td>
                    </tr>
                ))}
                  </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Journal Entry Detail Modal */}
      {selectedEntry && (() => {
        const lines = selectedEntry.journal_entry_lines || []
        const totalDr = lines.reduce((sum, l) => sum + Number(l.debit || 0), 0)
        const totalCr = lines.reduce((sum, l) => sum + Number(l.credit || 0), 0)
        return (
          <Modal onClose={() => setSelectedEntry(null)} size="md" dismissOnBackdrop className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5 dark:bg-slate-800/60 dark:border-slate-700">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    รายละเอียดใบสำคัญรายวัน: {selectedEntry.entry_no}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    วันที่ {selectedEntry.entry_date} · ประเภท {selectedEntry.reference_type} · โครงการ {selectedEntry.projects?.project_code || 'ส่วนกลาง'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEntry(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer dark:text-slate-500"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="p-5 space-y-3 text-sm">
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 dark:bg-slate-800/60 dark:border-slate-700">
                  <span className="text-slate-400 block text-xs dark:text-slate-500">คำอธิบายรายการ</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200">{selectedEntry.description || '-'}</span>
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                  <table className="table-auto w-full text-left text-sm">
                    <thead className="erp-thead">
                      <tr>
                        <th className="px-3 py-2 whitespace-nowrap">รหัสบัญชี</th>
                        <th className="px-3 py-2">ชื่อบัญชี</th>
                        <th className="px-3 py-2 text-right whitespace-nowrap">เดบิต (Dr.)</th>
                        <th className="px-3 py-2 text-right whitespace-nowrap">เครดิต (Cr.)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {lines.map((line) => (
                        <tr key={line.id}>
                          <td className="px-3 py-1.5 font-mono font-bold text-sky-800 whitespace-nowrap">
                            {line.chart_of_accounts?.account_code}
                          </td>
                          <td className="px-3 py-1.5 text-slate-800 dark:text-slate-200">
                            <div className="font-medium">{line.chart_of_accounts?.account_name_th}</div>
                            {line.line_description && (
                              <div className="text-xs text-slate-400 dark:text-slate-500">{line.line_description}</div>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-right font-sans tabular-nums font-bold text-slate-800 whitespace-nowrap dark:text-slate-200">
                            {Number(line.debit) > 0 ? baht(line.debit) : '-'}
                          </td>
                          <td className="px-3 py-1.5 text-right font-sans tabular-nums font-bold text-slate-800 whitespace-nowrap dark:text-slate-200">
                            {Number(line.credit) > 0 ? baht(line.credit) : '-'}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50 font-bold border-t border-slate-200 dark:bg-slate-800/60 dark:border-slate-700">
                        <td colSpan="2" className="px-3 py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-400">รวมทั้งสิ้น</td>
                        <td className="px-3 py-1.5 text-right font-sans tabular-nums text-slate-900 whitespace-nowrap dark:text-slate-100">{baht(totalDr)}</td>
                        <td className="px-3 py-1.5 text-right font-sans tabular-nums text-slate-900 whitespace-nowrap dark:text-slate-100">{baht(totalCr)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <SourceItemsBreakdown
                  sourceType={selectedEntry.reference_type}
                  sourceId={selectedEntry.reference_id}
                  title="ที่มาของยอดเงิน (รายการสินค้า / ค่าใช้จ่ายต้นทาง)"
                />
              </div>
              <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-3 dark:bg-slate-800/60 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setSelectedEntry(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:text-slate-300 dark:bg-slate-900 dark:border-slate-700"
                >
                  ปิดหน้าต่าง
                </button>
              </div>
          </Modal>
        )
      })()}

      {/* Chart of Accounts Detail Modal */}
      {selectedCoa && (
        <Modal onClose={() => setSelectedCoa(null)} size="sm" dismissOnBackdrop className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5 dark:bg-slate-800/60 dark:border-slate-700">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                ผังบัญชี: {selectedCoa.account_code}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedCoa(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer dark:text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-sm">
              <div><span className="text-slate-400 block dark:text-slate-500">รหัสบัญชี</span><span className="font-mono font-bold text-sky-800 text-sm">{selectedCoa.account_code}</span></div>
              <div><span className="text-slate-400 block dark:text-slate-500">ชื่อบัญชี (ภาษาไทย)</span><span className="font-semibold text-slate-900 dark:text-slate-100">{selectedCoa.account_name_th}</span></div>
              <div><span className="text-slate-400 block dark:text-slate-500">ชื่อบัญชี (English)</span><span className="font-mono text-slate-700 dark:text-slate-300">{selectedCoa.account_name_en || '-'}</span></div>
              <div className="flex items-center gap-3 pt-1">
                <div><span className="text-slate-400 block mb-1 dark:text-slate-500">หมวดหมู่บัญชี</span>{getCategoryBadge(selectedCoa.account_category)}</div>
                <div><span className="text-slate-400 block mb-1 dark:text-slate-500">ประเภท</span><span className="font-semibold text-slate-700 dark:text-slate-300">{selectedCoa.is_system_default ? 'ค่าเริ่มต้นระบบ' : 'บัญชีเพิ่มเติม'}</span></div>
              </div>
            </div>
            <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-3 dark:bg-slate-800/60 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setSelectedCoa(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:text-slate-300 dark:bg-slate-900 dark:border-slate-700"
              >
                ปิดหน้าต่าง
              </button>
            </div>
        </Modal>
      )}
    </div>
  )
}

