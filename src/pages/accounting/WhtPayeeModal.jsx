import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import { ensureContactIdForEntity } from '../../lib/contactsSync'
import { toast } from '../../lib/toast'
import { isValidTaxId } from '../../lib/whtPayee'
import Modal from '../../components/common/Modal'
import Button from '../../components/common/Button'

const INPUT = 'mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm font-normal outline-none focus:border-[#00AEEF] dark:border-slate-700 dark:bg-slate-800'
const digits = (value, max) => value.replace(/\D/g, '').slice(0, max)

// Completes the payee of one WHT document: saved to the contact and to every line in `ids`.
export default function WhtPayeeModal({ row, ids, onClose, onSaved }) {
  const [name, setName] = useState(row.payee.name)
  const [taxId, setTaxId] = useState(row.payee.taxId)
  const [branch, setBranch] = useState(row.payee.branchCode)
  const [address, setAddress] = useState(row.payee.address)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const save = async (e) => {
    e.preventDefault()
    const clean = { name: name.trim(), address: address.trim(), branch: branch || '00000' }
    if (!clean.name || !isValidTaxId(taxId) || !clean.address) {
      setError('กรอกชื่อ เลขผู้เสียภาษี 13 หลัก และที่อยู่ให้ครบ')
      return
    }
    setSaving(true)
    setError('')
    try {
      const contactId = await ensureContactIdForEntity(
        { id: row.contact_id || undefined, vendor_name: clean.name, tax_id: taxId, address: clean.address, branch_code: clean.branch },
        'vendor'
      )
      if (!contactId) throw new Error('สร้างรายชื่อผู้ติดต่อไม่สำเร็จ')
      // select() so a write blocked by RLS is reported instead of passing silently
      const contact = await supabase.from('contacts')
        // the Contacts form reads registered_address first and writes it back over address
        .update({ tax_id: taxId, branch_code: clean.branch, address: clean.address, registered_address: clean.address })
        .eq('id', contactId).select('id')
      if (contact.error || !contact.data?.length) throw new Error(`บันทึกผู้ติดต่อไม่สำเร็จ: ${contact.error?.message || 'ไม่มีสิทธิ์แก้ไข'}`)
      const tax = await supabase.from('tax_records')
        .update({ contact_id: contactId, recipient_name: clean.name, recipient_tax_id: taxId, recipient_branch: clean.branch, recipient_address: clean.address })
        .in('id', ids).select('id')
      if (tax.error || !tax.data?.length) throw new Error(`บันทึกรายการภาษีไม่สำเร็จ: ${tax.error?.message || 'ไม่มีสิทธิ์แก้ไข'}`)
      toast(`บันทึกข้อมูลผู้รับเงิน ${row.document_no} แล้ว`)
      await onSaved()
      onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal size="md" onClose={onClose} label="ข้อมูลผู้รับเงิน">
      <form onSubmit={save} className="space-y-3 p-5 text-sm">
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">ข้อมูลผู้รับเงิน · {row.document_no}</h2>
        {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-semibold text-rose-700">{error}</div>}
        <label className="block font-semibold">ชื่อ
          <input value={name} onChange={(e) => setName(e.target.value)} className={INPUT} />
        </label>
        <div className="grid grid-cols-3 gap-2">
          <label className="col-span-2 block font-semibold">เลขประจำตัวผู้เสียภาษี
            <input inputMode="numeric" value={taxId} onChange={(e) => setTaxId(digits(e.target.value, 13))} className={`${INPUT} font-mono`} />
          </label>
          <label className="block font-semibold">สาขา
            <input inputMode="numeric" value={branch} onChange={(e) => setBranch(digits(e.target.value, 5))} className={`${INPUT} font-mono`} />
          </label>
        </div>
        <label className="block font-semibold">ที่อยู่
          <textarea rows={3} value={address} onChange={(e) => setAddress(e.target.value)} className={`${INPUT} resize-none`} />
        </label>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>ปิด</Button>
          <Button type="submit" disabled={saving}>{saving ? 'กำลังบันทึก...' : 'บันทึก'}</Button>
        </div>
      </form>
    </Modal>
  )
}
