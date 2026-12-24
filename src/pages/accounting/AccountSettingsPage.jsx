import { confirmDialog, confirmDanger } from '../../lib/confirmDialog'
import { rowClick } from '../../lib/rowClick'
import { useState, useEffect, useCallback, useMemo } from 'react'
import {
  Settings, Plus, Search, CheckCircle2, AlertCircle, Landmark, Wallet, ShoppingCart,
  Receipt, Percent, TrendingUp, Save, BookOpen,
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
import PageHeader from '../../components/common/PageHeader'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import CompanyProfileForm from './CompanyProfileForm'
import Button from '../../components/common/Button'
import StatusBadge from '../../components/common/StatusBadge'
import StatusTabs from '../../components/common/StatusTabs'
import { toast } from '../../lib/toast'

const accOpt = (a) => ({
  value: a.id,
  label: a.account_name_th || a.account_code,
  badge: a.account_code,
  keywords: `${a.account_code} ${a.account_name_th || ''}`,
})

const inputCls = 'erp-field'
const emptyPay = { kind: 'bank', display_name: '', bank_name: '', account_no: '', account_id: '' }

const ROLE_GROUPS = [
  {
    id: 'sales',
    title: 'งานขายและลูกหนี้ (AR)',
    desc: 'บัญชีที่ใช้ลงรายการอัตโนมัติเมื่อออกใบวางบิล (BL), ใบกำกับภาษี (INV) และใบลดหนี้ (CN)',
    Icon: TrendingUp,
    tone: 'sky',
    keys: ['ar_trade', 'revenue_project', 'revenue_product', 'revenue_legacy'],
  },
  {
    id: 'purchasing',
    title: 'จัดซื้อและเจ้าหนี้ (AP)',
    desc: 'บัญชีที่ใช้เมื่อตรวจรับของเข้าคลัง (GR), บันทึกเจ้าหนี้, มัดจำจ่ายล่วงหน้า และประกันผลงาน',
    Icon: ShoppingCart,
    tone: 'amber',
    keys: ['ap_trade', 'advance_deposit', 'retention_payable'],
  },
  {
    id: 'tax',
    title: 'ภาษี VAT และ WHT',
    desc: 'บัญชีพักภาษีซื้อ-ภาษีขาย และภาษีหัก ณ ที่จ่ายสำหรับยื่นแบบ ภ.พ.30 / ภ.ง.ด.3 / ภ.ง.ด.53',
    Icon: Percent,
    tone: 'purple',
    keys: ['input_vat', 'output_vat', 'output_vat_undue', 'wht_receivable', 'wht_payable_pnd3', 'wht_payable_pnd53'],
  },
  {
    id: 'expense',
    title: 'ค่าใช้จ่ายและเงินสำรองจ่าย',
    desc: 'บัญชีค่าใช้จ่ายเริ่มต้นเมื่อสร้างบิล EXP, วัสดุที่เบิกใช้สำนักงาน และยอดค้างคืนเงินสำรองจ่ายให้พนักงาน',
    Icon: Receipt,
    tone: 'emerald',
    keys: ['default_expense', 'office_supplies_expense', 'employee_advance_payable'],
  },
  {
    id: 'opening',
    title: 'ยอดยกมา',
    desc: 'บัญชีคู่ของยอดยกมาลูกหนี้ เจ้าหนี้ และยอดตั้งต้นวัสดุ',
    Icon: BookOpen,
    tone: 'sky',
    keys: ['opening_balance_equity'],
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
  office_supplies_expense: 'ใช้ลงบัญชีเมื่ออนุมัติใบเบิกของไปใช้สำนักงาน',
  ar_trade: 'ยอดลูกหนี้ค้างรับเมื่อออกใบวางบิล / ใบแจ้งหนี้ลูกค้า',
  wht_receivable: 'ภาษีที่ลูกค้าหัก ณ ที่จ่ายไว้เมื่อชำระเงินให้บริษัท',
  output_vat: 'VAT ขาย 7% ที่ถึงกำหนดนำส่งเมื่อออกใบกำกับภาษี',
  output_vat_undue: 'VAT ขายที่ยังไม่ถึงกำหนดชำระ (กรณีออกใบวางบิลก่อนรับเงิน)',
  revenue_legacy: 'รายได้จากใบวางบิลระบบเดิม (ก่อนแยกประเภทโครงการ/สินค้า)',
  revenue_project: 'รายได้จากงานโครงการรับเหมา / ติดตั้งระบบโซลาร์',
  revenue_product: 'รายได้จากการขายสินค้า / อุปกรณ์โดยตรง',
  opening_balance_equity: 'บัญชีส่วนของเจ้าของที่รับอีกฝั่งของยอดยกมา (ไม่เข้ารายได้)',
}

const CATEGORY_BADGE = {
  Asset: 'bg-sky-50 text-sky-700 border-sky-200',
  Liability: 'bg-amber-50 text-amber-800 border-amber-200',
  Equity: 'bg-purple-50 text-purple-800 border-purple-200',
  Revenue: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Expense: 'bg-rose-50 text-rose-700 border-rose-200',
}

const CATEGORY_TH = { Asset: 'สินทรัพย์', Liability: 'หนี้สิน', Revenue: 'รายได้', Expense: 'ค่าใช้จ่าย' }

export default function AccountSettingsPage() {
  const { profile } = useAuth()
  const [accounts, setAccounts] = useState([])
  const [roles, setRoles] = useState({})
  const [draft, setDraft] = useState({})
  const [pays, setPays] = useState([])
  const [payForm, setPayForm] = useState(null)
  const [showCoa, setShowCoa] = useState(false)
  const [busy, setBusy] = useState('')

  const [mainTab, setMainTab] = useState('roles') // 'roles' | 'payments' | 'company'
  const [groupFilter, setGroupFilter] = useState('ALL')
  const [onlyUnconfigured, setOnlyUnconfigured] = useState(false)
  const [roleSearch, setRoleSearch] = useState('')
  const [loadError, setLoadError] = useState('')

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
      setLoadError('')
    } catch (e) {
      toast(e.message || 'โหลดข้อมูลไม่สำเร็จ', 'error')
      setLoadError(loadErrorOf({ error: e }))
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
      toast(okText, 'success')
      await load()
    } catch (e) {
      toast(e.message || 'บันทึกไม่สำเร็จ', 'error')
    } finally {
      setBusy('')
    }
  }

  const saveRole = async (def) => {
    const acc = accounts.find((a) => a.id === draft[def.key])
    const err = validateRoleAssignment(def.key, acc)
    if (err) return toast(err, 'error')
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
      return toast('กรุณาระบุชื่อแสดงและเลือกบัญชี COA', 'error')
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
    <div className="space-y-3 pb-12 text-slate-900 dark:text-slate-100">
      <PageHeader
        icon={Settings}
        title="ตั้งค่าบัญชี"
        subtitle="กำหนดผังบัญชีที่เอกสารแต่ละประเภทลงอัตโนมัติ และบัญชีเงินสด/ธนาคารของบริษัท"
        actions={
          <Button
            variant="secondary"
            icon={<BookOpen className="h-4 w-4" />}
            onClick={() => requireWrite(profile?.role, 'accounting') && setShowCoa(true)}
          >
            เพิ่มรหัสบัญชีใหม่
          </Button>
        }
      />
      <LoadError error={loadError} onRetry={load} />

      {/* แท็บหลัก + สรุปสถานะการตั้งค่า */}
      <StatusTabs
        value={mainTab}
        onChange={setMainTab}
        items={[
          { key: 'roles', label: 'ผูกบัญชีตามบทบาท', count: ROLE_DEFS.length },
          { key: 'payments', label: 'บัญชีเงินสด/ธนาคาร', count: pays.length },
          { key: 'company', label: 'ข้อมูลบริษัท' },
        ]}
        summary={
          <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4 text-emerald-600" /> ตั้งค่าแล้ว <b>{configuredCount}/{ROLE_DEFS.length}</b></span>
            <span className="inline-flex items-center gap-1.5"><Landmark className="h-4 w-4 text-sky-600" /> เงินสด/ธนาคารที่ใช้งาน <b>{activePayCount}/{pays.length}</b></span>
          </span>
        }
      />

      {mainTab === 'company' && <CompanyProfileForm canWrite={() => requireWrite(profile?.role, 'accounting')} />}

      {/* TAB 1: Grouped Account Roles */}
      {mainTab === 'roles' && (
        <div className="space-y-3">
          {/* Filter & Search Toolbar */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <StatusTabs
              value={groupFilter}
              onChange={setGroupFilter}
              items={[
                { key: 'ALL', label: 'ทุกหมวด', count: ROLE_DEFS.length },
                ...ROLE_GROUPS.map((g) => ({ key: g.id, label: g.title.split(' (')[0], count: g.keys.length })),
              ]}
            />
            <button
              type="button"
              aria-pressed={onlyUnconfigured}
              onClick={() => setOnlyUnconfigured((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-sm font-semibold transition cursor-pointer ${
                onlyUnconfigured
                  ? 'border-amber-500 bg-amber-500 text-slate-950'
                  : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
              }`}
            >
              <AlertCircle className="h-4 w-4" /> ยังไม่ได้ตั้งค่า ({missingCount})
            </button>
            <div className="relative ml-auto min-w-[220px] flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={roleSearch}
                onChange={(e) => setRoleSearch(e.target.value)}
                placeholder="ค้นหาบทบาทหรือรหัสบัญชี..."
                className="erp-field pl-9"
              />
            </div>
          </div>

          {visibleGroups.length === 0 ? (
            <div className="erp-empty rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              ไม่พบบทบาทบัญชีตามเงื่อนไขที่เลือก
            </div>
          ) : (
            visibleGroups.map((group) => {
              const GroupIcon = group.Icon
              return (
                <section key={group.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  <div className="px-3 py-1.5 border-b border-slate-200 bg-slate-50/80 dark:border-slate-700 dark:bg-slate-800/60">
                    <div className="flex items-center gap-2.5">
                      <GroupIcon className="h-4 w-4 shrink-0 text-[#1E88E5]" />
                      <h2 className="shrink-0 text-sm font-semibold text-slate-700 dark:text-slate-200">{group.title}</h2>
                      <p className="hidden min-w-0 truncate text-xs text-slate-500 md:block dark:text-slate-400" title={group.desc}>{group.desc}</p>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {group.items.map((def) => {
                      const isConfigured = Boolean(roles[def.key])
                      const isDirty = Boolean(draft[def.key]) && draft[def.key] !== roles[def.key]
                      const catCls = CATEGORY_BADGE[def.category] || 'bg-slate-100 text-slate-700 border-slate-200'

                      return (
                        <div
                          key={def.key}
                          className="px-3 py-1.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition flex flex-col lg:flex-row lg:items-center justify-between gap-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{def.label}</span>
                              <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${catCls}`}>
                                {CATEGORY_TH[def.category] || def.category}
                              </span>
                              <span className="inline-flex items-center text-xs font-mono font-semibold text-slate-600">
                                แนะนำ: {def.defaultCode}
                              </span>
                              {!isConfigured && (
                                <span className="inline-flex items-center rounded-md bg-amber-100 text-amber-800 px-2 py-0.5 text-xs font-bold">
                                  ยังไม่ได้ตั้งค่า
                                </span>
                              )}
                              {isDirty && (
                                <span className="inline-flex items-center rounded-md bg-sky-100 text-sky-800 px-2 py-0.5 text-xs font-bold">
                                  ยังไม่บันทึก
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400">{ROLE_HINTS[def.key]}</p>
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
                            <Button
                              className="shrink-0"
                              onClick={() => saveRole(def)}
                              loading={busy === def.key}
                              disabled={busy === def.key || !draft[def.key] || draft[def.key] === roles[def.key]}
                              icon={<Save className="h-4 w-4" />}
                            >
                              บันทึก
                            </Button>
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
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="px-3 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 dark:border-slate-700">
            <div>
              <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200"><Landmark className="h-4 w-4 text-slate-400" /> บัญชีเงินสด/ธนาคารของบริษัท</h2>
              <p className="text-xs text-slate-500">ใช้เลือกช่องทางรับเงิน-จ่ายเงินในหน้าเอกสารขาย (INV/CN) และค่าใช้จ่าย (EXP/PAY)</p>
            </div>
            <Button
              icon={<Plus className="h-4 w-4" />}
              onClick={() => requireWrite(profile?.role, 'accounting') && setPayForm({ ...emptyPay })}
            >
              เพิ่มบัญชี
            </Button>
          </div>

          {payForm && (
            <div className="p-3 border-b border-slate-200 bg-slate-50/80 dark:border-slate-700 dark:bg-slate-800/60 grid grid-cols-1 md:grid-cols-5 gap-3 text-sm items-end">
              <div>
                <label className="erp-label">ประเภท</label>
                <select value={payForm.kind} onChange={setPay('kind')} className={inputCls}>
                  <option value="bank">ธนาคาร</option>
                  <option value="cash">เงินสด</option>
                </select>
              </div>
              <div>
                <label className="erp-label">ชื่อแสดง *</label>
                <input value={payForm.display_name} onChange={setPay('display_name')} placeholder="เช่น กสิกรไทย กระแสรายวัน" className={inputCls} />
              </div>
              <div>
                <label className="erp-label">ธนาคาร</label>
                <input disabled={payForm.kind === 'cash'} value={payForm.bank_name || ''} onChange={setPay('bank_name')} className={inputCls} />
              </div>
              <div>
                <label className="erp-label">เลขบัญชี</label>
                <input disabled={payForm.kind === 'cash'} value={payForm.account_no || ''} onChange={setPay('account_no')} className={inputCls} />
              </div>
              <div>
                <label className="erp-label">รหัสบัญชี (หมวดสินทรัพย์) *</label>
                <SearchableSelect value={payForm.account_id} onChange={(v) => setPayForm((f) => ({ ...f, account_id: v }))} options={assetOptions} />
              </div>
              <div className="md:col-span-5 flex justify-end gap-2 pt-1">
                <Button variant="secondary" onClick={() => setPayForm(null)}>
                  ยกเลิก
                </Button>
                <Button onClick={submitPay} loading={busy === 'pay'} disabled={busy === 'pay'} icon={<Save className="h-4 w-4" />}>
                  บันทึก
                </Button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full table-auto text-sm text-left text-slate-600">
              <thead className="erp-thead whitespace-nowrap">
                <tr>
                  <th className="px-3 py-2">ชื่อแสดง</th>
                  <th className="px-3 py-2">ประเภท</th>
                  <th className="px-3 py-2">ธนาคาร</th>
                  <th className="px-3 py-2">เลขบัญชี</th>
                  <th className="px-3 py-2">รหัสบัญชี</th>
                  <th className="px-3 py-2 text-center">สถานะ</th>
                  <th className="px-3 py-2 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pays.length === 0 && (
                  <tr>
                    <td colSpan="7" className="erp-empty">ยังไม่มีบัญชีเงินสดหรือธนาคาร</td>
                  </tr>
                )}
                {pays.map((p) => (
                  <tr key={p.id} className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 ${p.is_active ? '' : 'bg-rose-50/60 dark:bg-rose-950/20'}`} {...rowClick(() => requireWrite(profile?.role, 'accounting') && setPayForm({ ...emptyPay, ...p }))}>
                    <td className="px-3 py-1.5 font-semibold text-slate-900 dark:text-slate-100">
                      <span className="inline-flex items-center gap-2">
                        {p.kind === 'cash' ? (
                          <Wallet className="h-4 w-4 text-amber-600 shrink-0" />
                        ) : (
                          <Landmark className="h-4 w-4 text-[#1E88E5] shrink-0" />
                        )}
                        <span>{p.display_name}</span>
                      </span>
                    </td>
                    <td className="px-3 py-1.5 whitespace-nowrap">{p.kind === 'cash' ? 'เงินสด' : 'ธนาคาร'}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap">{p.bank_name || '-'}</td>
                    <td className="px-3 py-1.5 font-mono whitespace-nowrap">{p.account_no || '-'}</td>
                    <td className="px-3 py-1.5 font-mono font-semibold text-[#1E88E5] whitespace-nowrap">{p.account_code}</td>
                    <td className="px-3 py-1.5 text-center whitespace-nowrap">
                      <StatusBadge group={p.is_active ? 'success' : 'danger'} label={p.is_active ? 'ใช้งาน' : 'ปิดใช้งาน'} />
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums whitespace-nowrap space-x-2">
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
            toast('เพิ่มบัญชีใน COA แล้ว เลือกใช้ได้ทันที', 'success')
          }}
        />
      )}
    </div>
  )
}
