import { useState, useEffect, useCallback, useMemo } from 'react'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { formatThaiDate } from '../../lib/accounting'
import SearchableSelect from '../../components/SearchableSelect'
import CurrencyInput from '../../components/CurrencyInput'
import RowActionMenu from '../../components/common/RowActionMenu'
import {
  generateAllocDocNo,
  computeEqualSplit,
  computePercentSplit,
  computeAmountSplit,
  validateCostAllocation,
} from '../../lib/costAllocationUtils'
import {
  GitBranch,
  Plus,
  Search,
  Trash2,
  X,
  AlertCircle,
  CheckCircle2,
  Package,
  Receipt,
  FileText,
  AlertTriangle,
} from 'lucide-react'

const SOURCE_LABELS = {
  stock_issue: { label: 'ใบเบิกสโตร์', pill: 'bg-amber-50 text-amber-800 border-amber-200', Icon: Package },
  expense: { label: 'เอกสารค่าใช้จ่าย', pill: 'bg-sky-50 text-[#0077A8] border-sky-200', Icon: Receipt },
  manual: { label: 'ต้นทุนร่วม (ระบุเอง)', pill: 'bg-slate-100 text-slate-700 border-slate-200', Icon: FileText },
}

const METHOD_LABELS = {
  equal: 'เฉลี่ยเท่ากัน',
  percent: 'ตามเปอร์เซ็นต์ (%)',
  amount: 'ระบุยอดเงิน (บาท)',
}

const createEmptyAllocLine = () => ({
  id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  project_id: '',
  share_percent: 0,
  allocated_amount: 0,
  notes: '',
})

export default function CostAllocationPage() {
  const today = new Date().toISOString().slice(0, 10)
  const [allocations, setAllocations] = useState([])
  const [projects, setProjects] = useState([])
  const [stockIssues, setStockIssues] = useState([])
  const [expenses, setExpenses] = useState([])
  const [loading, setLoading] = useState(true)
  const [tableMissing, setTableMissing] = useState(false)
  const [search, setSearch] = useState('')

  // Modal state
  const [showModal, setShowModal] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  const [allocNo, setAllocNo] = useState(() => generateAllocDocNo(today))
  const [allocDate, setAllocDate] = useState(today)
  const [sourceType, setSourceType] = useState('manual')
  const [sourceId, setSourceId] = useState('')
  const [sourceDocNo, setSourceDocNo] = useState('')
  const [title, setTitle] = useState('')
  const [totalAmount, setTotalAmount] = useState('')
  const [method, setMethod] = useState('equal')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState(() => [createEmptyAllocLine(), createEmptyAllocLine()])

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [allocRes, prjRes, issRes, expRes] = await Promise.all([
        supabase
          .from('cost_allocations')
          .select('*, cost_allocation_lines(*, projects(id, project_code, project_name))')
          .order('allocation_date', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase.from('projects').select('id, project_code, project_name').order('project_code'),
        supabase
          .from('stock_issues')
          .select('id, issue_no, issue_date, notes, approval_status, stock_issue_items(quantity, unit_cost, inventory_items(avg_unit_cost))')
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('expenses')
          .select('id, expense_no, expense_date, description, subtotal, total_amount')
          .neq('status', 'ยกเลิก')
          .order('expense_date', { ascending: false })
          .limit(100),
      ])

      if (allocRes.error && /relation .* does not exist/i.test(allocRes.error.message || '')) {
        setTableMissing(true)
        setAllocations([])
      } else {
        setTableMissing(false)
        setAllocations(allocRes.data || [])
      }
      setProjects(prjRes.data || [])
      setStockIssues(issRes.data || [])
      setExpenses(expRes.data || [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const projectOptions = useMemo(
    () =>
      projects.map((p) => ({
        value: p.id,
        label: `${p.project_code} - ${p.project_name}`,
      })),
    [projects]
  )

  const issueOptions = useMemo(
    () =>
      stockIssues
        .filter((i) => i.approval_status !== 'ไม่อนุมัติ')
        .map((i) => {
          const sum = (i.stock_issue_items || []).reduce(
            (s, it) => s + Number(it.quantity || 0) * (Number(it.unit_cost) > 0 ? Number(it.unit_cost) : Number(it.inventory_items?.avg_unit_cost || 0)),
            0
          )
          return {
            value: i.id,
            label: `${i.issue_no} (${baht(sum)} บ.) ${i.notes ? `- ${i.notes.slice(0, 40)}` : ''}`,
            total: Math.round(sum * 100) / 100,
            docNo: i.issue_no,
            desc: `เฉลี่ยต้นทุนใบเบิก ${i.issue_no}`,
          }
        }),
    [stockIssues]
  )

  const expenseOptions = useMemo(
    () =>
      expenses.map((e) => ({
        value: e.id,
        label: `${e.expense_no} - ${e.description || 'ค่าใช้จ่าย'} (${baht(e.subtotal || e.total_amount)} บ.)`,
        total: Number(e.subtotal || e.total_amount || 0),
        docNo: e.expense_no,
        desc: `เฉลี่ยค่าใช้จ่าย ${e.expense_no}: ${e.description || ''}`.trim(),
      })),
    [expenses]
  )

  const applySplit = (nextMethod, nextTotal, nextLines) => {
    if (nextMethod === 'equal') return computeEqualSplit(nextTotal, nextLines)
    if (nextMethod === 'percent') return computePercentSplit(nextTotal, nextLines)
    return computeAmountSplit(nextTotal, nextLines)
  }

  const handleTotalChange = (val) => {
    setTotalAmount(val)
    setLines((prev) => applySplit(method, val, prev))
  }

  const handleMethodChange = (nextMethod) => {
    setMethod(nextMethod)
    setLines((prev) => applySplit(nextMethod, totalAmount, prev))
  }

  const handleSourceSelect = (val) => {
    setSourceId(val)
    const pool = sourceType === 'stock_issue' ? issueOptions : expenseOptions
    const found = pool.find((x) => x.value === val)
    if (found) {
      setSourceDocNo(found.docNo)
      setTitle(found.desc)
      setTotalAmount(String(found.total))
      setLines((prev) => applySplit(method, found.total, prev))
    }
  }

  const handleLineUpdate = (lineId, field, value) => {
    setLines((prev) => {
      const updated = prev.map((l) => (l.id === lineId ? { ...l, [field]: value } : l))
      if (field === 'share_percent' && method === 'percent') {
        return computePercentSplit(totalAmount, updated)
      }
      if (field === 'allocated_amount' && method === 'amount') {
        return computeAmountSplit(totalAmount, updated)
      }
      return updated
    })
  }

  const handleAddLine = () => {
    setLines((prev) => applySplit(method, totalAmount, [...prev, createEmptyAllocLine()]))
  }

  const handleRemoveLine = (lineId) => {
    setLines((prev) => {
      if (prev.length <= 2) return prev
      return applySplit(method, totalAmount, prev.filter((l) => l.id !== lineId))
    })
  }

  const resetModal = () => {
    setAllocNo(generateAllocDocNo(today))
    setAllocDate(today)
    setSourceType('manual')
    setSourceId('')
    setSourceDocNo('')
    setTitle('')
    setTotalAmount('')
    setMethod('equal')
    setNotes('')
    setLines([createEmptyAllocLine(), createEmptyAllocLine()])
    setFormError('')
  }

  const handleSave = async (e) => {
    e.preventDefault()
    setFormError('')
    const err = validateCostAllocation({ title, totalAmount, lines })
    if (err) {
      setFormError(err)
      return
    }

    setSaving(true)
    try {
      const { data: header, error: hErr } = await supabase
        .from('cost_allocations')
        .insert({
          alloc_no: allocNo.trim() || generateAllocDocNo(allocDate),
          allocation_date: allocDate,
          source_type: sourceType,
          source_id: sourceType === 'manual' ? null : sourceId || null,
          source_doc_no: sourceType === 'manual' ? null : sourceDocNo || null,
          title: title.trim(),
          total_amount: Math.round((Number(totalAmount) || 0) * 100) / 100,
          allocation_method: method,
          notes: notes.trim() || null,
        })
        .select()
        .single()

      if (hErr) throw hErr

      if (header?.id) {
        const linePayloads = lines
          .filter((l) => l.project_id)
          .map((l) => ({
            allocation_id: header.id,
            project_id: l.project_id,
            share_percent: Number(l.share_percent) || 0,
            allocated_amount: Number(l.allocated_amount) || 0,
            notes: l.notes?.trim() || null,
          }))
        const { error: lErr } = await supabase.from('cost_allocation_lines').insert(linePayloads)
        if (lErr) throw lErr
      }

      setShowModal(false)
      resetModal()
      await loadData()
    } catch (saveErr) {
      setFormError(saveErr?.message || 'บันทึกรายการแบ่งต้นทุนไม่สำเร็จ (โปรดตรวจสอบ Migration 065)')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (row) => {
    if (!window.confirm(`ยืนยันลบรายการแบ่งต้นทุน ${row.alloc_no}?`)) return
    await supabase.from('cost_allocations').delete().eq('id', row.id)
    await loadData()
  }

  const filteredAllocations = useMemo(() => {
    if (!search.trim()) return allocations
    const q = search.toLowerCase().trim()
    return allocations.filter(
      (a) =>
        a.alloc_no?.toLowerCase().includes(q) ||
        a.title?.toLowerCase().includes(q) ||
        a.source_doc_no?.toLowerCase().includes(q) ||
        (a.cost_allocation_lines || []).some((l) =>
          `${l.projects?.project_code || ''} ${l.projects?.project_name || ''}`.toLowerCase().includes(q)
        )
    )
  }, [allocations, search])

  const kpi = useMemo(() => {
    const totalAllocated = allocations.reduce((s, a) => s + Number(a.total_amount || 0), 0)
    const projectIds = new Set()
    allocations.forEach((a) => (a.cost_allocation_lines || []).forEach((l) => projectIds.add(l.project_id)))
    return { count: allocations.length, totalAllocated, projectCount: projectIds.size }
  }, [allocations])

  const allocatedSum = lines.reduce((s, l) => s + (Number(l.allocated_amount) || 0), 0)

  return (
    <div className="space-y-4">
      {/* Header Card */}
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="h-10 w-10 rounded-xl bg-[#E3F2FD] text-[#1E88E5] flex items-center justify-center shrink-0">
            <GitBranch className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
              เฉลี่ยและแบ่งต้นทุนหลายงาน (Cost Allocation)
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              แบ่งสัดส่วนต้นทุนสินค้าจากใบเบิกสโตร์หรือค่าใช้จ่ายร่วมกันมากกว่า 1 โครงการ เพื่อคำนวณกำไรแต่ละงานได้แม่นยำ
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            resetModal()
            setShowModal(true)
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#68B92E] hover:bg-[#529622] px-4 py-2 text-xs font-semibold text-white shadow-2xs transition cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>สร้างรายการแบ่งต้นทุน</span>
        </button>
      </div>

      {tableMissing && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>
            ยังไม่ได้รันไฟล์ฐานข้อมูล <strong>065_cost_allocations.sql</strong> ใน Supabase SQL Editor กรุณารันก่อนใช้งานจริง
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-slate-500">รายการแบ่งต้นทุนทั้งหมด</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-slate-900">{kpi.count} รายการ</div>
        </div>
        <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-slate-500">ยอดต้นทุนร่วมที่แบ่งแล้ว</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-[#1E88E5]">{baht(kpi.totalAllocated)} บาท</div>
        </div>
        <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-sm">
          <div className="text-[11px] font-semibold text-slate-500">โครงการที่รับจัดสรรต้นทุน</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-emerald-700">{kpi.projectCount} โครงการ</div>
        </div>
      </div>

      {/* Search Bar */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm flex items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาเลขที่เอกสาร, ชื่อรายการ, เลขที่ใบเบิก หรือชื่อโครงการ..."
            className="w-full rounded-xl border border-slate-200 pl-9 pr-3 py-2 text-xs focus:border-[#1E88E5] outline-none"
          />
        </div>
      </div>

      {/* Allocations Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200/90 bg-white shadow-sm">
        <table className="w-full min-w-[900px] text-left text-xs border-collapse">
          <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
            <tr>
              <th className="py-3 px-4">เลขที่ / วันที่</th>
              <th className="py-3 px-3">ที่มา</th>
              <th className="py-3 px-3">รายการต้นทุนร่วม</th>
              <th className="py-3 px-3">วิธีแบ่ง</th>
              <th className="py-3 px-3">สัดส่วนตามโครงการ</th>
              <th className="py-3 px-3 text-right">ยอดรวม</th>
              <th className="py-3 px-4 w-16 text-right">จัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-slate-400">กำลังโหลดข้อมูล...</td>
              </tr>
            ) : filteredAllocations.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-slate-400">
                  ยังไม่มีรายการเฉลี่ย/แบ่งต้นทุนหลายงาน
                </td>
              </tr>
            ) : (
              filteredAllocations.map((row) => {
                const srcMeta = SOURCE_LABELS[row.source_type] || SOURCE_LABELS.manual
                const SrcIcon = srcMeta.Icon
                return (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono font-bold text-[#1E88E5]">{row.alloc_no}</div>
                      <div className="text-[11px] text-slate-500">{formatThaiDate(row.allocation_date)}</div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${srcMeta.pill}`}>
                        <SrcIcon className="h-3 w-3" />
                        <span>{srcMeta.label}</span>
                      </span>
                      {row.source_doc_no && (
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5">{row.source_doc_no}</div>
                      )}
                    </td>
                    <td className="py-3 px-3 font-medium text-slate-800">{row.title}</td>
                    <td className="py-3 px-3 whitespace-nowrap text-slate-600">
                      {METHOD_LABELS[row.allocation_method] || row.allocation_method}
                    </td>
                    <td className="py-3 px-3">
                      <div className="space-y-1">
                        {(row.cost_allocation_lines || []).map((l) => (
                          <div key={l.id} className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-slate-700 truncate max-w-[220px]">
                              <strong className="font-mono text-[#1E88E5]">{l.projects?.project_code}</strong>{' '}
                              {l.projects?.project_name}
                            </span>
                            <span className="font-mono tabular-nums text-slate-600 shrink-0">
                              {Number(l.share_percent).toFixed(1)}% ({baht(l.allocated_amount)} บ.)
                            </span>
                          </div>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                      {baht(row.total_amount)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <RowActionMenu
                        actions={[
                          {
                            label: 'ลบรายการแบ่งต้นทุน',
                            icon: Trash2,
                            danger: true,
                            onClick: () => handleDelete(row),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Create Allocation Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="w-full max-w-4xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[93vh] text-xs"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <span className="h-9 w-9 rounded-xl bg-[#E3F2FD] text-[#1E88E5] flex items-center justify-center">
                  <GitBranch className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">สร้างรายการเฉลี่ย / แบ่งต้นทุนหลายงาน</h3>
                  <p className="text-[11px] text-slate-500">เลือกต้นทุนร่วมจากใบเบิกสโตร์, เอกสารค่าใช้จ่าย หรือระบุเอง แล้วกำหนดสัดส่วนแต่ละโครงการ</p>
                </div>
              </div>
              <button type="button" onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 sm:p-6 overflow-y-auto space-y-4">
              {formError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-rose-700 font-semibold flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Source Type */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {[
                  { id: 'manual', label: 'ระบุต้นทุนร่วมเอง', Icon: FileText },
                  { id: 'stock_issue', label: 'ดึงจากใบเบิกสโตร์ (ISS)', Icon: Package },
                  { id: 'expense', label: 'ดึงจากค่าใช้จ่าย (EXP)', Icon: Receipt },
                ].map((opt) => {
                  const Icon = opt.Icon
                  const active = sourceType === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSourceType(opt.id)
                        setSourceId('')
                        setSourceDocNo('')
                      }}
                      className={`rounded-xl border p-3 text-left flex items-center gap-2.5 cursor-pointer transition ${
                        active ? 'border-[#1E88E5] bg-[#E3F2FD]/50 font-bold text-[#0077A8]' : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{opt.label}</span>
                    </button>
                  )
                })}
              </div>

              {sourceType !== 'manual' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {sourceType === 'stock_issue' ? 'เลือกใบเบิกสินค้าจากคลัง' : 'เลือกเอกสารค่าใช้จ่าย'}
                  </label>
                  <SearchableSelect
                    size="sm"
                    value={sourceId}
                    onChange={handleSourceSelect}
                    options={sourceType === 'stock_issue' ? issueOptions : expenseOptions}
                    placeholder="พิมพ์เลขที่เอกสาร หรือรายละเอียดเพื่อค้นหา..."
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เลขที่เอกสาร</label>
                  <input
                    type="text"
                    value={allocNo}
                    onChange={(e) => setAllocNo(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">วันที่</label>
                  <input
                    type="date"
                    value={allocDate}
                    onChange={(e) => setAllocDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">ชื่อรายการต้นทุนร่วม *</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="เช่น ค่าเช่าเครนร่วม 2 โครงการ, เบิกสายไฟใช้ร่วม..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ยอดต้นทุนรวมที่ต้องการแบ่ง (บาท) *</label>
                  <CurrencyInput
                    value={totalAmount}
                    onChange={handleTotalChange}
                    placeholder="0.00"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-right font-mono font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">วิธีการเฉลี่ย / แบ่งต้นทุน</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {Object.entries(METHOD_LABELS).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => handleMethodChange(k)}
                        className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold cursor-pointer ${
                          method === k ? 'bg-[#1E88E5] text-white border-[#1E88E5]' : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Project Split Table */}
              <div className="space-y-2">
                <div className="rounded-xl border border-slate-200 overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#00AEEF] text-white text-xs font-semibold">
                        <th className="py-2 px-3 w-12 text-center">ลำดับ</th>
                        <th className="py-2 px-3">โครงการที่รับต้นทุน *</th>
                        <th className="py-2 px-3 w-28 text-right">สัดส่วน (%)</th>
                        <th className="py-2 px-3 w-36 text-right">จำนวนเงิน (บาท)</th>
                        <th className="py-2 px-2 w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {lines.map((line, idx) => (
                        <tr key={line.id}>
                          <td className="py-2 px-3 text-center font-semibold text-slate-600">{idx + 1}</td>
                          <td className="py-2 px-3">
                            <SearchableSelect
                              size="sm"
                              value={line.project_id}
                              onChange={(val) => handleLineUpdate(line.id, 'project_id', val)}
                              options={projectOptions}
                              placeholder="พิมพ์ค้นหา หรือเลือกโครงการ..."
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              max="100"
                              disabled={method !== 'percent'}
                              value={line.share_percent}
                              onChange={(e) => handleLineUpdate(line.id, 'share_percent', e.target.value)}
                              className="w-full rounded-md border border-slate-300 px-2 py-1 text-right font-mono tabular-nums disabled:bg-slate-100"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <CurrencyInput
                              disabled={method !== 'amount'}
                              value={line.allocated_amount}
                              onChange={(val) => handleLineUpdate(line.id, 'allocated_amount', val)}
                              className="w-full rounded-md border border-slate-300 px-2 py-1 text-right font-mono font-bold tabular-nums disabled:bg-slate-100"
                            />
                          </td>
                          <td className="py-2 px-2 text-center">
                            <button
                              type="button"
                              disabled={lines.length <= 2}
                              onClick={() => handleRemoveLine(line.id)}
                              className="p-1 rounded text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleAddLine}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#00AEEF] bg-sky-50/70 hover:bg-sky-100 px-3 py-1.5 text-xs font-semibold text-[#0077A8] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>เพิ่มโครงการ</span>
                  </button>

                  <div className="text-xs font-semibold tabular-nums">
                    ยอดที่แบ่งแล้ว: <span className="text-[#1E88E5]">{baht(allocatedSum)}</span> / {baht(Number(totalAmount) || 0)} บาท
                  </div>
                </div>
              </div>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 font-semibold text-slate-600 cursor-pointer"
              >
                ปิดหน้าต่าง
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-[#68B92E] hover:bg-[#529622] px-5 py-2 font-bold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{saving ? 'กำลังบันทึก...' : 'บันทึกรายการแบ่งต้นทุน'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
