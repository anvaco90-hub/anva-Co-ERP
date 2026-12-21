import { useCompanyProfile } from '../useCompanyProfile'
import { companyTaxLine, companyAddressLine } from '../../lib/companyProfile'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Truck, Printer, Plus, X, Ban } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { toast } from '../../lib/toast'
import { confirmDialog } from '../../lib/confirmDialog'
import { localToday } from '../../lib/dates'
import { printElement } from '../../lib/printElement'
import { requireWrite, errorMessage } from '../../lib/permissions'
import { useAuth } from '../../context/AuthContext'
import { deliveryBalance, deliveryLines } from '../../lib/deliveryNotes'
import { isCancelledStatus } from '../../lib/projectFinancials'
import Modal from '../common/Modal'
import Button from '../common/Button'
import PrintModalHeader, { PrintHeaderAction, PrintOptionsBar } from '../reports/PrintModalHeader'
import { DELIVERY_PRINT } from '../../lib/printOptions'
import CollapsibleDetailField from '../common/CollapsibleDetailField'

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' }) : '-')
const qtyFmt = (v) => Number(v || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 })

/** Delivery notes of one quotation: list, create (partial qty), cancel, print. */
export default function DeliveryNotesModal({ quotation, items = [], onClose }) {
  const company = useCompanyProfile()
  const { profile } = useAuth()
  const [notes, setNotes] = useState([])
  const [mode, setMode] = useState('list') // 'list' | 'new' | dn row (print)
  const [form, setForm] = useState(null)
  const [qty, setQty] = useState({})
  const [errors, setErrors] = useState([])
  const [saving, setSaving] = useState(false)
  const [show, setShow] = useState(DELIVERY_PRINT.defaults)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('delivery_notes').select('*').eq('quotation_id', quotation.id).order('created_at', { ascending: false })
    if (error) toast(`โหลดใบส่งสินค้าไม่สำเร็จ (รัน migration 111 แล้วหรือยัง): ${error.message}`, 'error')
    setNotes(data || [])
  }, [quotation.id])
  useEffect(() => { load() }, [load])

  const balance = useMemo(() => deliveryBalance(items, notes), [items, notes])
  const allDelivered = balance.length > 0 && balance.every((b) => b.remaining <= 0)

  const openNew = () => {
    if (!requireWrite(profile?.role, 'sales_docs')) return
    setForm({
      delivery_date: localToday(),
      receiver_name: '',
      delivery_address: [quotation.customer_address, quotation.customer_postal_code].filter(Boolean).join(' '),
      notes: '',
    })
    setQty(Object.fromEntries(balance.map((b) => [b.id, b.remaining])))
    setErrors([])
    setMode('new')
  }

  const save = async () => {
    const { lines, errors: errs } = deliveryLines(balance, qty)
    if (!form.delivery_date) errs.push('กรุณาระบุวันที่ส่ง')
    setErrors(errs)
    if (errs.length) return
    setSaving(true)
    const { data, error } = await supabase
      .from('delivery_notes')
      .insert({
        quotation_id: quotation.id,
        project_id: quotation.project_id || null,
        customer_name: quotation.customer_name || null,
        delivery_date: form.delivery_date,
        delivery_address: form.delivery_address.trim() || null,
        receiver_name: form.receiver_name.trim() || null,
        notes: form.notes.trim() || null,
        items: lines,
      })
      .select('*')
      .single()
    setSaving(false)
    if (error) return setErrors([errorMessage(error)])
    toast(`ออกใบส่งสินค้า ${data.dn_no} แล้ว`, 'success')
    await load()
    setMode(data)
  }

  const cancel = async (dn) => {
    if (!requireWrite(profile?.role, 'sales_docs')) return
    if (!(await confirmDialog(`ยกเลิกใบส่งสินค้า ${dn.dn_no}? จำนวนที่ส่งจะคืนกลับเป็นยอดค้างส่ง`, { danger: true, confirmLabel: 'ยกเลิกใบส่งสินค้า' }))) return
    const { error } = await supabase.from('delivery_notes').update({ status: 'ยกเลิก' }).eq('id', dn.id)
    if (error) return toast(errorMessage(error), 'error')
    load()
  }

  const printing = typeof mode === 'object' ? mode : null

  return (
    <Modal onClose={onClose} size="lg" label="ใบส่งสินค้า" className="flex max-h-[94vh] flex-col overflow-hidden">
      {printing ? (
        <>
          <PrintModalHeader
            icon={Truck}
            title="พิมพ์ใบส่งสินค้า"
            docNo={printing.dn_no}
            subtitle={`ลูกค้า: ${printing.customer_name || quotation.customer_name || '-'}`}
            actions={<PrintHeaderAction icon={ArrowLeft} onClick={() => setMode('list')}>กลับ</PrintHeaderAction>}
            onPrint={() => printElement('printable-dn', `ใบส่งสินค้า-${printing.dn_no}`)}
            onClose={onClose}
          />
          <PrintOptionsBar config={DELIVERY_PRINT} show={show} onChange={setShow} />
        </>
      ) : (
      <div className="no-print flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
        <div className="flex items-center gap-2">
          <Truck className="h-5 w-5 text-[var(--primary)]" />
          <h3 className="text-base font-bold text-slate-900 dark:text-white">ใบส่งสินค้า · {quotation.quotation_no}</h3>
        </div>
        <div className="flex items-center gap-2">
          {mode === 'list' && <Button icon={<Plus className="h-4 w-4" />} disabled={allDelivered} onClick={openNew}>ออกใบส่งสินค้า</Button>}
          <button type="button" onClick={onClose} title="ปิด" className="rounded-lg border border-slate-300 dark:border-slate-700 p-2"><X className="h-5 w-5" /></button>
        </div>
      </div>
      )}

      <div className="flex-1 overflow-y-auto p-5 text-sm">
        {mode === 'list' && (
          <div className="space-y-4">
            <table className="w-full text-left text-sm">
              <thead className="erp-thead">
                <tr><th className="py-3 px-4">รายการ</th><th className="py-3 px-4 text-right">สั่ง</th><th className="py-3 px-4 text-right">ส่งแล้ว</th><th className="py-3 px-4 text-right">ค้างส่ง</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {balance.map((b) => (
                  <tr key={b.id}>
                    <td className="py-3 px-4">{b.item_name}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{qtyFmt(b.quantity)} {b.unit || ''}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{qtyFmt(b.delivered)}</td>
                    <td className={`py-3 px-4 text-right tabular-nums font-semibold ${b.remaining > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{qtyFmt(b.remaining)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="space-y-2">
              <div className="font-bold text-slate-800 dark:text-slate-100">ใบส่งสินค้าที่ออกแล้ว</div>
              {notes.length === 0 && <div className="erp-empty rounded-lg border border-dashed border-slate-300 dark:border-slate-700">ยังไม่มีใบส่งสินค้า</div>}
              {notes.map((dn) => {
                const dead = isCancelledStatus(dn.status)
                return (
                  <div key={dn.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 px-4 py-3 ${dead ? 'opacity-50' : ''}`}>
                    <div>
                      <span className="font-semibold">{dn.dn_no}</span>
                      <span className="ml-2 text-slate-500">{fmtDate(dn.delivery_date)} · {(dn.items || []).length} รายการ</span>
                      {dead && <span className="ml-2 font-semibold text-rose-600">ยกเลิก</span>}
                    </div>
                    <div className="flex gap-2">
                      <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => setMode(dn)}>ดู / พิมพ์</Button>
                      {!dead && <Button variant="ghost" icon={<Ban className="h-4 w-4" />} onClick={() => cancel(dn)}>ยกเลิก</Button>}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {mode === 'new' && form && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label><span className="erp-label">วันที่ส่ง *</span><input type="date" className="erp-field" value={form.delivery_date} onChange={(e) => setForm({ ...form, delivery_date: e.target.value })} /></label>
              <label><span className="erp-label">ผู้รับสินค้า</span><input className="erp-field" value={form.receiver_name} onChange={(e) => setForm({ ...form, receiver_name: e.target.value })} /></label>
              <label><span className="erp-label">สถานที่ส่ง</span><input className="erp-field" value={form.delivery_address} onChange={(e) => setForm({ ...form, delivery_address: e.target.value })} /></label>
            </div>
            <table className="w-full text-left text-sm">
              <thead className="erp-thead">
                <tr><th className="py-3 px-4">รายการ</th><th className="py-3 px-4 text-right">ค้างส่ง</th><th className="py-3 px-4 w-40 text-right">ส่งครั้งนี้</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {balance.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2.5 px-4">{b.item_name} <span className="text-slate-400">{b.unit || ''}</span></td>
                    <td className="py-2.5 px-4 text-right tabular-nums">{qtyFmt(b.remaining)}</td>
                    <td className="py-2.5 px-4">
                      <input
                        type="number"
                        min="0"
                        max={b.remaining}
                        step="any"
                        disabled={b.remaining <= 0}
                        className="erp-field text-right"
                        value={qty[b.id] ?? ''}
                        onChange={(e) => setQty({ ...qty, [b.id]: e.target.value })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <CollapsibleDetailField value={form.notes} onChange={(v) => setForm({ ...form, notes: v })} addLabel="เพิ่มหมายเหตุ" editLabel="หมายเหตุ" />
            {errors.map((e) => <p key={e} className="font-semibold text-rose-600">{e}</p>)}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setMode('list')}>ยกเลิก</Button>
              <Button loading={saving} onClick={save}>บันทึกและพิมพ์</Button>
            </div>
          </div>
        )}

        {printing && (
          <div className="bg-slate-200/70 p-4">
            <div id="printable-dn" className="mx-auto max-w-[210mm] bg-white p-10 text-sm leading-relaxed text-black shadow-md">
              <div className="flex items-start justify-between border-b-2 border-black pb-4">
                <div>
                  <h1 className="text-lg font-bold">{company.name}</h1>
                  <p className="text-[11px] text-neutral-600">{companyAddressLine(company)}</p>
                  <p className="text-[11px] text-neutral-600">{companyTaxLine(company)}</p>
                </div>
                <div className="text-right">
                  <div className="inline-block rounded border-2 border-black bg-neutral-100 px-4 py-2" style={{ WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
                    <h2 className="text-base font-extrabold">ใบส่งสินค้า</h2>
                  </div>
                  <div className="mt-2 space-y-0.5">
                    <div>เลขที่: <b className="font-mono text-sm">{printing.dn_no}</b></div>
                    <div>วันที่ส่ง: <b>{fmtDate(printing.delivery_date)}</b></div>
                    <div>อ้างอิงใบเสนอราคา: <b>{quotation.quotation_no}</b></div>
                    {isCancelledStatus(printing.status) && <div className="font-bold text-red-600">ยกเลิกแล้ว</div>}
                  </div>
                </div>
              </div>
              <div className="my-4 grid grid-cols-2 gap-3">
                <div className="rounded border border-neutral-300 p-3">
                  <span className="font-bold underline">ลูกค้า:</span>
                  <div className="text-sm font-bold">{printing.customer_name || quotation.customer_name || '-'}</div>
                  {quotation.customer_tax_id && <div>เลขประจำตัวผู้เสียภาษี: <span className="font-mono">{quotation.customer_tax_id}</span></div>}
                </div>
                <div className="rounded border border-neutral-300 p-3">
                  <span className="font-bold underline">สถานที่ส่ง:</span>
                  <div>{printing.delivery_address || '-'}</div>
                  {printing.receiver_name && <div>ผู้รับ: {printing.receiver_name}</div>}
                </div>
              </div>
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-y-2 border-black">
                    <th className="w-10 py-2 text-center">ลำดับ</th>
                    <th className="py-2 text-left">รายการ</th>
                    <th className="w-24 py-2 text-right">จำนวน</th>
                    <th className="w-20 py-2 text-center">หน่วย</th>
                  </tr>
                </thead>
                <tbody>
                  {(printing.items || []).map((it, i) => (
                    <tr key={i} className="border-b border-neutral-300">
                      <td className="py-2 text-center">{i + 1}</td>
                      <td className="py-2">{it.item_name}{show.descriptions && it.description && <div className="text-[11px] text-neutral-600">{it.description}</div>}</td>
                      <td className="py-2 text-right font-mono">{qtyFmt(it.quantity)}</td>
                      <td className="py-2 text-center">{it.unit || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {show.notes && printing.notes && <div className="mt-4"><b>หมายเหตุ:</b> {printing.notes}</div>}
              {show.signatures && <div className="mt-16 grid grid-cols-2 gap-8 text-center">
                {['ผู้ส่งสินค้า', 'ผู้รับสินค้า'].map((l) => (
                  <div key={l} className="rounded border border-neutral-300 p-4">
                    <div className="h-14" />
                    <div className="border-t border-dotted border-black pt-1 font-semibold">{l}</div>
                    <div className="text-[10px] text-neutral-500">วันที่: ..... / ..... / .........</div>
                  </div>
                ))}
              </div>}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
