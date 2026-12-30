import { useEffect, useState } from 'react'
import { Save } from 'lucide-react'
import Button from '../../components/common/Button'
import { useFileUrl } from '../../components/R2Image'
import { discardFile, uploadFile, ACCEPT_IMAGES } from '../../lib/files'
import { digitsInput } from '../../lib/taxId'
import { fromRow, getCompanyProfile, saveCompanyProfile, validateCompanyProfile, normalizeTaxId } from '../../lib/companyProfile'
import { toast } from '../../lib/toast'

function ImageField({ label, fileKey, onChange }) {
  const { url } = useFileUrl(fileKey)
  const [busy, setBusy] = useState(false)
  const pick = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    try {
      onChange((await uploadFile(file, 'company')).r2Key)
    } catch (err) {
      toast(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <span className="erp-label">{label}</span>
      <div className="flex items-center gap-3">
        {fileKey && url && <img src={url} alt={label} className="h-16 max-w-[10rem] rounded border border-slate-200 bg-white object-contain dark:border-slate-700" />}
        <input type="file" accept={ACCEPT_IMAGES} onChange={pick} disabled={busy} aria-label={label} className="text-sm" />
        {fileKey && <button type="button" className="text-sm text-rose-600 cursor-pointer" onClick={() => onChange(null)}>เอารูปออก</button>}
      </div>
    </div>
  )
}

export default function CompanyProfileForm({ canWrite }) {
  const [f, setF] = useState(null)
  const [saved, setSaved] = useState(null)
  const [errors, setErrors] = useState([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    getCompanyProfile()
      .then((p) => { setF(p); setSaved(p) })
      .catch((err) => { setF(fromRow(null)); setErrors([`โหลดข้อมูลบริษัทไม่สำเร็จ (รัน migration 146 แล้วหรือยัง): ${err.message}`]) })
  }, [])

  if (!f) return <p className="erp-empty">กำลังโหลดข้อมูล...</p>
  const set = (patch) => setF((x) => ({ ...x, ...patch }))

  const save = async (e) => {
    e.preventDefault()
    if (!canWrite()) return
    const errs = validateCompanyProfile(f)
    setErrors(errs)
    if (errs.length) return
    setSaving(true)
    try {
      const next = await saveCompanyProfile(f)
      // old images are removed only after the row points at the new ones
      discardFile(saved?.signatureKey, next.signatureKey)
      discardFile(saved?.stampKey, next.stampKey)
      setF(next)
      setSaved(next)
      toast('บันทึกข้อมูลบริษัทแล้ว', 'success')
    } catch (err) {
      setErrors([err.message])
    } finally {
      setSaving(false)
    }
  }

  const input = (label, key, props = {}, span = '') => (
    <label className={span}>
      <span className="erp-label">{label}</span>
      <input className="erp-field w-full" value={f[key] || ''} onChange={(e) => set({ [key]: e.target.value })} {...props} />
    </label>
  )

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <p className="text-slate-500 dark:text-slate-400">ข้อมูลนี้แสดงบนเอกสารพิมพ์ทุกใบ รวมถึงหนังสือรับรองหัก ณ ที่จ่าย (50 ทวิ) ช่องที่เว้นว่างจะไม่แสดง</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {input('ชื่อบริษัท (ตามหนังสือรับรอง) *', 'name', {}, 'sm:col-span-2')}
        {input('เลขประจำตัวผู้เสียภาษี 13 หลัก', 'taxId', { inputMode: 'numeric', onChange: (e) => set({ taxId: digitsInput(e.target.value, 13) }), onBlur: () => set({ taxId: normalizeTaxId(f.taxId) }) })}
        {input('รหัสสาขา (สำนักงานใหญ่ = 00000)', 'branchCode', { inputMode: 'numeric', onChange: (e) => set({ branchCode: digitsInput(e.target.value, 5) }) })}
        {input('ที่อยู่', 'address', {}, 'sm:col-span-2 lg:col-span-3')}
        {input('รหัสไปรษณีย์', 'postcode', { inputMode: 'numeric', onChange: (e) => set({ postcode: digitsInput(e.target.value, 5) }) })}
        {input('โทรศัพท์', 'phone')}
        {input('ชื่อผู้มีอำนาจลงนาม', 'signerName', {}, 'lg:col-span-2')}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <ImageField label="รูปลายเซ็นผู้ลงนาม" fileKey={f.signatureKey} onChange={(signatureKey) => set({ signatureKey })} />
        <ImageField label="รูปตราประทับบริษัท" fileKey={f.stampKey} onChange={(stampKey) => set({ stampKey })} />
      </div>
      {errors.length > 0 && <ul role="alert" className="list-disc rounded-lg bg-rose-50 p-3 pl-6 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{errors.map((x) => <li key={x}>{x}</li>)}</ul>}
      <div className="flex justify-end">
        <Button type="submit" loading={saving} icon={<Save className="h-4 w-4" />}>บันทึกข้อมูลบริษัท</Button>
      </div>
    </form>
  )
}
