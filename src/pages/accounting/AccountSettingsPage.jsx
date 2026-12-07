import { confirmDialog, confirmDanger } from '../../lib/confirmDialog'
import { useState, useEffect, useCallback } from 'react'
import { Settings, Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import SearchableSelect from '../../components/SearchableSelect'
import { AccountFormModal } from './ChartOfAccountsPage'
import {
  ROLE_DEFS, fetchAccountRoles, saveAccountRole, validateRoleAssignment,
  fetchPaymentAccounts, savePaymentAccount, deactivatePaymentAccount,
} from '../../lib/accountRoles'
import { useAuth } from '../../context/AuthContext'
import { requireWrite } from '../../lib/permissions'

const accOpt = (a) => ({
  value: a.id,
  label: a.account_name_th || a.account_code,
  badge: a.account_code,
  keywords: `${a.account_code} ${a.account_name_th || ''}`,
})
const inputCls = 'w-full px-2.5 py-1.5 border border-steel-300 rounded-lg text-xs bg-white'
const emptyPay = { kind: 'bank', display_name: '', bank_name: '', account_no: '', account_id: '' }

export default function AccountSettingsPage() {
  const { profile } = useAuth()
  const [accounts, setAccounts] = useState([])
  const [roles, setRoles] = useState({}) // role_key -> account_id (saved)
  const [draft, setDraft] = useState({}) // role_key -> account_id (edited)
  const [pays, setPays] = useState([])
  const [payForm, setPayForm] = useState(null)
  const [showCoa, setShowCoa] = useState(false)
  const [msg, setMsg] = useState({ text: '', type: '' })
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    try {
      const [{ data, error }, r, p] = await Promise.all([
        supabase.from('chart_of_accounts').select('id, account_code, account_name_th, account_category, is_active').order('account_code'),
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

  useEffect(() => { load() }, [load])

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
      ? '\nเปลี่ยนบัญชีนี้ขณะมีใบวางบิลค้างอยู่ จะทำให้ยอดค้างอยู่บัญชีเดิม ควรเปลี่ยนตอนไม่มีใบวางบิลค้าง' : ''
    if (!await confirmDialog(`เอกสารใหม่จะลงบัญชีนี้ เอกสารเก่าไม่เปลี่ยน ยอดจะแยกหลายบัญชี${billWarn}\nยืนยันบันทึก?`)) return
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
      is_active: payForm.is_active ?? true, // keep existing state on edit
    }
    run('pay', async () => { await savePaymentAccount(row); setPayForm(null) }, 'บันทึกบัญชีเงินสด/ธนาคารแล้ว')
  }

  const assetOptions = accounts.filter((a) => a.is_active && a.account_category === 'Asset').map(accOpt)
  const setPay = (k) => (e) => setPayForm((f) => ({ ...f, [k]: e.target.value }))

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 bg-white p-4 rounded-xl border border-steel-200 shadow-sm">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700"><Settings className="h-4 w-4" /></span>
        <div>
          <h1 className="text-xl font-bold text-ink">ตั้งค่าบัญชี</h1>
          <p className="text-xs text-steel-500">กำหนดบัญชี COA ของแต่ละบทบาท และบัญชีเงินสด/ธนาคารของบริษัท</p>
        </div>
      </div>

      {msg.text && (
        <div className={`p-3 rounded-lg text-xs font-semibold flex justify-between ${msg.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
          <span>{msg.text}</span>
          <button onClick={() => setMsg({ text: '', type: '' })}>ปิด</button>
        </div>
      )}

      <section className="bg-white rounded-xl border border-steel-200 shadow-sm">
        <h2 className="p-3.5 border-b border-steel-200 font-bold text-sm text-ink">บทบาทบัญชี</h2>
        <table className="w-full text-xs text-left">
          <thead className="bg-steel-50 text-steel-700 font-bold">
            <tr><th className="px-4 py-2">บทบาท</th><th className="px-4 py-2 w-[380px]">บัญชี COA</th><th className="px-4 py-2 w-24" /></tr>
          </thead>
          <tbody className="divide-y divide-steel-100">
            {ROLE_DEFS.map((def) => (
              <tr key={def.key}>
                <td className="px-4 py-2 font-semibold text-ink">{def.label} <span className="text-[10px] text-steel-400">({def.category})</span>
                  {!roles[def.key] && <span className="ml-2 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">ยังไม่ได้ตั้งค่า</span>}
                </td>
                <td className="px-4 py-2">
                  <SearchableSelect
                    value={draft[def.key] || ''}
                    onChange={(v) => setDraft((d) => ({ ...d, [def.key]: v }))}
                    options={accounts.filter((a) => a.is_active && a.account_category === def.category).map(accOpt)}
                  />
                </td>
                <td className="px-4 py-2">
                  <button
                    onClick={() => saveRole(def)}
                    disabled={busy === def.key || !draft[def.key] || draft[def.key] === roles[def.key]}
                    className="px-3 py-1.5 bg-sky-700 text-white rounded-lg font-bold disabled:opacity-40 cursor-pointer"
                  >บันทึก</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="bg-white rounded-xl border border-steel-200 shadow-sm">
        <div className="p-3.5 border-b border-steel-200 flex items-center justify-between">
          <h2 className="font-bold text-sm text-ink">บัญชีเงินสด / ธนาคาร</h2>
          <div className="flex gap-2">
            <button onClick={() => requireWrite(profile?.role, 'accounting') && setShowCoa(true)} className="px-3 py-1.5 border border-steel-300 rounded-lg text-xs font-semibold cursor-pointer">เพิ่มบัญชีใหม่ใน COA</button>
            <button onClick={() => requireWrite(profile?.role, 'accounting') && setPayForm({ ...emptyPay })} className="flex items-center gap-1 px-3 py-1.5 bg-sky-700 text-white rounded-lg text-xs font-bold cursor-pointer">
              <Plus className="h-3.5 w-3.5" />เพิ่มบัญชี
            </button>
          </div>
        </div>

        {payForm && (
          <div className="p-4 border-b border-steel-200 bg-steel-50/60 grid grid-cols-1 md:grid-cols-5 gap-3 text-xs items-end">
            <div>
              <label className="font-bold block mb-1">ประเภท</label>
              <select value={payForm.kind} onChange={setPay('kind')} className={inputCls}>
                <option value="bank">ธนาคาร</option>
                <option value="cash">เงินสด</option>
              </select>
            </div>
            <div><label className="font-bold block mb-1">ชื่อแสดง *</label><input value={payForm.display_name} onChange={setPay('display_name')} className={inputCls} /></div>
            <div><label className="font-bold block mb-1">ธนาคาร</label><input disabled={payForm.kind === 'cash'} value={payForm.bank_name || ''} onChange={setPay('bank_name')} className={inputCls} /></div>
            <div><label className="font-bold block mb-1">เลขบัญชี</label><input disabled={payForm.kind === 'cash'} value={payForm.account_no || ''} onChange={setPay('account_no')} className={inputCls} /></div>
            <div>
              <label className="font-bold block mb-1">บัญชี COA (หมวด Asset) *</label>
              <SearchableSelect value={payForm.account_id} onChange={(v) => setPayForm((f) => ({ ...f, account_id: v }))} options={assetOptions} />
            </div>
            <div className="md:col-span-5 flex justify-end gap-2">
              <button onClick={() => setPayForm(null)} className="px-3 py-1.5 border border-steel-300 rounded-lg cursor-pointer">ยกเลิก</button>
              <button onClick={submitPay} disabled={busy === 'pay'} className="px-4 py-1.5 bg-sky-700 text-white rounded-lg font-bold disabled:opacity-50 cursor-pointer">บันทึก</button>
            </div>
          </div>
        )}

        <table className="w-full text-xs text-left">
          <thead className="bg-steel-50 text-steel-700 font-bold">
            <tr>
              <th className="px-4 py-2">ชื่อแสดง</th><th className="px-4 py-2">ประเภท</th><th className="px-4 py-2">ธนาคาร</th>
              <th className="px-4 py-2">เลขบัญชี</th><th className="px-4 py-2">รหัส COA</th><th className="px-4 py-2">สถานะ</th><th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-steel-100">
            {pays.length === 0 && <tr><td colSpan="7" className="text-center py-6 text-steel-400">ยังไม่มีบัญชี</td></tr>}
            {pays.map((p) => (
              <tr key={p.id} className={p.is_active ? '' : 'opacity-50'}>
                <td className="px-4 py-2 font-semibold text-ink">{p.display_name}</td>
                <td className="px-4 py-2">{p.kind === 'cash' ? 'เงินสด' : 'ธนาคาร'}</td>
                <td className="px-4 py-2">{p.bank_name || '-'}</td>
                <td className="px-4 py-2 font-mono">{p.account_no || '-'}</td>
                <td className="px-4 py-2 font-mono text-sky-800">{p.account_code}</td>
                <td className="px-4 py-2">{p.is_active ? 'ใช้งาน' : 'ปิดใช้งาน'}</td>
                <td className="px-4 py-2 whitespace-nowrap">
                  <button onClick={() => requireWrite(profile?.role, 'accounting') && setPayForm({ ...emptyPay, ...p })} className="text-sky-700 font-semibold mr-3 cursor-pointer">แก้ไข</button>
                  {!p.is_active && (
                    <button
                      onClick={() => run('pay', () => savePaymentAccount({ id: p.id, is_active: true }), 'เปิดใช้งานแล้ว')}
                      className="text-emerald-700 font-semibold cursor-pointer"
                    >เปิดใช้งาน</button>
                  )}
                  {p.is_active && (
                    <button
                      onClick={async () => await confirmDanger('ปิดใช้งานบัญชีนี้?') && run('pay', () => deactivatePaymentAccount(p.id), 'ปิดใช้งานแล้ว')}
                      className="text-rose-600 font-semibold cursor-pointer"
                    >ปิดใช้งาน</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {showCoa && (
        <AccountFormModal
          account={{ account_category: 'Asset' }}
          onClose={() => setShowCoa(false)}
          onSuccess={() => { setShowCoa(false); load(); setMsg({ text: 'เพิ่มบัญชีใน COA แล้ว เลือกใช้ได้ทันที', type: 'success' }) }}
        />
      )}
    </div>
  )
}
