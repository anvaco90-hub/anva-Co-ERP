import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import SearchableSelect from './SearchableSelect'

/**
 * Quick-create an inventory item typed into a SearchableItemSelect that has no match.
 * Creates the row in inventory_items and returns it via onCreated(newItem).
 */
export default function QuickItemModal({ name = '', onClose, onCreated }) {
  const [itemName, setItemName] = useState(name)
  const [categories, setCategories] = useState([])
  const [catId, setCatId] = useState('')
  const [unit, setUnit] = useState('ชิ้น')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    supabase
      .from('item_categories')
      .select('id, name, code_prefix')
      .order('name')
      .then(({ data, error: e }) => {
        if (e) return setError(e.message)
        setCategories(data || [])
        setCatId((cur) => cur || data?.[0]?.id || '')
      })
  }, [])

  const submit = async (e) => {
    e.preventDefault()
    if (!itemName.trim()) return setError('กรุณาระบุชื่อพัสดุ')
    if (!catId) return setError('กรุณาเลือกหมวดหมู่')
    setSaving(true)
    setError('')
    try {
      const prefix = categories.find((c) => c.id === catId)?.code_prefix || 'ITM'
      const { count } = await supabase
        .from('inventory_items')
        .select('id', { count: 'exact', head: true })
        .eq('category_id', catId)
      const { data, error: insErr } = await supabase
        .from('inventory_items')
        .insert({
          item_code: `${prefix}-${String((count || 0) + 1).padStart(3, '0')}`,
          item_name: itemName.trim(),
          category_id: catId,
          unit: unit.trim() || 'ชิ้น',
          qty_on_hand: 0,
          avg_unit_cost: 0,
          reorder_point: 5,
        })
        .select('id, item_code, item_name, unit, qty_on_hand, avg_unit_cost, item_categories(name)')
        .single()
      if (insErr) throw insErr
      onCreated(data)
    } catch (err) {
      setError(err.message || 'สร้างพัสดุไม่สำเร็จ')
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4">
      <form onSubmit={submit} className="w-full max-w-md space-y-3 rounded-2xl border border-steel-200 bg-white p-5 text-xs shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h3 className="text-sm font-bold text-steel-900 dark:text-slate-100">ลงทะเบียนพัสดุใหม่</h3>
          <p className="text-[11px] text-steel-500 dark:text-slate-400">ยังไม่มีรายการนี้ในทะเบียนสโตร์ ระบบจะเพิ่มให้และเลือกทันที</p>
        </div>
        {error && <div className="rounded-lg bg-rose-50 p-2.5 font-semibold text-rose-700">{error}</div>}
        <label className="block font-bold text-steel-700 dark:text-slate-300">ชื่อวัสดุ / พัสดุ *
          <input className="input mt-1 w-full text-xs" value={itemName} onChange={(e) => setItemName(e.target.value)} />
        </label>
        <div>
          <span className="block font-bold text-steel-700 dark:text-slate-300 mb-1">หมวดหมู่วัสดุ *</span>
          <SearchableSelect
            placement="top"
            value={catId}
            onChange={setCatId}
            placeholder="-- เลือกหมวดหมู่ --"
            options={categories.map((c) => ({ value: c.id, label: c.name, badge: c.code_prefix || undefined }))}
          />
        </div>
        <label className="block font-bold text-steel-700 dark:text-slate-300">หน่วยนับ *
          <input className="input mt-1 w-full text-xs" value={unit} onChange={(e) => setUnit(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2 border-t border-steel-100 pt-3 dark:border-slate-800">
          <button type="button" onClick={onClose} disabled={saving} className="btn-ghost !py-1.5 text-xs cursor-pointer">ยกเลิก</button>
          <button type="submit" disabled={saving} className="btn-primary !py-1.5 text-xs cursor-pointer">{saving ? 'กำลังบันทึก...' : 'บันทึกและเลือกทันที'}</button>
        </div>
      </form>
    </div>
  )
}
