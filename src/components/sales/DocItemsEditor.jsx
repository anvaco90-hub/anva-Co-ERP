import { useMemo, useState } from 'react'
import { Plus, Search, Trash2 } from 'lucide-react'
import { FieldError, fieldErrorClass } from '../FieldError'
import SearchableSelect from '../SearchableSelect'
import { emptyItem, lineTotal } from '../../lib/salesDocForm'
import { baht } from '../../lib/projects'
import { formatIntQty } from '../../lib/store'
import { round2 } from '../../lib/tax'

const cell = 'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-600 dark:focus:border-emerald-400 focus:ring-1 focus:ring-emerald-600/20'
const th = 'py-2.5 px-2 border-r border-slate-200/70 dark:border-slate-700/60 whitespace-nowrap'

/** Line items table of a BL / INV. With catalogItems the name cell searches the store (free text still allowed). errors use keys `items.<i>.<field>` (validateSalesDocForm). */
export default function DocItemsEditor({ items = [], onChange, readOnly = false, errors = {}, catalogItems = null, showDiscount = true }) {
  const update = (i, field, value) => onChange(items.map((it, j) => (j === i ? { ...it, [field]: value } : it)))
  const remove = (i) => {
    setOpenDetail((s) => new Set([...s].filter((j) => j !== i).map((j) => (j > i ? j - 1 : j))))
    onChange(items.filter((_, j) => j !== i))
  }
  const err = (i, f) => errors[`items.${i}.${f}`]
  // line detail stays hidden behind "+ รายละเอียด" until opened or filled (row index, like the table keys)
  const [openDetail, setOpenDetail] = useState(() => new Set())
  const showDetail = (it, i) => Boolean(it.description) || openDetail.has(i)

  const catalogOptions = useMemo(
    () => (catalogItems || []).map((c) => ({
      value: c.id,
      label: c.item_name,
      badge: c.item_code,
      subLabel: `คงเหลือ ${formatIntQty(c.qty_on_hand || 0)} ${c.unit || ''}`,
      active: c.is_active !== false,
    })),
    [catalogItems]
  )
  const pickItem = (i, val, opt) => {
    const found = opt?.isCustom ? null : catalogItems.find((c) => c.id === val)
    const patch = found
      ? {
          item_id: found.id,
          item_code: found.item_code || '',
          item_name: found.item_name || '',
          unit: found.unit || '',
          unit_price: round2(found.avg_unit_cost || 0),
        }
      : { item_id: null, item_code: '', item_name: val }
    // leaving a store item: its cost must not stay as the price of the typed row
    onChange(items.map((it, j) => (j === i ? { ...it, ...(!found && it.item_id ? { unit_price: 0 } : {}), ...patch } : it)))
  }

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="erp-thead">
            <tr>
              <th className={`${th} w-10 text-center`}>#</th>
              <th className={th}>รายการ</th>
              <th className={`${th} w-24 text-right`}>จำนวน</th>
              <th className={`${th} w-20`}>หน่วย</th>
              <th className={`${th} w-32 text-right`}>ราคา/หน่วย</th>
              {showDiscount && <th className={`${th} w-24 text-right`}>ลด %</th>}
              <th className={`${th} w-32 text-right`}>รวม (บาท)</th>
              {!readOnly && <th className="py-2.5 px-2 w-12" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {items.length === 0 && (
              <tr>
                <td colSpan={(readOnly ? 7 : 8) - (showDiscount ? 0 : 1)} className="py-6 text-center text-slate-400">ยังไม่มีรายการ</td>
              </tr>
            )}
            {items.map((it, i) => (
              <tr key={i} className={readOnly ? 'align-top' : 'erp-input-row'}>
                <td className="py-2 px-2 text-center text-slate-500 tabular-nums">{i + 1}</td>
                {readOnly ? (
                  <>
                    <td className="py-2 px-2">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-1.5">
                        {it.item_code && (
                          <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300">
                            {it.item_code}
                          </span>
                        )}
                        <span>{it.item_name}</span>
                      </div>
                      {it.description && <div className="text-xs text-slate-500 mt-0.5 whitespace-pre-line">{it.description}</div>}
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums">{Number(it.quantity).toLocaleString('th-TH')}</td>
                    <td className="py-2 px-2">{it.unit || '-'}</td>
                    <td className="py-2 px-2 text-right tabular-nums">{baht(it.unit_price)}</td>
                    {showDiscount && <td className="py-2 px-2 text-right tabular-nums">{Number(it.discount_percent || 0)}</td>}
                  </>
                ) : (
                  <>
                    <td className="py-2 px-2 space-y-1">
                      {catalogItems ? (
                        <SearchableSelect
                          size="sm"
                          icon={Search}
                          allowCustom
                          value={catalogItems.some((c) => c.id === it.item_id) ? it.item_id : it.item_name}
                          onChange={(val, opt) => pickItem(i, val, opt)}
                          options={catalogOptions.filter((o) => o.value === it.item_id || (o.active && !items.some((x) => x.item_id === o.value)))}
                          maxOptions={60}
                          customLabel={(text) => `ใช้ "${text}" เป็นชื่อรายการ`}
                          placeholder="ค้นหาสินค้าจากสโตร์ หรือพิมพ์ชื่อเอง..."
                        />
                      ) : (
                        <div className="flex items-center gap-1.5">
                          {it.item_code && (
                            <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                              {it.item_code}
                            </span>
                          )}
                          <input
                            aria-label={`ชื่อรายการที่ ${i + 1}`}
                            value={it.item_name}
                            onChange={(e) => update(i, 'item_name', e.target.value)}
                            placeholder="ชื่อสินค้า / บริการ"
                            className={fieldErrorClass(err(i, 'item_name'), cell)}
                          />
                        </div>
                      )}
                      <FieldError error={err(i, 'item_name')} />
                      {showDetail(it, i) ? (
                        <input
                          aria-label={`รายละเอียดรายการที่ ${i + 1}`}
                          autoFocus={!it.description}
                          value={it.description || ''}
                          onChange={(e) => update(i, 'description', e.target.value)}
                          placeholder="รายละเอียด (ถ้ามี)"
                          className={`${cell} text-xs`}
                        />
                      ) : (
                        <button type="button" onClick={() => setOpenDetail((s) => new Set(s).add(i))} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-emerald-700 dark:text-slate-400 dark:hover:text-emerald-400 cursor-pointer">
                          <Plus className="h-3 w-3" />
                          <span>รายละเอียด</span>
                        </button>
                      )}
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number" min="0" step="any" inputMode="decimal"
                        aria-label={`จำนวนรายการที่ ${i + 1}`}
                        value={it.quantity}
                        onChange={(e) => update(i, 'quantity', e.target.value)}
                        className={fieldErrorClass(err(i, 'quantity'), `${cell} text-right tabular-nums`)}
                      />
                      <FieldError error={err(i, 'quantity')} />
                    </td>
                    <td className="py-2 px-2">
                      <input aria-label={`หน่วยรายการที่ ${i + 1}`} value={it.unit || ''} onChange={(e) => update(i, 'unit', e.target.value)} className={cell} />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number" min="0" step="any" inputMode="decimal"
                        aria-label={`ราคาต่อหน่วยรายการที่ ${i + 1}`}
                        value={it.unit_price}
                        onChange={(e) => update(i, 'unit_price', e.target.value)}
                        className={fieldErrorClass(err(i, 'unit_price'), `${cell} text-right tabular-nums`)}
                      />
                      <FieldError error={err(i, 'unit_price')} />
                    </td>
                    {showDiscount && (
                      <td className="py-2 px-2">
                        <input
                          type="number" min="0" max="100" step="any" inputMode="decimal"
                          aria-label={`ส่วนลดรายการที่ ${i + 1}`}
                          value={it.discount_percent}
                          onChange={(e) => update(i, 'discount_percent', e.target.value)}
                          className={`${cell} text-right tabular-nums`}
                        />
                      </td>
                    )}
                  </>
                )}
                <td className="py-2 px-2 text-right font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {baht(it.total_amount ?? lineTotal(it))}
                </td>
                {!readOnly && (
                  <td className="py-2 px-2 text-center">
                    <button
                      type="button"
                      aria-label={`ลบรายการที่ ${i + 1}`}
                      onClick={() => remove(i)}
                      className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onChange([...items, emptyItem()])}
            className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-emerald-500 px-3 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-emerald-400 dark:text-emerald-300 dark:hover:bg-emerald-950/30 cursor-pointer shrink-0"
          >
            <Plus className="h-3.5 w-3.5" /> เพิ่มรายการ
          </button>
        </div>
      )}
    </div>
  )
}
