import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Ban, Eye, FilePlus2, FileText, MoreVertical, Plus, Printer, Receipt, RefreshCw, Search, X } from 'lucide-react'
import StatusBadge from '../../components/common/StatusBadge'
import Pagination from '../../components/Pagination'
import CancelDocDialog from '../../components/sales/CancelDocDialog'
import SalesDocPrintModal from '../../components/reports/SalesDocPrintModal'
import { DOC_META, STATUS_OPTIONS, docDate, docNo, docStatus, statusGroup } from '../../components/sales/docMeta'
import { fetchDocChain, fetchSalesDocs } from '../../lib/salesDocumentsApi'
import { docTitles, effectiveVatPoint } from '../../lib/salesDocuments'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { can } from '../../lib/permissions'
import { baht } from '../../lib/projects'

const SUBTITLE = {
  BL: 'ใบแจ้งหนี้/ใบวางบิลถึงลูกค้า ออกจากงวดของใบเสนอราคา หรือออกตรงโดยกรอกรายการเอง',
  INV: 'ใบกำกับภาษี/ใบเสร็จรับเงินหลังรับชำระ ออกจากใบวางบิล หรือขายเงินสดโดยไม่ผ่านใบวางบิล',
  CN: 'ใบลดหนี้/ใบกำกับภาษี สำหรับคืนเงินลูกค้า ต้องอ้างอิงใบกำกับภาษีเดิมเสมอ',
}

// card accent per status: [active classes, idle classes, value text]
const CARD_TONE = {
  danger: [
    'border-rose-600 dark:border-rose-400 bg-rose-50/80 dark:bg-rose-950/40 ring-2 ring-rose-500/25',
    'border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900/80 hover:border-rose-400 dark:hover:border-rose-700 shadow-2xs',
    'text-rose-900 dark:text-rose-300',
  ],
  success: [
    'border-emerald-600 dark:border-emerald-400 bg-emerald-50/80 dark:bg-emerald-950/40 ring-2 ring-emerald-500/25',
    'border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900/80 hover:border-emerald-400 dark:hover:border-emerald-700 shadow-2xs',
    'text-emerald-900 dark:text-emerald-300',
  ],
  warning: [
    'border-amber-600 dark:border-amber-400 bg-amber-50/80 dark:bg-amber-950/40 ring-2 ring-amber-500/25',
    'border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900/80 hover:border-amber-400 dark:hover:border-amber-700 shadow-2xs',
    'text-amber-900 dark:text-amber-300',
  ],
  all: [
    'border-slate-800 dark:border-slate-200 bg-slate-100/80 dark:bg-slate-800/70 ring-2 ring-slate-800/20 dark:ring-slate-200/20',
    'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/80 hover:border-slate-400 dark:hover:border-slate-600 shadow-2xs',
    'text-slate-900 dark:text-slate-100',
  ],
}

/** Party (snapshot, else QT) and the referenced doc number for each row. */
async function attachDisplay(docType, rows) {
  if (!rows.length) return rows
  const ids = (key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))]
  const byId = async (table, cols, list) => {
    if (!list.length) return new Map()
    const { data } = await supabase.from(table).select(cols).in('id', list)
    return new Map((data || []).map((x) => [x.id, x]))
  }
  const [qts, bls, invs] = await Promise.all([
    byId('quotations', 'id, quotation_no, customer_name, projects(project_name)', ids('quotation_id')),
    // BL snapshot names the customer of an INV/CN issued from an unreferenced BL
    docType !== 'BL' ? byId('sales_invoices', 'id, invoice_no, customer_name', ids(docType === 'INV' ? 'billing_id' : 'invoice_id')) : new Map(),
    docType === 'CN' ? byId('tax_receipts', 'id, receipt_no, customer_name', ids('tax_receipt_id')) : new Map(),
  ])
  return rows.map((r) => {
    const q = qts.get(r.quotation_id)
    const ref =
      docType === 'BL'
        ? q && { no: q.quotation_no, to: `/quotations/${q.id}` }
        : docType === 'INV'
          ? bls.get(r.billing_id) && { no: bls.get(r.billing_id).invoice_no, to: `${DOC_META.BL.base}/${r.billing_id}` }
          : invs.get(r.tax_receipt_id) && { no: invs.get(r.tax_receipt_id).receipt_no, to: `${DOC_META.INV.base}/${r.tax_receipt_id}` }
    return {
      ...r,
      _party: r.customer_name || q?.customer_name || invs.get(r.tax_receipt_id)?.customer_name || bls.get(r.billing_id || r.invoice_id)?.customer_name || '-',
      _project: q?.projects?.project_name || '',
      _ref: ref || null,
    }
  })
}

const menuItem = 'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition'

export default function SalesDocListPage({ docType }) {
  const { profile } = useAuth()
  const canWrite = can(profile?.role, 'sales_docs')
  const meta = DOC_META[docType]
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [data, setData] = useState({ rows: [], count: 0, summary: {} })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [menuId, setMenuId] = useState(null)
  const [cancelId, setCancelId] = useState(null)
  const [printing, setPrinting] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchSalesDocs(docType, { search, status, dateFrom, dateTo, page, pageSize })
      setData({ ...res, rows: await attachDisplay(docType, res.rows) })
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [docType, search, status, dateFrom, dateTo, page, pageSize])

  useEffect(() => { load() }, [load])
  useEffect(() => { setPage(1) }, [docType, search, status, dateFrom, dateTo])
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
    const out = [
      {
        label: 'ดูรายละเอียดเอกสาร',
        icon: Eye,
        iconCls: 'text-slate-500 dark:text-slate-400',
        cls: 'text-slate-700 dark:text-slate-200',
        onClick: () => navigate(`${meta.base}/${row.id}`),
      },
    ]
    if (canWrite && docType === 'BL' && st === 'รอเก็บเงิน') {
      out.push({
        label: `ออก${docTitles(effectiveVatPoint(row)).inv}`,
        icon: Receipt,
        iconCls: 'text-emerald-600 dark:text-emerald-400',
        cls: 'text-emerald-800 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 font-semibold',
        onClick: () => navigate(`${DOC_META.INV.base}/new?billing_id=${row.id}`),
      })
    }
    if (canWrite && docType === 'INV' && st !== 'ยกเลิก') {
      out.push({
        label: 'ออกใบลดหนี้ (CN)',
        icon: FilePlus2,
        iconCls: 'text-amber-600 dark:text-amber-400',
        cls: 'text-amber-900 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/50 font-semibold',
        onClick: () => navigate(`${DOC_META.CN.base}/new?tax_receipt_id=${row.id}`),
      })
    }
    out.push({
      label: 'พิมพ์ A4 / ดาวน์โหลด PDF',
      icon: Printer,
      iconCls: 'text-slate-500 dark:text-slate-400',
      cls: 'text-slate-700 dark:text-slate-200',
      dividerBefore: true,
      onClick: () => openPrint(row),
    })
    if (canWrite && st !== 'ยกเลิก') {
      const cancelLabel =
        docType === 'BL' ? 'ยกเลิกใบวางบิล' : docType === 'INV' ? 'ยกเลิกใบเสร็จ/ใบกำกับภาษี' : 'ยกเลิกใบลดหนี้'
      out.push({
        label: cancelLabel,
        icon: Ban,
        iconCls: 'text-rose-500 dark:text-rose-400',
        cls: 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40',
        dividerBefore: true,
        onClick: () => setCancelId(row.id),
      })
    }
    return out
  }

  const statuses = STATUS_OPTIONS[docType]
  const all = Object.values(data.summary || {}).reduce(
    (a, s) => ({ count: a.count + s.count, total: Math.round((a.total + s.total) * 100) / 100 }),
    { count: 0, total: 0 }
  )
  const cards = [{ key: '', label: 'ทั้งหมด', tone: 'all', ...all }, ...statuses.map((s) => ({
    key: s,
    label: s,
    tone: statusGroup(s),
    count: data.summary?.[s]?.count || 0,
    total: data.summary?.[s]?.total || 0,
  }))]
  const hasFilter = Boolean(search || status || dateFrom || dateTo)
  const clearFilters = () => { setSearch(''); setStatus(''); setDateFrom(''); setDateTo('') }
  const inputCls = 'rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-800 focus:outline-none focus:border-emerald-600 dark:focus:border-emerald-400 focus:ring-1 focus:ring-emerald-600/20'

  return (
    <div className="space-y-4">
      {/* 1. Header & action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">{meta.title}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">{SUBTITLE[docType]}</p>
        </div>
        {canWrite && (
          <Link
            to={`${meta.base}/new`}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 dark:bg-amber-500 dark:hover:bg-amber-400 px-3.5 py-1.5 text-xs font-semibold text-white dark:text-slate-950 shadow-xs transition"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{meta.createLabel}</span>
          </Link>
        )}
      </div>

      {/* 2. Metric cards = status filter */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${cards.length >= 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        {cards.map((c) => {
          const active = status === c.key
          const [activeCls, idleCls, valueCls] = CARD_TONE[c.tone] || CARD_TONE.all
          return (
            <button
              key={c.key || 'all'}
              type="button"
              aria-pressed={active}
              onClick={() => setStatus(active && c.key ? '' : c.key)}
              className={`rounded-2xl border p-4 text-left transition-all cursor-pointer ${active ? `${activeCls} shadow-sm` : idleCls}`}
            >
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1.5">
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  <span>{c.label}</span>
                </span>
              </div>
              <div className={`mt-2 text-2xl font-black tabular-nums tracking-tight flex items-baseline gap-1.5 ${active ? valueCls : 'text-slate-900 dark:text-slate-100'}`}>
                <span>{c.count}</span>
                <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">ฉบับ</span>
              </div>
              <div className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">รวมมูลค่า ฿{baht(c.total)}</div>
            </button>
          )
        })}
      </div>

      {/* 3. Search + date range */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-wrap items-center gap-2 text-xs">
        <div className="relative min-w-[220px] max-w-sm flex-1">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          <input
            type="text"
            aria-label="ค้นหาเลขที่เอกสาร"
            placeholder={meta.placeholder}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`w-full pl-9 pr-8 ${inputCls}`}
          />
          {search && (
            <button
              type="button"
              aria-label="ล้างคำค้นหา"
              onClick={() => setSearch('')}
              className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <span>ตั้งแต่</span>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={inputCls} />
        </label>
        <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <span>ถึง</span>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className={inputCls} />
        </label>
        <div className="ml-auto flex items-center gap-2.5">
          {hasFilter && (
            <button type="button" onClick={clearFilters} className="text-rose-600 dark:text-rose-400 hover:underline font-semibold cursor-pointer">
              ล้างตัวกรอง
            </button>
          )}
          <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
            พบ <strong className="text-slate-800 dark:text-slate-100 tabular-nums">{data.count}</strong> รายการ
          </span>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}

      {/* 4. Table */}
      {loading ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-slate-400 dark:text-slate-500">
          <RefreshCw className="mx-auto h-5 w-5 animate-spin mb-2" aria-hidden="true" />
          <p className="text-xs">กำลังโหลดรายการ...</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs min-h-[360px] pb-24">
          <table className="table-auto w-full text-left text-xs divide-y divide-slate-200 dark:divide-slate-800 border-collapse">
            <thead className="bg-slate-100/90 dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 font-bold uppercase tracking-wider text-[11px] border-b-2 border-slate-300 dark:border-slate-700">
              <tr>
                <th className="py-3.5 px-3.5 text-center w-40 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">เลขที่ / วันที่</th>
                <th className="py-3.5 px-4 min-w-[220px] border-r border-slate-200/70 dark:border-slate-700/60">ลูกค้า / โครงการ</th>
                <th className="py-3.5 px-3 text-center w-40 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">เอกสารอ้างอิง</th>
                <th className="py-3.5 px-3.5 text-right w-40 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">ยอดรวม (บาท)</th>
                <th className="py-3.5 px-3 text-center w-32 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap">สถานะ</th>
                <th className="py-3.5 px-3.5 text-center w-28 whitespace-nowrap">การจัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {data.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400 dark:text-slate-500">
                    <FileText className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600 mb-2" aria-hidden="true" />
                    <div className="font-medium text-slate-600 dark:text-slate-300">ไม่พบเอกสารตามเงื่อนไขที่เลือก</div>
                    {hasFilter && <p className="text-[11px] mt-0.5">ลองเปลี่ยนคำค้นหา หรือกด &quot;ล้างตัวกรอง&quot;</p>}
                  </td>
                </tr>
              ) : (
                data.rows.map((row, i) => {
                  const st = docStatus(row)
                  const open = menuId === row.id
                  return (
                    <tr
                      key={row.id}
                      onClick={() => navigate(`${meta.base}/${row.id}`)}
                      className={`cursor-pointer transition-colors ${i % 2 === 0 ? 'bg-white dark:bg-slate-900' : 'bg-slate-50/70 dark:bg-slate-800/40'} ${open ? 'relative z-30' : ''} hover:bg-emerald-50/70 dark:hover:bg-slate-800/90`}
                    >
                      <td className="py-3 px-3.5 text-center align-middle whitespace-nowrap border-r border-slate-200/60 dark:border-slate-800/60">
                        <Link
                          to={`${meta.base}/${row.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="font-bold text-sky-800 dark:text-sky-400 hover:underline font-mono text-xs block"
                        >
                          {docNo(docType, row)}
                        </Link>
                        <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">{docDate(row)}</div>
                      </td>
                      <td className="py-3 px-4 align-middle border-r border-slate-200/60 dark:border-slate-800/60">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{row._party}</div>
                        {row._project && <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{row._project}</div>}
                      </td>
                      <td className="py-3 px-3 text-center align-middle border-r border-slate-200/60 dark:border-slate-800/60">
                        {row._ref ? (
                          <Link to={row._ref.to} onClick={(e) => e.stopPropagation()} className="font-mono text-[11px] font-bold text-sky-700 dark:text-sky-400 hover:underline">
                            {row._ref.no}
                          </Link>
                        ) : (
                          <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                            ออกตรง
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3.5 text-right align-middle font-bold text-slate-900 dark:text-slate-100 tabular-nums border-r border-slate-200/60 dark:border-slate-800/60">
                        {baht(row.total_amount)}
                        {docType === 'INV' && Number(row.wht_amount) > 0 && (
                          <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400">รับสุทธิ {baht(row.net_received)}</div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-center align-middle border-r border-slate-200/60 dark:border-slate-800/60">
                        <StatusBadge group={statusGroup(st)} label={st} />
                      </td>
                      <td className="py-3 px-3.5 text-center align-middle whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => navigate(`${meta.base}/${row.id}`)}
                            className="inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 hover:border-emerald-300 dark:hover:border-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition shadow-2xs cursor-pointer"
                            title="ดูรายละเอียดเอกสาร"
                          >
                            <Eye className="h-4 w-4" />
                          </button>

                          <div className="relative inline-block text-left">
                            <button
                              type="button"
                              aria-label="การทำงานเพิ่มเติม"
                              aria-expanded={open}
                              onClick={(e) => { e.stopPropagation(); setMenuId(open ? null : row.id) }}
                              className={`p-1.5 rounded-lg border transition cursor-pointer ${
                                open
                                  ? 'bg-slate-900 dark:bg-slate-700 text-white border-slate-900 dark:border-slate-600 shadow-xs'
                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                              }`}
                              title="ตัวเลือกเพิ่มเติม"
                            >
                              <MoreVertical className="h-3.5 w-3.5" />
                            </button>

                            {open && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="absolute right-0 top-full mt-1.5 w-60 min-w-[220px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 shadow-2xl z-50 text-left text-xs ring-1 ring-black/5 dark:ring-white/10 space-y-0.5"
                              >
                                {actions(row).map((a) => {
                                  const Icon = a.icon
                                  return (
                                    <div key={a.label}>
                                      {a.dividerBefore && <div className="my-1 border-t border-slate-100 dark:border-slate-800" />}
                                      <button
                                        type="button"
                                        onClick={() => { setMenuId(null); a.onClick() }}
                                        className={`${menuItem} ${a.cls || ''}`}
                                      >
                                        {Icon && <Icon className={`h-3.5 w-3.5 shrink-0 ${a.iconCls || ''}`} />}
                                        <span>{a.label}</span>
                                      </button>
                                    </div>
                                  )
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      <Pagination
        currentPage={page}
        totalItems={data.count}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(n) => { setPageSize(n); setPage(1) }}
      />

      {printing && <SalesDocPrintModal docType={docType} doc={printing.doc} chain={printing.chain} onClose={() => setPrinting(null)} />}
      {cancelId && (
        <CancelDocDialog docType={docType} docId={cancelId} onClose={() => setCancelId(null)} onDone={() => { setCancelId(null); load() }} />
      )}
    </div>
  )
}
