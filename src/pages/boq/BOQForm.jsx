import { useEffect, useState, useMemo } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase, fetchAll } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { FieldError, fieldErrorClass } from '../../components/FieldError'
import CurrencyInput from '../../components/CurrencyInput'
import CustomerSelectField from '../../components/CustomerSelectField'
import CollapsibleDetailField from '../../components/common/CollapsibleDetailField'
import SearchableSelect from '../../components/SearchableSelect'
import PageHeader from '../../components/common/PageHeader'
import LoadError from '../../components/common/LoadError'
import { loadErrorOf } from '../../lib/loadError'
import Button from '../../components/common/Button'
import { ensureCustomerByName } from '../../lib/contactsSync'
import {
  calculateKwLaborCost,
  calculateLaborLineTotal,
  syncLaborItemsWithKwp,
  LABOR_RATE_PER_WATT, isLaborOnlyItem
} from '../../lib/boqLabor'
import { calculateDocumentPricing } from '../../lib/tax'
import { belongsToOtherCategory, buildPresets, categoryKey, categoryName, collectPresetRows, findPresetCategory, findPresetItem, presetKey } from '../../lib/boqPresets'
import { toast } from '../../lib/toast'
import { lastPriceOf } from '../../lib/lastPurchasePrice'
import { PROFIT_PRESETS, RADIO, RADIO_LABEL } from '../../lib/formChoices'
import { ArrowLeft, Calculator, CheckCircle2, ChevronUp, FileSpreadsheet, Plus, Search, Trash2 } from 'lucide-react'

export const COMMON_UNITS = [
  'ชุด',
  'แผง',
  'เครื่อง',
  'เมตร',
  'ม้วน',
  'อัน',
  'เส้น',
  'ชิ้น',
  'ตัว',
  'จุด',
  'ตารางเมตร',
  'งาน',
  'กล่อง',
  'เหมา',
  'Watt',
  'Panel',
  'Unit',
  'Meter',
  'Pcs',
  'Ea',
  'set',
  'Job',
]

const DEFAULT_LABOR_NAME = 'ค่าแรง Inverter + PV + Battery + Back-up'

const newId = (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 9)}`

const createItem = () => ({
  id: newId('item'),
  item_code: '',
  item_name: '',
  description: '',
  quantity: '', // user fills; no preset
  unit: '', // user picks; no preset
  material_unit_cost: '',
})

const createLabor = () => ({
  id: newId('labor'),
  item_name: '',
  description: '',
  quantity: '',
  unit: '',
  labor_unit_cost: '',
})

const createCategory = (name = '') => ({
  id: newId('cat'),
  name, // empty on a new BOQ: the user picks the category
  items: [createItem()],
})

const fillFromPreset = (item, preset) => ({
  ...item,
  item_name: preset.item_name,
  unit: preset.unit || item.unit,
  material_unit_cost: preset.unit_cost != null ? String(preset.unit_cost) : item.material_unit_cost,
  // เปลี่ยนรายการแล้วยี่ห้อเดิมต้องไม่ค้าง แต่รายละเอียดที่พิมพ์เองไม่ทับ
  description: !item.description || /^ยี่ห้อ: .*$/.test(item.description) ? preset.description || '' : item.description,
  touched: true,
})

const CARD = 'rounded-xl border border-slate-300 bg-white p-3 shadow-sm dark:border-slate-600 dark:bg-slate-900 sm:p-4'
const ROW_GRID =
  'grid-cols-2 gap-2 lg:grid-cols-[2.75rem_minmax(0,1fr)_6rem_8.5rem_8.5rem_8.5rem_4.5rem] lg:items-start'

const isActiveLabor = (l) => Boolean(l.item_name?.trim() || Number(l.labor_unit_cost) > 0)

function LineHeader({ nameLabel, costLabel }) {
  return (
    <div className={`hidden lg:grid ${ROW_GRID} erp-thead border-t !border-slate-300 px-3 py-2 dark:!border-slate-600`}>
      <span className="text-center">#</span>
      <span>{nameLabel}</span>
      <span>จำนวน</span>
      <span>หน่วย</span>
      <span>{costLabel}</span>
      <span className="text-right">รวม (บาท)</span>
      <span />
    </div>
  )
}

/** หนึ่งบรรทัดของ BOQ ใช้ร่วมกันทั้งพัสดุและค่าแรง รายละเอียดซ่อนไว้ กด + ค่อยเปิด */
function LineRow({ no, nameField, quantity, qtyStep = '1', unit, unitCost, total, description, descriptionShown = false, invalidQty, invalidUnit, warning, onField, costField, onRemove }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`border-t border-slate-300 px-3 py-2 dark:border-slate-600 ${warning ? 'bg-amber-50/50 dark:bg-amber-950/20' : ''}`}>
      <div className={`grid ${ROW_GRID}`}>
        <span className="hidden h-9 items-center justify-center font-mono text-xs text-slate-500 dark:text-slate-400 lg:flex">{no}</span>
        <div className="col-span-2 min-w-0 lg:col-span-1">{nameField}</div>
        <input
          type="number"
          step={qtyStep}
          min="0"
          aria-label={`จำนวน รายการ ${no}`}
          placeholder="จำนวน"
          className={fieldErrorClass(invalidQty, 'input !px-2.5 !py-1.5 text-right tabular-nums')}
          value={quantity}
          onChange={(e) => onField('quantity', e.target.value)}
        />
        <SearchableSelect
          size="sm"
          allowCustom
          options={COMMON_UNITS}
          placeholder="หน่วย"
          value={unit}
          error={invalidUnit ? 'เลือกหน่วย' : ''}
          onChange={(v) => onField('unit', v)}
          onCustomChange={(v) => onField('unit', v)}
        />
        <CurrencyInput
          ariaLabel={`ราคาต่อหน่วย รายการ ${no}`}
          placeholder="ราคา/หน่วย"
          showScaleHelper={false}
          value={unitCost}
          onChange={(v) => onField(costField, v)}
        />
        <span className="flex h-9 items-center justify-end text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">{baht(total)}</span>
        <div className="col-span-2 flex h-9 items-center justify-end gap-1 lg:col-span-1">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={`รายละเอียด รายการ ${no}`}
            title={open ? 'ซ่อนรายละเอียด' : 'เพิ่ม / แก้ไขรายละเอียด'}
            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-emerald-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-emerald-400 cursor-pointer"
          >
            {open ? <ChevronUp className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label={`ลบ รายการ ${no}`}
            title="ลบบรรทัดนี้"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400 cursor-pointer"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
      {warning && <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-400 lg:pl-[3.25rem]">{warning}</p>}
      {open ? (
        <textarea
          autoFocus
          rows={2}
          aria-label={`รายละเอียด รายการ ${no}`}
          placeholder="รุ่น / สเปก / ขอบเขตงาน (กด Enter ขึ้นบรรทัดใหม่ได้)"
          className="input mt-2 lg:ml-[3.25rem] lg:w-[calc(100%-3.25rem)]"
          value={description}
          onChange={(e) => onField('description', e.target.value)}
        />
      ) : (
        description && !descriptionShown && (
          <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400 lg:pl-[3.75rem]">{description.replace(/\s+/g, ' ')}</p>
        )
      )}
    </div>
  )
}

/**
 * แปลงรายการ boq_items จากฐานข้อมูลเข้าสู่โครงสร้าง State ที่แยกหมวดหมู่และค่าแรง
 */
function parseBoqItemsToState(rawItems) {
  const catMap = new Map()
  const laborList = []

  rawItems.forEach((it) => {
    const matCost = Number(it.material_unit_cost || 0)
    const labCost = Number(it.labor_unit_cost || 0)

    if (isLaborOnlyItem(it)) {
      laborList.push({
        id: it.id || 'labor_' + Math.random().toString(36).slice(2, 9),
        item_name: it.item_name || '',
        description: it.description || '',
        quantity: it.quantity != null ? String(it.quantity) : '1',
        unit: it.unit || 'งาน',
        labor_unit_cost: labCost ? String(labCost) : (matCost ? String(matCost) : ''),
      })
    } else {
      const catName = categoryName(it.category) || 'งานทั่วไป'
      if (!catMap.has(catName)) {
        catMap.set(catName, [])
      }
      catMap.get(catName).push({
        id: it.id || 'item_' + Math.random().toString(36).slice(2, 9),
        item_code: it.item_code || '',
        item_name: it.item_name || '',
        description: it.description || '',
        quantity: it.quantity != null ? String(it.quantity) : '1',
        unit: it.unit || 'ชุด',
        material_unit_cost: matCost ? String(matCost) : '',
      })

      // หากเป็นรายการเดิมที่มีทั้งค่าวัสดุและค่าแรงในแถวเดียวกัน ให้แยกค่าแรงออกมาเข้า laborList
      if (labCost > 0) {
        laborList.push({
          id: 'labor_' + Math.random().toString(36).slice(2, 9),
          item_name: `ค่าแรง: ${it.item_name}`,
          description: it.description || '',
          quantity: it.quantity != null ? String(it.quantity) : '1',
          unit: it.unit || 'งาน',
          labor_unit_cost: String(labCost),
        })
      }
    }
  })

  let categories = Array.from(catMap.entries()).map(([name, items]) => ({
    id: 'cat_' + Math.random().toString(36).slice(2, 9),
    name,
    items,
  }))

  if (categories.length === 0) {
    categories = [createCategory()]
  }

  return { categories, laborItems: laborList }
}

export default function BOQForm() {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const duplicateFromId = id ? null : searchParams.get('duplicate_from')
  const [duplicatedFromNo, setDuplicatedFromNo] = useState('')
  const navigate = useNavigate()
  const isEdit = Boolean(id)

  const [projects, setProjects] = useState([])
  const [catalog, setCatalog] = useState([])
  const [presetRows, setPresetRows] = useState([])
  const presets = useMemo(() => buildPresets(presetRows), [presetRows])
  const catalogOptions = useMemo(
    () => catalog.filter((c) => c.is_active !== false).map((c) => ({ value: c.item_name, label: c.item_name, badge: c.item_code, subLabel: 'จากคลังสินค้า' })),
    [catalog]
  )

  // Header State
  const [boqNo, setBoqNo] = useState('')
  const [title, setTitle] = useState('')
  const [projectId, setProjectId] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [systemSizeKwp, setSystemSizeKwp] = useState('')
  const [markupPercent, setMarkupPercent] = useState('') // empty = no markup until the user types one
  const [customMarkup, setCustomMarkup] = useState(false)
  const isCustomMarkup = customMarkup || !PROFIT_PRESETS.includes(String(Number(markupPercent || 0)))
  const [notes, setNotes] = useState('')

  // Categories State (จัดกลุ่มตามหมวดหมู่งาน เพิ่มรายการในหมวดเดิมได้ทันที)
  const [categories, setCategories] = useState([createCategory()])

  // Labor Items State (แยกรายการค่าแรงออกมาต่างหาก ไม่ปนกับพัสดุ)
  const [laborItems, setLaborItems] = useState([createLabor()])
  const [isLaborManualOverride, setIsLaborManualOverride] = useState(false)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [errors, setErrors] = useState({})
  const [showItemErrors, setShowItemErrors] = useState(false)
  const [sourceError, setSourceError] = useState('') // the saved document did not load in full: saving would replace its items
  const [lookupError, setLookupError] = useState('') // no retry button: a reload would wipe what was typed
  const noteLookup = (res) => { const m = loadErrorOf(res); if (m) setLookupError((prev) => prev || m) }

  // โหลดโครงการ, ลูกค้าในระบบ, และ Catalog พัสดุ
  useEffect(() => {
    supabase
      .from('projects')
      .select('id, project_code, project_name, client_name')
      .order('project_code')
      .then((res) => { noteLookup(res); setProjects(res.data ?? []) })

    // ตารางยังไม่มี/อ่านไม่ได้: ใช้เฉพาะรายการตั้งต้น ฟอร์มยังทำงานได้
    fetchAll(() => supabase
      .from('boq_item_presets')
      .select('category, item_name, unit, unit_cost, is_hidden')
      .order('updated_at')
      .order('id'))
      .then(({ data, error: presetErr }) => {
        if (presetErr) console.warn('boq_item_presets:', presetErr.message)
        setPresetRows(data ?? [])
      })

    fetchAll(() => supabase
      .from('inventory_items')
      .select('*') // '*' so is_active arrives once migration 161 is applied (an explicit column fails before)
      .order('item_name'))
      .then((res) => { noteLookup(res); setCatalog(res.data ?? []) })

    if (!id) {
      const d = new Date()
      const year = d.getFullYear()
      const month = String(d.getMonth() + 1).padStart(2, '0')
      const rand = Math.floor(1000 + Math.random() * 9000)
      setBoqNo(`BOQ-${year}${month}-${rand}`)
    }
    const sourceId = id || duplicateFromId
    if (!sourceId) return

    // โหมดแก้ไข หรือทำซ้ำ (ทำซ้ำใช้เลขที่ใหม่ และยังไม่บันทึกจนกว่าจะกดบันทึก)
    Promise.all([
      supabase.from('boqs').select('*').eq('id', sourceId).single(),
      supabase
        .from('boq_items')
        .select('*')
        .eq('boq_id', sourceId)
        .order('sort_order', { ascending: true }),
    ]).then(([bRes, itemsRes]) => {
      setSourceError(loadErrorOf(bRes, itemsRes))
      if (bRes.error) return setError('ไม่พบเอกสาร BOQ นี้')
      noteLookup(itemsRes)
      const b = bRes.data
      if (id) setBoqNo(b.boq_no || '')
      else setDuplicatedFromNo(b.boq_no || '')
      setTitle(b.title || '')
      setProjectId(b.project_id || '')
      setCustomerName(b.customer_name || '')
      setSystemSizeKwp(b.system_size_kwp ? String(b.system_size_kwp) : '')
      setMarkupPercent(b.markup_percent != null ? String(b.markup_percent) : '15')
      setNotes(b.notes || '')

      if (itemsRes.data && itemsRes.data.length > 0) {
        const { categories: parsedCats, laborItems: parsedLabors } = parseBoqItemsToState(
          itemsRes.data
        )
        setCategories(parsedCats)
        if (parsedLabors.length > 0) {
          setLaborItems(parsedLabors)
          const expectedWatts =
            Number(b.system_size_kwp) > 0
              ? Math.round(Number(b.system_size_kwp) * 1000 * 100) / 100
              : 0
          const loadedFirstQty = Number(parsedLabors[0]?.quantity || 0)
          if (expectedWatts > 0 && Math.abs(loadedFirstQty - expectedWatts) > 0.01) {
            setIsLaborManualOverride(true)
          }
        } else {
          setLaborItems([createLabor()])
        }
      }
    })
  }, [id, duplicateFromId])

  // "+ BOQ" on a project page: preselect that project on a new document
  const presetProject = !id && !duplicateFromId ? searchParams.get('project_id') : null
  useEffect(() => {
    if (presetProject && projects.some((p) => p.id === presetProject)) handleProjectChange(presetProject)
  }, [presetProject, projects])

  // จัดการเมื่อเปลี่ยนโครงการ
  const handleProjectChange = (selectedId) => {
    setProjectId(selectedId)
    if (!selectedId) return
    const p = projects.find((x) => x.id === selectedId)
    if (p) {
      setTitle(`งานประมาณราคาและติดตั้ง: ${p.project_name}`)
      if (p.client_name) {
        setCustomerName(p.client_name)
      }
    }
  }

  // ── Category Actions ────────────────────────────────────────────────────────
  const addCategory = () => {
    setCategories((prev) => [...prev, createCategory()])
  }

  const removeCategory = (catId) => {
    if (categories.length <= 1) {
      setCategories([createCategory()])
    } else {
      setCategories(categories.filter((c) => c.id !== catId))
    }
  }

  // เปลี่ยนหัวข้อ: รายการของหัวข้อเดิมออก รายการที่มีในหัวข้อใหม่ใช้ราคาใหม่ รายการที่ไม่อยู่ในหัวข้อไหนคงไว้
  const updateCategoryName = (catId, name) => {
    const current = categories.find((c) => c.id === catId)
    const preset = findPresetCategory(presets, name)
    const changed = Boolean(name) && categoryKey(name) !== categoryKey(current.name)
    const kept = changed
      ? current.items
        .filter((it) => it.item_name.trim() && !belongsToOtherCategory(presets, name, it.item_name))
        .map((it) => {
          const match = findPresetItem(preset, it.item_name)
          return match ? fillFromPreset(it, match) : it
        })
      : current.items
    const removed = current.items.filter((it) => it.item_name.trim()).length - kept.filter((it) => it.item_name.trim()).length
    if (removed > 0) toast(`เปลี่ยนหัวข้อแล้ว เอารายการของหัวข้อเดิมออก ${removed} รายการ`, 'info')
    setCategories((prev) => prev.map((c) => (
      c.id === catId ? { ...c, name, touched: true, items: kept.length > 0 ? kept : [createItem()] } : c
    )))
  }

  // ── Item Actions under a Category ──────────────────────────────────────────
  const addItemToCategory = (catId) => {
    setCategories(
      categories.map((c) => {
        if (c.id !== catId) return c
        return {
          ...c,
          items: [
            ...c.items,
            createItem(),
          ],
        }
      })
    )
  }

  const removeItemFromCategory = (catId, itemId) => {
    setCategories(
      categories.map((c) => {
        if (c.id !== catId) return c
        if (c.items.length <= 1) {
          return {
            ...c,
            items: [createItem()],
          }
        }
        return {
          ...c,
          items: c.items.filter((it) => it.id !== itemId),
        }
      })
    )
  }

  const updateItemInCategory = (catId, itemId, field, value) => {
    setCategories(
      categories.map((c) => {
        if (c.id !== catId) return c
        return {
          ...c,
          items: c.items.map((it) => {
            if (it.id !== itemId) return it
            let processedVal = value
            if (field === 'quantity' && value !== '') {
              const parsed = parseInt(value, 10)
              processedVal = isNaN(parsed) ? '' : String(Math.max(1, parsed))
            }
            return { ...it, [field]: processedVal }
          }),
        }
      })
    )
  }

  const setItem = (catId, itemId, change) => {
    setCategories((prev) => prev.map((c) => (
      c.id !== catId ? c : { ...c, items: c.items.map((it) => (it.id === itemId ? change(it) : it)) }
    )))
  }

  const findStockItem = (name) => catalog.find((c) => presetKey(c.item_name) === presetKey(name))

  const renameItem = (catId, itemId, name) =>
    setItem(catId, itemId, (it) => ({ ...it, item_name: name, item_code: findStockItem(name)?.item_code || '', touched: true }))

  // เลือกจากรายการ: เติมหน่วย ราคา ยี่ห้อ ให้ทันที
  const pickItem = (catId, itemId, name) => {
    const cat = categories.find((c) => c.id === catId)
    const stock = findStockItem(name)
    const preset = findPresetItem(findPresetCategory(presets, cat?.name), name)
      || (stock && { item_name: stock.item_name, unit: stock.unit, unit_cost: lastPriceOf(stock) || null })
    if (!preset) {
      renameItem(catId, itemId, name)
      return
    }
    setItem(catId, itemId, (it) => ({ ...fillFromPreset(it, preset), item_code: stock?.item_code || '' }))
  }

  // แทนบรรทัดว่างก่อน แล้วต่อท้าย
  const addPresetItems = (catId, list) => {
    const rows = list.map((p) => ({ ...fillFromPreset(createItem(), p), item_code: findStockItem(p.item_name)?.item_code || '' }))
    setCategories((prev) => prev.map((c) => (
      c.id !== catId ? c : { ...c, items: [...c.items.filter((it) => it.item_name.trim() || it.quantity || it.material_unit_cost || it.description), ...rows] }
    )))
  }

  const savePreset = async (row, action) => {
    const stamped = { ...row, updated_at: new Date().toISOString() }
    setPresetRows((prev) => [...prev, stamped])
    const { error: presetErr } = await supabase.from('boq_item_presets').upsert(stamped, { onConflict: 'category,item_name' })
    if (presetErr) {
      setPresetRows((prev) => prev.filter((r) => r !== stamped))
      toast(`${action} "${row.item_name || row.category}" ในรายการที่จำไว้ไม่สำเร็จ: ${presetErr.message}`, 'error')
    }
  }

  // กด "เพิ่ม" ในช่องค้นหา: ใช้ใน BOQ นี้และจำไว้ทันที
  const addPresetCategory = (catId, name) => {
    updateCategoryName(catId, name)
    savePreset({ category: name, item_name: '', is_hidden: false }, 'เพิ่ม')
  }
  const addPresetItem = (catId, itemId, name) => {
    renameItem(catId, itemId, name)
    const category = findPresetCategory(presets, categories.find((c) => c.id === catId)?.name)
    if (category) savePreset({ category: category.name, item_name: name, is_hidden: false }, 'เพิ่ม')
  }

  // ลบหัวข้อ/รายการออกจากที่จำไว้ (ซ่อน ไม่กระทบ BOQ ที่บันทึกแล้ว) เพิ่มชื่อเดิมอีกครั้งเพื่อเอากลับ
  const hidePreset = (category, itemName = '') => {
    // บรรทัดที่ใช้ชื่อนี้อยู่แล้ว ไม่ต้องจำกลับตอนบันทึก
    setCategories((prev) => prev.map((c) => {
      if (categoryKey(c.name) !== categoryKey(category)) return c
      if (!itemName) return { ...c, touched: false }
      return { ...c, items: c.items.map((it) => (presetKey(it.item_name) === presetKey(itemName) ? { ...it, touched: false } : it)) }
    }))
    savePreset({ category, item_name: itemName, is_hidden: true }, 'ลบ')
  }

  // ── Labor Actions ─────────────────────────────────────────────────────────
  const addLaborItem = () => {
    setLaborItems([
      ...laborItems,
      createLabor(),
    ])
  }

  const removeLaborItem = (laborId) => {
    if (laborItems.length <= 1) {
      setLaborItems([createLabor()])
    } else {
      setLaborItems(laborItems.filter((l) => l.id !== laborId))
    }
  }

  const handleSystemSizeChange = (val) => {
    setSystemSizeKwp(val)
    setLaborItems((prev) => syncLaborItemsWithKwp(prev, val, isLaborManualOverride).map((l, idx) => (
      idx === 0 && Number(val) > 0 && !l.item_name.trim() ? { ...l, item_name: DEFAULT_LABOR_NAME } : l
    )))
  }

  const resetLaborFromKwp = () => {
    setIsLaborManualOverride(false)
    setLaborItems((prev) => syncLaborItemsWithKwp(prev, systemSizeKwp, false))
  }

  const updateLaborItem = (laborId, field, value) => {
    if (laborId === laborItems[0]?.id && field === 'quantity') {
      setIsLaborManualOverride(true)
    }
    setLaborItems(
      laborItems.map((l) => {
        if (l.id !== laborId) return l
        return { ...l, [field]: value }
      })
    )
  }

  // ── Calculations ───────────────────────────────────────────────────────────
  const categoryCalculations = useMemo(() => {
    return categories.map((cat) => {
      const itemCalcs = cat.items.map((it) => {
        const qty = parseInt(it.quantity, 10) || 0
        const matUnit = Number(it.material_unit_cost) || 0
        const totalMat = qty * matUnit
        return { qty, matUnit, totalMat }
      })
      const catTotal = itemCalcs.reduce((s, it) => s + it.totalMat, 0)
      return { itemCalcs, catTotal }
    })
  }, [categories])

  const totalMaterialCost = useMemo(() => {
    return categoryCalculations.reduce((s, c) => s + c.catTotal, 0)
  }, [categoryCalculations])

  const laborCalculations = useMemo(() => {
    return laborItems.map((l) => {
      const qty = Number(l.quantity) || 0
      const labUnit = Number(l.labor_unit_cost) || 0
      const totalLab = calculateLaborLineTotal(qty, labUnit)
      return { qty, labUnit, totalLab }
    })
  }, [laborItems])

  const totalLaborCost = useMemo(() => {
    return Math.round(laborCalculations.reduce((s, l) => s + l.totalLab, 0) * 100) / 100
  }, [laborCalculations])

  const boqPricing = useMemo(() => {
    const matLines = categories.flatMap((cat) =>
      cat.items.map((it) => ({
        quantity: parseInt(it.quantity, 10) || 0,
        base_cost: Number(it.material_unit_cost) || 0,
      }))
    )
    const labLines = laborItems.map((l) => ({
      quantity: Number(l.quantity) || 0,
      base_cost: Number(l.labor_unit_cost) || 0,
    }))
    return calculateDocumentPricing({
      items: [...matLines, ...labLines],
      markupPercent,
      pricingFromCost: true,
      discountMode: 'none',
      taxType: 'vat_exempt',
    })
  }, [categories, laborItems, markupPercent])

  const totalCost = boqPricing.totalCost
  const markupRate = boqPricing.markupPercent
  const markupAmount = boqPricing.markupAmount
  const grandTotal = boqPricing.grandTotal

  // ── บันทึก BOQ ─────────────────────────────────────────────────────────────
  async function save() {
    setError('')
    if (sourceError) {
      setError('บันทึกไม่ได้: โหลด BOQ เดิมไม่ครบ ถ้าบันทึกรายการเดิมจะหาย กรุณาโหลดหน้านี้ใหม่ (' + sourceError + ')')
      return
    }
    const newErrors = {}

    if (!boqNo.trim()) newErrors.boqNo = 'กรุณาระบุเลขที่ BOQ'
    if (!title.trim()) newErrors.title = 'กรุณาระบุชื่องาน / รายละเอียดโครงการ'

    const allMaterialItems = categories.flatMap((c) => c.items)
    const hasEmptyMatName = allMaterialItems.some((it) => !it.item_name?.trim())
    const hasInvalidMatQty = allMaterialItems.some(
      (it) => !it.quantity || parseInt(it.quantity, 10) <= 0
    )

    // ตรวจสอบรายการซ้ำในหมวดงานเดียวกัน
    const hasDuplicateInCat = categories.some((cat) => {
      const names = cat.items
        .map((it) => it.item_name?.trim().toLowerCase())
        .filter(Boolean)
      return new Set(names).size !== names.length
    })

    const activeLaborItems = laborItems.filter(isActiveLabor)
    const hasInvalidLaborQty = activeLaborItems.some(
      (l) => !l.quantity || Number(l.quantity) <= 0
    )

    const hasEmptyCat = categories.some((c) => !c.name?.trim())
    const hasEmptyUnit = allMaterialItems.some((it) => !it.unit?.trim()) || activeLaborItems.some((l) => !l.unit?.trim())
    if (hasEmptyCat || hasEmptyUnit) {
      setShowItemErrors(true)
      newErrors.items = hasEmptyCat ? 'กรุณาเลือกหัวข้องานให้ครบ' : 'กรุณาเลือกหน่วยให้ครบทุกรายการ'
    } else if (hasEmptyMatName || hasInvalidMatQty || hasInvalidLaborQty) {
      setShowItemErrors(true)
      newErrors.items = 'กรุณาระบุชื่อรายการและจำนวนที่มากกว่า 0 ให้ครบถ้วน'
    } else if (hasDuplicateInCat) {
      setShowItemErrors(true)
      newErrors.items = 'พบรายการซ้ำในหมวดงานเดียวกัน กรุณาปรับเปลี่ยนจำนวนที่รายการเดิมแทนการเลือกรายการซ้ำ'
    }

    setErrors(newErrors)
    if (Object.keys(newErrors).length > 0) {
      return
    }

    setBusy(true)
    try {
      await ensureCustomerByName(customerName).catch(() => null)
      const boqPayload = {
        boq_no: boqNo.trim(),
        title: title.trim(),
        project_id: projectId || null,
        customer_name: customerName.trim() || null,
        system_size_kwp: Number(systemSizeKwp) || 0,
        markup_percent: markupRate,
        markup_amount: markupAmount,
        total_material_cost: totalMaterialCost,
        total_labor_cost: totalLaborCost,
        total_cost: totalCost,
        grand_total: grandTotal,
        notes: notes.trim() || null,
      }

      const itemRows = []
      let sortOrder = 1

      // 1. รายการพัสดุ (จัดตามหมวดหมู่งาน ตัดค่าแรงออก)
      categories.forEach((cat) => {
        cat.items.forEach((it) => {
          const qty = parseInt(it.quantity, 10) || 1
          const matUnit = Number(it.material_unit_cost) || 0
          const totalMat = qty * matUnit
          itemRows.push({
            category: categoryName(cat.name),
            item_code: it.item_code || null,
            item_name: it.item_name.trim(),
            description: it.description?.trim() || null,
            quantity: qty,
            unit: it.unit || 'ชุด',
            material_unit_cost: matUnit,
            labor_unit_cost: 0,
            total_material_cost: totalMat,
            total_labor_cost: 0,
            total_amount: totalMat,
            sort_order: sortOrder++,
          })
        })
      })

      // 2. รายการค่าแรงและงานบริการติดตั้ง
      activeLaborItems.forEach((l) => {
        const qty = Number(l.quantity) || 1
        const labUnit = Number(l.labor_unit_cost) || 0
        const totalLab = calculateLaborLineTotal(qty, labUnit)
        itemRows.push({
          category: 'งานค่าแรงติดตั้งและทดสอบระบบ (Installation Labor & Test)',
          item_code: null,
          item_name: l.item_name.trim(),
          description: l.description?.trim() || null,
          quantity: qty,
          unit: l.unit || 'งาน',
          material_unit_cost: 0,
          labor_unit_cost: labUnit,
          total_material_cost: 0,
          total_labor_cost: totalLab,
          total_amount: totalLab,
          sort_order: sortOrder++,
        })
      })

      // one RPC (migration 193): the header and its items are saved in one transaction, so a failure keeps the old items
      const { data: boqId, error: saveErr } = await supabase.rpc('save_boq', {
        p_boq_id: id || null,
        p_header: boqPayload,
        p_items: itemRows,
      })
      if (saveErr) throw saveErr

      const remembered = collectPresetRows(categories, presets)
      if (remembered.length > 0) {
        const updated_at = new Date().toISOString()
        const { error: presetErr } = await supabase
          .from('boq_item_presets')
          .upsert(remembered.map((r) => ({ ...r, updated_at })), { onConflict: 'category,item_name' })
        if (presetErr) toast(`BOQ บันทึกแล้ว แต่จำรายการใหม่ไม่สำเร็จ: ${presetErr.message}`, 'error')
      }

      navigate(`/boq/${boqId}`)
    } catch (err) {
      console.error(err)
      setError('บันทึกไม่สำเร็จ: ' + err.message)
    } finally {
      setBusy(false)
    }
  }

  const isUsedCategory = (name, exceptId) =>
    categories.some((c) => c.id !== exceptId && categoryKey(c.name) === categoryKey(name))
  const errorText = error || Object.values(errors).filter(Boolean).join(' · ')

  return (
    <div className="w-full space-y-3 text-slate-800 dark:text-slate-100">
      <PageHeader
        icon={FileSpreadsheet}
        title={isEdit ? `แก้ไข BOQ: ${boqNo}` : 'สร้าง BOQ'}
        subtitle="เลือกหัวข้องาน ค้นหารายการ แล้วใส่จำนวน"
        actions={
          <Button variant="secondary" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => navigate(-1)}>
            ย้อนกลับ
          </Button>
        }
      />

      <LoadError error={lookupError} />

      {duplicatedFromNo && (
        <div className="rounded-xl border border-sky-200 dark:border-sky-900/60 bg-sky-50 dark:bg-sky-950/40 px-4 py-2.5 text-sm text-sky-900 dark:text-sky-300">
          กำลังสร้าง BOQ ใหม่โดยคัดลอกจาก <strong className="font-mono">{duplicatedFromNo}</strong> ยังไม่บันทึกจนกว่าจะกดบันทึก BOQ
        </div>
      )}

      {/* 1. หัวเอกสาร */}
      <section className={CARD}>
        <h2 className="mb-3 text-sm font-bold text-slate-900 dark:text-slate-100">1. ข้อมูลเอกสาร</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2">
            <span className="erp-label">โครงการ (ถ้ามี)</span>
            <SearchableSelect
              value={projectId}
              onChange={(v) => handleProjectChange(v)}
              placeholder="เลือกแล้วเติมชื่องานและลูกค้าให้"
              options={projects.map((p) => ({
                value: p.id,
                badge: p.project_code,
                label: p.project_name,
                keywords: `${p.project_code} ${p.project_name}`,
              }))}
            />
          </div>
          <div className="lg:col-span-2">
            <span className="erp-label">ลูกค้า / เจ้าของโครงการ</span>
            <CustomerSelectField
              value={customerName}
              onChange={(val) => setCustomerName(val)}
              placeholder="ค้นหาชื่อลูกค้า หรือพิมพ์ชื่อใหม่..."
            />
          </div>
          <div className="lg:col-span-2">
            <span className="erp-label">ชื่องาน <span className="text-rose-500">*</span></span>
            <SearchableSelect
              value={title}
              onChange={(v) => setTitle(v)}
              onCustomChange={(v) => setTitle(v)}
              allowCustom
              customPlaceholder="ใช้ชื่องานนี้โดยตรง"
              placeholder="เช่น งานติดตั้งระบบ Solar Rooftop 100 kWp"
              error={errors.title}
              options={projects.map((p) => ({
                value: `งานติดตั้งและประมาณราคา: ${p.project_name}`,
                badge: p.project_code,
                label: `งานติดตั้งและประมาณราคา: ${p.project_name}`,
                keywords: `${p.project_code} ${p.project_name}`,
              }))}
            />
          </div>
          <div>
            <label htmlFor="boq-kwp" className="erp-label">กำลังติดตั้ง (kWp)</label>
            <input
              id="boq-kwp"
              type="number"
              min="0"
              step="0.01"
              className="input tabular-nums"
              placeholder="ใส่แล้วคิดค่าแรงให้"
              value={systemSizeKwp}
              onChange={(e) => handleSystemSizeChange(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="boq-no" className="erp-label">เลขที่ BOQ <span className="text-rose-500">*</span></label>
            <input
              id="boq-no"
              type="text"
              className={fieldErrorClass(errors.boqNo, 'input font-mono')}
              value={boqNo}
              onChange={(e) => setBoqNo(e.target.value)}
            />
            <FieldError error={errors.boqNo} />
          </div>
        </div>
      </section>

      {/* 2. พัสดุและอุปกรณ์ แยกตามหัวข้อ */}
      <section className={CARD}>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">2. รายการถอดแบบพัสดุและอุปกรณ์</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">เพิ่มหรือลบหัวข้อและรายการได้ในช่องค้นหา ชี้เมาส์ที่ชื่อเพื่อลบ</p>
        </div>

        <div className="space-y-3">
          {categories.map((cat, catIdx) => {
            const catCalc = categoryCalculations[catIdx]
            const preset = findPresetCategory(presets, cat.name)
            const isUsedItem = (name, exceptId) =>
              cat.items.some((it) => it.id !== exceptId && presetKey(it.item_name) === presetKey(name))
            const suggestions = (preset?.items || []).filter((p) => !isUsedItem(p.item_name))

            return (
              <div key={cat.id} className="rounded-xl border border-slate-300 dark:border-slate-600">
                <div className="flex flex-wrap items-center gap-3 rounded-t-xl bg-emerald-50/60 px-3 py-2.5 dark:bg-emerald-950/20">
                  <div className="min-w-[220px] flex-1">
                    <SearchableSelect
                      value={cat.name}
                      onChange={(v, opt) => (opt?.isCustom ? addPresetCategory(cat.id, v) : updateCategoryName(cat.id, v))}
                      allowCustom
                      customLabel={(text) => `เพิ่มหัวข้อ "${text}"`}
                      customPlaceholder="ระบบจำหัวข้อนี้ไว้ให้ครั้งต่อไป"
                      icon={Search}
                      placeholder="ค้นหาหัวข้องาน หรือพิมพ์เพื่อเพิ่มหัวข้อใหม่..."
                      error={showItemErrors && !cat.name.trim() ? 'กรุณาเลือกหัวข้องาน' : ''}
                      onDeleteOption={(opt) => hidePreset(opt.value)}
                      options={presets
                        .filter((c) => !isUsedCategory(c.name, cat.id))
                        .map((c) => ({ value: c.name, label: c.name, deletable: true }))}
                    />
                  </div>
                  <span className="text-sm text-slate-600 dark:text-slate-300">
                    รวม <b className="tabular-nums text-slate-900 dark:text-slate-100">{baht(catCalc?.catTotal || 0)}</b> บาท
                  </span>
                  <button
                    type="button"
                    onClick={() => removeCategory(cat.id)}
                    aria-label={`เอาหัวข้อ ${cat.name || catIdx + 1} ออกจาก BOQ`}
                    title="เอาหัวข้อนี้ออกจาก BOQ"
                    className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <LineHeader nameLabel="รายการ" costLabel="ราคา/หน่วย (บาท)" />
                {cat.items.map((it, itemIdx) => (
                  <LineRow
                    key={it.id}
                    no={`${catIdx + 1}.${itemIdx + 1}`}
                    nameField={
                      <SearchableSelect
                        size="sm"
                        value={it.item_name}
                        onChange={(v, opt) => (opt?.isCustom ? addPresetItem(cat.id, it.id, v) : pickItem(cat.id, it.id, v))}
                        allowCustom
                        customLabel={(text) => `เพิ่มรายการ "${text}"`}
                        customPlaceholder="ระบบจำไว้ในหัวข้อนี้ให้ครั้งต่อไป"
                        icon={Search}
                        placeholder="ค้นหารายการ หรือพิมพ์เพื่อเพิ่มรายการใหม่..."
                        error={showItemErrors && !it.item_name?.trim() ? 'กรุณาระบุชื่อรายการ' : ''}
                        maxOptions={60}
                        onDeleteOption={(opt) => hidePreset(preset.name, opt.value)}
                        options={[
                          ...(preset?.items || []).map((p) => ({ value: p.item_name, label: p.item_name, subLabel: p.description, deletable: true })),
                          ...catalogOptions.filter((o) => !findPresetItem(preset, o.value)),
                        ].filter((o) => !isUsedItem(o.value, it.id))}
                      />
                    }
                    quantity={it.quantity}
                    unit={it.unit}
                    unitCost={it.material_unit_cost}
                    costField="material_unit_cost"
                    total={catCalc?.itemCalcs[itemIdx]?.totalMat || 0}
                    description={it.description || ''}
                    descriptionShown={it.description === findPresetItem(preset, it.item_name)?.description}
                    invalidQty={showItemErrors && !(parseInt(it.quantity, 10) > 0)}
                    invalidUnit={showItemErrors && !it.unit?.trim()}
                    warning={it.item_name?.trim() && isUsedItem(it.item_name, it.id) ? 'รายการนี้มีในหัวข้อแล้ว ให้แก้จำนวนที่บรรทัดเดิม' : ''}
                    onField={(field, value) => updateItemInCategory(cat.id, it.id, field, value)}
                    onRemove={() => removeItemFromCategory(cat.id, it.id)}
                  />
                ))}
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-300 px-3 py-1.5 dark:border-slate-600">
                  <Button variant="ghost" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => addItemToCategory(cat.id)}>
                    เพิ่มบรรทัด
                  </Button>
                  {suggestions.length > 0 && (
                    <Button variant="ghost" size="sm" onClick={() => addPresetItems(cat.id, suggestions)}>
                      ใส่ทุกรายการของหัวข้อนี้ ({suggestions.length})
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        <FieldError error={errors.items} />

        <Button variant="secondary" className="mt-4" icon={<Plus className="h-4 w-4" />} onClick={addCategory}>
          เพิ่มหัวข้องาน
        </Button>
      </section>

      {/* 3. ค่าแรง */}
      <section className={CARD}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">3. ค่าแรงและบริการติดตั้ง</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isLaborManualOverride
                ? 'แก้จำนวนเองอยู่ ไม่คิดตาม kWp'
                : `คิดจาก kWp ให้: ${Number(systemSizeKwp) || 0} × 1,000 × ${Number(laborItems[0]?.labor_unit_cost) || LABOR_RATE_PER_WATT} = ${baht(laborCalculations[0]?.totalLab ?? calculateKwLaborCost(systemSizeKwp))} บาท`}
            </p>
          </div>
          {isLaborManualOverride && (
            <Button variant="secondary" size="sm" icon={<Calculator className="h-4 w-4" />} onClick={resetLaborFromKwp}>
              คิดจาก kWp ใหม่
            </Button>
          )}
        </div>
        <div className="overflow-hidden rounded-xl border border-slate-300 dark:border-slate-600">
          <LineHeader nameLabel="งานค่าแรง / บริการ" costLabel="ค่าแรง/หน่วย (บาท)" />
          {laborItems.map((l, lIdx) => (
            <LineRow
              key={l.id}
              no={lIdx + 1}
              nameField={
                <input
                  type="text"
                  aria-label={`ชื่องานค่าแรง รายการ ${lIdx + 1}`}
                  className="input !py-1.5"
                  placeholder="เช่น ค่าแรงติดตั้งแผงโซล่าเซลล์, ค่าทดสอบระบบ"
                  value={l.item_name}
                  onChange={(e) => updateLaborItem(l.id, 'item_name', e.target.value)}
                />
              }
              quantity={l.quantity}
              qtyStep="any"
              unit={l.unit}
              unitCost={l.labor_unit_cost}
              costField="labor_unit_cost"
              total={laborCalculations[lIdx]?.totalLab || 0}
              description={l.description || ''}
              invalidQty={showItemErrors && isActiveLabor(l) && !(Number(l.quantity) > 0)}
              invalidUnit={showItemErrors && isActiveLabor(l) && !l.unit?.trim()}
              onField={(field, value) => updateLaborItem(l.id, field, value)}
              onRemove={() => removeLaborItem(l.id)}
            />
          ))}
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-300 px-3 py-1.5 dark:border-slate-600">
            <Button variant="ghost" size="sm" icon={<Plus className="h-4 w-4" />} onClick={addLaborItem}>
              เพิ่มค่าแรง
            </Button>
          </div>
        </div>
      </section>

      {/* 4. กำไรและหมายเหตุ */}
      <section className={`${CARD} grid grid-cols-1 gap-4 lg:grid-cols-2`}>
        <div className="space-y-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">4. กำไรและหมายเหตุ</h2>
          <CollapsibleDetailField
            value={notes}
            onChange={setNotes}
            addLabel="เพิ่มหมายเหตุ / เงื่อนไข"
            editLabel="หมายเหตุ / เงื่อนไข"
            placeholder="เช่น กำหนดยืนราคา 30 วัน, ไม่รวมงานปรับปรุงโครงสร้างหลังคาเดิม..."
            rows={4}
          />
        </div>
        <div className="space-y-2 text-sm">
          <div className="flex justify-between font-bold">
            <span>รวมต้นทุน (วัสดุ + ค่าแรง)</span>
            <span className="tabular-nums">{baht(totalCost)} บาท</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="radiogroup" aria-label="กำไร" className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-1.5">
              <span className="font-semibold">กำไร</span>
              {PROFIT_PRESETS.map((pct) => (
                <label key={pct} className={RADIO_LABEL}>
                  <input
                    type="radio"
                    name="boq-profit"
                    className={RADIO}
                    checked={!isCustomMarkup && Number(markupPercent || 0) === Number(pct)}
                    onChange={() => { setCustomMarkup(false); setMarkupPercent(pct) }}
                  />
                  {pct === '0' ? 'ไม่บวก' : `${pct}%`}
                </label>
              ))}
              <label className={RADIO_LABEL}>
                <input type="radio" name="boq-profit" className={RADIO} checked={isCustomMarkup} onChange={() => setCustomMarkup(true)} />
                กำหนดเอง
              </label>
              {isCustomMarkup && (
                <span className="inline-flex items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    max="200"
                    step="0.5"
                    aria-label="กำไรกำหนดเอง (%)"
                    className="input !w-20 !rounded-lg !px-2 !py-1.5 text-right tabular-nums"
                    value={markupPercent}
                    onChange={(e) => { setCustomMarkup(true); setMarkupPercent(e.target.value) }}
                  />
                  %
                </span>
              )}
            </div>
            <span className="tabular-nums text-emerald-700 dark:text-emerald-400">+{baht(markupAmount)} บาท</span>
          </div>
        </div>
      </section>

      {/* แถบสรุป + บันทึก ติดล่างจอตลอด ไม่ต้องเลื่อนหา */}
      <div className="sticky bottom-0 z-30 rounded-xl border border-slate-300 bg-white px-4 py-3 shadow-lg dark:border-slate-600 dark:bg-slate-900">
        {errorText && (
          <p role="alert" className="mb-2 text-sm font-semibold text-rose-700 dark:text-rose-300">{errorText}</p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm text-slate-500 dark:text-slate-400">
            <span>วัสดุ <b className="tabular-nums text-slate-800 dark:text-slate-200">{baht(totalMaterialCost)}</b></span>
            <span>ค่าแรง <b className="tabular-nums text-slate-800 dark:text-slate-200">{baht(totalLaborCost)}</b></span>
            <span>กำไร <b className="tabular-nums text-slate-800 dark:text-slate-200">{baht(markupAmount)}</b></span>
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              ราคาเสนอขาย <b className="text-xl tabular-nums text-emerald-700 dark:text-emerald-400">{baht(grandTotal)}</b> บาท
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => navigate('/boq')}>ยกเลิก</Button>
            <Button loading={busy} icon={<CheckCircle2 className="h-4 w-4" />} onClick={save}>
              {busy ? 'กำลังบันทึก...' : isEdit ? 'บันทึกการแก้ไข' : 'บันทึก BOQ'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
