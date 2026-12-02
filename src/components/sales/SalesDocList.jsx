import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { MoreHorizontal } from 'lucide-react'
import ListToolbar from '../common/ListToolbar'
import StatusBadge from '../common/StatusBadge'
import SkeletonTable from '../common/SkeletonTable'
import Pagination from '../Pagination'
import CancelDocDialog from './CancelDocDialog'
import CreateTaxReceiptModal from './CreateTaxReceiptModal'
import CreditNoteModal from '../accounting/CreditNoteModal'
import { DOC_META, STATUS_OPTIONS, docDate, docNo, docStatus, statusGroup } from './docMeta'
import SalesDocPrintModal from '../reports/SalesDocPrintModal'
import { fetchDocChain, fetchSalesDocs } from '../../lib/salesDocumentsApi'
import { docTitles, effectiveVatPoint } from '../../lib/salesDocuments'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'

// Customer/project names live on the quotation, not on BL/INV/CN rows.
async function attachParties(rows) {
  const ids = [...new Set(rows.map((r) => r.quotation_id).filter(Boolean))]
  if (!ids.length) return rows
  const { data } = await supabase
    .from('quotations')
    .select('id, customer_name, projects(project_name)')
    .in('id', ids)
  const byId = new Map((data || []).map((q) => [q.id, q]))
  return rows.map((r) => {
    const q = byId.get(r.quotation_id)
    return { ...r, _party: q?.customer_name || q?.projects?.project_name || '-', _project: q?.projects?.project_name }
  })
}

const menuItem = 'block w-full px-3 py-1.5 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800'

export default function SalesDocList({ docType }) {
  const meta = DOC_META[docType]
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [data, setData] = useState({ rows: [], count: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [menuId, setMenuId] = useState(null)
  const [invFor, setInvFor] = useState(null)
  const [cancelId, setCancelId] = useState(null)
  const [cnFor, setCnFor] = useState(null)
  const [printing, setPrinting] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchSalesDocs(docType, { search, status, page, pageSize })
      setData({ rows: await attachParties(res.rows), count: res.count })
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [docType, search, status, page, pageSize])

  useEffect(() => { load() }, [load])
  useEffect(() => { setPage(1) }, [docType, search, status])
  useEffect(() => {
    const close = () => setMenuId(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [])

  const openPrint = async (row) => {
    try {
      setPrinting({ doc: row, chain: await fetchDocChain(docType, row.id) })
    } catch (e) {
      setError(e.message)
    }
  }

  const actions = (row) => {
    const st = docStatus(row)
    const out = []
    if (docType === 'BL' && st === 'รอเก็บเงิน') {
      out.push({ label: `สร้าง${docTitles(effectiveVatPoint(row)).inv}`, onClick: () => setInvFor(row) })
    }
    if (docType === 'INV' && st !== 'ยกเลิก') out.push({ label: 'สร้างใบลดหนี้', onClick: () => setCnFor(row) })
    out.push({ label: 'พิมพ์', onClick: () => openPrint(row) })
    if (docType !== 'INV' && st !== 'ยกเลิก') out.push({ label: 'ยกเลิก', danger: true, onClick: () => setCancelId(row.id) })
    return out
  }

  return (
    <div className="space-y-3">
      <h1 className="text-lg font-bold">{meta.title}</h1>
      <ListToolbar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder={meta.placeholder}
        statusOptions={STATUS_OPTIONS[docType].map((s) => ({ value: s, label: s }))}
        activeStatus={status}
        onStatusChange={setStatus}
        datePresets={[]}
      />
      {error && <p className="text-sm text-rose-600">{error}</p>}
      <div className="rounded-card border border-[var(--border)] bg-[var(--surface)]">
        {loading ? (
          <SkeletonTable rows={6} cols={6} />
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 text-left text-xs text-slate-500 dark:border-slate-800">
              <tr>
                <th className="px-3 py-2">วันที่</th>
                <th className="px-3 py-2">เลขที่</th>
                <th className="px-3 py-2">ลูกค้า/โปรเจกต์</th>
                <th className="px-3 py-2 text-right">ยอดสุทธิ</th>
                <th className="px-3 py-2">สถานะ</th>
                <th className="w-10 px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-500">ไม่พบเอกสาร</td></tr>
              )}
              {data.rows.map((row) => {
                const st = docStatus(row)
                return (
                  <tr key={row.id} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="px-3 py-2">{docDate(row)}</td>
                    <td className="px-3 py-2">
                      <Link to={`${meta.base}/${row.id}`} className="font-medium text-amber-700 hover:underline">{docNo(docType, row)}</Link>
                    </td>
                    <td className="px-3 py-2">{row._party}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{baht(docType === 'INV' ? row.net_received : row.total_amount)}</td>
                    <td className="px-3 py-2"><StatusBadge group={statusGroup(st)} label={st} /></td>
                    <td className="relative px-3 py-2">
                      <button
                        type="button"
                        aria-label="เมนู"
                        onClick={(e) => { e.stopPropagation(); setMenuId(menuId === row.id ? null : row.id) }}
                        className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                      {menuId === row.id && (
                        <div className="absolute right-3 top-9 z-20 w-56 rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
                          {actions(row).map((a) => (
                            <button
                              key={a.label}
                              type="button"
                              disabled={a.disabled}
                              onClick={() => { setMenuId(null); a.onClick?.() }}
                              className={`${menuItem} ${a.danger ? 'text-rose-600' : ''} disabled:cursor-not-allowed disabled:text-slate-400`}
                            >
                              {a.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
      <Pagination currentPage={page} totalItems={data.count} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1) }} />
      {invFor && (
        <CreateTaxReceiptModal billing={invFor} onClose={() => setInvFor(null)} onCreated={() => { setInvFor(null); load() }} />
      )}
      {cnFor && (
        <CreditNoteModal isOpen={Boolean(cnFor)} taxReceipt={cnFor} onClose={() => setCnFor(null)} onSuccess={() => { setCnFor(null); load() }} />
      )}
      {printing && <SalesDocPrintModal docType={docType} doc={printing.doc} chain={printing.chain} onClose={() => setPrinting(null)} />}
      {cancelId && (
        <CancelDocDialog docType={docType} docId={cancelId} onClose={() => setCancelId(null)} onDone={() => { setCancelId(null); load() }} />
      )}
    </div>
  )
}
