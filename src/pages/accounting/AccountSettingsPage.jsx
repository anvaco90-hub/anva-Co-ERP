import { confirmDialog, confirmDanger } from '../../lib/confirmDialog'
import { useState, useEffect, useCallback, useMemo } from 'react'
import {
  Settings,
  Plus,
  Search,
  CheckCircle2,
  AlertCircle,
  Landmark,
  Wallet,
  ShoppingCart,
  Receipt,
  Percent,
  TrendingUp,
  Save,
  BookOpen,
  X,
} from 'lucide-react'
import { supabase } from '../../lib/supabase'
import SearchableSelect from '../../components/SearchableSelect'
import { AccountFormModal } from './ChartOfAccountsPage'
import {
  ROLE_DEFS,
  fetchAccountRoles,
  saveAccountRole,
  validateRoleAssignment,
  fetchPaymentAccounts,
  savePaymentAccount,
  deactivatePaymentAccount,
} from '../../lib/accountRoles'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'

const accOpt = (a) => ({
  value: a.id,
  label: a.account_name_th || a.account_code,
  badge: a.account_code,
  keywords: `${a.account_code} ${a.account_name_th || ''}`,
})

const inputCls =
  'w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100'
const emptyPay = { kind: 'bank', display_name: '', bank_name: '', account_no: '', account_id: '' }

const ROLE_GROUPS = [
  {
    id: 'sales',
    title: 'งานขาย & ลูกหนี้ (Sales & AR)',
    desc: 'บัญชีที่ใช้ลงรายการอัตโนมัติเมื่อออกใบวางบิล (BL), ใบกำกับภาษี (INV) และใบลดหนี้ (CN)',
    Icon: TrendingUp,
    tone: 'sky',
    keys: ['ar_trade', 'revenue_project', 'revenue_product', 'revenue_legacy'],
  },
  {
    id: 'purchasing',
    title: 'จัดซื้อ & เจ้าหนี้ (Purchasing & AP)',
    desc: 'บัญชีที่ใช้เมื่อตรวจรับของเข้าคลัง (GR), บันทึกเจ้าหนี้, มัดจำจ่ายล่วงหน้า และประกันผลงาน',
    Icon: ShoppingCart,
    tone: 'amber',
    keys: ['ap_trade', 'advance_deposit', 'retention_payable'],
  },
  {
    id: 'tax',
    title: 'ภาษีมูลค่าเพิ่ม & หัก ณ ที่จ่าย (VAT & WHT)',
    desc: 'บัญชีพักภาษีซื้อ-ภาษีขาย และภาษีหัก ณ ที่จ่ายสำหรับยื่นแบบ ภ.พ.30 / ภ.ง.ด.3 / ภ.ง.ด.53',
    Icon: Percent,
    tone: 'purple',
    keys: ['input_vat', 'output_vat', 'output_vat_undue', 'wht_receivable', 'wht_payable_pnd3', 'wht_payable_pnd53'],
  },
  {
    id: 'expense',
    title: 'ค่าใช้จ่าย & เงินสำรองจ่ายพนักงาน',
    desc: 'บัญชีค่าใช้จ่ายเริ่มต้นเมื่อสร้างบิล EXP และยอดค้างคืนเงินสำรองจ่ายให้พนักงาน',
    Icon: Receipt,
    tone: 'emerald',
    keys: ['default_expense', 'employee_advance_payable'],
  },
]

const ROLE_HINTS = {
  ap_trade: 'ใช้ลงยอดเจ้าหนี้เมื่อบันทึกบิลซื้อ / รับของจากผู้จำหน่าย',
  input_vat: 'ใช้บันทึก VAT ซื้อ 7% ที่ขอคืน/หักภาษีขายได้',
  wht_payable_pnd3: 'ภาษีหัก ณ ที่จ่ายบุคคลธรรมดาที่รอส่งสรรพากร',
  wht_payable_pnd53: 'ภาษีหัก ณ ที่จ่ายนิติบุคคลที่รอส่งสรรพากร',
  advance_deposit: 'เงินมัดจำที่จ่ายล่วงหน้าให้ผู้จำหน่ายก่อนรับสินค้า/งาน',
  employee_advance_payable: 'ยอดเงินที่พนักงานสำรองจ่ายไปก่อนและบริษัทรอโอนคืน',
  retention_payable: 'เงินประกันผลงานที่หักไว้ชั่วคราวตามสัญญา',
  default_expense: 'บัญชีค่าใช้จ่ายหลักกรณีรายการ EXP ไม่ได้ระบุผังบัญชีเฉพาะ',
  ar_trade: 'ยอดลูกหนี้ค้างรับเมื่อออกใบวางบิล / ใบแจ้งหนี้ลูกค้า',
  wht_receivable: 'ภาษีที่ลูกค้าหัก ณ ที่จ่ายไว้เมื่อชำระเงินให้บริษัท',
  output_vat: 'VAT ขาย 7% ที่ถึงกำหนดนำส่งเมื่อออกใบกำกับภาษี',
  output_vat_undue: 'VAT ขายที่ยังไม่ถึงกำหนดชำระ (กรณีออกใบวางบิลก่อนรับเงิน)',
  revenue_legacy: 'รายได้จากใบวางบิลระบบเดิม (ก่อนแยกประเภทโครงการ/สินค้า)',
  revenue_project: 'รายได้จากงานโครงการรับเหมา / ติดตั้งระบบโซลาร์',
  revenue_product: 'รายได้จากการขายสินค้า / อุปกรณ์โดยตรง',
}

const CATEGORY_BADGE = {
  Asset: 'bg-sky-50 text-sky-700 border-sky-200',
  Liability: 'bg-amber-50 text-amber-800 border-amber-200',
  Revenue: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Expense: 'bg-rose-50 text-rose-700 border-rose-200',
}

export default function AccountSettingsPage() {
  const { profile } = useAuth()
  const [accounts, setAccounts] = useState([])
  const [roles, setRoles] = useState({})
  const [draft, setDraft] = useState({})
  const [pays, setPays] = useState([])
  const [payForm, setPayForm] = useState(null)
  const [showCoa, setShowCoa] = useState(false)
  const [msg, setMsg] = useState({ text: '', type: '' })
  const [busy, setBusy] = useState('')

  const [mainTab, setMainTab] = useState('roles') // 'roles' | 'payments'
  const [groupFilter, setGroupFilter] = useState('ALL')
  const [onlyUnconfigured, setOnlyUnconfigured] = useState(false)
  const [roleSearch, setRoleSearch] = useState('')

  const load = useCallback(async () => {
    try {
      const [{ data, error }, r, p] = await Promise.all([
        supabase
          .from('chart_of_accounts')
          .select('id, account_code, account_name_th, account_category, is_active')
          .order('account_code'),
        fetchAccountRoles(),
        fetchPaymentAccounts({ activeOnly: false }),
      ])
      if (error) throw error
      const map = Object.fromEntries(r.map((x) => [x.role_key, x.account_id]))
      setAccounts(data || [])
      setRoles(map)
      setDraft(map)
      setPays(p)
    } catch (e) {
      setMsg({ text: e.message || 'โหลดข้อมูลไม่สำเร็จ', type: 'error' })
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const run = async (key, fn, okText) => {
    if (!requireWrite(profile?.role, 'accounting')) return
    setBusy(key)
    try {
      await fn()
      setMsg({ text: okText, type: 'success' })
      await load()
    } catch (e) {
      setMsg({ text: e.message || 'บันทึกไม่สำเร็จ', type: 'error' })
    } finally {
      setBusy('')
    }
  }

  const saveRole = async (def) => {
    const acc = accounts.find((a) => a.id === draft[def.key])
    const err = validateRoleAssignment(def.key, acc)
    if (err) return setMsg({ text: err, type: 'error' })
    const billWarn = ['ar_trade', 'output_vat', 'output_vat_undue'].includes(def.key)
      ? '\nเปลี่ยนบัญชีนี้ขณะมีใบวางบิลค้างอยู่ จะทำให้ยอดค้างอยู่บัญชีเดิม ควรเปลี่ยนตอนไม่มีใบวางบิลค้าง'
      : ''
    if (
      !(await confirmDialog(
        `เอกสารใหม่จะลงบัญชีนี้ เอกสารเก่าไม่เปลี่ยน ยอดจะแยกหลายบัญชี${billWarn}\nยืนยันบันทึก?`
      ))
    )
      return
    run(def.key, () => saveAccountRole(def.key, acc.id), `บันทึกบทบาท "${def.label}" แล้ว`)
  }

  const submitPay = () => {
    if (!payForm.display_name.trim() || !payForm.account_id) {
      return setMsg({ text: 'กรุณาระบุชื่อแสดงและเลือกบัญชี COA', type: 'error' })
    }
    const { bank_name, account_no, ...rest } = payForm
    const row = {
      ...rest,
      display_name: payForm.display_name.trim(),
      bank_name: payForm.kind === 'bank' ? bank_name?.trim() || null : null,
      account_no: payForm.kind === 'bank' ? account_no?.trim() || null : null,
      is_active: payForm.is_active ?? true,
    }
    run(
      'pay',
      async () => {
        await savePaymentAccount(row)
        setPayForm(null)
      },
      'บันทึกบัญชีเงินสด/ธนาคารแล้ว'
    )
  }

  const assetOptions = useMemo(
    () => accounts.filter((a) => a.is_active && a.account_category === 'Asset').map(accOpt),
    [accounts]
  )
  const setPay = (k) => (e) => setPayForm((f) => ({ ...f, [k]: e.target.value }))

  const configuredCount = ROLE_DEFS.filter((d) => Boolean(roles[d.key])).length
  const missingCount = ROLE_DEFS.length - configuredCount
  const activePayCount = pays.filter((p) => p.is_active).length

  const defMap = useMemo(() => new Map(ROLE_DEFS.map((d) => [d.key, d])), [])

  const visibleGroups = useMemo(() => {
    const q = roleSearch.trim().toLowerCase()
    return ROLE_GROUPS.filter((g) => groupFilter === 'ALL' || g.id === groupFilter)
      .map((g) => {
        const items = g.keys
          .map((k) => defMap.get(k))
          .filter(Boolean)
          .filter((def) => {
            if (onlyUnconfigured && roles[def.key]) return false
            if (!q) return true
            const hint = ROLE_HINTS[def.key] || ''
            return (
              def.label.toLowerCase().includes(q) ||
              def.defaultCode.toLowerCase().includes(q) ||
              hint.toLowerCase().includes(q)
            )
          })
        return { ...g, items }
      })
      .filter((g) => g.items.length > 0)
  }, [groupFilter, onlyUnconfigured, roleSearch, defMap, roles])

  return (
    <div className="space-y-4 pb-12 text-slate-900 dark:text-slate-100">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100 text-[#1E88E5] shrink-0">
            <Settings className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
              ตั้งค่าบัญชีอัตโนมัติ &amp; บัญชีการเงิน
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              กำหนดว่าเอกสารแต่ละประเภท (ขาย / ซื้อ / ภาษี / ค่าใช้จ่าย) จะลงผังบัญชี (COA) รหัสใดอัตโนมัติ และตั้งค่าบัญชีเงินสด/ธนาคารของบริษัท
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => requireWrite(profile?.role, 'accounting') && setShowCoa(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 shadow-2xs cursor-pointer"
        >
          <BookOpen className="h-4 w-4 text-[#1E88E5]" />
          <span>เพิ่มรหัสใหม่ในผังบัญชี (COA)</span>
        </button>
      </div>

      {/* Interactive KPI Cards (ตามมาตรฐาน /modern-erp-design) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => {
            setMainTab('roles')
            setOnlyUnconfigured(false)
          }}
          className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
            mainTab === 'roles' && !onlyUnconfigured
              ? 'border-emerald-600 bg-emerald-50/80 ring-2 ring-emerald-500/25 shadow-sm'
              : 'border-emerald-300 bg-white hover:border-emerald-400 shadow-2xs'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
            <span>บทบาทบัญชีที่ตั้งค่าแล้ว</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-emerald-800 tabular-nums">
            {configuredCount} <span className="text-xs font-normal text-slate-500">/ {ROLE_DEFS.length} บทบาท</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setMainTab('roles')
            setOnlyUnconfigured((v) => !v)
          }}
          className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
            mainTab === 'roles' && onlyUnconfigured
              ? 'border-amber-600 bg-amber-50/80 ring-2 ring-amber-500/25 shadow-sm'
              : 'border-amber-300 bg-white hover:border-amber-400 shadow-2xs'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-amber-800">
            <span>ยังไม่ได้ตั้งค่า (ต้องตรวจสอบ)</span>
            <AlertCircle className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-amber-800 tabular-nums">
            {missingCount} <span className="text-xs font-normal text-slate-500">รายการ</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMainTab('payments')}
          className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
            mainTab === 'payments'
              ? 'border-sky-600 bg-sky-50/80 ring-2 ring-sky-500/25 shadow-sm'
              : 'border-sky-300 bg-white hover:border-sky-400 shadow-2xs'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-sky-700">
            <span>บัญชีเงินสด / ธนาคารที่ใช้งาน</span>
            <Landmark className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-sky-800 tabular-nums">
            {activePayCount} <span className="text-xs font-normal text-slate-500">/ {pays.length} บัญชี</span>
          </div>
        </button>
      </div>

      {/* Feedback Banner */}
      {msg.text && (
        <div
          className={`px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between border ${
            msg.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          <span>{msg.text}</span>
          <button type="button" onClick={() => setMsg({ text: '', type: '' })} className="p-0.5 hover:opacity-70 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Main Sub-Tabs */}
      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs shadow-2xs">
        <button
          type="button"
          onClick={() => setMainTab('roles')}
          className={`rounded-lg px-4 py-1.5 font-semibold cursor-pointer transition ${
            mainTab === 'roles' ? 'bg-[#1E88E5] text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          1. ผูกบัญชีตามบทบาท ({ROLE_DEFS.length})
        </button>
        <button
          type="button"
          onClick={() => setMainTab('payments')}
          className={`rounded-lg px-4 py-1.5 font-semibold cursor-pointer transition ${
            mainTab === 'payments' ? 'bg-[#1E88E5] text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          2. บัญชีเงินสด / ธนาคาร ({pays.length})
        </button>
      </div>

      {/* TAB 1: Grouped Account Roles */}
      {mainTab === 'roles' && (
        <div className="space-y-4">
          {/* Filter & Search Toolbar */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setGroupFilter('ALL')}
                className={`rounded-lg border px-3 py-1.5 font-semibold cursor-pointer transition ${
                  groupFilter === 'ALL' ? 'bg-[#1E88E5] text-white border-[#1E88E5]' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                ทุกหมวด
              </button>
              {ROLE_GROUPS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setGroupFilter(g.id)}
                  className={`rounded-lg border px-3 py-1.5 font-semibold cursor-pointer transition ${
                    groupFilter === g.id ? 'bg-[#1E88E5] text-white border-[#1E88E5]' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {g.title.split(' (')[0]}
                </button>
              ))}
            </div>

            <div className="relative min-w-[220px] flex-1 max-w-xs">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={roleSearch}
                onChange={(e) => setRoleSearch(e.target.value)}
                placeholder="ค้นหาบทบาท หรือรหัสบัญชี..."
                className="w-full rounded-xl border border-slate-200 pl-9 pr-3 py-1.5 text-xs"
              />
            </div>
          </div>

          {visibleGroups.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-400">
              ไม่พบบทบาทบัญชีตามเงื่อนไขที่เลือก
            </div>
          ) : (
            visibleGroups.map((group) => {
              const GroupIcon = group.Icon
              return (
                <section key={group.id} className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white border border-slate-200 text-[#1E88E5] shrink-0">
                        <GroupIcon className="h-4 w-4" />
                      </span>
                      <div>
                        <h2 className="text-sm font-bold text-slate-900">{group.title}</h2>
                        <p className="text-[11px] text-slate-500">{group.desc}</p>
                      </div>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {group.items.map((def) => {
                      const isConfigured = Boolean(roles[def.key])
                      const isDirty = Boolean(draft[def.key]) && draft[def.key] !== roles[def.key]
                      const catCls = CATEGORY_BADGE[def.category] || 'bg-slate-100 text-slate-700 border-slate-200'

                      return (
                        <div
                          key={def.key}
                          className="px-4 py-3 hover:bg-slate-50/70 transition flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-slate-900">{def.label}</span>
                              <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${catCls}`}>
                                {def.category}
                              </span>
                              <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-mono font-semibold text-slate-600">
                                แนะนำ: {def.defaultCode}
                              </span>
                              {!isConfigured && (
                                <span className="inline-flex items-center rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-bold">
                                  ยังไม่ได้ตั้งค่า
                                </span>
                              )}
                              {isDirty && (
                                <span className="inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[10px] font-bold">
                                  มีการแก้ไข (รอกดบันทึก)
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500">{ROLE_HINTS[def.key]}</p>
                          </div>

                          <div className="flex items-center gap-2 w-full lg:w-[440px] shrink-0">
                            <div className="flex-1 min-w-0">
                              <SearchableSelect
                                value={draft[def.key] || ''}
                                onChange={(v) => setDraft((d) => ({ ...d, [def.key]: v }))}
                                options={accounts
                                  .filter((a) => a.is_active && a.account_category === def.category)
                                  .map(accOpt)}
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => saveRole(def)}
                              disabled={busy === def.key || !draft[def.key] || draft[def.key] === roles[def.key]}
                              className="inline-flex items-center gap-1 rounded-xl bg-[#1E88E5] hover:bg-[#1976D2] px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer shrink-0 transition"
                            >
                              <Save className="h-3.5 w-3.5" />
                              <span>{busy === def.key ? 'กำลังบันทึก...' : 'บันทึก'}</span>
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </section>
              )
            })
          )}
        </div>
      )}

      {/* TAB 2: Payment Accounts (Cash / Bank) */}
      {mainTab === 'payments' && (
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-sm text-slate-900">บัญชีเงินสด / ธนาคารของบริษัท</h2>
              <p className="text-[11px] text-slate-500">ใช้เลือกช่องทางรับเงิน-จ่ายเงินในหน้าเอกสารขาย (INV/CN) และค่าใช้จ่าย (EXP/PAY)</p>
            </div>
            <button
              type="button"
              onClick={() => requireWrite(profile?.role, 'accounting') && setPayForm({ ...emptyPay })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>เพิ่มบัญชีเงินสด / ธนาคาร</span>
            </button>
          </div>

          {payForm && (
            <div className="p-4 border-b border-slate-200 bg-slate-50/80 grid grid-cols-1 md:grid-cols-5 gap-3 text-xs items-end">
              <div>
                <label className="font-bold block mb-1 text-slate-700">ประเภท</label>
                <select value={payForm.kind} onChange={setPay('kind')} className={inputCls}>
                  <option value="bank">ธนาคาร</option>
                  <option value="cash">เงินสด</option>
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1 text-slate-700">ชื่อแสดง *</label>
                <input value={payForm.display_name} onChange={setPay('display_name')} placeholder="เช่น กสิกรไทย กระแสรายวัน" className={inputCls} />
              </div>
              <div>
                <label className="font-bold block mb-1 text-slate-700">ธนาคาร</label>
                <input disabled={payForm.kind === 'cash'} value={payForm.bank_name || ''} onChange={setPay('bank_name')} className={inputCls} />
              </div>
              <div>
                <label className="font-bold block mb-1 text-slate-700">เลขบัญชี</label>
                <input disabled={payForm.kind === 'cash'} value={payForm.account_no || ''} onChange={setPay('account_no')} className={inputCls} />
              </div>
              <div>
                <label className="font-bold block mb-1 text-slate-700">บัญชี COA (หมวด Asset) *</label>
                <SearchableSelect value={payForm.account_id} onChange={(v) => setPayForm((f) => ({ ...f, account_id: v }))} options={assetOptions} />
              </div>
              <div className="md:col-span-5 flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setPayForm(null)} className="px-3.5 py-1.5 border border-slate-200 bg-white rounded-xl font-semibold text-slate-600 cursor-pointer">
                  ยกเลิก
                </button>
                <button type="button" onClick={submitPay} disabled={busy === 'pay'} className="px-4 py-1.5 bg-[#68B92E] hover:bg-[#529622] text-white rounded-xl font-semibold disabled:opacity-50 cursor-pointer">
                  บันทึกบัญชี
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full table-auto text-xs text-left text-slate-600">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold whitespace-nowrap">
                <tr>
                  <th className="px-4 py-3">ชื่อแสดง</th>
                  <th className="px-4 py-3">ประเภท</th>
                  <th className="px-4 py-3">ธนาคาร</th>
                  <th className="px-4 py-3">เลขบัญชี</th>
                  <th className="px-4 py-3">รหัส COA</th>
                  <th className="px-4 py-3 text-center">สถานะ</th>
                  <th className="px-4 py-3 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pays.length === 0 && (
                  <tr>
                    <td colSpan="7" className="text-center py-8 text-slate-400">ยังไม่มีบัญชีเงินสดหรือธนาคาร</td>
                  </tr>
                )}
                {pays.map((p) => (
                  <tr key={p.id} className={`hover:bg-slate-50 ${p.is_active ? '' : 'opacity-50'}`}>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      <span className="inline-flex items-center gap-2">
                        {p.kind === 'cash' ? (
                          <Wallet className="h-4 w-4 text-amber-600 shrink-0" />
                        ) : (
                          <Landmark className="h-4 w-4 text-[#1E88E5] shrink-0" />
                        )}
                        <span>{p.display_name}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">{p.kind === 'cash' ? 'เงินสด' : 'ธนาคาร'}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{p.bank_name || '-'}</td>
                    <td className="px-4 py-3 font-mono whitespace-nowrap">{p.account_no || '-'}</td>
                    <td className="px-4 py-3 font-mono font-semibold text-[#1E88E5] whitespace-nowrap">{p.account_code}</td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-semibold ${
                          p.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {p.is_active ? 'ใช้งาน' : 'ปิดใช้งาน'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => requireWrite(profile?.role, 'accounting') && setPayForm({ ...emptyPay, ...p })}
                        className="text-[#1E88E5] hover:underline font-semibold cursor-pointer"
                      >
                        แก้ไข
                      </button>
                      {!p.is_active ? (
                        <button
                          type="button"
                          onClick={() => run('pay', () => savePaymentAccount({ id: p.id, is_active: true }), 'เปิดใช้งานแล้ว')}
                          className="text-emerald-700 hover:underline font-semibold cursor-pointer"
                        >
                          เปิดใช้งาน
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () =>
                            (await confirmDanger('ปิดใช้งานบัญชีนี้?')) &&
                            run('pay', () => deactivatePaymentAccount(p.id), 'ปิดใช้งานแล้ว')
                          }
                          className="text-rose-600 hover:underline font-semibold cursor-pointer"
                        >
                          ปิดใช้งาน
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {showCoa && (
        <AccountFormModal
          account={{ account_category: 'Asset' }}
          onClose={() => setShowCoa(false)}
          onSuccess={() => {
            setShowCoa(false)
            load()
            setMsg({ text: 'เพิ่มบัญชีใน COA แล้ว เลือกใช้ได้ทันที', type: 'success' })
          }}
        />
      )}
    </div>
  )
}
