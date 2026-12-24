import StatusBadge from '../../components/common/StatusBadge'
import { useState, useEffect } from 'react'
import { rowClick } from '../../lib/rowClick'
import { Link, useNavigate } from 'react-router-dom'
import {
  Building2, User, Mail, Phone, FileText,
  Printer, ExternalLink, Calendar, CheckCircle2, Package, Edit3
} from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { formatThaiDate } from '../../lib/accounting'
import { getCustomerApprovalDisplay } from '../../lib/salesFlowUtils'
import EnvelopePrintModal from '../../components/reports/EnvelopePrintModal'
import Modal from '../../components/common/Modal'
import { DetailHeader, DetailSplit } from '../../components/common/DetailSplit'

export default function ContactDetailModal({ contact, onClose, onEdit }) {
  const navigate = useNavigate()
  if (!contact) return null

  const [activeTab, setActiveTab] = useState('overview') // 'overview' | 'quotations' | 'pos'
  const [quotations, setQuotations] = useState([])
  const [pos, setPos] = useState([])
  const [loadingTx, setLoadingTx] = useState(true)
  const [showEnvelopeModal, setShowEnvelopeModal] = useState(false)

  const businessName = contact.business_name || contact.company_name || 'ไม่ระบุชื่อ'
  const taxId = contact.tax_id || '-'
  const branchText = contact.branch_type === 'head_office' || contact.branch_code === '00000'
    ? 'สำนักงานใหญ่ (00000)'
    : `สาขาย่อย (${contact.branch_code || 'สาขา'})`

  // โหลดประวัติธุรกรรมที่เคยทำไว้กับคู่ค้ารายนี้ (Quotations & POs)
  useEffect(() => {
    async function loadTransactions() {
      setLoadingTx(true)
      try {
        const [qRes, poRes] = await Promise.all([
          supabase
            .from('quotations')
            .select('id, quotation_no, issue_date, valid_until, grand_total, total_amount, status, customer_name, customer_po_no')
            .or(`customer_name.ilike.%${businessName}%,customer_id.eq.${contact.id}`)
            .order('issue_date', { ascending: false }),
          supabase
            .from('purchase_orders')
            .select('id, po_no, order_date, expected_delivery_date, total_amount, status, payment_type, custom_vendor_name, customer_name, vendors(vendor_name)')
            .or(`vendor_id.eq.${contact.id},custom_vendor_name.ilike.%${businessName}%,customer_name.ilike.%${businessName}%`)
            .order('order_date', { ascending: false })
            .then(async (res) => {
              if (res.error) {
                const fb = await supabase
                  .from('purchase_orders')
                  .select('*')
                  .or(`vendor_id.eq.${contact.id},custom_vendor_name.ilike.%${businessName}%,customer_name.ilike.%${businessName}%`)
                  .order('order_date', { ascending: false });
                return fb;
              }
              return res;
            }),
        ])

        setQuotations(qRes.data ?? [])
        setPos(poRes.data ?? [])
      } catch (err) {
        console.warn('Error loading contact transactions:', err)
      } finally {
        setLoadingTx(false)
      }
    }

    loadTransactions()
  }, [contact.id, businessName])

  const totalQuotationValue = quotations.reduce((s, q) => s + Number(q.grand_total || q.total_amount || 0), 0)
  const totalPoValue = pos.reduce((s, p) => s + Number(p.total_amount || 0), 0)

  return (
    <>
      <Modal onClose={onClose} size="lg" className="flex max-h-[95vh] flex-col overflow-hidden">
          
          {/* Header */}
          <div className="px-4 pt-4">
            <DetailHeader
              icon={contact.entity_type === 'individual' ? User : Building2}
              title={businessName}
              no={contact.contact_code}
              subIcon={FileText}
              sub={`เลขผู้เสียภาษี: ${taxId} · ${branchText}`}
              onClose={onClose}
              badges={
                <>
                  {contact.is_customer && <StatusBadge group="progress" label="ลูกค้า" />}
                  {contact.is_vendor && <StatusBadge group="success" label="ผู้จำหน่าย" />}
                </>
              }
            />
          </div>

          {contact.is_active === false && (
            <div role="alert" className="border-b border-rose-200 bg-rose-50 px-6 py-2 text-sm font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              คู่ค้ารายนี้ถูกระงับใช้งาน · ไม่แสดงในช่องเลือกของเอกสารใหม่ (ใบเสนอราคาแสดงเป็นสีแดง)
            </div>
          )}
          {/* Tab Navigation */}
          <div className="border-b border-slate-200 px-6 pt-3 bg-white flex items-center gap-4 text-sm font-bold dark:bg-slate-900 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={`pb-2.5 transition border-b-2 cursor-pointer ${
                activeTab === 'overview'
                  ? 'border-sky-700 text-sky-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400'
              }`}
            >
              ข้อมูลทั่วไป & ที่อยู่ติดต่อ
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('quotations')}
              className={`pb-2.5 transition border-b-2 cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'quotations'
                  ? 'border-sky-700 text-sky-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400'
              }`}
            >
              <span>ประวัติใบเสนอราคา (Quotations)</span>
              <span className="rounded-md bg-sky-100 text-sky-800 px-1.5 py-0.2 text-xs">{quotations.length}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pos')}
              className={`pb-2.5 transition border-b-2 cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'pos'
                  ? 'border-sky-700 text-sky-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400'
              }`}
            >
              <span>ประวัติใบสั่งซื้อ (Purchase Orders)</span>
              <span className="rounded-md bg-emerald-100 text-emerald-800 px-1.5 py-0.2 text-xs">{pos.length}</span>
            </button>
          </div>

          {/* Tab Content */}
          <div className="flex-1 overflow-y-auto p-4 text-sm">
            {activeTab === 'overview' && (
              <DetailSplit
                info={[
                  ['ที่อยู่ ภ.พ.20', contact.registered_address || contact.address || '-'],
                  ['ที่อยู่จัดส่ง / วางบิล', contact.shipping_address || contact.registered_address || contact.address || '-'],
                  ['ผู้ติดต่อหลัก', contact.contact_person_name || contact.contact_person || '-'],
                  ['เบอร์มือถือ', contact.contact_person_mobile || contact.phone || '-'],
                  ['เบอร์สำนักงาน', contact.office_phone || '-'],
                  ['อีเมลส่งเอกสาร', contact.contact_person_email || contact.email || '-'],
                  ['บัญชีธนาคาร', contact.bank_account_no
                    ? <>{contact.bank_name || 'ธนาคารพาณิชย์'} <span className="font-mono">{contact.bank_account_no}</span><br />ชื่อบัญชี: {contact.bank_account_name || businessName}</>
                    : 'ยังไม่มีข้อมูลบัญชีธนาคาร'],
                  ['เครดิตเทอม', contact.credit_days ? `${contact.credit_days} วัน` : 'เงินสด / ชำระทันที'],
                  ['บันทึกภายใน', contact.notes || '-'],
                ]}
                amounts={[
                  { label: 'ใบเสนอราคา (QT)', value: `${quotations.length} ใบ` },
                  { label: 'มูลค่าเสนอราคา', value: baht(totalQuotationValue) },
                  { label: 'ใบสั่งซื้อ (PO)', value: `${pos.length} ใบ`, rule: true },
                  { label: 'มูลค่าสั่งซื้อ', value: baht(totalPoValue) },
                ]}
              />
            )}

            {/* แท็บประวัติใบเสนอราคา */}
            {activeTab === 'quotations' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-sm uppercase text-slate-700 dark:text-slate-300">
                    รายการใบเสนอราคาที่เคยทำไว้กับลูกค้ารายนี้ ({quotations.length} รายการ)
                  </h4>
                  <Link
                    to="/quotations/new"
                    className="text-sm font-bold text-sky-700 hover:underline"
                  >
                    + สร้างใบเสนอราคาใหม่ให้ลูกค้ารายนี้
                  </Link>
                </div>

                {quotations.length === 0 ? (
                  <div className="py-12 text-center text-sm text-slate-400 border border-dashed rounded-xl dark:text-slate-500">
                    <FileText className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                    <p>ยังไม่มีประวัติใบเสนอราคากับคู่ค้ารายนี้</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                    <table className="w-full text-left text-sm divide-y divide-slate-200 dark:divide-slate-800">
                      <thead className="erp-thead">
                        <tr>
                          <th className="py-2 px-3">เลขที่ใบเสนอราคา</th>
                          <th className="py-2 px-3">วันที่ออก</th>
                          <th className="py-2 px-3">วันครบกำหนด</th>
                          <th className="py-2 px-3 text-right">ยอดรวม (บาท)</th>
                          <th className="py-2 px-3 text-center">สถานะ</th>
                          <th className="py-2 px-3 text-right">ลิงก์</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white dark:bg-slate-900 dark:divide-slate-800">
                        {quotations.map((q) => {
                          const approval = getCustomerApprovalDisplay(q)
                          return (
                          <tr key={q.id} className="hover:bg-slate-50" {...rowClick(() => navigate(`/quotations/${q.id}`))}>
                            <td className="py-1.5 px-3 font-bold text-sky-700 font-mono">
                              <Link to={`/quotations/${q.id}`} className="hover:underline">
                                {q.quotation_no}
                              </Link>
                              {approval.isApproved && (
                                <div className="text-xs text-emerald-700 font-semibold">
                                  {approval.isDirectQt ? 'ลูกค้าเซ็นอนุมัติแล้ว' : approval.shortLabel}
                                </div>
                              )}
                            </td>
                            <td className="py-1.5 px-3 text-slate-600 dark:text-slate-400">{formatThaiDate(q.issue_date)}</td>
                            <td className="py-1.5 px-3 text-slate-600 dark:text-slate-400">{q.valid_until ? formatThaiDate(q.valid_until) : '-'}</td>
                            <td className="py-1.5 px-3 text-right tabular-nums font-bold text-slate-900 dark:text-slate-100">
                              {baht(q.grand_total || q.total_amount)}
                            </td>
                            <td className="py-1.5 px-3 text-center">
                              <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-bold ${
                                q.status === 'approved'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : q.status === 'sent'
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-slate-100 text-slate-700 dark:text-slate-300 dark:bg-slate-800'
                              }`}>
                                {q.status === 'approved' ? 'อนุมัติแล้ว' : q.status === 'sent' ? 'ส่งให้ลูกค้าแล้ว' : 'ฉบับร่าง'}
                              </span>
                            </td>
                            <td className="py-1.5 px-3 text-right tabular-nums">
                              <Link
                                to={`/quotations/${q.id}`}
                                className="text-sky-700 hover:text-sky-900 font-semibold inline-flex items-center gap-1"
                              >
                                <span>เปิดดู</span>
                                <ExternalLink className="h-3 w-3" />
                              </Link>
                            </td>
                          </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* แท็บประวัติใบสั่งซื้อ */}
            {activeTab === 'pos' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-sm uppercase text-slate-700 dark:text-slate-300">
                    รายการใบสั่งซื้อที่เคยสั่งกับร้านค้ารายนี้ ({pos.length} รายการ)
                  </h4>
                  <Link
                    to="/purchasing/po/new"
                    className="text-sm font-bold text-emerald-700 hover:underline"
                  >
                    + สร้างใบสั่งซื้อใหม่กับร้านนี้
                  </Link>
                </div>

                {pos.length === 0 ? (
                  <div className="py-12 text-center text-sm text-slate-400 border border-dashed rounded-xl dark:text-slate-500">
                    <Package className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                    <p>ยังไม่มีประวัติใบสั่งซื้อกับคู่ค้ารายนี้</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                    <table className="w-full text-left text-sm divide-y divide-slate-200 dark:divide-slate-800">
                      <thead className="erp-thead">
                        <tr>
                          <th className="py-2 px-3">เลขที่ PO</th>
                          <th className="py-2 px-3">วันที่สั่งซื้อ</th>
                          <th className="py-2 px-3">กำหนดส่งของ</th>
                          <th className="py-2 px-3 text-right">ยอดรวม (บาท)</th>
                          <th className="py-2 px-3 text-center">สถานะรับของ</th>
                          <th className="py-2 px-3 text-right">ลิงก์</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white dark:bg-slate-900 dark:divide-slate-800">
                        {pos.map((p) => (
                          <tr key={p.id} className="hover:bg-slate-50" {...rowClick(() => navigate(`/purchasing/po/${p.id}`))}>
                            <td className="py-1.5 px-3 font-bold text-emerald-700 font-mono">
                              <Link to={`/purchasing/po/${p.id}`} className="hover:underline">
                                {p.po_no}
                              </Link>
                            </td>
                            <td className="py-1.5 px-3 text-slate-600 dark:text-slate-400">{formatThaiDate(p.order_date)}</td>
                            <td className="py-1.5 px-3 text-slate-600 dark:text-slate-400">{p.expected_delivery_date ? formatThaiDate(p.expected_delivery_date) : '-'}</td>
                            <td className="py-1.5 px-3 text-right tabular-nums font-bold text-slate-900 dark:text-slate-100">
                              {baht(p.total_amount)}
                            </td>
                            <td className="py-1.5 px-3 text-center">
                              <StatusBadge status={p.status} />
                            </td>
                            <td className="py-1.5 px-3 text-right tabular-nums">
                              <Link
                                to={`/purchasing/po/${p.id}`}
                                className="text-emerald-700 hover:text-emerald-900 font-semibold inline-flex items-center gap-1"
                              >
                                <span>เปิดดู</span>
                                <ExternalLink className="h-3 w-3" />
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-3 text-sm dark:bg-slate-800/60 dark:border-slate-700">
            <span className="text-slate-500 dark:text-slate-400">
              สถานะ: <b className={contact.is_active !== false ? 'text-emerald-700' : 'text-rose-700'}>
                {contact.is_active !== false ? 'ใช้งานอยู่ (Active)' : 'ระงับ/ปิดการใช้งาน'}
              </b>
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowEnvelopeModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--primary)] bg-[var(--primary)] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[var(--primary-hover)] transition cursor-pointer"
                title="พิมพ์หน้าจ่าซองจดหมายถึงคู่ค้ารายนี้"
              >
                <Printer className="h-3.5 w-3.5 text-hivis" />
                <span>พิมพ์จ่าหน้าซอง</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onEdit(contact)
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[var(--primary-hover)] transition cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span>แก้ไข</span>
              </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 transition cursor-pointer dark:text-slate-300 dark:bg-slate-900 dark:border-slate-700"
            >
              ปิดหน้าต่าง
            </button>
            </div>
          </div>
      </Modal>

      {/* พิมพ์หน้าจ่าซองจดหมายถึงคู่ค้ารายนี้ */}
      {showEnvelopeModal && (
        <EnvelopePrintModal
          contact={contact}
          onClose={() => setShowEnvelopeModal(false)}
        />
      )}
    </>
  )
}

