import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import { baht } from '../../lib/projects'
import { lastPriceOf } from '../../lib/lastPurchasePrice'
import { formatIntQty, toIntQty } from '../../lib/store'
import { RETURN_REASON_BY_TARGET, reasonForTarget } from '../../lib/storeReasons'
import { returnableQty } from '../../lib/returnableQty'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import SearchableItemSelect from '../../components/SearchableItemSelect'
import PageHeader from '../../components/common/PageHeader'
import Button from '../../components/common/Button'
import { toast } from '../../lib/toast'
import { BackToActions, ChoiceCard, FORM_FOOTER, FORM_LABEL, FormStep, ReasonStep, TASK_COLOR } from './StoreFormParts'
import TaskHistory from './TaskHistory'
import {
  PackageCheck,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  TrendingDown,
  ArrowUpFromLine,
  Building2,
  FolderGit2,
  MapPin,
  PackageOpen,
  Wrench,
  Undo2,
  Replace,
  ClipboardCheck,
  PackageX,
  SearchX,
  Trash2,
  CloudLightning,
  Ellipsis,
} from 'lucide-react'

const TARGET_OPTIONS = [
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

const RETURN_REASONS = [
  { id: 'ของเหลือใช้จากโครงการ (ปิดงาน)', label: 'ของเหลือจากโครงการ', icon: PackageOpen },
  { id: 'ส่งคืนเครื่องมือ / อุปกรณ์ใช้งาน', label: 'ส่งคืนเครื่องมือ/อุปกรณ์', icon: Wrench },
  { id: 'เบิกเกิน / หน้างานยกเลิกงาน', label: 'เบิกเกิน/ยกเลิกงาน', icon: Undo2 },
  { id: 'เปลี่ยนสเปก / นำมาเปลี่ยนรุ่น', label: 'เปลี่ยนสเปก/เปลี่ยนรุ่น', icon: Replace },
  { id: 'ตรวจนับสต็อกพบของเกิน', label: 'ตรวจนับสต็อกพบของเกิน', icon: ClipboardCheck },
  { id: 'คืนของชำรุดรอเคลม / รอซ่อม', label: 'ชำรุดรอเคลม/ซ่อม', icon: PackageX },
  { id: 'อื่น ๆ', label: 'อื่น ๆ', icon: Ellipsis },
]

const REDUCE_REASONS = [
  { id: 'สินค้าชำรุด/เสื่อมสภาพ', label: 'สินค้าชำรุด/เสื่อมสภาพ', icon: PackageX },
  { id: 'สินค้าสูญหาย', label: 'สินค้าสูญหาย', icon: SearchX },
  { id: 'ทำลายสินค้า', label: 'ทำลายสินค้า', icon: Trash2 },
  { id: 'ตรวจนับสต็อกแล้วยอดขาด', label: 'ตรวจนับสต็อกยอดขาด', icon: ClipboardCheck },
  { id: 'ภัยพิบัติ / เสื่อมสภาพ', label: 'ภัยพิบัติ/เสื่อมสภาพ', icon: CloudLightning },
  { id: 'อื่น ๆ', label: 'อื่น ๆ', icon: Ellipsis },
]

export default function AdjustStock() {
  const navigate = useNavigate()
  const location = useLocation()
  const [items, setItems] = useState([])
  const [projects, setProjects] = useState([])

  // Selection
  const [itemId, setItemId] = useState('')

  // 2 แท็บหลัก: 'return_stock' (คืนของเหลือ) | 'reduce_stock' (ตัดชำรุด/ปรับลด)
  const [activeTab, setActiveTab] = useState('return_stock')

  // ปลายทาง/ต้นทาง (โครงการ / ออฟฟิศ / หน้างาน)
  const [targetType, setTargetType] = useState('project')
  const [origin, setOrigin] = useState('') // projectId
  const [targetLocation, setTargetLocation] = useState('')

  // เหตุผล
  const [selectedReason, setSelectedReason] = useState('ของเหลือใช้จากโครงการ (ปิดงาน)')

  // คืนของ
  const [returnedQty, setReturnedQty] = useState('')
  // ตัดชำรุด / ปรับยอด
  const [reducedQty, setReducedQty] = useState('')

  const [notes, setNotes] = useState('')

  const [busy, setBusy] = useState(false)
  const [savedCount, setSavedCount] = useState(0) // ประวัติใต้ฟอร์มโหลดใหม่หลังบันทึก
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [errors, setErrors] = useState({})


  const loadItems = useCallback(() => {
    fetchAll(() => supabase
      .from('inventory_items')
      .select('*') // '*' so is_active arrives once migration 161 is applied (an explicit column fails before)
      .order('item_name'))
      .then((res) => {
        setItems(res.data ?? [])
        if (res.error) setLoadError(loadErrorOf(res))
      })
  }, [])

  useEffect(() => {
    const queryParams = new URLSearchParams(location.search)
    const initialTab = queryParams.get('tab')
    const initialProjectId = queryParams.get('project') || queryParams.get('project_id')
    const initialItemId = queryParams.get('item_id')

    if (initialTab === 'return_stock' || initialTab === 'return' || initialTab === 'reduce_stock') {
      const mode = initialTab === 'reduce_stock' ? 'reduce_stock' : 'return_stock'
      setActiveTab(mode)
      setSelectedReason(
        mode === 'return_stock' ? 'ของเหลือใช้จากโครงการ (ปิดงาน)' : 'สินค้าชำรุด/เสื่อมสภาพ'
      )
    }

    loadItems()
    supabase
      .from('projects')
      .select('id, project_code, project_name')
      .order('project_code')
      .then((res) => {
        if (res.error) setLoadError(loadErrorOf(res))
        const list = res.data ?? []
        setProjects(list)
        if (initialProjectId && list.some((p) => p.id === initialProjectId)) {
          setTargetType('project')
          setOrigin(initialProjectId)
        }
      })

    if (initialItemId) {
      setItemId(initialItemId)
    }
  }, [loadItems, location.search])

  // สลับแท็บ ให้เปลี่ยน default reason ให้เหมาะกับโหมด
  const handleTabChange = (tab) => {
    setActiveTab(tab)
    setErrors({})
    setError('')
    if (tab === 'return_stock') {
      setSelectedReason(RETURN_REASON_BY_TARGET[targetType])
    } else {
      setSelectedReason('สินค้าชำรุด/เสื่อมสภาพ')
    }
  }

  useEffect(() => {
    setReturnedQty('')
    setReducedQty('')
  }, [itemId, items])

  // เพดานจำนวนคืน = ยอดที่โครงการเบิกจริง − ที่คืนไปแล้ว (เฉพาะคืนให้โครงการ)
  const [returnable, setReturnable] = useState(null)
  useEffect(() => {
    setReturnable(null)
    if (activeTab !== 'return_stock' || targetType !== 'project' || !origin || !itemId) return
    let cancelled = false
    Promise.all([
      supabase
        .from('stock_issues')
        .select('project_id, approval_status, stock_issue_items(item_id, quantity)')
        .eq('project_id', origin),
      supabase
        .from('stock_adjustments')
        .select('source_project_id, item_id, qty_before, qty_after')
        .eq('source_project_id', origin)
        .eq('item_id', itemId),
    ]).then(([iss, adj]) => {
      if (cancelled || iss.error || adj.error) return
      setReturnable(
        returnableQty({ issues: iss.data, adjustments: adj.data, projectId: origin, itemId })
      )
    })
    return () => {
      cancelled = true
    }
  }, [activeTab, targetType, origin, itemId])

  const item = items.find((i) => i.id === itemId)
  const currentStoreQty = toIntQty(item?.qty_on_hand || 0)
  const selectedProj = projects.find((p) => p.id === origin)

  // คำนวณยอดรวมใหม่ (จำนวนเต็ม int)
  const isReturn = activeTab === 'return_stock'
  let calculatedTotal = currentStoreQty
  if (activeTab === 'return_stock') {
    calculatedTotal = currentStoreQty + toIntQty(returnedQty || 0)
  } else {
    calculatedTotal = Math.max(currentStoreQty - toIntQty(reducedQty || 0), 0)
  }

  async function save() {
    setError('')
    const newErrors = {}

    if (!itemId) {
      newErrors.itemId = 'กรุณาเลือกวัสดุ'
    }

    if (targetType === 'project' && !origin) {
      newErrors.origin = 'กรุณาค้นหาและเลือกโครงการ'
    } else if (targetType === 'site' && !targetLocation.trim()) {
      newErrors.targetLocation = 'กรุณาระบุชื่อหน้างานหรือสถานที่'
    }

    if (activeTab === 'return_stock') {
      const q = toIntQty(returnedQty)
      if (!returnedQty || q <= 0) {
        newErrors.returnedQty = 'กรุณาระบุจำนวนของที่คืนมา (จำนวนเต็ม > 0)'
      } else if (returnable !== null && q > returnable) {
        newErrors.returnedQty = `คืนเกินที่โครงการเบิกไป (คืนได้อีก ${formatIntQty(returnable)} ${item?.unit || ''})`
      }
    } else {
      const q = toIntQty(reducedQty)
      if (!reducedQty || q <= 0) {
        newErrors.reducedQty = 'กรุณาระบุจำนวนที่ต้องการตัดลด (จำนวนเต็ม > 0)'
      } else if (q > currentStoreQty) {
        newErrors.reducedQty = `จำนวนตัดลดเกินสต็อกที่มี (ในคลังมี ${formatIntQty(currentStoreQty)} ${item?.unit})`
      }
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors)
      return
    }

    setBusy(true)
    let targetSummary = ''
    if (targetType === 'project') {
      targetSummary = `โครงการ ${selectedProj?.project_code || ''} ${selectedProj?.project_name || ''}`.trim()
    } else if (targetType === 'office') {
      targetSummary = `ออฟฟิศ${targetLocation.trim() ? ` (${targetLocation.trim()})` : ''}`
    } else {
      targetSummary = `หน้างาน (${targetLocation.trim()})`
    }

    const qtyApplied = activeTab === 'return_stock' ? toIntQty(returnedQty) : toIntQty(reducedQty)
    const actionLabel = activeTab === 'return_stock' ? 'คืนของ' : 'ตัดชำรุด/ลดยอด'

    // before/after on-hand are stored on the stock_adjustments row by the DB, not taken from this (possibly stale) page
    const fullReason = `[${actionLabel}: ${selectedReason} | แหล่งที่มา: ${targetSummary}] จำนวน ${formatIntQty(qtyApplied)} ${item?.unit || ''} ${notes.trim()}`.trim()

    // send the change: the DB adds it to the on-hand under the row lock (migration 178)
    const { error: rpcErr } = await supabase.rpc('adjust_stock_by', {
      p_item_id: itemId,
      p_source_project_id: targetType === 'project' && origin ? origin : null,
      p_delta: activeTab === 'return_stock' ? qtyApplied : -qtyApplied,
      p_unit_cost: null, // the database decides: a decrease takes the cost of the lots it cuts (222), a return the last purchase price (225)
      p_reason: fullReason,
    })

    if (rpcErr) {
      setBusy(false)
      return setError(rpcErr.message)
    }

    setBusy(false)
    toast(
      activeTab === 'return_stock'
        ? `บันทึกคืนของสำเร็จ: รับคืน ${formatIntQty(qtyApplied)} ${item?.unit || ''}`
        : `บันทึกตัดยอดสำเร็จ: ตัดลด ${formatIntQty(qtyApplied)} ${item?.unit || ''}`,
      'success'
    )
    setReturnedQty('')
    setReducedQty('')
    setNotes('')
    setItemId('')
    setErrors({})
    setSavedCount((n) => n + 1)
    loadItems()
  }

  return (
    <div className={`w-full space-y-3 pb-10 font-sans text-slate-900 dark:text-slate-100 ${isReturn ? TASK_COLOR.return : TASK_COLOR.damage}`}>
      <PageHeader
        icon={PackageCheck}
        title="คืนของ / ตัดชำรุด"
        subtitle={isReturn ? 'รับของที่เบิกไปแล้วเหลือกลับเข้าสโตร์ สต็อกเพิ่มทันทีที่บันทึก' : 'ตัดของชำรุดหรือสูญหายออก สต็อกลดทันทีที่บันทึก'}
        actions={
          <>
            <BackToActions />
            <Button as={Link} to="/store/issue/new" size="sm" variant="secondary" icon={<ArrowUpFromLine className="h-4 w-4" />}>เบิกของ</Button>
          </>
        }
      />

      <LoadError error={loadError} onRetry={() => { setLoadError(''); loadItems() }} />

      {/* เลือกแท็บการทำงาน: 1. คืนของเหลือ | 2. ตัดชำรุด/ปรับยอด */}
      <div className="grid grid-cols-2 gap-3">
        <div className={TASK_COLOR.return}>
          <ChoiceCard icon={RotateCcw} label="คืนของเหลือ (บวกเข้าสโตร์)" selected={isReturn} onSelect={() => handleTabChange('return_stock')} />
        </div>
        <div className={TASK_COLOR.damage}>
          <ChoiceCard icon={TrendingDown} label="ตัดชำรุด / ปรับลดสต็อก" selected={!isReturn} onSelect={() => handleTabChange('reduce_stock')} />
        </div>
      </div>

        <div className="space-y-3">
          <FormStep no={1} title={isReturn ? 'เลือกต้นทางที่ส่งของคืนมา' : 'เลือกสถานที่ที่วัสดุชำรุด/สูญหาย'}>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {TARGET_OPTIONS.map((opt) => {
                return (
                  <ChoiceCard
                    key={opt.id}
                    icon={opt.icon}
                    label={opt.label}
                    selected={targetType === opt.id}
                    onSelect={() => {
                      setTargetType(opt.id)
                      if (activeTab === 'return_stock') setSelectedReason(reasonForTarget(RETURN_REASON_BY_TARGET, targetType, opt.id, selectedReason))
                      if (errors.origin) setErrors((prev) => ({ ...prev, origin: '' }))
                      if (errors.targetLocation) setErrors((prev) => ({ ...prev, targetLocation: '' }))
                    }}
                  />
                )
              })}
            </div>

            {/* Dynamic Input Based on Target Type */}
            {targetType === 'project' ? (
              <div>
                <label className={FORM_LABEL}>
                  ค้นหาและเลือกโครงการ *
                </label>
                <SearchableProjectSelect
                  projects={projects}
                  value={origin}
                  onChange={(id) => {
                    setOrigin(id)
                    if (errors.origin) setErrors((prev) => ({ ...prev, origin: '' }))
                  }}
                  error={errors.origin}
                  placeholder="พิมพ์ค้นหาชื่อโครงการ หรือรหัสโครงการ..."
                />
              </div>
            ) : targetType === 'office' ? (
              <div>
                <label className={FORM_LABEL}>
                  ระบุแผนก / ส่วนงานในออฟฟิศ
                </label>
                <input
                  type="text"
                  placeholder="เช่น แผนกบัญชี, ธุรการ, สโตร์, ส่วนกลาง"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-sm sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 dark:focus:border-emerald-500 focus:outline-none"
                  value={targetLocation}
                  onChange={(e) => setTargetLocation(e.target.value)}
                />
              </div>
            ) : (
              <div>
                <label className={FORM_LABEL}>
                  ระบุชื่อหน้างาน / สถานที่ *
                </label>
                <input
                  type="text"
                  placeholder="เช่น หน้างานบ้านคุณวินิจ หาดใหญ่, งานซ่อม O&M"
                  className={fieldErrorClass(
                    errors.targetLocation,
                    'w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-sm sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 dark:focus:border-emerald-500 focus:outline-none'
                  )}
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

          <ReasonStep no={2} key={activeTab} title={isReturn ? 'เหตุผลในการคืนของ' : 'เหตุผลในการตัดชำรุด'} foldable={isReturn} options={isReturn ? RETURN_REASONS : REDUCE_REASONS} value={selectedReason} onChange={setSelectedReason} />
        </div>

          <FormStep no={3} title={isReturn ? 'เลือกวัสดุที่ต้องการคืน' : 'เลือกวัสดุที่ต้องการตัดลด'}>
            <SearchableItemSelect
              items={items}
              value={itemId}
              onChange={(id) => {
                setItemId(id)
                if (errors.itemId) setErrors((prev) => ({ ...prev, itemId: '' }))
              }}
              error={errors.itemId}
              placeholder="พิมพ์รหัสพัสดุ หรือชื่อวัสดุเพื่อค้นหา..."
            />
            <FieldError error={errors.itemId} />

          {/* เมื่อเลือกวัสดุแล้ว: ยอดเดิม · จำนวนที่ทำ · ยอดหลังทำ */}
          {item && (
            <>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                <b className="text-slate-900 dark:text-slate-100">{item.item_name}</b> · {item.item_code} · ราคาซื้อล่าสุด <b className="tabular-nums">{baht(lastPriceOf(item))}</b> บาท/{item.unit}
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div className="text-sm text-slate-500 dark:text-slate-400">มีในสโตร์</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums">{formatIntQty(currentStoreQty)} <span className="text-sm font-normal text-slate-500 dark:text-slate-400">{item.unit}</span></div>
                </div>

                <div className="p-1">
                  <label htmlFor="adjust-qty" className="mb-1 block text-sm font-bold">
                    {isReturn ? 'จำนวนที่คืน' : 'จำนวนที่ตัด'} ({item.unit}) <span className="text-rose-600 dark:text-rose-400">*</span>
                  </label>
                  {isReturn ? (
                    <input
                      id="adjust-qty"
                      className={fieldErrorClass(errors.returnedQty, 'input w-full text-right text-base font-bold tabular-nums')}
                      type="number"
                      min="1"
                      step="1"
                      placeholder="0"
                      value={returnedQty}
                      onChange={(e) => {
                        const val = e.target.value
                        setReturnedQty(val === '' ? '' : String(Math.floor(Number(val))))
                        if (errors.returnedQty) setErrors((prev) => ({ ...prev, returnedQty: '' }))
                      }}
                    />
                  ) : (
                    <input
                      id="adjust-qty"
                      className={fieldErrorClass(errors.reducedQty, 'input w-full text-right text-base font-bold tabular-nums')}
                      type="number"
                      min="1"
                      max={currentStoreQty}
                      step="1"
                      placeholder="0"
                      value={reducedQty}
                      onChange={(e) => {
                        const val = e.target.value
                        setReducedQty(val === '' ? '' : String(Math.floor(Number(val))))
                        if (errors.reducedQty) setErrors((prev) => ({ ...prev, reducedQty: '' }))
                      }}
                    />
                  )}
                  <FieldError error={isReturn ? errors.returnedQty : errors.reducedQty} />
                  {isReturn && returnable !== null && (
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                      โครงการนี้คืนได้อีกไม่เกิน <b>{formatIntQty(returnable)}</b> {item.unit}
                    </p>
                  )}
                  {!isReturn && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">ระบบใช้ต้นทุนของล็อตเก่าสุดที่ถูกตัด</p>}
                </div>

                <div className={`rounded-xl p-3 ${isReturn ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200' : 'bg-rose-50 text-rose-900 dark:bg-rose-950/40 dark:text-rose-200'}`}>
                  <div className="text-sm">{isReturn ? 'หลังรับคืน' : 'หลังตัด'}</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums">{formatIntQty(calculatedTotal)} <span className="text-sm font-normal">{item.unit}</span></div>
                </div>
              </div>
            </>
          )}
          </FormStep>

          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm font-semibold text-rose-800 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {/* หมายเหตุและปุ่มบันทึก */}
          <div className={FORM_FOOTER}>
            <CollapsibleDetailField className="mr-auto min-w-0 flex-1 basis-64" value={notes} onChange={setNotes} addLabel="เพิ่มหมายเหตุ / รายละเอียด" editLabel="หมายเหตุ / รายละเอียด" placeholder="เช่น ช่างนำของเหลือมาคืนหลังเสร็จงาน, แผงร้าวระหว่างขนย้าย..." />
            <Button variant="secondary" onClick={() => navigate('/store/actions')}>ยกเลิก</Button>
            <Button variant={isReturn ? 'primary' : 'danger'} icon={<CheckCircle2 className="h-4 w-4" />} disabled={busy || !item} onClick={save}>
              {busy ? 'กำลังบันทึก...' : isReturn ? 'บันทึกคืนของเข้าสโตร์' : 'บันทึกตัดยอด'}
            </Button>
          </div>

      <TaskHistory key={activeTab} task={isReturn ? 'return' : 'damage'} reloadKey={savedCount} />
    </div>
  )
}
