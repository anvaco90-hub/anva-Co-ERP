import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRightLeft, Building2, FileText, Paperclip, Plus, Search, X } from 'lucide-react'
import StatusBadge from '../../components/common/StatusBadge'
import SkeletonTable from '../../components/common/SkeletonTable'
import Pagination from '../../components/Pagination'
import R2Image from '../../components/R2Image'
import { fetchExpenses } from '../../lib/expensesApi'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'

const LIST = '/accounting/expenses'
const PAY_STATUSES = ['รอชำระเงิน', 'ชำระบางส่วน', 'ชำระเงินแล้ว', 'ยกเลิก']
const PAY_GROUP = { รอชำระเงิน: 'warning', ชำระบางส่วน: 'partial', ชำระเงินแล้ว: 'success', ยกเลิก: 'danger' }

const keysOf = (v) => (Array.isArray(v) ? v.filter(Boolean) : [])
// shortcut: first attachment/evidence key only (not the latest payment slip), upgrade if users need slip thumbs
const thumbKey = (r) => keysOf(r.attachment_keys)[0] || keysOf(r.evidence_keys)[0] || r.attachment_url || null
const isPdf = (k) => /\.pdf($|\?)/i.test(String(k))

/** Party + project names for each row (the view has ids only). */
async function attachDisplay(rows) {
  const ids = (key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))]
  const byId = async (table, cols, list) => {
    if (!list.length) return new Map()
    const { data } = await supabase.from(table).select(cols).in('id', list)
    return new Map((data || []).map((x) => [x.id, x]))
  }
  const [vendors, contacts] = await Promise.all([
    byId('vendors', 'id, vendor_name', ids('vendor_id')),
    byId('contacts', 'id, company_name', ids('contact_id')),
  ])
  return rows.map((r) => ({
    ...r,
    _party:
      contacts.get(r.contact_id)?.company_name ||
      vendors.get(r.vendor_id)?.vendor_name ||
      r.vendor_name ||
      r.advance_payer_name ||
      '-',
  }))
}

export default function ExpenseListPage() {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [payStatus, setPayStatus] = useState('')
  const [projectId, setProjectId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [projects, setProjects] = useState([])
  const [data, setData] = useState({ rows: [], total: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    supabase
      .from('projects')
      .select('id, project_code, project_name')
      .order('project_code')
      .then(({ data: p }) => setProjects(p || []))
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchExpenses({ search, payStatus, projectId, from, to, page, pageSize })
      setData({ total: res.total, rows: await attachDisplay(res.rows) })
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [search, payStatus, projectId, from, to, page, pageSize])

  useEffect(() => { load() }, [load])
  useEffect(() => { setPage(1) }, [search, payStatus, projectId, from, to])

  const projectById = new Map(projects.map((p) => [p.id, p]))
  const hasFilter = Boolean(search || payStatus || projectId || from || to)
  const clearFilters = () => { setSearch(''); setPayStatus(''); setProjectId(''); setFrom(''); setTo('') }
  const inputCls = 'rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-800 focus:outline-none focus:border-emerald-600 dark:focus:border-emerald-400 focus:ring-1 focus:ring-emerald-600/20'
  const btnSecondary = 'inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 shadow-2xs transition'

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">ค่าใช้จ่าย (EXP)</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">บันทึกค่าใช้จ่ายโครงการและค่าใช้จ่ายสำนักงาน พร้อมสถานะการจ่ายเงิน</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`${LIST}/advances`} className={btnSecondary}>
            <ArrowRightLeft className="h-3.5 w-3.5" />
            <span>เงินสำรองจ่ายรอคืน</span>
          </Link>
          <Link to={`${LIST}/new?kind=internal`} className={btnSecondary}>
            <Building2 className="h-3.5 w-3.5" />
            <span>สร้างค่าใช้จ่ายสำนักงาน</span>
          </Link>
          <Link
            to={`${LIST}/new`}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 dark:bg-amber-500 dark:hover:bg-amber-400 px-3.5 py-1.5 text-xs font-semibold text-white dark:text-slate-950 shadow-xs transition"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>สร้างใหม่</span>
          </Link>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-wrap items-center gap-2 text-xs">
        <div className="relative min-w-[220px] max-w-sm flex-1">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          <input
            type="text"
            aria-label="ค้นหาเลขที่เอกสาร"
            placeholder="ค้นหาเลขที่ EXP / เลขอ้างอิง"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`w-full pl-9 pr-8 ${inputCls}`}
          />
          {search && (
            <button type="button" aria-label="ล้างคำค้นหา" onClick={() => setSearch('')} className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <select aria-label="สถานะการจ่าย" value={payStatus} onChange={(e) => setPayStatus(e.target.value)} className={inputCls}>
          <option value="">ทุกสถานะ</option>
          {PAY_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select aria-label="โครงการ" value={projectId} onChange={(e) => setProjectId(e.target.value)} className={`${inputCls} max-w-[220px]`}>
          <option value="">ทุกโครงการ</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} {p.project_name || ''}</option>)}
        </select>
        <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <span>ตั้งแต่</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} />
        </label>
        <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <span>ถึง</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} />
        </label>
        <div className="ml-auto flex items-center gap-2.5">
          {hasFilter && (
            <button type="button" onClick={clearFilters} className="text-rose-600 dark:text-rose-400 hover:underline font-semibold cursor-pointer">
              ล้างตัวกรอง
            </button>
          )}
          <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
            พบ <strong className="text-slate-800 dark:text-slate-100 tabular-nums">{data.total}</strong> รายการ
          </span>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}

      <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs">
        {loading ? (
          <SkeletonTable rows={6} cols={7} />
        ) : (
          <table className="table-auto w-full text-left text-xs divide-y divide-slate-200 dark:divide-slate-800">
            <thead className="bg-slate-100/90 dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 font-bold text-[11px]">
              <tr>
                <th className="py-3 px-3 w-16 text-center">เอกสาร</th>
                <th className="py-3 px-3 whitespace-nowrap">วันที่</th>
                <th className="py-3 px-3 whitespace-nowrap">เลขที่</th>
                <th className="py-3 px-3 min-w-[220px]">ผู้จำหน่าย / โปรเจค</th>
                <th className="py-3 px-3">หมวดหมู่</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">ยอดรวม (บาท)</th>
                <th className="py-3 px-3 text-center whitespace-nowrap">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {data.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400 dark:text-slate-500">
                    <FileText className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600 mb-2" aria-hidden="true" />
                    <div className="font-medium text-slate-600 dark:text-slate-300">ไม่พบค่าใช้จ่ายตามเงื่อนไขที่เลือก</div>
                  </td>
                </tr>
              ) : (
                data.rows.map((row) => {
                  const key = thumbKey(row)
                  const fileCount = keysOf(row.attachment_keys).length + keysOf(row.evidence_keys).length + (row.attachment_url ? 1 : 0)
                  const project = projectById.get(row.project_id)
                  const st = row.pay_status || '-'
                  return (
                    <tr
                      key={row.id}
                      onClick={() => navigate(`${LIST}/${row.id}`)}
                      className="cursor-pointer transition-colors hover:bg-emerald-50/70 dark:hover:bg-slate-800/90"
                    >
                      <td className="py-2 px-3 text-center align-middle">
                        {key && !isPdf(key) ? (
                          <R2Image fileKey={key} alt={`เอกสาร ${row.expense_no}`} className="mx-auto h-10 w-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700" />
                        ) : (
                          <FileText className={`mx-auto h-6 w-6 ${key ? 'text-sky-600' : 'text-slate-300 dark:text-slate-600'}`} aria-hidden="true" />
                        )}
                      </td>
                      <td className="py-2 px-3 align-middle whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-300">{row.expense_date || '-'}</td>
                      <td className="py-2 px-3 align-middle whitespace-nowrap">
                        <Link
                          to={`${LIST}/${row.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 font-bold font-mono text-sky-800 dark:text-sky-400 hover:underline"
                        >
                          {row.expense_no || '-'}
                          {fileCount > 0 && <Paperclip className="h-3 w-3 text-slate-400" aria-label={`ไฟล์แนบ ${fileCount} ไฟล์`} />}
                        </Link>
                        {row.is_legacy && <div className="text-[10px] text-slate-400">รูปแบบเดิม</div>}
                      </td>
                      <td className="py-2 px-3 align-middle">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{row._party}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {project ? `${project.project_code} ${project.project_name || ''}` : 'HQ'}
                        </div>
                      </td>
                      <td className="py-2 px-3 align-middle text-slate-600 dark:text-slate-300">{row.expense_category || '-'}</td>
                      <td className="py-2 px-3 align-middle text-right font-bold tabular-nums text-slate-900 dark:text-slate-100">{baht(row.total_amount)}</td>
                      <td className="py-2 px-3 align-middle text-center">
                        <StatusBadge group={PAY_GROUP[st] || 'draft'} label={st} />
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        )}
      </div>

      <Pagination
        currentPage={page}
        totalItems={data.total}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(n) => { setPageSize(n); setPage(1) }}
      />
    </div>
  )
}
