import { useEffect, useState } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import { can } from '../../lib/permissions'
import { baht } from '../../lib/projects'
import { formatIntQty, toIntQty } from '../../lib/store'
import { ISSUE_REASON_BY_TARGET, reasonForTarget } from '../../lib/storeReasons'
import { buildIssuableStockLines } from '../../lib/quotationStockCheck'
import { readIssuedQty } from '../../lib/autoIssue'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import SearchableItemSelect from '../../components/SearchableItemSelect'
import PageHeader from '../../components/common/PageHeader'
import Button from '../../components/common/Button'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import { toast } from '../../lib/toast'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import {
  AlertCircle,
  CheckCircle2,
  Building2,
  PackageMinus,
  Plus,
  RotateCcw,
  Trash2,
  Users,
  MapPin,
  FolderGit2,
  ShoppingCart,
  Wrench,
  ClipboardCheck,
  SearchX,
  PackageX,
  CloudLightning,
  Ellipsis,
} from 'lucide-react'
import { BackToActions, ChoiceCard, FORM_FOOTER, FORM_LABEL, FormStep, ReasonStep, TASK_BUTTON, TASK_COLOR } from './StoreFormParts'
import TaskHistory from './TaskHistory'

const EMPTY_LINE = { item_id: '', quantity: '' }

const TARGET_OPTIONS = [
  {
    id: 'customer',
    label: 'งานขาย / ส่งให้ลูกค้า',
    icon: Users,
  },
  {
    id: 'project',
    label: 'โครงการ',
    icon: FolderGit2,
  },
  {
    id: 'office',
    label: 'ออฟฟิศ',
    icon: Building2,
  },
  {
    id: 'site',
    label: 'หน้างาน',
    icon: MapPin,
  },
]

const ISSUE_REASONS = [
  { id: 'ขายสินค้า / ส่งมอบให้ลูกค้า', label: 'ขายสินค้า / ส่งมอบให้ลูกค้า', icon: ShoppingCart },
  { id: 'ตัดวัสดุไปใช้', label: 'ตัดวัสดุไปใช้', icon: Wrench },
  { id: 'ปรับจำนวนสินค้าจากการนับ', label: 'ปรับจำนวนสินค้าจากการนับ', icon: ClipboardCheck },
  { id: 'สินค้าสูญหาย', label: 'สินค้าสูญหาย', icon: SearchX },
  { id: 'ทำลายสินค้า', label: 'ทำลายสินค้า', icon: Trash2 },
  { id: 'สินค้าชำรุด/เสื่อมสภาพ', label: 'สินค้าชำรุด/เสื่อมสภาพ', icon: PackageX },
  { id: 'ภัยพิบัติ/เสื่อมสภาพ', label: 'ภัยพิบัติ/เสื่อมสภาพ', icon: CloudLightning },
  { id: 'อื่น ๆ', label: 'อื่น ๆ', icon: Ellipsis },
]

export default function IssueForm() {
  const navigate = useNavigate()
  const location = useLocation()
  const { profile } = useAuth()
  const canManage = can(profile?.role, 'stock_master')
  const [projects, setProjects] = useState([])
  const [items, setItems] = useState([])
  const [lines, setLines] = useState([{ ...EMPTY_LINE }])
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [errors, setErrors] = useState({})
  const [showLineErrors, setShowLineErrors] = useState(false)

  // ปลายทางการเบิก (ลูกค้า / โครงการ / ออฟฟิศ / หน้างาน)
  const [targetType, setTargetType] = useState('project')
  const [projectId, setProjectId] = useState('')
  const [targetLocation, setTargetLocation] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [linkedQuotation, setLinkedQuotation] = useState(null)

  // วัตถุประสงค์ / เหตุผลในการเบิก
  const [issueReason, setIssueReason] = useState('ตัดวัสดุไปใช้')

  useEffect(() => {
    const queryParams = new URLSearchParams(location.search)
    const initialItemId = queryParams.get('item_id')
    const initialQtyParam = queryParams.get('qty') || queryParams.get('quantity')
    const initialProjectId = queryParams.get('project') || queryParams.get('project_id')
    const initialQuotationId = queryParams.get('quotation_id')
    const initialTarget = queryParams.get('target')

    Promise.all([
      supabase
        .from('projects')
        .select('id, project_code, project_name')
        .not('status', 'in', '(completed,cancelled)')
        .order('project_code'),
      fetchAll(() => supabase
        .from('inventory_items')
        .select('*') // '*' so is_active arrives once migration 161 is applied (an explicit column fails before)
        .gt('qty_on_hand', 0)
        .order('item_name')),
    ]).then(async ([pRes, iRes]) => {
      setLoadError(loadErrorOf(pRes, iRes))
      setLoading(false)
      const fetchedProjects = pRes.data ?? []
      setProjects(fetchedProjects)
      const fetchedItems = iRes.data ?? []
      setItems(fetchedItems)

      if (initialTarget === 'customer') {
        setTargetType('customer')
        setIssueReason('ขายสินค้า / ส่งมอบให้ลูกค้า')
      } else if (initialProjectId && fetchedProjects.some((pr) => pr.id === initialProjectId)) {
        setTargetType('project')
        setProjectId(initialProjectId)
      }

      if (initialItemId) {
        const matched = fetchedItems.find((it) => it.id === initialItemId)
        if (matched) {
          const requested = toIntQty(initialQtyParam)
          const maxStock = Math.max(1, Math.floor(Number(matched.qty_on_hand) || 0))
          const prefillQty = requested > 0 ? Math.min(requested, maxStock) : 1
          setLines([{ item_id: initialItemId, quantity: String(prefillQty) }])
        }
      } else if (initialQuotationId) {
        const [qtRes, qItemsRes] = await Promise.all([
          supabase
            .from('quotations')
            .select('id, quotation_no, project_id, customer_name')
            .eq('id', initialQuotationId)
            .maybeSingle(),
          supabase
            .from('quotation_items')
            .select('*')
            .eq('quotation_id', initialQuotationId)
            .order('id', { ascending: true }),
        ])
        const qt = qtRes.data
        setLinkedQuotation(qt)

        let alreadyIssuedQtyByItemId = new Map()
        let issuedUnknown = Boolean(qtRes.error || qItemsRes.error)
        if (!issuedUnknown && qt?.quotation_no) {
          try {
            alreadyIssuedQtyByItemId = await readIssuedQty(qt.quotation_no)
          } catch {
            issuedUnknown = true
          }
        }

        const issuableLines = buildIssuableStockLines(
          qItemsRes.data || [],
          fetchedItems,
          alreadyIssuedQtyByItemId
        ).filter((line) => fetchedItems.some((inv) => inv.id === line.item_id))

        if (issuedUnknown) {
          // prefilling the full quantity now could send the same goods twice
          setError('อ่านใบเสนอราคาหรือรายการเบิกเดิมไม่สำเร็จ จึงไม่เติมรายการให้ กรุณารีเฟรชหน้าแล้วลองใหม่')
        } else if (issuableLines.length > 0) {
          setLines(issuableLines)
        } else if (alreadyIssuedQtyByItemId.size > 0) {
          setError(`สินค้าตามใบเสนอราคา ${qt.quotation_no} ได้รับการเบิกจ่ายส่งมอบลูกค้าครบถ้วนแล้ว ไม่สามารถเบิกซ้ำได้`)
        }

        // เมื่อมาจากใบเสนอราคา ให้เป็นงานขายส่งให้ลูกค้าทันที (ไม่ต้องบังคับเลือกโครงการ)
        setTargetType('customer')
        setIssueReason('ขายสินค้า / ส่งมอบให้ลูกค้า')

        if (qt?.customer_name) {
          setCustomerName(qt.customer_name)
          setTargetLocation(`ส่งมอบลูกค้า: ${qt.customer_name}`)
        }
        if (qt?.quotation_no) {
          setNotes((prev) => prev || `เบิกสินค้าส่งมอบลูกค้า ${qt.customer_name || ''} ตามใบเสนอราคา ${qt.quotation_no}`.trim())
        }
        if (qt?.project_id) {
          setProjectId(qt.project_id)
        }
      }
    })
  }, [location.search, reloadKey])

  const byId = Object.fromEntries(items.map((i) => [i.id, i]))
  const upd = (i, k, v) => {
    if (errors.lines) setErrors((prev) => ({ ...prev, lines: '' }))
    setLines(lines.map((l, idx) => (idx === i ? { ...l, [k]: v } : l)))
  }
  const ids = lines.map((l) => l.item_id)
  const duplicate = new Set(ids).size !== ids.length
  const total = lines.reduce(
    (s, l) =>
      s +
      (byId[l.item_id]
        ? toIntQty(l.quantity || 0) * Number(byId[l.item_id].avg_unit_cost || 0)
        : 0),
    0
  )

  async function save() {
    setError('')
    const newErrors = {}

    if (targetType === 'project' && !projectId) {
      newErrors.projectId = 'กรุณาค้นหาและเลือกโครงการปลายทาง'
    } else if (targetType === 'site' && !targetLocation.trim()) {
      newErrors.targetLocation = 'กรุณาระบุชื่อหน้างานหรือสถานที่'
    } else if (targetType === 'customer' && !customerName.trim() && !targetLocation.trim()) {
      newErrors.customerName = 'กรุณาระบุชื่อลูกค้าหรือผู้รับสินค้า'
    }

    const hasEmptyItem = lines.some((l) => !l.item_id)
    const hasInvalidQty = lines.some(
      (l) => !l.quantity || toIntQty(l.quantity) <= 0
    )
    const hasOverQty = lines.some((l) => {
      const it = byId[l.item_id]
      return it && toIntQty(l.quantity) > Number(it.qty_on_hand)
    })

    if (hasEmptyItem || hasInvalidQty) {
      newErrors.lines = 'กรุณาเลือกวัสดุและระบุจำนวนเต็ม (จำนวนเต็มบวก > 0) ให้ครบทุกแถว'
      setShowLineErrors(true)
    } else if (hasOverQty) {
      newErrors.lines = 'มีรายการที่ระบุจำนวนเกินกว่ายอดคงเหลือในคลังสโตร์'
    } else if (duplicate) {
      newErrors.lines = 'มีรายการวัสดุซ้ำกันในใบเบิก กรุณารวมเป็นบรรทัดเดียว'
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors)
      return
    }

    setBusy(true)
    const payload = lines.map((l) => ({
      item_id: l.item_id,
      quantity: toIntQty(l.quantity),
    }))

    let targetSummary = ''
    if (targetType === 'customer') {
      const cust = customerName.trim() || targetLocation.trim() || 'ลูกค้า'
      targetSummary = `งานขายส่งมอบลูกค้า (${cust})${linkedQuotation?.quotation_no ? ` [QT: ${linkedQuotation.quotation_no}]` : ''}`
    } else if (targetType === 'project') {
      const proj = projects.find((p) => p.id === projectId)
      targetSummary = `โครงการ ${proj?.project_code || ''} ${proj?.project_name || ''}`
    } else if (targetType === 'office') {
      targetSummary = `ออฟฟิศ/สำนักงานส่วนกลาง${targetLocation.trim() ? ` (${targetLocation.trim()})` : ''}`
    } else {
      targetSummary = `หน้างาน (${targetLocation.trim()})`
    }

    const formattedNotes = `[ปลายทาง: ${targetSummary} | เหตุผล: ${issueReason}] ${notes.trim()}`.trim()
    const targetLocToSave = targetType === 'customer'
      ? (customerName.trim() || targetLocation.trim() || null)
      : (targetLocation.trim() || null)

    const effectiveProjId = targetType === 'project'
      ? projectId
      : (targetType === 'customer' && projectId ? projectId : null)

    // เรียก confirm_stock_issue (ส่งคำขอรออนุมัติก่อนตัดสต็อกและลงต้นทุน)
    const { error: rpcErr } = await supabase.rpc('confirm_stock_issue', {
      p_project_id: effectiveProjId,
      p_items: payload,
      p_notes: formattedNotes,
      p_issue_target: targetType,
      p_issue_reason: issueReason,
      p_target_location: targetLocToSave,
      p_require_approval: true,
    })

    if (rpcErr) {
      setBusy(false)
      setError(rpcErr.message)
      return
    }

    setBusy(false)
    toast('ส่งคำขอเบิกของแล้ว รอผู้มีอำนาจอนุมัติ', 'success')
    navigate('/store/issues')
  }

  return (
    <div className={`w-full space-y-3 pb-10 font-sans text-slate-800 dark:text-slate-100 ${TASK_COLOR.issue}`}>
      <PageHeader
        icon={PackageMinus}
        title="เบิกของ"
        subtitle="นำของออกจากสโตร์ไปใช้งาน สต็อกลดเมื่อได้รับอนุมัติ"
        actions={
          <>
            <BackToActions />
            {canManage && (
              <Button as={Link} to="/store/adjust" size="sm" variant="secondary" icon={<RotateCcw className="h-4 w-4" />}>คืนของเข้าสโตร์</Button>
            )}
          </>
        }
      />

      <LoadError error={loadError} loading={loading} onRetry={() => { setLoading(true); setReloadKey((k) => k + 1) }} />

                {error && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-4 text-sm sm:text-sm font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-2 shadow-xs">
                    <AlertCircle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <div className="space-y-3">
                  <FormStep no={1} title="เลือกปลายทางที่จะนำของไปใช้">
                    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                      {TARGET_OPTIONS.map((opt) => {
                        return (
                          <ChoiceCard
                            key={opt.id}
                            icon={opt.icon}
                            label={opt.label}
                            selected={targetType === opt.id}
                            onSelect={() => {
                              setTargetType(opt.id)
                              setIssueReason(reasonForTarget(ISSUE_REASON_BY_TARGET, targetType, opt.id, issueReason))
                              if (errors.projectId) setErrors((prev) => ({ ...prev, projectId: '' }))
                              if (errors.targetLocation) setErrors((prev) => ({ ...prev, targetLocation: '' }))
                              if (errors.customerName) setErrors((prev) => ({ ...prev, customerName: '' }))
                            }}
                          />
                        )
                      })}
                    </div>

                    {/* Dynamic Input Based on Target Type */}
                    {targetType === 'customer' ? (
                      <div className="space-y-2">
                        <div>
                          <label className={FORM_LABEL}>
                            ชื่อลูกค้า / ผู้รับสินค้า (งานขายตรง ไม่ต้องเลือกโครงการ) *
                          </label>
                          <div className="relative">
                            <input
                              type="text"
                              placeholder="เช่น บจก. พลังงานไทย, คุณสมชาย (ลูกค้าทั่วไป/หน้าร้าน)"
                              className={fieldErrorClass(errors.customerName, 'input text-sm sm:text-sm pl-9')}
                              value={customerName}
                              onChange={(e) => {
                                setCustomerName(e.target.value)
                                if (errors.customerName) setErrors((prev) => ({ ...prev, customerName: '' }))
                              }}
                            />
                            <Users className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          </div>
                          <FieldError error={errors.customerName} />
                        </div>

                        {linkedQuotation && (
                          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-3 text-sm text-emerald-900 dark:text-emerald-200">
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                            <div>
                              <span>เชื่อมโยงใบเสนอราคา: <b>{linkedQuotation.quotation_no}</b></span>
                              {linkedQuotation.customer_name && (
                                <span className="ml-2 text-emerald-700 dark:text-emerald-400 font-medium">
                                  (ลูกค้า: {linkedQuotation.customer_name})
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        <div className="rounded-lg bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/80 p-2.5 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                          <span>
                            <b>งานขายตรงส่งให้ลูกค้า:</b> ระบบจะตัดสต็อกสโตร์ (Stock-Out) และบันทึกเป็นต้นทุนขายส่งมอบให้ลูกค้าทันที <b>ไม่ต้องระบุโครงการ</b>
                          </span>
                        </div>
                      </div>
                    ) : targetType === 'project' ? (
                      <div>
                        <label className={FORM_LABEL}>
                          ค้นหาและเลือกโครงการปลายทาง *
                        </label>
                        <SearchableProjectSelect
                          projects={projects}
                          value={projectId}
                          onChange={(id) => {
                            setProjectId(id)
                            if (errors.projectId) setErrors((prev) => ({ ...prev, projectId: '' }))
                          }}
                          error={errors.projectId}
                          placeholder="พิมพ์ชื่อโครงการ หรือรหัสโครงการเพื่อค้นหา..."
                        />
                      </div>
                    ) : targetType === 'office' ? (
                      <div>
                        <label className={FORM_LABEL}>
                          ระบุแผนก / ส่วนงานในออฟฟิศ (ถ้ามี)
                        </label>
                        <input
                          type="text"
                          placeholder="เช่น แผนกบัญชี, ธุรการ, สโตร์, ส่วนกลาง"
                          className="input text-sm sm:text-sm"
                          value={targetLocation}
                          onChange={(e) => setTargetLocation(e.target.value)}
                        />
                      </div>
                    ) : (
                      <div>
                        <label className={FORM_LABEL}>
                          ระบุชื่อหน้างาน / สถานที่ติดตั้ง *
                        </label>
                        <input
                          type="text"
                          placeholder="เช่น หน้างานบ้านคุณวินิจ หาดใหญ่, งานซ่อม O&M ด่วน"
                          className={fieldErrorClass(errors.targetLocation, 'input text-sm sm:text-sm')}
                          value={targetLocation}
                          onChange={(e) => {
                            setTargetLocation(e.target.value)
                            if (errors.targetLocation)
                              setErrors((prev) => ({ ...prev, targetLocation: '' }))
                          }}
                        />
                        <FieldError error={errors.targetLocation} />
                      </div>
                    )}
                  </FormStep>

                  <ReasonStep no={2} title="เหตุผลในการเบิก" foldable options={ISSUE_REASONS} value={issueReason} onChange={setIssueReason} />
                </div>

                  <FormStep no={3} title="รายการพัสดุที่จะเบิก" hint="มูลค่าเป็นค่าประมาณ ต้นทุนจริงคิดจากล็อตเก่าสุดตอนอนุมัติ">
                    {items.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-sm text-slate-400 dark:text-slate-400">
                        {loading ? 'กำลังโหลดรายการวัสดุ...' : loadError ? 'โหลดรายการวัสดุไม่สำเร็จ กดลองใหม่ด้านบน' : 'ไม่มีวัสดุคงเหลือในสโตร์หลัก กรุณารับวัสดุเข้าคลังก่อน'}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {lines.map((l, i) => {
                          const it = byId[l.item_id]
                          const currentStock = toIntQty(it?.qty_on_hand || 0)
                          const reqQty = l.quantity !== '' ? toIntQty(l.quantity) : 0
                          const remaining = currentStock - reqQty
                          const over = it && reqQty > currentStock
                          const itemEmpty = showLineErrors && !l.item_id
                          const qtyEmpty =
                            showLineErrors && (!l.quantity || reqQty <= 0)

                          return (
                            <div
                              key={i}
                              className={`rounded-xl border p-3 transition ${itemEmpty || qtyEmpty || over
                                  ? 'border-rose-300 dark:border-rose-800 bg-rose-50/20 dark:bg-rose-950/20'
                                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 hover:bg-white dark:hover:bg-slate-800'
                                }`}
                            >
                              <div className="grid grid-cols-1 sm:grid-cols-[1fr_8rem_auto] gap-3 items-start">
                                {/* Searchable Combobox วัสดุ */}
                                <div>
                                  <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase">
                                    ค้นหาและเลือกวัสดุ ({i + 1})
                                  </label>
                                  <div className="mt-1">
                                    <SearchableItemSelect
                                      items={items}
                                      value={l.item_id}
                                      onChange={(id) => upd(i, 'item_id', id)}
                                      placeholder="พิมพ์รหัสหรือชื่อพัสดุเพื่อค้นหา..."
                                    />
                                  </div>
                                  {itemEmpty && (
                                    <FieldError error="กรุณาเลือกวัสดุ" />
                                  )}
                                </div>

                                {/* จำนวนที่เบิก (int) */}
                                <div>
                                  <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase">
                                    จำนวนที่เบิก {it ? `(${it.unit})` : ''}
                                  </label>
                                  <input
                                    className={fieldErrorClass(
                                      qtyEmpty || over,
                                      'input mt-1 text-sm font-mono font-bold text-right'
                                    )}
                                    type="number"
                                    min="1"
                                    step="1"
                                    placeholder="0"
                                    value={l.quantity}
                                    onChange={(e) => {
                                      const val = e.target.value
                                      upd(i, 'quantity', val === '' ? '' : String(Math.floor(Number(val))))
                                    }}
                                  />
                                  {qtyEmpty && <FieldError error="ระบุจำนวนเต็ม > 0" />}
                                  {over && (
                                    <FieldError error={`เกินยอดคงเหลือ (มี ${formatIntQty(currentStock)})`} />
                                  )}
                                </div>

                                {/* ปุ่มลบ */}
                                <div className="pt-0 sm:pt-6 flex justify-end">
                                  <button
                                    type="button"
                                    className="h-9 px-3 text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 rounded-lg transition cursor-pointer border border-rose-200 dark:border-rose-900 shadow-2xs flex items-center justify-center gap-1 font-semibold text-sm disabled:opacity-25 disabled:cursor-not-allowed"
                                    disabled={lines.length === 1}
                                    onClick={() =>
                                      setLines(lines.filter((_, idx) => idx !== i))
                                    }
                                    title="ลบแถวนี้"
                                  >
                                    <Trash2 className="h-3.5 w-3.5 shrink-0" />
                                    <span>ลบ</span>
                                  </button>
                                </div>
                              </div>

                              {/* แสดงสมการชัดเจน: คลังมี 11 เบิก 5 คงเหลือหลังเบิก 6 (เลขจำนวนเต็ม) */}
                              {it && (
                                <div className="mt-2 pt-2 border-t border-slate-200/80 dark:border-slate-700/80 space-y-2">
                                  <div className="flex flex-wrap items-center justify-between text-sm text-slate-600 dark:text-slate-300 gap-2">
                                    <div className="flex items-center gap-1.5 font-mono text-sm flex-wrap">
                                      <span className="text-slate-700 dark:text-slate-200 font-semibold">
                                        ในคลังมี: <b className="text-slate-900 dark:text-white">{formatIntQty(currentStock)}</b> {it.unit}
                                      </span>
                                      <span className="text-slate-400 dark:text-slate-500 font-bold">-</span>
                                      <span className="text-amber-900 dark:text-amber-300 font-bold">
                                        เบิก: <b>{formatIntQty(reqQty)}</b> {it.unit}
                                      </span>
                                      <span className="text-slate-400 dark:text-slate-500 font-bold">=</span>
                                      <span
                                        className={`font-bold ${over
                                            ? 'text-rose-800 dark:text-rose-300'
                                            : 'text-emerald-900 dark:text-emerald-300'
                                          }`}
                                      >
                                        {over
                                          ? `ยอดเบิกเกิน (ขาดอีก ${formatIntQty(Math.abs(remaining))} ${it.unit})`
                                          : `คงเหลือหลังเบิก: ${formatIntQty(remaining)} ${it.unit}`}
                                      </span>
                                    </div>

                                    {/* ต้นทุนและมูลค่า */}
                                    <div className="text-right">
                                      <span className="text-slate-500 dark:text-slate-400">มูลค่าเบิก (ประมาณ): </span>
                                      <b className="font-mono text-slate-900 dark:text-white">
                                        {baht(reqQty * Number(it.avg_unit_cost || 0))}
                                      </b>{' '}
                                      <span className="text-slate-500 dark:text-slate-400">บาท</span>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}

                    <FieldError error={errors.lines} />

                    <Button size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setLines([...lines, { ...EMPTY_LINE }])}>เพิ่มรายการ</Button>
                  </FormStep>

                  {/* หมายเหตุ ยอดรวม และปุ่มส่ง */}
                  <div className={FORM_FOOTER}>
                    <CollapsibleDetailField
                      className="mr-auto min-w-0 flex-1 basis-64"
                      value={notes}
                      onChange={setNotes}
                      addLabel="เพิ่มหมายเหตุ / รายละเอียดการเบิก"
                      editLabel="หมายเหตุ / รายละเอียดการเบิก"
                      placeholder="เช่น เบิกสำหรับงานติดตั้งงวดที่ 1 หรือ ช่างเบิกไปใช้งานด่วน..."
                      rows={2}
                    />
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      มูลค่ารวม (ประมาณ) <b className="ml-1 text-xl tabular-nums text-slate-900 dark:text-slate-100">{baht(total)}</b> บาท
                    </p>
                    <Button variant="secondary" onClick={() => navigate('/store/actions')}>ยกเลิก</Button>
                    <Button className={TASK_BUTTON.issue} icon={<CheckCircle2 className="h-4 w-4" />} disabled={busy || items.length === 0} onClick={save}>
                      {busy ? 'กำลังส่งคำขอ...' : 'ส่งคำขอเบิกของ (รออนุมัติ)'}
                    </Button>
                  </div>

      <TaskHistory task="issue" />
              </div>
              )
}
