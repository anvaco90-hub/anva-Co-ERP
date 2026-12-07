import { useState, useEffect, Fragment } from 'react'
import { X } from 'lucide-react'
import { supabase, fetchAll } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import SearchableSelect from '../../components/SearchableSelect'
import SourceItemsBreakdown from '../../components/accounting/SourceItemsBreakdown'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'

export default function GeneralLedgerView() {
  const { profile } = useAuth()
  const [subTab, setSubTab] = useState('journals') // 'journals' | 'coa'
  const [entries, setEntries] = useState([])
  const [coaList, setCoaList] = useState([])
  const [loading, setLoading] = useState(true)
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
    } catch (err) {
      console.error('Error loading GL:', err)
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
    setActionLoading(entry.id)
    setMsg({ text: '', type: '' })
    try {
      const { error } = await supabase
        .from('journal_entries')
        .update({
          accounting_status: 'อนุมัติแล้ว',
          approved_at: new Date().toISOString(),
        })
        .eq('id', entry.id)

      if (error) throw error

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
        return <span className="bg-sky-100 text-sky-800 text-[10px] px-2 py-0.5 rounded-full font-bold">1 สินทรัพย์ (Asset)</span>
      case 'Liability':
        return <span className="bg-rose-100 text-rose-800 text-[10px] px-2 py-0.5 rounded-full font-bold">2 หนี้สิน (Liability)</span>
      case 'Equity':
        return <span className="bg-purple-100 text-purple-800 text-[10px] px-2 py-0.5 rounded-full font-bold">3 ส่วนของเจ้าของ (Equity)</span>
      case 'Revenue':
        return <span className="bg-emerald-100 text-emerald-800 text-[10px] px-2 py-0.5 rounded-full font-bold">4 รายได้ (Revenue)</span>
      case 'Expense':
        return <span className="bg-amber-100 text-amber-800 text-[10px] px-2 py-0.5 rounded-full font-bold">5 ค่าใช้จ่าย (Expense)</span>
      default:
        return <span className="bg-steel-100 text-steel-700 text-[10px] px-2 py-0.5 rounded-full font-medium">{cat}</span>
    }
  }

  return (
    <div className="space-y-4">
      {/* Sub-Tabs: Journals vs COA */}
      <div className="flex items-center justify-between border-b border-steel-200 pb-2">
        <div className="flex gap-2">
          <button
            onClick={() => setSubTab('journals')}
            className={`px-3 py-1.5 text-xs font-bold rounded-lg transition ${subTab === 'journals'
                ? 'bg-sky-700 text-white shadow-sm'
                : 'bg-white text-steel-600 hover:bg-steel-100 border border-steel-200'
              }`}
          >
            รายการสมุดรายวันทั่วไป (Journal Entries - Double-Entry)
          </button>
          <button
            onClick={() => setSubTab('coa')}
            className={`px-3 py-1.5 text-xs font-bold rounded-lg transition ${subTab === 'coa'
                ? 'bg-sky-700 text-white shadow-sm'
                : 'bg-white text-steel-600 hover:bg-steel-100 border border-steel-200'
              }`}
          >
            ผังบัญชีมาตรฐาน (Chart of Accounts - 33 หมวด)
          </button>
        </div>

        {subTab === 'journals' && (
          <div className="flex items-center gap-2 min-w-[240px]">
            <span className="text-xs text-steel-500 font-medium shrink-0">ประเภทเอกสาร:</span>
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
                { value: 'EXP', label: 'EXP - ค่าใช้จ่าย', badge: 'EXP' },
                { value: 'RC', label: 'RC - ใบเสร็จรับเงิน', badge: 'RC' },
                { value: 'PAY', label: 'PAY - ใบสำคัญจ่าย', badge: 'PAY' },
              ]}
            />
          </div>
        )}
      </div>

      {msg.text && (
        <div className={`p-2.5 rounded-lg text-xs font-medium ${msg.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}>
          {msg.text}
        </div>
      )}

      {loading ? (
        <div className="p-12 text-center text-steel-400">กำลังโหลดข้อมูลบัญชีและสมุดรายวัน...</div>
      ) : subTab === 'journals' ? (
        /* JOURNAL ENTRIES TABLE */
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-ink text-xs">
              สมุดรายวันทั่วไป (General Ledger Journal) - รวม {filteredEntries.length} รายการ
            </span>
            <span className="text-[11px] text-steel-500">
              หลักความจริงชุดเดียว (Single Entry of Truth) เชื่อมโยงระบบจัดซื้อ ขาย และสโตร์
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-xs text-steel-600">
              <thead className="bg-slate-50 font-semibold text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5 whitespace-nowrap">เลขที่ JV</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">วันที่</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">ประเภท</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">โครงการ</th>
                  <th className="px-3 py-2.5">คำอธิบายรายการ</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">เดบิต (Dr.)</th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">เครดิต (Cr.)</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">สถานะบัญชี</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan="9" className="text-center py-8 text-steel-400">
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
                            onClick={() => setSelectedEntry(entry)}
                            className="hover:bg-sky-50/50 transition-colors cursor-pointer"
                            title="คลิกเพื่อดูรายละเอียดใบสำคัญรายวัน"
                          >
                            <td className="px-3 py-2.5 font-mono font-bold text-sky-800 whitespace-nowrap">
                              {entry.entry_no}
                            </td>
                            <td className="px-3 py-2.5 font-mono whitespace-nowrap">{entry.entry_date}</td>
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              <span className="inline-block whitespace-nowrap px-2 py-0.5 rounded font-mono font-bold bg-slate-100 text-slate-700 text-[10px]">
                                {entry.reference_type}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 font-medium text-steel-700 whitespace-nowrap">
                              {entry.projects?.project_code || 'ส่วนกลาง'}
                            </td>
                            <td className="px-3 py-2.5 text-ink min-w-[200px] max-w-[320px] truncate" title={entry.description}>
                              {entry.description}
                            </td>
                            <td className="px-3 py-2.5 text-right font-sans tabular-nums font-bold text-ink whitespace-nowrap">
                              {baht(totalDr)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-sans tabular-nums font-bold text-ink whitespace-nowrap">
                              {baht(totalCr)}
                            </td>
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              {entry.accounting_status === 'อนุมัติแล้ว' ? (
                                <span className="inline-block whitespace-nowrap bg-emerald-100 text-emerald-800 text-[10px] px-2.5 py-0.5 rounded-full font-bold">
                                  บันทึกแล้ว
                                </span>
                              ) : (
                                <span className="inline-block whitespace-nowrap bg-amber-100 text-amber-800 text-[10px] px-2.5 py-0.5 rounded-full font-bold">
                                  รอดำเนินการ
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                              <div className="flex items-center justify-center gap-2">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setExpandedId(isExpanded ? null : entry.id)
                                  }}
                                  className="text-sky-700 hover:text-sky-900 font-medium text-[11px] underline whitespace-nowrap cursor-pointer"
                                >
                                  {isExpanded ? 'ซ่อน' : 'ผัง Dr/Cr'}
                                </button>
                                {entry.accounting_status !== 'อนุมัติแล้ว' && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      handleApproveEntry(entry)
                                    }}
                                    disabled={actionLoading === entry.id || !isBalanced}
                                    title={isBalanced ? 'ผ่านรายการสมุดรายวัน' : 'เดบิตและเครดิตไม่สมดุล'}
                                    className="px-2.5 py-0.5 bg-emerald-600 text-white rounded-md text-[11px] font-semibold hover:bg-emerald-700 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                                  >
                                    {actionLoading === entry.id ? '...' : 'อนุมัติ'}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {/* Expandable Double-Entry Details */}
                          {isExpanded && (
                            <tr className="bg-steel-50/80">
                              <td colSpan="9" className="px-6 py-3">
                                <div className="p-3 bg-white rounded-lg border border-steel-200 space-y-2">
                                  <div className="flex justify-between items-center text-xs border-b border-steel-100 pb-1.5 font-bold text-steel-700">
                                    <span>คู่บัญชี (Double-Entry Posting Details)</span>
                                    <span className={isBalanced ? 'text-emerald-700' : 'text-rose-700 font-bold'}>
                                      {isBalanced ? 'เดบิต = เครดิต สมดุลเรียบร้อย' : 'ยอดเดบิตและเครดิตไม่สมดุล'}
                                    </span>
                                  </div>
                                  <table className="w-full text-left text-xs">
                                    <thead>
                                      <tr className="text-steel-500 border-b border-steel-100 text-[10px]">
                                        <th className="py-1">รหัสบัญชี</th>
                                        <th className="py-1">ชื่อบัญชี</th>
                                        <th className="py-1">คำอธิบาย</th>
                                        <th className="py-1 text-right">เดบิต (Dr.)</th>
                                        <th className="py-1 text-right">เครดิต (Cr.)</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-steel-50">
                                      {lines.map((line) => (
                                        <tr key={line.id} className="hover:bg-steel-50/50">
                                          <td className="py-1 font-mono font-bold text-sky-800">
                                            {line.chart_of_accounts?.account_code}
                                          </td>
                                          <td className="py-1 text-steel-800 font-medium">
                                            {line.chart_of_accounts?.account_name_th}
                                          </td>
                                          <td className="py-1 text-steel-500 text-[11px]">
                                            {line.line_description}
                                          </td>
                                          <td className="py-1 text-right font-mono font-bold text-ink">
                                            {Number(line.debit) > 0 ? baht(line.debit) : '-'}
                                          </td>
                                          <td className="py-1 text-right font-mono font-bold text-ink">
                                            {Number(line.credit) > 0 ? baht(line.credit) : '-'}
                                          </td>
                                        </tr>
                                      ))}
                                      <tr className="font-bold border-t border-steel-200 bg-steel-50/50">
                                        <td colSpan="3" className="py-1.5 text-right text-steel-600">
                                          ยอดรวมทั้งสิ้น:
                                        </td>
                                        <td className="py-1.5 text-right font-mono text-ink">
                                          {baht(totalDr)}
                                        </td>
                                        <td className="py-1.5 text-right font-mono text-ink">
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
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-ink text-xs">
              ผังบัญชีมาตรฐานสำหรับธุรกิจก่อสร้างและพัฒนาโครงการ (SME Thai Chart of Accounts)
            </span>
            <span className="text-[11px] text-steel-500">
              33 บัญชีหลักจัดหมวดหมู่ตามมาตรฐานการรายงานทางการเงิน
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="table-auto w-full text-left text-xs text-steel-600">
              <thead className="bg-slate-50 font-semibold text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 whitespace-nowrap">รหัสบัญชี</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">ชื่อบัญชี (ภาษาไทย)</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">ชื่อบัญชี (English)</th>
                  <th className="px-4 py-2.5 text-center whitespace-nowrap">หมวดหมู่บัญชี</th>
                  <th className="px-4 py-2.5 text-center whitespace-nowrap">ระบบกำหนด</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {coaList.map((item) => (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedCoa(item)}
                      className="hover:bg-sky-50/50 transition-colors cursor-pointer"
                      title="คลิกเพื่อดูรายละเอียดผังบัญชี"
                    >
                      <td className="px-4 py-2.5 font-mono font-bold text-sky-800 whitespace-nowrap">
                        {item.account_code}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-ink">
                        {item.account_name_th}
                      </td>
                      <td className="px-4 py-2.5 text-steel-500 font-mono text-[11px]">
                        {item.account_name_en || '-'}
                      </td>
                      <td className="px-4 py-2.5 text-center whitespace-nowrap">
                        {getCategoryBadge(item.account_category)}
                      </td>
                      <td className="px-4 py-2.5 text-center whitespace-nowrap">
                        {item.is_system_default ? (
                          <span className="text-emerald-700 text-[10px] font-bold whitespace-nowrap">ค่าเริ่มต้น</span>
                        ) : (
                          <span className="text-steel-400 text-[10px]">-</span>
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
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
            onClick={() => setSelectedEntry(null)}
          >
            <div
              className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    รายละเอียดใบสำคัญรายวัน: {selectedEntry.entry_no}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    วันที่ {selectedEntry.entry_date} · ประเภท {selectedEntry.reference_type} · โครงการ {selectedEntry.projects?.project_code || 'ส่วนกลาง'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEntry(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="p-5 space-y-3 text-xs">
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <span className="text-slate-400 block text-[11px]">คำอธิบายรายการ</span>
                  <span className="font-medium text-slate-800">{selectedEntry.description || '-'}</span>
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="table-auto w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 whitespace-nowrap">รหัสบัญชี</th>
                        <th className="px-3 py-2">ชื่อบัญชี</th>
                        <th className="px-3 py-2 text-right whitespace-nowrap">เดบิต (Dr.)</th>
                        <th className="px-3 py-2 text-right whitespace-nowrap">เครดิต (Cr.)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {lines.map((line) => (
                        <tr key={line.id}>
                          <td className="px-3 py-2 font-mono font-bold text-sky-800 whitespace-nowrap">
                            {line.chart_of_accounts?.account_code}
                          </td>
                          <td className="px-3 py-2 text-slate-800">
                            <div className="font-medium">{line.chart_of_accounts?.account_name_th}</div>
                            {line.line_description && (
                              <div className="text-[11px] text-slate-400">{line.line_description}</div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-sans tabular-nums font-bold text-slate-800 whitespace-nowrap">
                            {Number(line.debit) > 0 ? baht(line.debit) : '-'}
                          </td>
                          <td className="px-3 py-2 text-right font-sans tabular-nums font-bold text-slate-800 whitespace-nowrap">
                            {Number(line.credit) > 0 ? baht(line.credit) : '-'}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50 font-bold border-t border-slate-200">
                        <td colSpan="2" className="px-3 py-2 text-right text-slate-600">รวมทั้งสิ้น</td>
                        <td className="px-3 py-2 text-right font-sans tabular-nums text-slate-900 whitespace-nowrap">{baht(totalDr)}</td>
                        <td className="px-3 py-2 text-right font-sans tabular-nums text-slate-900 whitespace-nowrap">{baht(totalCr)}</td>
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
              <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-3">
                <button
                  type="button"
                  onClick={() => setSelectedEntry(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  ปิดหน้าต่าง
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Chart of Accounts Detail Modal */}
      {selectedCoa && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          onClick={() => setSelectedCoa(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <h3 className="text-sm font-bold text-slate-900">
                ผังบัญชี: {selectedCoa.account_code}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedCoa(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div><span className="text-slate-400 block">รหัสบัญชี</span><span className="font-mono font-bold text-sky-800 text-sm">{selectedCoa.account_code}</span></div>
              <div><span className="text-slate-400 block">ชื่อบัญชี (ภาษาไทย)</span><span className="font-semibold text-slate-900">{selectedCoa.account_name_th}</span></div>
              <div><span className="text-slate-400 block">ชื่อบัญชี (English)</span><span className="font-mono text-slate-700">{selectedCoa.account_name_en || '-'}</span></div>
              <div className="flex items-center gap-3 pt-1">
                <div><span className="text-slate-400 block mb-1">หมวดหมู่บัญชี</span>{getCategoryBadge(selectedCoa.account_category)}</div>
                <div><span className="text-slate-400 block mb-1">ประเภท</span><span className="font-semibold text-slate-700">{selectedCoa.is_system_default ? 'ค่าเริ่มต้นระบบ' : 'บัญชีเพิ่มเติม'}</span></div>
              </div>
            </div>
            <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setSelectedCoa(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

