import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../../lib/supabase'
import {
  BookOpen, Plus, Search, Edit2, Lock, CheckCircle2, AlertCircle,
  ChevronDown, ChevronRight, RefreshCw, Folder, FolderOpen, Tag, X
} from 'lucide-react'
import SearchableSelect from '../../components/SearchableSelect'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'
import Modal from '../../components/common/Modal'
import PageHeader from '../../components/common/PageHeader'
import Button from '../../components/common/Button'
import StatusBadge from '../../components/common/StatusBadge'
import { localToday } from '../../lib/dates'
import { isProtectedAccount } from '../../lib/journalGuards'

export const ACCOUNT_CATEGORIES = [
  { id: 'Asset', name: '1. สินทรัพย์', codePrefix: '1', badgeCls: 'bg-sky-100 text-sky-800 border-sky-300' },
  { id: 'Liability', name: '2. หนี้สิน', codePrefix: '2', badgeCls: 'bg-rose-100 text-rose-800 border-rose-300' },
  { id: 'Equity', name: '3. ส่วนของเจ้าของ', codePrefix: '3', badgeCls: 'bg-purple-100 text-purple-800 border-purple-300' },
  { id: 'Revenue', name: '4. รายได้', codePrefix: '4', badgeCls: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  { id: 'Expense', name: '5. ค่าใช้จ่ายและต้นทุน', codePrefix: '5', badgeCls: 'bg-amber-100 text-amber-800 border-amber-300' },
]

export default function ChartOfAccountsPage() {
  const { profile } = useAuth()
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [collapsedCategories, setCollapsedCategories] = useState({})
  const [modalAccount, setModalAccount] = useState(null) // null = closed, {} = new, { id: ... } = edit
  const [selectedAccount, setSelectedAccount] = useState(null)
  const [showOpeningModal, setShowOpeningModal] = useState(false)
  const [toastMsg, setToastMsg] = useState({ text: '', type: '' })

  const loadData = async () => {
    setLoading(true)
    try {
      const { data, error } = await supabase
        .from('chart_of_accounts')
        .select('*')
        .order('account_code', { ascending: true })

      if (error) throw error
      setAccounts(data || [])
    } catch (err) {
      console.error('Error loading Chart of Accounts:', err)
      setToastMsg({ text: 'ไม่สามารถโหลดผังบัญชีได้', type: 'error' })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  const toggleCategory = (catId) => {
    setCollapsedCategories((prev) => ({
      ...prev,
      [catId]: !prev[catId],
    }))
  }

  // Filter accounts
  const filteredAccounts = useMemo(() => {
    if (!searchQuery.trim()) return accounts
    const q = searchQuery.toLowerCase()
    return accounts.filter((acc) =>
      (acc.account_code || '').toLowerCase().includes(q) ||
      (acc.account_name_th || '').toLowerCase().includes(q) ||
      (acc.account_name_en || '').toLowerCase().includes(q)
    )
  }, [accounts, searchQuery])

  // Group by category
  const groupedAccounts = useMemo(() => {
    const groups = {}
    ACCOUNT_CATEGORIES.forEach((cat) => {
      groups[cat.id] = []
    })
    filteredAccounts.forEach((acc) => {
      if (groups[acc.account_category]) {
        groups[acc.account_category].push(acc)
      } else {
        // Fallback matching by code
        const firstDigit = (acc.account_code || '')[0]
        const matched = ACCOUNT_CATEGORIES.find((c) => c.codePrefix === firstDigit)
        if (matched) groups[matched.id].push(acc)
      }
    })
    return groups
  }, [filteredAccounts])

  return (
    <div className="space-y-4">
      {/* Header */}
      <PageHeader
        icon={BookOpen}
        title="ผังบัญชี"
        subtitle="จัดโครงสร้างบัญชี 5 หมวดมาตรฐาน เพื่อใช้ลงบัญชีและออกงบการเงิน"
        actions={
          <>
            <Button
              variant="secondary"
              icon={<Plus className="h-4 w-4" />}
              onClick={() => requireWrite(profile?.role, 'accounting') && setShowOpeningModal(true)}
            >
              ตั้งยอดยกมาต้นงวด
            </Button>
            <Button
              icon={<Plus className="h-4 w-4" />}
              onClick={() => requireWrite(profile?.role, 'accounting') && setModalAccount({})}
            >
              เพิ่มบัญชี
            </Button>
          </>
        }
      />

      {toastMsg.text && (
        <div
          className={`p-3 rounded-lg text-sm font-semibold flex items-center justify-between animate-in fade-in ${toastMsg.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
        >
          <span>{toastMsg.text}</span>
          <button onClick={() => setToastMsg({ text: '', type: '' })} className="text-sm"></button>
        </div>
      )}

      {/* Category Overview Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        {ACCOUNT_CATEGORIES.map((cat) => {
          const count = (groupedAccounts[cat.id] || []).length
          return (
            <div
              key={cat.id}
              onClick={() => toggleCategory(cat.id)}
              className="cursor-pointer rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition hover:border-sky-300 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="text-xs text-slate-500 font-medium truncate dark:text-slate-400">{cat.name}</div>
              <div className="flex items-center justify-between mt-1">
                <span className="text-base font-bold text-slate-900 font-mono dark:text-slate-100">{count} บัญชี</span>
                <span className={`text-xs font-bold px-1.5 py-0.5 rounded border ${cat.badgeCls}`}>
                  หมวด {cat.codePrefix}
                </span>
              </div>
            </div>
          )
        })}
      </div>

      {/* Search Toolbar */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="relative min-w-[220px] flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
          <input
            type="text"
            placeholder="ค้นหารหัสหรือชื่อบัญชี..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="erp-field pl-9"
          />
        </div>

        <Button
          variant="ghost"
          className="ml-auto"
          onClick={loadData}
          disabled={loading}
          tooltip="รีเฟรชข้อมูล"
          icon={<RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />}
        >
          รีเฟรช
        </Button>
      </div>

      {/* Grouped Accordions by Category */}
      <div className="space-y-4">
        {loading ? (
          <div className="erp-empty rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            กำลังโหลดผังบัญชี...
          </div>
        ) : (
          ACCOUNT_CATEGORIES.map((cat) => {
            const list = groupedAccounts[cat.id] || []
            const isCollapsed = collapsedCategories[cat.id]

            return (
              <div
                key={cat.id}
                className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition dark:border-slate-800 dark:bg-slate-900"
              >
                {/* Category Accordion Header */}
                <div
                  onClick={() => toggleCategory(cat.id)}
                  className="p-3.5 bg-slate-50/80 hover:bg-slate-100/60 border-b border-slate-200 flex items-center justify-between cursor-pointer select-none transition dark:bg-slate-800/60 dark:border-slate-700"
                >
                  <div className="flex items-center gap-2">
                    {isCollapsed ? (
                      <ChevronRight className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                    )}
                    <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">{cat.name}</span>
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${cat.badgeCls}`}>
                      {list.length} บัญชี
                    </span>
                  </div>

                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {isCollapsed ? 'คลิกเพื่อขยาย' : 'คลิกเพื่อย่อ'}
                  </span>
                </div>

                {/* Account Rows Table */}
                {!isCollapsed && (
                  <div className="overflow-x-auto">
                    <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
                      <thead className="erp-thead">
                        <tr>
                          <th className="w-28 px-4 py-2.5 whitespace-nowrap">รหัสบัญชี</th>
                          <th className="px-4 py-2.5 min-w-[180px]">ชื่อบัญชี</th>
                          <th className="px-4 py-2.5 min-w-[180px]">ชื่อภาษาอังกฤษ</th>
                          <th className="px-4 py-2.5 text-center whitespace-nowrap">ประเภท</th>
                          <th className="px-4 py-2.5 text-center whitespace-nowrap">สถานะ</th>
                          <th className="px-4 py-2.5 text-center whitespace-nowrap">จัดการ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {list.length === 0 ? (
                          <tr>
                            <td colSpan="6" className="erp-empty">
                              ไม่พบรายการบัญชีในหมวดนี้
                            </td>
                          </tr>
                        ) : (
                          list.map((acc) => (
                              <tr
                                key={acc.id}
                                onClick={() => setSelectedAccount(acc)}
                                className="cursor-pointer transition hover:bg-slate-50 dark:hover:bg-slate-800/50"
                                title="คลิกเพื่อดูรายละเอียดบัญชี"
                              >
                                <td className="px-4 py-2.5 font-mono font-bold text-sky-800 whitespace-nowrap">
                                  {acc.account_code}
                                </td>
                                <td className="px-4 py-2.5 font-semibold text-slate-900 min-w-[180px] dark:text-slate-100">
                                  {acc.account_name_th}
                                </td>
                                <td className="px-4 py-2.5 font-mono text-slate-500 text-xs min-w-[180px] dark:text-slate-400">
                                  {acc.account_name_en || '-'}
                                </td>
                                <td className="px-4 py-2.5 text-center whitespace-nowrap">
                                  {acc.is_system_default ? (
                                    <span className="inline-flex items-center gap-1 text-xs font-bold bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-md dark:text-slate-300 dark:bg-slate-800">
                                      <Lock className="h-3 w-3 text-slate-500 dark:text-slate-400" /> ค่าเริ่มต้นระบบ
                                    </span>
                                  ) : (
                                    <span className="text-xs text-sky-700 font-medium">บัญชีทั่วไป</span>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 text-center whitespace-nowrap">
                                  <StatusBadge group={acc.is_active ? 'success' : 'danger'} label={acc.is_active ? 'ใช้งาน' : 'ปิดใช้งาน'} />
                                </td>
                                <td className="px-4 py-2.5 text-center whitespace-nowrap">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      if (requireWrite(profile?.role, 'accounting')) setModalAccount(acc)
                                    }}
                                    className="inline-flex items-center gap-1 text-sky-700 hover:text-sky-900 font-semibold text-xs px-2 py-1 rounded-lg hover:bg-sky-50 transition cursor-pointer"
                                  >
                                    <Edit2 className="h-3.5 w-3.5" />
                                    <span>แก้ไข</span>
                                  </button>
                                </td>
                              </tr>
                              ))
                        )}
                            </tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* Account Detail Modal */}
      {selectedAccount && (
        <Modal onClose={() => setSelectedAccount(null)} size="sm" dismissOnBackdrop className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5 dark:bg-slate-800/60 dark:border-slate-700">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                รายละเอียดผังบัญชี: {selectedAccount.account_code}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedAccount(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer dark:text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-sm">
              <div><span className="text-slate-400 block dark:text-slate-500">รหัสบัญชี</span><span className="font-mono font-bold text-sky-800 text-sm">{selectedAccount.account_code}</span></div>
              <div><span className="text-slate-400 block dark:text-slate-500">ชื่อบัญชี</span><span className="font-semibold text-slate-900 dark:text-slate-100">{selectedAccount.account_name_th}</span></div>
              <div><span className="text-slate-400 block dark:text-slate-500">ชื่อภาษาอังกฤษ</span><span className="font-mono text-slate-700 dark:text-slate-300">{selectedAccount.account_name_en || '-'}</span></div>
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div><span className="text-slate-400 block dark:text-slate-500">หมวดบัญชี</span><span className="font-semibold text-slate-800 dark:text-slate-200">{selectedAccount.account_category || '-'}</span></div>
                <div><span className="text-slate-400 block dark:text-slate-500">สถานะ</span><span className={`font-semibold ${selectedAccount.is_active ? 'text-slate-800 dark:text-slate-200' : 'text-rose-700 dark:text-rose-400'}`}>{selectedAccount.is_active ? 'ใช้งาน' : 'ปิดใช้งาน'}</span></div>
              </div>
              {selectedAccount.description && (
                <div><span className="text-slate-400 block dark:text-slate-500">หมายเหตุ</span><span className="text-slate-700 dark:text-slate-300">{selectedAccount.description}</span></div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:bg-slate-800/60 dark:border-slate-700">
              <button
                type="button"
                onClick={() => {
                  const acc = selectedAccount
                  setSelectedAccount(null)
                  if (requireWrite(profile?.role, 'accounting')) setModalAccount(acc)
                }}
                className="rounded-lg bg-[var(--primary)] px-4 py-1.5 text-sm font-semibold text-white hover:bg-[var(--primary-hover)] cursor-pointer"
              >
                แก้ไขบัญชี
              </button>
              <button
                type="button"
                onClick={() => setSelectedAccount(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer dark:text-slate-300 dark:bg-slate-900 dark:border-slate-700"
              >
                ปิดหน้าต่าง
              </button>
            </div>
        </Modal>
      )}

      {/* Account Add/Edit Modal */}
      {modalAccount && (
        <AccountFormModal
          account={modalAccount}
          onClose={() => setModalAccount(null)}
          onSuccess={() => {
            setModalAccount(null)
            loadData()
            setToastMsg({ text: 'บันทึกข้อมูลผังบัญชีเรียบร้อยแล้ว', type: 'success' })
          }}
        />
      )}

      {/* Opening Balance JV Modal */}
      {showOpeningModal && (
        <CoaOpeningBalanceModal
          accounts={accounts}
          onClose={() => setShowOpeningModal(false)}
          onSuccess={(jvNo) => {
            setShowOpeningModal(false)
            setToastMsg({ text: `บันทึกยอดยกมาต้นงวดลงสมุดรายวัน (${jvNo}) เรียบร้อยแล้ว`, type: 'success' })
          }}
        />
      )}
    </div>
  )
}

function CoaOpeningBalanceModal({ accounts, onClose, onSuccess }) {
  const today = localToday()
  const [entryDate, setEntryDate] = useState(today)
  const [debitAccountId, setDebitAccountId] = useState(() => accounts.find((a) => a.account_code === '1110-02')?.id || '')
  const [creditAccountId, setCreditAccountId] = useState(() => accounts.find((a) => a.account_code === '3100-01' || a.account_category === 'Equity')?.id || '')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('ยอดยกมาต้นงวด (Opening Balance)')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const accountOptions = accounts.map((a) => ({
    value: a.id,
    label: a.account_name_th || a.account_name_en || a.account_code,
    badge: a.account_code,
    keywords: `${a.account_code} ${a.account_name_th || ''} ${a.account_name_en || ''}`,
  }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    const numAmt = Number(amount || 0)
    if (!debitAccountId || !creditAccountId || debitAccountId === creditAccountId) {
      return setError('กรุณาเลือกบัญชีฝั่งเดบิตและเครดิตให้ถูกต้อง (ต้องไม่ใช่บัญชีเดียวกัน)')
    }
    if (numAmt <= 0) {
      return setError('กรุณาระบุยอดเงินยกมามากกว่า 0')
    }
    setSaving(true)
    setError('')
    try {
      const jvNo = `JV-OB-${entryDate.replace(/-/g, '').slice(2, 8)}-${String(Date.now()).slice(-4)}`
      const { data: jvRow, error: jvErr } = await supabase
        .from('journal_entries')
        .insert({
          entry_no: jvNo,
          entry_date: entryDate,
          source_module: 'manual',
          reference_type: 'MANUAL',
          description: description.trim() || 'ยอดยกมาต้นงวด',
          accounting_status: 'รอดำเนินการ',
        })
        .select('id')
        .single()
      if (jvErr) throw jvErr

      const { error: linesErr } = await supabase.from('journal_entry_lines').insert([
        {
          journal_entry_id: jvRow.id,
          account_id: debitAccountId,
          debit: numAmt,
          credit: 0,
          line_description: description.trim() || 'ยอดยกมาต้นงวด (Dr)',
        },
        {
          journal_entry_id: jvRow.id,
          account_id: creditAccountId,
          debit: 0,
          credit: numAmt,
          line_description: description.trim() || 'ยอดยกมาต้นงวด (Cr)',
        },
      ])
      if (linesErr) throw linesErr

      await supabase
        .from('journal_entries')
        .update({ accounting_status: 'อนุมัติแล้ว' })
        .eq('id', jvRow.id)

      onSuccess(jvNo)
    } catch (err) {
      setError(err.message || 'บันทึกยอดยกมาไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal onClose={onClose} size="sm">
      <form
        onSubmit={handleSubmit}
        className="p-5 space-y-4 text-sm"
      >
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              ตั้งยอดยกมาต้นงวด
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              บันทึกยอดเงินสด ธนาคาร หรือบัญชีทุนยกมาจากงวดก่อนลงสมุดรายวันอัตโนมัติ
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer dark:text-slate-500">
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && <div className="p-2.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200">{error}</div>}

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="erp-label">วันที่ยกยอด *</label>
              <input
                type="date"
                required
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="erp-field"
              />
            </div>
            <div>
              <label className="erp-label">จำนวนเงินยกมา (บาท) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="erp-field"
              />
            </div>
          </div>

          <div>
            <label className="erp-label">
              บัญชีฝั่งเดบิต (Dr.) — เช่น เงินสด / ธนาคาร / สินทรัพย์ *
            </label>
            <SearchableSelect
              value={debitAccountId}
              onChange={(val) => setDebitAccountId(val)}
              options={accountOptions}
            />
          </div>

          <div>
            <label className="erp-label">
              บัญชีฝั่งเครดิต (Cr.) — เช่น ทุนจดทะเบียน / กำไรสะสม *
            </label>
            <SearchableSelect
              value={creditAccountId}
              onChange={(val) => setCreditAccountId(val)}
              options={accountOptions}
            />
          </div>

          <div>
            <label className="erp-label">คำอธิบายรายการ</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="erp-field"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-700">
          <button type="button" onClick={onClose} className="px-3.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 cursor-pointer dark:text-slate-400 dark:border-slate-700">
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold cursor-pointer disabled:opacity-50"
          >
            {saving ? 'กำลังบันทึก...' : 'บันทึกยอดยกมาลงบัญชี'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * Modal to Add or Edit Chart of Account
 */
export function AccountFormModal({ account, onClose, onSuccess }) {
  const isEdit = Boolean(account && account.id)

  const [accountCode, setAccountCode] = useState(account?.account_code || '')
  const [accountNameTh, setAccountNameTh] = useState(account?.account_name_th || '')
  const [accountNameEn, setAccountNameEn] = useState(account?.account_name_en || '')
  const [accountCategory, setAccountCategory] = useState(account?.account_category || 'Expense')
  const [isActive, setIsActive] = useState(account?.is_active ?? true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [roleAccountIds, setRoleAccountIds] = useState(() => new Set())

  // codes used by DB functions / account roles cannot be renamed (migration 164 trg_coa_protect_code)
  useEffect(() => {
    if (!isEdit) return
    supabase.from('accounting_account_roles').select('account_id').eq('account_id', account.id)
      .then(({ data }) => setRoleAccountIds(new Set((data || []).map((r) => r.account_id))))
  }, [isEdit, account?.id])
  const codeLocked = isEdit && isProtectedAccount(account, roleAccountIds)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')

    if (!accountCode.trim()) return setError('กรุณาระบุรหัสบัญชี')
    if (!accountNameTh.trim()) return setError('กรุณาระบุชื่อบัญชีภาษาไทย')

    setSaving(true)
    try {
      const payload = {
        account_code: accountCode.trim(),
        account_name_th: accountNameTh.trim(),
        account_name_en: accountNameEn.trim() || null,
        account_category: accountCategory,
        is_active: isActive,
      }

      if (isEdit) {
        const { error: updErr } = await supabase
          .from('chart_of_accounts')
          .update(payload)
          .eq('id', account.id)

        if (updErr) throw updErr
      } else {
        payload.is_system_default = false
        const { error: insErr } = await supabase.from('chart_of_accounts').insert(payload)
        if (insErr) throw insErr
      }

      onSuccess()
    } catch (err) {
      console.error('Error saving account:', err)
      setError(err.message || 'บันทึกผังบัญชีไม่สำเร็จ (รหัสบัญชีอาจซ้ำ)')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal size="sm" className="p-6 zoom-in">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-700">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-100 text-sky-800 font-bold">
              <BookOpen className="h-5 w-5" />
            </span>
            <div>
              <h3 className="font-bold text-slate-900 text-base dark:text-slate-100">
                {isEdit ? 'แก้ไขบัญชี' : 'เพิ่มบัญชี'}
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {isEdit ? `รหัสบัญชี: ${account.account_code}` : 'กำหนดรหัสและชื่อบัญชีตามหมวดมาตรฐาน'}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-sm dark:text-slate-500"></button>
        </div>

        {error && (
          <div className="mt-3 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700 font-medium">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 text-sm">
          <div>
            <label className="erp-label">หมวดบัญชี *</label>
            <select
              value={accountCategory}
              onChange={(e) => setAccountCategory(e.target.value)}
              className="erp-field"
            >
              {ACCOUNT_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="erp-label">รหัสบัญชี *</label>
            <input
              type="text"
              required
              placeholder="เช่น 5140-02"
              value={accountCode}
              onChange={(e) => setAccountCode(e.target.value)}
              disabled={codeLocked}
              title={codeLocked ? 'รหัสบัญชีนี้ระบบใช้ลงบัญชีอัตโนมัติ (บทบาทบัญชี/ฟังก์ชันระบบ) จึงเปลี่ยนรหัสไม่ได้' : undefined}
              className="erp-field disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>

          <div>
            <label className="erp-label">ชื่อบัญชีภาษาไทย *</label>
            <input
              type="text"
              required
              placeholder="เช่น ต้นทุนค่าเช่าเครื่องกำเนิดไฟฟ้าโครงการ"
              value={accountNameTh}
              onChange={(e) => setAccountNameTh(e.target.value)}
              className="erp-field"
            />
          </div>

          <div>
            <label className="erp-label">ชื่อภาษาอังกฤษ</label>
            <input
              type="text"
              placeholder="e.g. Generator Rental Cost"
              value={accountNameEn}
              onChange={(e) => setAccountNameEn(e.target.value)}
              className="erp-field"
            />
          </div>

          <div className="pt-2">
            <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 dark:border-slate-700"
              />
              <span>เปิดใช้งานบัญชีนี้</span>
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-300 text-slate-600 rounded-lg hover:bg-slate-50 font-medium dark:text-slate-400 dark:border-slate-700"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-[var(--primary)] text-white rounded-lg hover:bg-[var(--primary-hover)] font-semibold shadow flex items-center gap-1.5 disabled:opacity-50"
            >
              {saving ? 'กำลังบันทึก...' : 'บันทึก'}
            </button>
          </div>
        </form>
    </Modal>
  )
}

