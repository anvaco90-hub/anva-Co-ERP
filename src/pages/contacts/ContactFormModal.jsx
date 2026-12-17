import { useState, useEffect } from 'react'
import { X, Check } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { syncContactToLegacyTables } from '../../lib/contactsSync'
import { draftCustomerPatch, findTaxIdConflict, getEntityDisplayName, requiredContactErrors } from '../../lib/contactsUtils'
import { confirmDialog } from '../../lib/confirmDialog'
import { toast } from '../../lib/toast'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import Modal from '../../components/common/Modal'
import Button from '../../components/common/Button'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'

const SECTION = 'grid grid-cols-1 gap-x-4 gap-y-3 py-4 sm:grid-cols-6'
const SECTION_TITLE = 'text-sm font-bold text-slate-900 dark:text-slate-100 sm:col-span-6'
const CHOICE = 'inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-slate-700 dark:text-slate-200'

function Field({ label, error = '', className = '', children }) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="mb-1 block font-semibold text-slate-700 dark:text-slate-300">{label}</span>
      {children}
      <FieldError error={error} />
    </label>
  )
}

/** แก้ข้อมูลลูกค้าแล้ว: ถามก่อนปรับใบเสนอราคาที่ยังเป็นฉบับร่าง ใบที่ออกแล้วคงข้อมูล ณ วันที่ออก */
async function offerDraftQuotationUpdate(before, after, customerId) {
  const { data, error } = await supabase
    .from('quotations')
    .select('id, quotation_no, customer_id, customer_name, customer_address, customer_postal_code, customer_tax_id, customer_branch')
    .eq('status', 'draft')
  if (error) throw error
  const changes = (data || [])
    .map((q) => ({ q, patch: draftCustomerPatch(q, before, after, customerId) }))
    .filter((x) => x.patch)
  if (changes.length === 0) return
  const list = changes.slice(0, 5).map((x) => `${x.q.quotation_no} "${x.q.customer_name}"`).join(', ') + (changes.length > 5 ? ' ...' : '')
  const ok = await confirmDialog(
    `มีใบเสนอราคาฉบับร่างของลูกค้ารายนี้ ${changes.length} ใบ (${list}) ปรับข้อมูลลูกค้าตามทะเบียนด้วยหรือไม่ ใบที่ออกแล้วจะไม่เปลี่ยน`,
    { title: 'ปรับใบเสนอราคาฉบับร่าง', confirmLabel: 'ปรับตาม', cancelLabel: 'ไม่ปรับ' }
  )
  if (!ok) return
  let done = 0
  for (const { q, patch } of changes) {
    // status ตรวจซ้ำตอนเขียน: ใบที่เพิ่งถูกส่งระหว่างนี้ต้องไม่ถูกแก้
    const { data: rows, error: updErr } = await supabase
      .from('quotations').update(patch).eq('id', q.id).eq('status', 'draft').select('id')
    if (!updErr && rows?.length) done += 1
  }
  if (done < changes.length) toast(`ปรับใบเสนอราคาไม่สำเร็จ ${changes.length - done} จาก ${changes.length} ใบ`, 'error')
  else toast(`ปรับใบเสนอราคาฉบับร่าง ${done} ใบเรียบร้อยแล้ว`)
}

export default function ContactFormModal({ contact = null, initialRole = 'both', onClose, onSaved }) {
  const isEdit = Boolean(contact?.id)

  const [form, setForm] = useState({
    contact_code: '',
    entity_type: 'corporate', // 'corporate' | 'individual'
    is_customer: initialRole === 'customer' || initialRole === 'both',
    is_vendor: initialRole === 'vendor' || initialRole === 'both',
    business_name: '',
    tax_id: '',
    branch_type: 'head_office', // 'head_office' | 'branch'
    branch_code: '00000',
    location_type: 'thailand', // 'thailand' | 'international'
    registered_address: '',
    postal_code: '',
    shipping_address: '',
    office_phone: '',
    fax: '',
    website: '',
    contact_person_name: '',
    contact_person_email: '',
    contact_person_mobile: '',
    credit_days: 30,
    notes: '',
    is_active: true,

    // ข้อมูลธนาคาร
    bank_name: '',
    bank_account_no: '',
    bank_account_name: '',
    branch_name: '',
    account_type: 'savings',
  })

  const [sameAsRegistered, setSameAsRegistered] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showMissing, setShowMissing] = useState(false)

  useEffect(() => {
    if (contact) {
      setForm({
        contact_code: contact.contact_code || '',
        entity_type: contact.entity_type || 'corporate',
        is_customer: Boolean(contact.is_customer),
        is_vendor: Boolean(contact.is_vendor),
        business_name: contact.business_name || contact.company_name || '',
        tax_id: contact.tax_id || '',
        branch_type: contact.branch_type === 'branch' || (contact.branch_code || '00000') !== '00000' ? 'branch' : 'head_office',
        branch_code: contact.branch_code || '00000',
        location_type: contact.location_type || 'thailand',
        registered_address: contact.registered_address || contact.address || '',
        postal_code: contact.postal_code || '',
        shipping_address: contact.shipping_address || contact.address || '',
        office_phone: contact.office_phone || contact.phone || '',
        fax: contact.fax || '',
        website: contact.website || '',
        contact_person_name: contact.contact_person_name || contact.contact_person || '',
        contact_person_email: contact.contact_person_email || contact.email || '',
        contact_person_mobile: contact.contact_person_mobile || contact.phone || '',
        credit_days: contact.credit_days ?? 30,
        notes: contact.notes || '',
        is_active: contact.is_active !== false,
        bank_name: contact.bank_name || '',
        bank_account_no: contact.bank_account_no || '',
        bank_account_name: contact.bank_account_name || '',
        branch_name: '',
        account_type: 'savings',
      })
    }
  }, [contact])

  const fieldErrors = showMissing ? requiredContactErrors(form) : {}
  const isForeign = form.location_type === 'international'

  const handleChange = (field, val) => {
    setForm((prev) => {
      const updated = { ...prev, [field]: val }
      if (field === 'registered_address' && sameAsRegistered) {
        updated.shipping_address = val
      }
      return updated
    })
  }

  const handleCopyRegisteredAddress = () => {
    setSameAsRegistered(true)
    setForm((prev) => ({ ...prev, shipping_address: prev.registered_address }))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setShowMissing(true)

    if (!form.business_name.trim()) {
      return setError('กรุณาระบุชื่อบริษัท / ชื่อร้าน / ชื่อบุคคล')
    }

    if (!form.is_customer && !form.is_vendor) {
      return setError('กรุณาเลือกบทบาทคู่ค้าอย่างน้อย 1 รายการ (เป็นลูกค้า หรือ ผู้จำหน่าย)')
    }

    if (Object.keys(requiredContactErrors(form)).length > 0) return setError('กรอกข้อมูลที่จำเป็นไม่ครบ ดูช่องสีแดง')

    setBusy(true)

    try {
      const payload = {
        contact_code: form.contact_code.trim() || null,
        entity_type: form.entity_type,
        is_customer: form.is_customer,
        is_vendor: form.is_vendor,
        business_name: form.business_name.trim(),
        company_name: form.business_name.trim(),
        tax_id: form.tax_id.trim() || null,
        branch_type: form.branch_type,
        branch_code: form.branch_type === 'head_office' ? '00000' : (form.branch_code || '00001'),
        location_type: form.location_type,
        registered_address: form.registered_address.trim() || null,
        postal_code: form.postal_code.trim() || null,
        shipping_address: form.shipping_address.trim() || form.registered_address.trim() || null,
        address: form.registered_address.trim() || null,
        office_phone: form.office_phone.trim() || null,
        phone: form.office_phone.trim() || form.contact_person_mobile.trim() || null,
        email: form.contact_person_email.trim() || null,
        fax: form.fax.trim() || null,
        website: form.website.trim() || null,
        contact_person: form.contact_person_name.trim() || null,
        contact_person_name: form.contact_person_name.trim() || null,
        contact_person_email: form.contact_person_email.trim() || null,
        contact_person_mobile: form.contact_person_mobile.trim() || null,
        credit_days: Number(form.credit_days) || 0,
        notes: form.notes.trim() || null,
        bank_name: form.bank_name.trim() || null,
        bank_account_no: form.bank_account_no.trim() || null,
        bank_account_name: form.bank_account_name.trim() || null,
        is_active: form.is_active,
      }

      // แก้ไขรายเดิมโดยไม่แตะเลขภาษี/สาขา/ชื่อ ไม่ต้องตรวจ เพื่อให้ข้อมูลเก่าที่ซ้ำอยู่แล้วยังแก้ช่องอื่นได้
      const identityChanged =
        !isEdit ||
        (contact.tax_id || null) !== payload.tax_id ||
        (contact.branch_code || '00000') !== payload.branch_code ||
        getEntityDisplayName(contact) !== payload.business_name
      if (payload.tax_id && identityChanged) {
        const { data: sameTax, error: taxErr } = await supabase.from('contacts').select('*').eq('tax_id', payload.tax_id)
        if (taxErr) throw taxErr
        const conflict = findTaxIdConflict(sameTax, { ...payload, id: contact?.id })
        if (conflict) {
          const name = getEntityDisplayName(conflict.row)
          const inactive = conflict.row.is_active === false ? ' (ปิดใช้งานอยู่)' : ''
          throw new Error(
            conflict.sameBranch
              ? `เลขผู้เสียภาษีและสาขานี้มีในทะเบียนแล้ว: "${name}"${inactive} ให้แก้ไขรายเดิมแทน`
              : `"${name}"${inactive} มีในทะเบียนแล้วคนละสาขา ให้ใส่สาขาต่อท้ายชื่อ เช่น "${name} (สาขา ${payload.branch_code})"`
          )
        }
      }

      let savedRecord = { ...payload, id: isEdit ? contact.id : undefined }

      if (isEdit) {
        const { data: updRow, error: updErr } = await supabase
          .from('contacts')
          .update(payload)
          .eq('id', contact.id)
          .select()
          .maybeSingle()
        if (updErr) throw updErr
        if (updRow) savedRecord = { ...payload, ...updRow }
      } else {
        // Auto-generate contact code if empty
        if (!payload.contact_code) {
          const prefix = payload.is_customer && !payload.is_vendor ? 'CUST' : !payload.is_customer && payload.is_vendor ? 'VEND' : 'CONT'
          payload.contact_code = `${prefix}-${Date.now().toString().slice(-4)}`
        }
        const { data: insRow, error: insErr } = await supabase
          .from('contacts')
          .insert([payload])
          .select()
          .maybeSingle()
        if (insErr) throw insErr
        if (insRow) savedRecord = { ...payload, ...insRow }
      }

      const { customerId } = await syncContactToLegacyTables(savedRecord, {
        previousName: isEdit ? (contact.business_name || contact.company_name || '') : '',
      })

      if (isEdit && savedRecord.is_customer) {
        await offerDraftQuotationUpdate(contact, savedRecord, customerId).catch((e) =>
          toast('บันทึกคู่ค้าแล้ว แต่ปรับใบเสนอราคาไม่สำเร็จ: ' + (e.message || ''), 'error')
        )
      }

      onSaved()
      onClose()
    } catch (err) {
      setError(err.message || 'บันทึกข้อมูลคู่ค้าไม่สำเร็จ')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal onClose={onClose} size="lg" labelledBy="contact-form-title" className="flex max-h-[95vh] flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-slate-300 px-5 py-3.5 dark:border-slate-600">
        <h3 id="contact-form-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
          {isEdit ? 'แก้ไขข้อมูลคู่ค้า / ผู้ติดต่อ' : 'เพิ่มคู่ค้า / ผู้ติดต่อใหม่'}
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="ปิด"
          className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <form noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col text-sm">
        <div className="min-h-0 flex-1 divide-y divide-slate-200 overflow-y-auto px-5 dark:divide-slate-700">
          <section className={SECTION}>
            <h4 className={SECTION_TITLE}>ข้อมูลหลัก</h4>
            <div className="flex flex-wrap items-center gap-x-8 gap-y-2 sm:col-span-6">
              <div role="radiogroup" aria-label="ประเภท" className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="font-semibold text-slate-700 dark:text-slate-300">ประเภท</span>
                {[
                  ['corporate', 'นิติบุคคล'],
                  ['individual', 'บุคคลธรรมดา'],
                ].map(([value, label]) => (
                  <label key={value} className={CHOICE}>
                    <input
                      type="radio"
                      name="contact-entity-type"
                      className="h-4 w-4 cursor-pointer accent-emerald-600"
                      checked={form.entity_type === value}
                      onChange={() => handleChange('entity_type', value)}
                    />
                    {label}
                  </label>
                ))}
                <label className={CHOICE}>
                  <input
                    type="checkbox"
                    className="h-4 w-4 cursor-pointer accent-emerald-600"
                    checked={isForeign}
                    onChange={(e) => handleChange('location_type', e.target.checked ? 'international' : 'thailand')}
                  />
                  ต่างประเทศ
                </label>
              </div>
              <div role="group" aria-label="บทบาท" className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="font-semibold text-slate-700 dark:text-slate-300">บทบาท *</span>
                {[
                  ['is_customer', 'ลูกค้า'],
                  ['is_vendor', 'ผู้จำหน่าย'],
                ].map(([field, label]) => (
                  <label key={field} className={CHOICE}>
                    <input
                      type="checkbox"
                      className="h-4 w-4 cursor-pointer accent-emerald-600"
                      checked={form[field]}
                      onChange={(e) => handleChange(field, e.target.checked)}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>

            <Field label="ชื่อบริษัท / ร้าน / ชื่อ-นามสกุล *" error={showMissing && !form.business_name.trim() ? 'กรุณากรอกชื่อ' : ''} className="sm:col-span-4">
              <input
                type="text"
                required
                placeholder="เช่น บริษัท ตัวอย่าง จำกัด"
                value={form.business_name}
                onChange={(e) => handleChange('business_name', e.target.value)}
                className="input font-semibold"
              />
            </Field>
            <Field label="รหัส (เว้นว่างให้ระบบออกให้)" className="sm:col-span-2">
              <input
                type="text"
                placeholder="เช่น CUST-0004"
                value={form.contact_code}
                onChange={(e) => handleChange('contact_code', e.target.value)}
                className="input"
              />
            </Field>
            <Field label={`เลขประจำตัวผู้เสียภาษี${form.entity_type === 'corporate' && !isForeign ? ' *' : ''}`} error={fieldErrors.taxId} className="sm:col-span-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={isForeign ? 20 : 13}
                placeholder="เลข 13 หลัก"
                value={form.tax_id}
                onChange={(e) => handleChange('tax_id', e.target.value.replace(/\D/g, ''))}
                className={fieldErrorClass(fieldErrors.taxId, 'input tabular-nums')}
              />
            </Field>
            <Field label="สำนักงาน / สาขา" className="sm:col-span-2">
              <select
                value={form.branch_type}
                onChange={(e) => handleChange('branch_type', e.target.value)}
                className="input"
              >
                <option value="head_office">สำนักงานใหญ่</option>
                <option value="branch">สาขา</option>
              </select>
            </Field>
            <Field label="รหัสสาขา" className="sm:col-span-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={5}
                placeholder="00001"
                disabled={form.branch_type === 'head_office'}
                value={form.branch_type === 'head_office' ? '00000' : form.branch_code}
                onChange={(e) => handleChange('branch_code', e.target.value.replace(/\D/g, ''))}
                className="input tabular-nums disabled:bg-slate-100 disabled:text-slate-400 dark:disabled:bg-slate-800"
              />
            </Field>
          </section>

          <section className={SECTION}>
            <h4 className={SECTION_TITLE}>ที่อยู่</h4>
            <Field label="ที่อยู่จดทะเบียน *" error={fieldErrors.address} className="sm:col-span-5">
              <textarea
                rows={2}
                placeholder="เลขที่ อาคาร ถนน ตำบล/แขวง อำเภอ/เขต จังหวัด"
                value={form.registered_address}
                onChange={(e) => handleChange('registered_address', e.target.value)}
                className={fieldErrorClass(fieldErrors.address, 'input resize-none')}
              />
            </Field>
            <Field label={`รหัสไปรษณีย์${isForeign ? '' : ' *'}`} error={fieldErrors.postalCode} className="sm:col-span-1">
              <input
                type="text"
                inputMode="numeric"
                maxLength={5}
                placeholder="10330"
                value={form.postal_code}
                onChange={(e) => handleChange('postal_code', e.target.value.replace(/\D/g, ''))}
                className={fieldErrorClass(fieldErrors.postalCode, 'input tabular-nums')}
              />
            </Field>
            <div className="sm:col-span-6">
              <label className={`${CHOICE} mb-1.5`}>
                <input
                  type="checkbox"
                  className="h-4 w-4 cursor-pointer accent-emerald-600"
                  checked={sameAsRegistered}
                  onChange={(e) => (e.target.checked ? handleCopyRegisteredAddress() : setSameAsRegistered(false))}
                />
                ที่อยู่จัดส่ง / วางบิล ใช้ที่อยู่จดทะเบียน
              </label>
              {!sameAsRegistered && (
                <textarea
                  rows={2}
                  aria-label="ที่อยู่จัดส่ง / วางบิล"
                  placeholder="ที่อยู่จัดส่ง / วางบิล (เว้นว่าง = ใช้ที่อยู่จดทะเบียน)"
                  value={form.shipping_address}
                  onChange={(e) => handleChange('shipping_address', e.target.value)}
                  className="input resize-none"
                />
              )}
            </div>
          </section>

          <section className={SECTION}>
            <h4 className={SECTION_TITLE}>การติดต่อ</h4>
            <Field label="ชื่อผู้ติดต่อ" className="sm:col-span-2">
              <input
                type="text"
                placeholder="ชื่อ-นามสกุล"
                value={form.contact_person_name}
                onChange={(e) => handleChange('contact_person_name', e.target.value)}
                className="input"
              />
            </Field>
            <Field label="เบอร์มือถือ *" error={fieldErrors.phone} className="sm:col-span-2">
              <input
                type="text"
                placeholder="08x-xxx-xxxx"
                value={form.contact_person_mobile}
                onChange={(e) => handleChange('contact_person_mobile', e.target.value)}
                className={fieldErrorClass(fieldErrors.phone, 'input')}
              />
            </Field>
            <Field label="อีเมล" className="sm:col-span-2">
              <input
                type="email"
                placeholder="contact@company.com"
                value={form.contact_person_email}
                onChange={(e) => handleChange('contact_person_email', e.target.value)}
                className="input"
              />
            </Field>
            <Field label="เบอร์สำนักงาน (ใช้แทนมือถือได้)" className="sm:col-span-2">
              <input
                type="text"
                placeholder="02-xxx-xxxx"
                value={form.office_phone}
                onChange={(e) => handleChange('office_phone', e.target.value)}
                className="input"
              />
            </Field>
            <Field label="เว็บไซต์" className="sm:col-span-2">
              <input
                type="text"
                placeholder="www.example.com"
                value={form.website}
                onChange={(e) => handleChange('website', e.target.value)}
                className="input"
              />
            </Field>
            <Field label="เครดิตเทอม (วัน)" className="sm:col-span-2">
              <input
                type="number"
                min="0"
                placeholder="30"
                value={form.credit_days}
                onChange={(e) => handleChange('credit_days', e.target.value)}
                className="input tabular-nums"
              />
            </Field>
          </section>

          <section className={SECTION}>
            <h4 className={SECTION_TITLE}>บัญชีธนาคารและบันทึก</h4>
            <Field label="ธนาคาร" className="sm:col-span-2">
              <input
                type="text"
                placeholder="เช่น กสิกรไทย"
                value={form.bank_name}
                onChange={(e) => handleChange('bank_name', e.target.value)}
                className="input"
              />
            </Field>
            <Field label="เลขที่บัญชี" className="sm:col-span-2">
              <input
                type="text"
                placeholder="xxx-x-xxxxx-x"
                value={form.bank_account_no}
                onChange={(e) => handleChange('bank_account_no', e.target.value)}
                className="input tabular-nums"
              />
            </Field>
            <Field label="ชื่อบัญชี" className="sm:col-span-2">
              <input
                type="text"
                placeholder="ชื่อบัญชีรับเงิน"
                value={form.bank_account_name}
                onChange={(e) => handleChange('bank_account_name', e.target.value)}
                className="input"
              />
            </Field>
            <CollapsibleDetailField className="sm:col-span-6" value={form.notes} onChange={(v) => handleChange('notes', v)} addLabel="เพิ่มบันทึกข้อความภายใน" editLabel="บันทึกข้อความภายใน" placeholder="หมายเหตุเพิ่มเติมเกี่ยวกับคู่ค้ารายนี้..." />
          </section>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-300 px-5 py-3 dark:border-slate-600">
          {error && (
            <p role="alert" className="mr-auto font-semibold text-rose-700 dark:text-rose-300">{error}</p>
          )}
          <Button variant="secondary" onClick={onClose} disabled={busy}>ยกเลิก</Button>
          <Button type="submit" loading={busy} icon={<Check className="h-4 w-4" />}>
            {busy ? 'กำลังบันทึก...' : isEdit ? 'บันทึกการแก้ไข' : 'บันทึกคู่ค้า'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
