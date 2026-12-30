import { toast } from '../../lib/toast'
import { confirmDanger, confirmDialog } from '../../lib/confirmDialog'
import { useEffect, useState, useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import { loadErrorOf } from '../../lib/loadError'
import { rowClick } from '../../lib/rowClick'
import { baht } from '../../lib/projects'
import { useAuth } from '../../context/AuthContext'
import { can, errorMessage } from '../../lib/permissions'
import { fetchUnifiedCustomers } from '../../lib/contactsSync'
import { findLiveBoqQuotation, matchBoqCustomer } from '../../lib/boqToQuotation'
import { fetchDocumentLinks } from '../../lib/documentLinks'
import { tryDeleteDocument } from '../../lib/deleteFlow'
import { localYmd } from '../../lib/dates'
import RowActionMenu from '../../components/common/RowActionMenu'
import BOQPrintModal from '../../components/reports/BOQPrintModal'
import EnvelopePrintModal from '../../components/reports/EnvelopePrintModal'
import QuotationShareModal from '../../components/quotations/QuotationShareModal'
import Pagination from '../../components/Pagination'
import PageHeader from '../../components/common/PageHeader'
import TableState from '../../components/common/TableState'
import StatusTabs from '../../components/common/StatusTabs'
import StatusBadge from '../../components/common/StatusBadge'
import Button from '../../components/common/Button'
import ColumnVisibilityMenu from '../../components/common/ColumnVisibilityMenu'
import {
  Calculator,
  Plus,
  Search,
  ArrowRight,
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

export default function BOQList() {
  const navigate = useNavigate()
  const { profile } = useAuth()
  const canEdit = can(profile?.role, 'quotations')
  const [boqs, setBoqs] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [printTarget, setPrintTarget] = useState(null) // { boq, items }
  const [envelopeTarget, setEnvelopeTarget] = useState(null)
  const [shareTarget, setShareTarget] = useState(null)
  const [search, setSearch] = useState('')
  const [boqCols, setBoqCols] = useState([
    { key: 'title', label: 'ชื่องาน / รายละเอียดโครงการ', visible: true },
    { key: 'customer', label: 'ลูกค้า / โครงการ', visible: true },
    { key: 'size', label: 'ขนาด (kWp)', visible: true },
    { key: 'material', label: 'ค่าวัสดุ', visible: false },
    { key: 'labor', label: 'ค่าแรง', visible: false },
    { key: 'total', label: 'ราคาเสนอขาย (สุทธิ)', visible: true },
    { key: 'status', label: 'สถานะ', visible: true },
  ])
  const isBoqColVisible = (key) => boqCols.find((c) => c.key === key)?.visible !== false
  const toggleBoqCol = (key) => setBoqCols((prev) => prev.map((c) => (c.key === key ? { ...c, visible: !c.visible } : c)))
  const [filterStatus, setFilterStatus] = useState('all')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(10) // 10 | 20 | 50

  const fetchBOQs = async () => {
    setLoading(true)
    try {
      // ดึงข้อมูล boqs และ projects ควบคู่กัน (แก้ปัญหา PostgREST Foreign Key Relationship Error: PGRST200)
      const [boqsRes, projectsRes] = await Promise.all([
        fetchAll(() => supabase.from('boqs').select('*').order('created_at', { ascending: false })),
        supabase.from('projects').select('id, project_code, project_name'),
      ])

      setLoadError(loadErrorOf(boqsRes, projectsRes))

      const projMap = new Map((projectsRes.data || []).map((p) => [p.id, p]))
      const merged = (boqsRes.data || []).map((b) => ({
        ...b,
        projects: projMap.get(b.project_id) || null,
      }))

      setBoqs(merged)
    } catch (err) {
      console.error('Failed to load BOQs:', err)
      setLoadError(loadErrorOf({ error: err }))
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
    let live
    try {
      const qt = (await fetchDocumentLinks('BOQ', b.id)).find((l) => l.doc_type === 'QT')
      live = qt && { quotation_no: qt.doc_no }
    } catch {
      // shortcut: falls back to the client check while migration 158 (document_links) is unapplied, remove once 158 is live on every env
      live = await findLiveBoqQuotation(supabase, b)
    }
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
    await tryDeleteDocument({
      type: 'BOQ',
      id: b.id,
      docNo: b.boq_no,
      remove: async () => {
        assertTouched(await supabase.from('boqs').delete().eq('id', b.id).select('id'))
        setBoqs((prev) => prev.filter((x) => x.id !== b.id))
        toast(`ลบแล้ว ${b.boq_no}`, 'success')
      },
    })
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
  const statusTabs = [
    ['all', 'ทั้งหมด', 'neutral', true],
    ['draft', 'ฉบับร่าง', 'neutral', true],
    ['approved', 'อนุมัติแล้ว', 'success', true],
    ['converted_to_quotation', 'เปิดใบเสนอราคาแล้ว', 'info', true],
    ['archived', 'เก็บถาวร', 'neutral', false],
    ['cancelled', 'ยกเลิก', 'danger', false],
  ]
    .map(([key, label, tone, always]) => ({ key, label, tone, always, count: key === 'all' ? boqs.length : boqs.filter((b) => b.status === key).length }))
    .filter((t) => t.always || t.count > 0 || t.key === filterStatus)
  const totalKwp = activeBoqs.reduce((s, b) => s + Number(b.system_size_kwp || 0), 0)

  return (
    <div className="space-y-2">
      {/* 1. Header & Actions */}
      <PageHeader
        icon={Calculator}
        title="BOQ"
        subtitle="ถอดแบบ คิดต้นทุน และแปลงเป็นใบเสนอราคา"
        actions={<Button as={Link} to="/boq/new" size="sm" icon={<Plus className="h-4 w-4" />}>สร้าง BOQ ใหม่</Button>}
      />

      {/* 2. Search and Filters */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 shadow-2xs space-y-1.5">
        <StatusTabs
          items={statusTabs}
          value={filterStatus}
          onChange={(key) => setFilterStatus(filterStatus === key ? 'all' : key)}
          summary={<>{activeBoqs.length} งาน · <b>{totalKwp.toLocaleString()}</b> kWp · รวม <b>฿{baht(totalValue)}</b></>}
        />
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            aria-label="ค้นหา BOQ"
            placeholder="ค้นหาเลขที่ BOQ, ชื่องาน, ลูกค้า..."
            className="input pl-9 py-1.5 text-sm"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <ColumnVisibilityMenu columns={boqCols} onToggle={toggleBoqCol} />
      </div>

      {/* 3. Table */}
          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
            <table className="table-auto w-full text-sm min-w-[950px] divide-y divide-slate-200 dark:divide-slate-800 border-collapse">
              <thead className="erp-thead">
                <tr>
                  <th className="py-2 px-2 text-center w-36 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">เลขที่ BOQ</th>
                  {isBoqColVisible('title') && (
                    <th className="py-2 px-2 min-w-[170px] border-r border-slate-200/70 dark:border-slate-700/60">ชื่องาน / รายละเอียดโครงการ</th>
                  )}
                  {isBoqColVisible('customer') && (
                    <th className="py-2 px-2 min-w-[150px] border-r border-slate-200/70 dark:border-slate-700/60">ลูกค้า / โครงการ</th>
                  )}
                  {isBoqColVisible('size') && (
                    <th className="py-2 px-2 text-center w-28 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">ขนาด (kWp)</th>
                  )}
                  {isBoqColVisible('material') && (
                    <th className="py-2 px-2 text-right w-28 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">ค่าวัสดุ</th>
                  )}
                  {isBoqColVisible('labor') && (
                    <th className="py-2 px-2 text-right w-28 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">ค่าแรง</th>
                  )}
                  {isBoqColVisible('total') && (
                    <th className="py-2 px-2 text-right w-36 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">ราคาเสนอขาย (สุทธิ)</th>
                  )}
                  {isBoqColVisible('status') && (
                    <th className="py-2 px-2 text-center w-36 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">สถานะ</th>
                  )}
                  <th className="py-2 px-2 text-center w-28 whitespace-nowrap">การจัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900">
                <TableState
                  cols={boqCols.filter((c) => c.visible !== false).length + 2}
                  loading={loading}
                  error={loadError}
                  onRetry={fetchBOQs}
                  isEmpty={filtered.length === 0}
                  emptyText={boqs.length > 0 ? 'ไม่พบ BOQ ตามเงื่อนไขที่เลือก' : (
                    <>
                      <div>ยังไม่มีรายการ BOQ ในระบบ</div>
                      <Link to="/boq/new" className="mt-1 inline-block text-sm font-bold text-sky-600 dark:text-sky-400 hover:underline">
                        + คลิกเพื่อเริ่มสร้าง BOQ โครงการแรก
                      </Link>
                    </>
                  )}
                >
                {paginatedBoqs.map((b) => {
                  return (
                    <tr
                      key={b.id}
                      {...rowClick(() => navigate(`/boq/${b.id}`))}
                      className="transition-colors border-b border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    >
                      {/* 1. เลขที่ BOQ */}
                      <td className="py-1.5 px-2 text-center font-mono font-bold text-sky-800 dark:text-sky-400 whitespace-nowrap align-middle border-r border-slate-200/70 dark:border-slate-700/60">
                        <span className="hover:underline">
                          {b.boq_no}
                        </span>
                      </td>

                      {isBoqColVisible('title') && (
/* 2. ชื่องาน / รายละเอียดโครงการ */
                                            <td className="py-1.5 px-2 align-middle border-r border-slate-200/70 dark:border-slate-700/60">
                        <div className="font-bold text-slate-900 dark:text-slate-100 truncate max-w-[190px]" title={b.title}>
                          {b.title}
                        </div>
                        {b.notes && (
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[190px] mt-0.5" title={b.notes}>
                            {b.notes}
                          </div>
                        )}
                      </td>

                      )}

                      {isBoqColVisible('customer') && (
/* 3. ลูกค้า / โครงการ */
                                            <td className="py-1.5 px-2 align-middle border-r border-slate-200/70 dark:border-slate-700/60">
                        <div className="font-semibold text-slate-800 dark:text-slate-200 truncate max-w-[160px]" title={b.customer_name}>
                          {b.customer_name || '-'}
                        </div>
                        {b.projects && (
                          <div className="mt-0.5">
                            <Link
                              to={`/projects/${b.project_id || b.projects.id}`}
                              onClick={(e) => e.stopPropagation()}
                              className="text-xs text-sky-700 dark:text-sky-400 hover:text-sky-900 hover:underline font-mono font-bold truncate max-w-[160px] inline-flex items-center gap-1"
                              title={`[${b.projects.project_code}] ${b.projects.project_name}`}
                            >
                              <Building2 className="h-3 w-3 text-sky-500 shrink-0" />
                              <span>[{b.projects.project_code}]</span>
                            </Link>
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[160px]" title={b.projects.project_name}>
                              {b.projects.project_name}
                            </div>
                          </div>
                        )}
                      </td>

                      )}

                      {isBoqColVisible('size') && (
/* 4. ขนาด (kWp) */
                                            <td className="py-1.5 px-2 text-center align-middle border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap font-mono font-bold text-amber-700 dark:text-amber-400">
                        {Number(b.system_size_kwp || 0) > 0
                          ? `${Number(b.system_size_kwp).toLocaleString()} kWp`
                          : '-'}
                      </td>

                      )}

                      {isBoqColVisible('material') && (
/* 5. ค่าวัสดุ */
                                            <td className="py-1.5 px-2 text-right font-mono text-slate-600 dark:text-slate-300 align-middle border-r border-slate-200/70 dark:border-slate-700/60 tabular-nums">
                        {baht(b.total_material_cost || 0)}
                      </td>

                      )}

                      {isBoqColVisible('labor') && (
/* 6. ค่าแรง */
                                            <td className="py-1.5 px-2 text-right font-mono text-amber-800 dark:text-amber-400 align-middle border-r border-slate-200/70 dark:border-slate-700/60 tabular-nums">
                        {baht(b.total_labor_cost || 0)}
                      </td>

                      )}

                      {isBoqColVisible('total') && (
/* 7. ราคาเสนอขาย (สุทธิ) */
                                            <td className="py-1.5 px-2 text-right font-mono font-black text-emerald-700 dark:text-emerald-400 text-sm align-middle border-r border-slate-200/70 dark:border-slate-700/60 tabular-nums">
                        ฿{baht(b.grand_total || 0)}
                      </td>

                      )}

                      {isBoqColVisible('status') && (
/* 8. สถานะ */
                                            <td className="py-1.5 px-2 text-center align-middle border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">
                        <StatusBadge status={b.status} />
                      </td>

                      )}

                      {/* 9. การจัดการ */}
                      <td className="py-1.5 px-2 text-center whitespace-nowrap align-middle" onClick={(e) => e.stopPropagation()}>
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
                </TableState>
              </tbody>
            </table>
        {!loading && filtered.length > 0 && (
            <Pagination
              className="px-3 border-t border-slate-200 dark:border-slate-800"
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
        )}
          </div>

      {printTarget && <BOQPrintModal boq={printTarget.boq} items={printTarget.items} onClose={() => setPrintTarget(null)} />}
      {envelopeTarget && <EnvelopePrintModal quotation={envelopeTarget} docName="BOQ" docCode="BOQ" onClose={() => setEnvelopeTarget(null)} />}
      {shareTarget && <QuotationShareModal boq={shareTarget} onClose={() => setShareTarget(null)} />}
    </div>
  )
}

