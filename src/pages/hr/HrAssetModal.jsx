import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import { discardUnusedFile, uploadFile } from '../../lib/files'
import CurrencyInput from '../../components/CurrencyInput'
import SearchableSelect from '../../components/SearchableSelect'
import { X, Save, Camera, Briefcase } from 'lucide-react'
import R2Image from '../../components/R2Image'
import Modal from '../../components/common/Modal'
import { localToday } from '../../lib/dates'
import { HR_ASSET_CATEGORIES, nextHrAssetCode } from '../../lib/hrUtils'

const DEFAULT_CATEGORY = 'คอมพิวเตอร์และไอที'

export default function HrAssetModal({ asset, assets = [], employees = [], onClose, onSaved }) {
  const isNew = !asset?.id
  const [form, setForm] = useState({
    asset_code: asset?.asset_code || nextHrAssetCode(DEFAULT_CATEGORY, assets.map((a) => a.asset_code)),
    asset_name: asset?.asset_name || '',
    category: asset?.category || DEFAULT_CATEGORY,
    serial_no: asset?.serial_no || '',
    assigned_to: asset?.assigned_to || '',
    purchase_date: asset?.purchase_date || localToday(),
    purchase_cost: asset?.purchase_cost ?? '',
    status: asset?.status || 'in_use',
    image_url: asset?.image_url || '',
  })
  const [autoCode, setAutoCode] = useState(isNew) // off once the user types a code; a saved asset keeps its code
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const changeCategory = (category) =>
    setForm((f) => ({ ...f, category, asset_code: autoCode ? nextHrAssetCode(category, assets.map((a) => a.asset_code)) : f.asset_code }))

  const handlePhotoUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    setError('')
    try {
      const uploaded = await uploadFile(file, 'company-assets')
      const url = uploaded.r2Key
      discardUnusedFile('company_assets', form.image_url, url)
      if (url) setForm((f) => ({ ...f, image_url: url }))
    } catch (err) {
      setError(err.message)
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  const handleSave = async (e) => {
    e.preventDefault()
    if (!form.asset_code.trim() || !form.asset_name.trim()) {
      return setError('กรุณากรอกรหัสทรัพย์สินและชื่อทรัพย์สิน')
    }
    setSaving(true)
    setError('')
    try {
      const basePayload = {
        asset_code: form.asset_code.trim(),
        asset_name: form.asset_name.trim(),
        category: form.category,
        serial_no: form.serial_no.trim() || null,
        assigned_to: form.assigned_to.trim() || null,
        purchase_date: form.purchase_date || null,
        purchase_cost: Number(form.purchase_cost || 0),
        status: form.status || 'in_use',
      }
      const extPayload = {
        ...basePayload,
        image_url: form.image_url || null,
      }

      const runSave = async (payload) => {
        if (isNew) return supabase.from('company_assets').insert(payload).select().single()
        return supabase.from('company_assets').update(payload).eq('id', asset.id).select().single()
      }

      let res = await runSave(extPayload)
      if (res.error && /column .* does not exist/i.test(res.error.message || '')) {
        res = await runSave(basePayload)
      }
      if (res.error?.code === '23505' && autoCode) {
        // someone else took the number after this form opened: read the codes again and take the next one
        const { data, error: codesError } = await supabase.from('company_assets').select('asset_code').ilike('asset_code', 'AST-%')
        if (codesError) throw codesError
        const asset_code = nextHrAssetCode(form.category, data.map((a) => a.asset_code))
        setForm((f) => ({ ...f, asset_code }))
        res = await runSave({ ...extPayload, asset_code })
      }
      if (res.error?.code === '23505') throw new Error(`รหัสทรัพย์สิน ${form.asset_code.trim()} ถูกใช้แล้ว กรุณาใช้รหัสอื่น`)
      if (res.error) throw res.error
      discardUnusedFile('company_assets', asset?.image_url, form.image_url)
      onSaved?.()
      onClose?.()
    } catch (err) {
      setError(err?.message || 'บันทึกทรัพย์สินไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal onClose={onClose} size="sm" className="overflow-hidden text-sm">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Briefcase className="h-5 w-5 text-[#1E88E5]" />
            <h3 className="text-sm font-bold text-slate-900">
              {isNew ? 'เพิ่มทรัพย์สินบริษัท / มอบหมายพนักงาน' : `แก้ไขทรัพย์สิน: ${asset.asset_code}`}
            </h3>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 space-y-3">
          {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">{error}</div>}

          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <div className="h-20 w-20 rounded-xl border border-slate-200 bg-white overflow-hidden flex items-center justify-center shrink-0">
              {form.image_url ? (
                <R2Image fileKey={form.image_url} alt={form.asset_name || 'Asset'} className="h-full w-full object-cover" />
              ) : (
                <Briefcase className="h-7 w-7 text-slate-300" />
              )}
            </div>
            <div className="space-y-1.5">
              <div className="font-semibold text-slate-700">รูปภาพทรัพย์สิน</div>
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-3 py-1.5 font-semibold text-slate-700 cursor-pointer">
                <Camera className="h-3.5 w-3.5 text-[#1E88E5]" />
                <span>{uploading ? 'กำลังอัปโหลด...' : 'อัปโหลดรูปทรัพย์สิน'}</span>
                <input type="file" accept="image/*" className="hidden" onChange={handlePhotoUpload} disabled={uploading} />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">หมวดหมู่</label>
              <select
                value={form.category}
                onChange={(e) => changeCategory(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
              >
                {!HR_ASSET_CATEGORIES.some((c) => c.name === form.category) && <option value={form.category}>{form.category}</option>}
                {HR_ASSET_CATEGORIES.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">รหัสทรัพย์สิน *</label>
              <input
                type="text"
                value={form.asset_code}
                onChange={(e) => { setAutoCode(false); setForm({ ...form, asset_code: e.target.value }) }}
                placeholder="เช่น AST-IT-02"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
              />
              {autoCode && <p className="mt-1 text-xs text-slate-500">รันเลขให้อัตโนมัติตามหมวดหมู่ พิมพ์แก้เองได้</p>}
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">ชื่อทรัพย์สิน / รุ่น *</label>
              <input
                type="text"
                value={form.asset_name}
                onChange={(e) => setForm({ ...form, asset_name: e.target.value })}
                placeholder="เช่น iPhone 15 Pro / โน้ตบุ๊ก Dell / รถกระบะ..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Serial No. / ทะเบียนรถ</label>
              <input
                type="text"
                value={form.serial_no}
                onChange={(e) => setForm({ ...form, serial_no: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">ผู้ถือครอง (พนักงาน / ทีม)</label>
              <SearchableSelect
                allowCustom
                value={form.assigned_to}
                onChange={(v) => setForm((f) => ({ ...f, assigned_to: v }))}
                onCustomChange={(v) => setForm((f) => ({ ...f, assigned_to: v }))}
                placeholder="เลือกหรือพิมพ์ชื่อผู้ถือครอง"
                options={employees.map((e) => e.full_name)}
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">วันที่ซื้อ</label>
              <input
                type="date"
                value={form.purchase_date}
                onChange={(e) => setForm({ ...form, purchase_date: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">มูลค่าซื้อ (บาท)</label>
              <CurrencyInput
                value={form.purchase_cost}
                onChange={(val) => setForm({ ...form, purchase_cost: val })}
                placeholder="ระบุมูลค่าซื้อ เช่น 35,000"
                color="sky"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-600 cursor-pointer">
              ยกเลิก
            </button>
            <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-2 font-semibold text-white cursor-pointer disabled:opacity-60">
              <Save className="h-4 w-4" />
              <span>{saving ? 'กำลังบันทึก...' : 'บันทึกทรัพย์สิน'}</span>
            </button>
          </div>
        </form>
    </Modal>
  )
}
