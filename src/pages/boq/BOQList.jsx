import { toast } from '../../lib/toast'
import { confirmDanger, confirmDialog } from '../../lib/confirmDialog'
import { useEffect, useState, useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { useAuth } from '../../context/AuthContext'
import { can, errorMessage } from '../../lib/permissions'
import { fetchUnifiedCustomers } from '../../lib/contactsSync'
import { findLiveBoqQuotation, matchBoqCustomer } from '../../lib/boqToQuotation'
import { localYmd } from '../../lib/dates'
import RowActionMenu from '../../components/common/RowActionMenu'
import BOQPrintModal from '../../components/reports/BOQPrintModal'
import EnvelopePrintModal from '../../components/reports/EnvelopePrintModal'
import QuotationShareModal from '../../components/quotations/QuotationShareModal'
import Pagination from '../../components/Pagination'
import SkeletonTable from '../../components/common/SkeletonTable'
import PageHeader from '../../components/common/PageHeader'
import Button from '../../components/common/Button'
import {
  FileSpreadsheet,
  Plus,
  Search,
  ArrowRight,
  Sun,
  Layers,
  CheckCircle2,
  Clock,
  Printer,
  ChevronRight,
  Eye,
  Building2,
  Ban,
  Copy,
  Edit3,
  Mail,
  MoreVertical,
  RotateCcw,
  Share2,
  Trash2,
} from 'lucide-react'

const STATUS_MAP = {
  draft: { label: 'ฉบับร่าง (Draft)', color: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600' },
  approved: { label: 'อนุมัติแล้ว (Approved)', color: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800' },
  converted_to_quotation: { label: 'เปิดใบเสนอราคาแล้ว', color: 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800' },
  archived: { label: 'เก็บถาวร', color: 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-300 dark:border-slate-600' },
  cancelled: { label: 'ยกเลิก', color: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800' },
}

export default function BOQList() {
  const navigate = useNavigate()
  const { profile } = useAuth()
  const canEdit = can(profile?.role, 'quotations')
  const [boqs, setBoqs] = useState([])
  const [loading, setLoading] = useState(true)
  const [printTarget, setPrintTarget] = useState(null) // { boq, items }
  const [envelopeTarget, setEnvelopeTarget] = useState(null)
  const [shareTarget, setShareTarget] = useState(null)
  const [search, setSearch] = useState('')
  const [filterStatus, setFilterStatus] = useState('all')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(10) // 10 | 20 | 50

  const fetchBOQs = async () => {
    setLoading(true)
    try {
      // ดึงข้อมูล boqs และ projects ควบคู่กัน (แก้ปัญหา PostgREST Foreign Key Relationship Error: PGRST200)
      const [boqsRes, projectsRes] = await Promise.all([
        supabase.from('boqs').select('*').order('created_at', { ascending: false }),
        supabase.from('projects').select('id, project_code, project_name'),
      ])

      if (boqsRes.error && boqsRes.error.code !== '42P01') {
        console.error(boqsRes.error)
      }

      const projMap = new Map((projectsRes.data || []).map((p) => [p.id, p]))
      const merged = (boqsRes.data || []).map((b) => ({
        ...b,
        projects: projMap.get(b.project_id) || null,
      }))

      setBoqs(merged)
    } catch (err) {
      console.error('Failed to load BOQs:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchBOQs()
  }, [])

  // รันงานของเมนู แล้วแจ้งเหตุผลถ้าไม่สำเร็จ
  const run = (failText, fn) => async () => {
    try {
      await fn()
    } catch (err) {
      toast(`${failText}: ${errorMessage(err)}`, 'error')
    }
  }

  const hasLiveQuotation = async (b, verb) => {
    const live = await findLiveBoqQuotation(supabase, b)
    if (live) toast(`${verb}ไม่ได้: มีใบเสนอราคา ${live.quotation_no} ใช้ BOQ นี้อยู่`, 'error')
    return Boolean(live)
  }

  // RLS ปฏิเสธแบบเงียบ (0 แถว ไม่มี error) จึงต้องดูว่ามีแถวกลับมาจริง
  const assertTouched = ({ data, error }) => {
    if (error) throw error
    if (!data?.length) throw new Error('ไม่มีสิทธิ์ หรือเอกสารถูกเปลี่ยนไปแล้ว กรุณารีเฟรช')
  }

  const changeStatus = async (b, status, doneText) => {
    assertTouched(await supabase
      .from('boqs')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', b.id)
      .eq('status', b.status)
      .select('id'))
    setBoqs((prev) => prev.map((x) => (x.id === b.id ? { ...x, status } : x)))
    toast(`${doneText} ${b.boq_no}`, 'success')
  }

  const handlePrint = async (b) => {
    const { data, error } = await supabase
      .from('boq_items')
      .select('*')
      .eq('boq_id', b.id)
      .order('sort_order', { ascending: true })
    if (error) throw error
    setPrintTarget({ boq: b, items: data || [] })
  }

  const handleEnvelope = async (b) => {
    const customer = matchBoqCustomer(b, await fetchUnifiedCustomers())
    setEnvelopeTarget({
      quotation_no: b.boq_no,
      customer_name: b.customer_name,
      customer_address: customer?.shipping_address || customer?.address,
      customer_phone: customer?.phone,
      customer_tax_id: customer?.tax_id,
      contact_person: customer?.contact_person,
      project_name: b.projects?.project_name,
      issue_date: localYmd(new Date(b.created_at)),
    })
  }

  const handleApprove = async (b) => {
    if (!await confirmDialog(`อนุมัติ BOQ ${b.boq_no} ราคาเสนอขาย ฿${baht(b.grand_total || 0)}?`, { title: 'อนุมัติ BOQ', confirmLabel: 'อนุมัติ' })) return
    await changeStatus(b, 'approved', 'อนุมัติแล้ว')
  }

  const handleCancel = async (b) => {
    if (await hasLiveQuotation(b, 'ยกเลิก')) return
    if (!await confirmDanger(`ยกเลิก BOQ ${b.boq_no}? เอกสารยังอยู่ในระบบ แต่จะนำไปทำใบเสนอราคาไม่ได้`, { title: 'ยกเลิก BOQ', confirmLabel: 'ยืนยันยกเลิก', cancelLabel: 'ปิด' })) return
    await changeStatus(b, 'cancelled', 'ยกเลิกแล้ว')
  }

  const handleDelete = async (b) => {
    if (await hasLiveQuotation(b, 'ลบ')) return
    if (!await confirmDanger(`ยืนยันการลบ BOQ ${b.boq_no}? ข้อมูลจะถูกลบออกจากระบบอย่างถาวร`)) return
    assertTouched(await supabase.from('boqs').delete().eq('id', b.id).select('id'))
    setBoqs((prev) => prev.filter((x) => x.id !== b.id))
    toast(`ลบแล้ว ${b.boq_no}`, 'success')
  }

  const rowActions = (b) => {
    const cancelled = b.status === 'cancelled'
    return [
      { label: 'แก้ไข BOQ', icon: Edit3, iconClass: 'text-slate-500 dark:text-slate-400', hidden: !canEdit || cancelled, onClick: () => navigate(`/boq/${b.id}/edit`) },
      { label: 'อนุมัติ BOQ', icon: CheckCircle2, iconClass: 'text-emerald-600 dark:text-emerald-400', hidden: !canEdit || b.status !== 'draft', onClick: run('อนุมัติไม่สำเร็จ', () => handleApprove(b)) },
      { label: 'กลับเป็นฉบับร่าง', icon: RotateCcw, iconClass: 'text-amber-600 dark:text-amber-400', hidden: !canEdit || !['approved', 'cancelled'].includes(b.status), onClick: run('เปลี่ยนสถานะไม่สำเร็จ', () => changeStatus(b, 'draft', 'กลับเป็นฉบับร่างแล้ว')) },
      { label: 'พิมพ์ A4 / ดาวน์โหลด PDF', icon: Printer, iconClass: 'text-slate-500 dark:text-slate-400', divider: true, onClick: run('เปิดหน้าพิมพ์ไม่สำเร็จ', () => handlePrint(b)) },
      { label: 'พิมพ์หน้าจ่าซองส่งลูกค้า', icon: Mail, iconClass: 'text-indigo-500 dark:text-indigo-400', onClick: run('เปิดหน้าจ่าซองไม่สำเร็จ', () => handleEnvelope(b)) },
      { label: 'แชร์ลิงก์ & LINE', icon: Share2, iconClass: 'text-emerald-600 dark:text-emerald-400', onClick: () => setShareTarget(b) },
      { label: 'ทำซ้ำ BOQ (Duplicate)', icon: Copy, iconClass: 'text-blue-500 dark:text-blue-400', hidden: !canEdit, onClick: () => navigate(`/boq/new?duplicate_from=${b.id}`) },
      { label: 'ยกเลิก BOQ', icon: Ban, danger: true, hidden: !canEdit || cancelled, onClick: run('ยกเลิกไม่สำเร็จ', () => handleCancel(b)) },
      { label: 'ลบ BOQ นี้', icon: Trash2, danger: true, divider: true, hidden: !canEdit, onClick: run('ลบไม่สำเร็จ', () => handleDelete(b)) },
    ]
  }

  const filtered = boqs.filter((b) => {
    const q = search.trim().toLowerCase()
    const matchSearch =
      !q ||
      b.boq_no?.toLowerCase().includes(q) ||
      b.title?.toLowerCase().includes(q) ||
      b.customer_name?.toLowerCase().includes(q) ||
      b.projects?.project_name?.toLowerCase().includes(q)

    const matchStatus = filterStatus === 'all' || b.status === filterStatus
    return matchSearch && matchStatus
  })

  useEffect(() => {
    setCurrentPage(1)
  }, [search, filterStatus])

  const paginatedBoqs = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filtered.slice(start, start + pageSize)
  }, [filtered, currentPage, pageSize])

  // สรุปยอด (ไม่นับที่ยกเลิก)
  const activeBoqs = boqs.filter((b) => b.status !== 'cancelled')
  const totalValue = activeBoqs.reduce((s, b) => s + Number(b.grand_total || 0), 0)
  const totalKwp = activeBoqs.reduce((s, b) => s + Number(b.system_size_kwp || 0), 0)

  return (
    <div className="space-y-4">
      {/* 1. Header & Actions */}
      <PageHeader
        icon={FileSpreadsheet}
        title="BOQ"
        subtitle="ถอดแบบวัสดุ + ค่าแรง + กำไร แล้วแปลงเป็นใบเสนอราคาได้ทันที"
        actions={
          <>
            <Button as={Link} to="/quotations" variant="secondary">ดูใบเสนอราคา</Button>
            <Button as={Link} to="/boq/new" icon={<Plus className="h-4 w-4" />}>สร้าง BOQ ใหม่</Button>
          </>
        }
      />

      {/* 2. Key Metrics Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 p-4 shadow-2xs">
          <div className="flex items-center justify-between text-sm text-slate-500 dark:text-slate-400 font-semibold">
            <span>จำนวน BOQ ทั้งหมด</span>
            <Layers className="h-4 w-4 text-slate-400 dark:text-slate-500" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-slate-900 dark:text-white tabular-nums">
            {activeBoqs.length} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">โครงการ</span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 p-4 shadow-2xs">
          <div className="flex items-center justify-between text-sm text-amber-700 dark:text-amber-400 font-semibold">
            <span>กำลังผลิตติดตั้งรวม (Total kWp)</span>
            <Sun className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-amber-700 dark:text-amber-400 tabular-nums">
            {totalKwp.toLocaleString()} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">kWp</span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 p-4 shadow-2xs">
          <div className="flex items-center justify-between text-sm text-emerald-700 dark:text-emerald-400 font-semibold">
            <span>มูลค่าเสนอขายรวมทั้งสิ้น</span>
            <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
            {baht(totalValue)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">บาท</span>
          </div>
        </div>
      </div>

      {/* 3. Search and Filters */}
      <div className="rounded-2xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="ค้นหาเลขที่ BOQ, ชื่องาน, ลูกค้า..."
              className="input pl-9 text-sm"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="flex items-center gap-2 self-stretch sm:self-auto">
            <select
              className="input text-sm font-semibold w-auto"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
            >
              <option value="all">สถานะทั้งหมด</option>
              <option value="draft">ฉบับร่าง (Draft)</option>
              <option value="approved">อนุมัติแล้ว (Approved)</option>
              <option value="converted_to_quotation">เปิดใบเสนอราคาแล้ว</option>
              <option value="cancelled">ยกเลิก</option>
            </select>
          </div>
        </div>

        {/* Table List */}
        {loading ? (
          <div className="rounded-xl border border-slate-300 dark:border-slate-600 overflow-hidden">
            <SkeletonTable rows={5} cols={9} />
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400 dark:text-slate-500 border border-dashed border-slate-300 dark:border-slate-600 rounded-xl space-y-2">
            <div>ยังไม่มีรายการ BOQ ในระบบ</div>
            <Link
              to="/boq/new"
              className="inline-block text-sm font-bold text-sky-600 dark:text-sky-400 hover:underline"
            >
              + คลิกเพื่อเริ่มสร้าง BOQ โครงการแรก
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 shadow-xs">
            <table className="table-auto w-full text-sm min-w-[950px] divide-y divide-slate-300 dark:divide-slate-600 border-collapse">
              <thead className="erp-thead">
                <tr>
                  <th className="py-3.5 px-3 text-center w-36 border-r border-slate-300 dark:border-slate-600 whitespace-nowrap">เลขที่ BOQ</th>
                  <th className="py-3.5 px-3.5 min-w-[200px] border-r border-slate-300 dark:border-slate-600">ชื่องาน / รายละเอียดโครงการ</th>
                  <th className="py-3.5 px-3.5 min-w-[180px] border-r border-slate-300 dark:border-slate-600">ลูกค้า / โครงการ</th>
                  <th className="py-3.5 px-3 text-center w-28 border-r border-slate-300 dark:border-slate-600 whitespace-nowrap">ขนาด (kWp)</th>
                  <th className="py-3.5 px-3 text-right w-28 border-r border-slate-300 dark:border-slate-600 whitespace-nowrap">ค่าวัสดุ</th>
                  <th className="py-3.5 px-3 text-right w-28 border-r border-slate-300 dark:border-slate-600 whitespace-nowrap">ค่าแรง</th>
                  <th className="py-3.5 px-3.5 text-right w-36 border-r border-slate-300 dark:border-slate-600 whitespace-nowrap">ราคาเสนอขาย (สุทธิ)</th>
                  <th className="py-3.5 px-3 text-center w-36 border-r border-slate-300 dark:border-slate-600 whitespace-nowrap">สถานะ</th>
                  <th className="py-3.5 px-3 text-center w-28 whitespace-nowrap">การจัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300 dark:divide-slate-600 bg-white dark:bg-slate-900">
                {paginatedBoqs.map((b, rowIdx) => {
                  const st = STATUS_MAP[b.status] || {
                    label: b.status,
                    color: 'bg-slate-100 text-slate-700 border-slate-300',
                  }
                  return (
                    <tr
                      key={b.id}
                      onClick={() => navigate(`/boq/${b.id}`)}
                      className={`transition-colors border-b border-slate-300 dark:border-slate-600 cursor-pointer ${
                        rowIdx % 2 === 0
                          ? 'bg-white dark:bg-slate-900'
                          : 'bg-slate-50/70 dark:bg-slate-800/40'
                      } hover:!bg-amber-50/80 dark:hover:!bg-slate-800/90`}
                    >
                      {/* 1. เลขที่ BOQ */}
                      <td className="py-3 px-3 text-center font-mono font-bold text-sky-800 dark:text-sky-400 whitespace-nowrap align-middle border-r border-slate-300 dark:border-slate-600">
                        <span className="hover:underline">
                          {b.boq_no}
                        </span>
                      </td>

                      {/* 2. ชื่องาน / รายละเอียดโครงการ */}
                      <td className="py-3 px-3.5 align-middle border-r border-slate-300 dark:border-slate-600">
                        <div className="font-bold text-slate-900 dark:text-slate-100 truncate max-w-[220px]" title={b.title}>
                          {b.title}
                        </div>
                        {b.notes && (
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[220px] mt-0.5" title={b.notes}>
                            {b.notes}
                          </div>
                        )}
                      </td>

                      {/* 3. ลูกค้า / โครงการ */}
                      <td className="py-3 px-3.5 align-middle border-r border-slate-300 dark:border-slate-600">
                        <div className="font-semibold text-slate-800 dark:text-slate-200 truncate max-w-[200px]" title={b.customer_name}>
                          {b.customer_name || '-'}
                        </div>
                        {b.projects && (
                          <div className="mt-0.5">
                            <Link
                              to={`/projects/${b.project_id || b.projects.id}`}
                              onClick={(e) => e.stopPropagation()}
                              className="text-xs text-sky-700 dark:text-sky-400 hover:text-sky-900 hover:underline font-mono font-bold truncate max-w-[200px] inline-flex items-center gap-1"
                              title={`[${b.projects.project_code}] ${b.projects.project_name}`}
                            >
                              <Building2 className="h-3 w-3 text-sky-500 shrink-0" />
                              <span>[{b.projects.project_code}]</span>
                            </Link>
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[200px]" title={b.projects.project_name}>
                              {b.projects.project_name}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* 4. ขนาด (kWp) */}
                      <td className="py-3 px-3 text-center align-middle border-r border-slate-300 dark:border-slate-600 whitespace-nowrap font-mono font-bold text-amber-700 dark:text-amber-400">
                        {Number(b.system_size_kwp || 0) > 0
                          ? `${Number(b.system_size_kwp).toLocaleString()} kWp`
                          : '-'}
                      </td>

                      {/* 5. ค่าวัสดุ */}
                      <td className="py-3 px-3 text-right font-mono text-slate-600 dark:text-slate-300 align-middle border-r border-slate-300 dark:border-slate-600 tabular-nums">
                        {baht(b.total_material_cost || 0)}
                      </td>

                      {/* 6. ค่าแรง */}
                      <td className="py-3 px-3 text-right font-mono text-amber-800 dark:text-amber-400 align-middle border-r border-slate-300 dark:border-slate-600 tabular-nums">
                        {baht(b.total_labor_cost || 0)}
                      </td>

                      {/* 7. ราคาเสนอขาย (สุทธิ) */}
                      <td className="py-3 px-3.5 text-right font-mono font-black text-emerald-700 dark:text-emerald-400 text-sm align-middle border-r border-slate-300 dark:border-slate-600 tabular-nums">
                        ฿{baht(b.grand_total || 0)}
                      </td>

                      {/* 8. สถานะ */}
                      <td className="py-3 px-3 text-center align-middle border-r border-slate-300 dark:border-slate-600 whitespace-nowrap">
                        <span className={`inline-block px-2.5 py-0.5 text-xs font-bold rounded-full border ${st.color}`}>
                          {st.label}
                        </span>
                      </td>

                      {/* 9. การจัดการ */}
                      <td className="py-3 px-3 text-center whitespace-nowrap align-middle" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => navigate(`/boq/${b.id}`)}
                          className="inline-flex items-center justify-center rounded-lg bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-sky-800 dark:text-sky-200 border border-sky-300 dark:border-sky-700 h-8 w-8 text-sm font-semibold transition-all shadow-xs cursor-pointer active:scale-95"
                          title="ดูรายละเอียด BOQ"
                        >
                          <Eye className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                        </button>
                        <RowActionMenu actions={rowActions(b)} icon={MoreVertical} widthClass="w-60" />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* แถบเปลี่ยนหน้า (Pagination < 1 2 3 4 5 6 >) */}
        {!loading && filtered.length > 0 && (
          <div className="rounded-2xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-5 py-3 shadow-xs mt-4">
            <Pagination
              currentPage={currentPage}
              totalItems={filtered.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(newSize) => {
                setPageSize(newSize)
                setCurrentPage(1)
              }}
              pageSizeOptions={[10, 20, 50]}
            />
          </div>
        )}
      </div>

      {printTarget && <BOQPrintModal boq={printTarget.boq} items={printTarget.items} onClose={() => setPrintTarget(null)} />}
      {envelopeTarget && <EnvelopePrintModal quotation={envelopeTarget} docName="BOQ" docCode="BOQ" onClose={() => setEnvelopeTarget(null)} />}
      {shareTarget && <QuotationShareModal boq={shareTarget} onClose={() => setShareTarget(null)} />}
    </div>
  )
}

