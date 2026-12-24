import { useState, useEffect, Fragment } from 'react'
import { rowClick } from '../../lib/rowClick'
import { History, ChevronDown, ChevronRight, Search } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { fetchAuditLog, describeAuditChange, AUDIT_TABLE_LABEL, AUDIT_ACTION_LABEL } from '../../lib/auditLog'
import PageHeader from '../../components/common/PageHeader'
import StatusBadge from '../../components/common/StatusBadge'
import Pagination from '../../components/Pagination'
import FilterSelect from '../../components/common/FilterSelect'

const ACTION_STATUS = { INSERT: 'success', UPDATE: 'pending', DELETE: 'danger', CANCEL: 'cancelled', REVERSE: 'warning' }
const EMPTY_FILTERS = { from: '', to: '', userId: '', action: '', table: '', docNo: '' }

const show = (v) => (v === undefined || v === null || v === '' ? '-' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const formatAt = (at) => new Date(at).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })

function AuditDetail({ row }) {
  const changes = describeAuditChange(row)
  const snapshot = row.action === 'DELETE' ? row.old_row : row.action === 'INSERT' ? row.new_row : null
  return (
    <div className="space-y-2 px-4 py-3 text-xs">
      {row.note && <p><span className="font-semibold">เหตุผล:</span> {row.note}</p>}
      {row.action === 'UPDATE' && (
        changes.length === 0 ? (
          <p className="text-slate-500">ไม่มีข้อมูลที่เปลี่ยน (บันทึกจากระบบเดิมเก็บเฉพาะบางฟิลด์)</p>
        ) : (
          <table className="w-full text-left">
            <thead className="erp-thead">
              <tr>
                <th className="px-2 py-1">ฟิลด์</th>
                <th className="px-2 py-1">ค่าเดิม</th>
                <th className="px-2 py-1">ค่าใหม่</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {changes.map((c) => (
                <tr key={c.field}>
                  <td className="px-2 py-1 font-mono">{c.field}</td>
                  <td className="px-2 py-1 break-all text-rose-700 dark:text-rose-300">{show(c.from)}</td>
                  <td className="px-2 py-1 break-all text-emerald-700 dark:text-emerald-300">{show(c.to)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      )}
      {snapshot && (
        <>
          <p className="font-semibold">{row.action === 'DELETE' ? 'ข้อมูลก่อนลบ' : 'ข้อมูลที่สร้าง'}</p>
          <pre className="max-h-72 overflow-auto rounded-lg bg-slate-50 p-2 dark:bg-slate-800">{JSON.stringify(snapshot, null, 2)}</pre>
        </>
      )}
    </div>
  )
}

export default function AuditLogPage() {
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [docNoInput, setDocNoInput] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [rows, setRows] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [users, setUsers] = useState([])
  const [expandedId, setExpandedId] = useState(null)

  useEffect(() => {
    supabase.from('profiles').select('id, full_name').order('full_name').then(({ data }) => setUsers(data ?? []))
  }, [])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    fetchAuditLog({ ...filters, page, pageSize })
      .then((res) => alive && (setRows(res.rows), setTotal(res.total)))
      .catch((e) => alive && setError(e.message || 'โหลดประวัติไม่สำเร็จ'))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [filters, page, pageSize])

  const userName = (id) => users.find((u) => u.id === id)?.full_name || (id ? id.slice(0, 8) : 'ระบบ')
  const setFilter = (patch) => { setFilters((f) => ({ ...f, ...patch })); setPage(1) }

  return (
    <div className="space-y-3">
      <PageHeader icon={History} title="ประวัติการแก้ไข" subtitle="ใครสร้าง แก้ไข ลบ หรือยกเลิกเอกสารใด พร้อมค่าเดิมและค่าใหม่" />

      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <label className="text-xs">
          <span className="erp-label">ตั้งแต่วันที่</span>
          <input type="date" className="erp-field w-auto" value={filters.from} onChange={(e) => setFilter({ from: e.target.value })} />
        </label>
        <label className="text-xs">
          <span className="erp-label">ถึงวันที่</span>
          <input type="date" className="erp-field w-auto" value={filters.to} onChange={(e) => setFilter({ to: e.target.value })} />
        </label>
        <label className="text-xs">
          <span className="erp-label">ผู้ใช้</span>
          <FilterSelect
            value={filters.userId}
            ariaLabel="ผู้ใช้"
            fallback="person"
            onChange={(v) => setFilter({ userId: v })}
            options={[{ value: '', label: 'ทุกคน' }, ...users.map((u) => ({ value: u.id, label: u.full_name || u.id }))]}
            className="w-52"
          />
        </label>
        <label className="text-xs">
          <span className="erp-label">การกระทำ</span>
          <FilterSelect
            value={filters.action}
            ariaLabel="การกระทำ"
            onChange={(v) => setFilter({ action: v })}
            options={[{ value: '', label: 'ทั้งหมด' }, ...Object.entries(AUDIT_ACTION_LABEL).map(([value, label]) => ({ value, label }))]}
            className="w-44"
          />
        </label>
        <label className="text-xs">
          <span className="erp-label">ประเภทเอกสาร</span>
          <FilterSelect
            value={filters.table}
            ariaLabel="ประเภทเอกสาร"
            onChange={(v) => setFilter({ table: v })}
            options={[{ value: '', label: 'ทั้งหมด' }, ...Object.entries(AUDIT_TABLE_LABEL).map(([value, label]) => ({ value, label }))]}
            className="w-52"
          />
        </label>
        <form
          className="text-xs"
          onSubmit={(e) => { e.preventDefault(); setFilter({ docNo: docNoInput.trim() }) }}
        >
          <span className="erp-label">เลขที่เอกสาร</span>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className="erp-field pl-8" placeholder="พิมพ์แล้วกด Enter" value={docNoInput} onChange={(e) => setDocNoInput(e.target.value)} />
          </div>
        </form>
        <button
          type="button"
          className="text-xs text-sky-700 hover:underline dark:text-sky-400"
          onClick={() => { setFilters(EMPTY_FILTERS); setDocNoInput(''); setPage(1) }}
        >
          ล้างตัวกรอง
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="table-auto w-full text-left text-sm text-slate-600 dark:text-slate-400">
            <thead className="erp-thead">
              <tr>
                <th className="w-8 px-3 py-2"></th>
                <th className="px-3 py-2 whitespace-nowrap">วันเวลา</th>
                <th className="px-3 py-2 whitespace-nowrap">ผู้ใช้</th>
                <th className="px-3 py-2 text-center whitespace-nowrap">การกระทำ</th>
                <th className="px-3 py-2 whitespace-nowrap">ประเภทเอกสาร</th>
                <th className="px-3 py-2 whitespace-nowrap">เลขที่เอกสาร</th>
                <th className="px-3 py-2 text-center whitespace-nowrap">ที่มา</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr><td colSpan="7" className="erp-empty">กำลังโหลดประวัติ...</td></tr>
              ) : error ? (
                <tr><td colSpan="7" className="erp-empty text-rose-600">{error}</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan="7" className="erp-empty">ไม่พบประวัติตามเงื่อนไขที่เลือก (ประวัติแสดงเฉพาะผู้ดูแลระบบ ฝ่ายบัญชี และผู้บริหาร)</td></tr>
              ) : (
                rows.map((row) => {
                  const key = `${row.source}-${row.id}`
                  const isExpanded = expandedId === key
                  return (
                    <Fragment key={key}>
                      <tr
                        {...rowClick(() => setExpandedId(isExpanded ? null : key))}
                        className={`cursor-pointer transition hover:bg-slate-50 dark:hover:bg-slate-800/80 ${isExpanded ? 'bg-slate-50/70 dark:bg-slate-800/60' : ''}`}
                      >
                        <td className="px-3 py-1.5 text-center text-slate-400">
                          {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        </td>
                        <td className="px-3 py-1.5 whitespace-nowrap">{formatAt(row.at)}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap">
                          {userName(row.user_id)}
                          {row.user_role && <span className="ml-1 text-xs text-slate-400">({row.user_role})</span>}
                        </td>
                        <td className="px-3 py-1.5 text-center">
                          <StatusBadge status={ACTION_STATUS[row.action]} label={AUDIT_ACTION_LABEL[row.action] || row.action} />
                        </td>
                        <td className="px-3 py-1.5 whitespace-nowrap">{AUDIT_TABLE_LABEL[row.table_name] || row.table_name}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap font-medium text-slate-800 dark:text-slate-200">{row.doc_no || '-'}</td>
                        <td className="px-3 py-1.5 text-center">
                          {row.source === 'rpc'
                            ? <StatusBadge status="open" variant="plain" label="คำสั่งระบบ (มีเหตุผล)" />
                            : <StatusBadge status="draft" variant="plain" label="บันทึกอัตโนมัติ" />}
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="bg-slate-50/40 dark:bg-slate-800/30">
                          <td colSpan="7"><AuditDetail row={row} /></td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {!loading && total > 0 && (
          <div className="border-t border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-900">
            <Pagination
              currentPage={page}
              totalItems={total}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(size) => { setPageSize(size); setPage(1) }}
              pageSizeOptions={[20, 50, 100]}
            />
          </div>
        )}
      </div>
    </div>
  )
}
