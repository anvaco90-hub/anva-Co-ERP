import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { baht } from '../../lib/projects'
import { PackageSearch, AlertCircle } from 'lucide-react'

/**
 * แสดงรายละเอียดที่มาของจำนวนเงิน (ซื้อ/ขาย/เบิกอะไร จำนวนเท่าไหร่ ราคา/หน่วย กี่บาท)
 * รองรับ PO, RI/GR, ISS, EXP, INV/AR
 */
export default function SourceItemsBreakdown({
  sourceType = '',
  sourceId = null,
  poId = null,
  invoiceId = null,
  expenseId = null,
  title = 'รายละเอียดที่มาของยอดเงิน (รายการสินค้า / บริการ)',
}) {
  const [items, setItems] = useState([])
  const [summaryNote, setSummaryNote] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const resolvedType = (sourceType || '').toUpperCase()
  const resolvedPoId = poId || (resolvedType === 'PO' ? sourceId : null)
  const resolvedGrId = resolvedType === 'RI' || resolvedType === 'GR' ? sourceId : null
  const resolvedIssId = resolvedType === 'ISS' ? sourceId : null
  const resolvedExpId = expenseId || (resolvedType === 'EXP' ? sourceId : null)
  const resolvedInvId = invoiceId || (resolvedType === 'INV' || resolvedType === 'AR' ? sourceId : null)

  useEffect(() => {
    let cancelled = false

    async function loadSourceItems() {
      if (!resolvedPoId && !resolvedGrId && !resolvedIssId && !resolvedExpId && !resolvedInvId) {
        setItems([])
        setSummaryNote('')
        return
      }

      setLoading(true)
      setError('')
      setSummaryNote('')

      try {
        if (resolvedPoId) {
          const { data, error: err } = await supabase
            .from('purchase_order_items')
            .select('id, item_name, quantity, unit, unit_price, total_amount')
            .eq('po_id', resolvedPoId)
            .order('id', { ascending: true })
          if (err) throw err
          if (!cancelled) {
            setItems(
              (data || []).map((it) => {
                const qty = Number(it.quantity || 0)
                const price = Number(it.unit_price || 0)
                const total = Number(it.total_amount || qty * price)
                return {
                  id: it.id,
                  name: it.item_name || '-',
                  qty,
                  unit: it.unit || 'หน่วย',
                  unitPrice: price,
                  total,
                }
              })
            )
          }
          return
        }

        if (resolvedGrId) {
          const { data, error: err } = await supabase
            .from('goods_receipt_items')
            .select('id, qty_received, unit_cost, purchase_order_items(item_name, unit, unit_price)')
            .eq('grn_id', resolvedGrId)
            .order('id', { ascending: true })
          if (err) throw err
          if (!cancelled) {
            setItems(
              (data || []).map((it) => {
                const qty = Number(it.qty_received || 0)
                const price = Number(it.unit_cost ?? it.purchase_order_items?.unit_price ?? 0)
                return {
                  id: it.id,
                  name: it.purchase_order_items?.item_name || 'รายการรับเข้าคลัง',
                  qty,
                  unit: it.purchase_order_items?.unit || 'หน่วย',
                  unitPrice: price,
                  total: qty * price,
                }
              })
            )
          }
          return
        }

        if (resolvedIssId) {
          const { data, error: err } = await supabase
            .from('stock_issue_items')
            .select('id, quantity, unit_cost, inventory_items(item_name, unit)')
            .eq('issue_id', resolvedIssId)
            .order('id', { ascending: true })
          if (err) throw err
          if (!cancelled) {
            setItems(
              (data || []).map((it) => {
                const qty = Number(it.quantity || 0)
                const price = Number(it.unit_cost || 0)
                return {
                  id: it.id,
                  name: it.inventory_items?.item_name || 'วัสดุเบิกคลัง',
                  qty,
                  unit: it.inventory_items?.unit || 'หน่วย',
                  unitPrice: price,
                  total: qty * price,
                }
              })
            )
          }
          return
        }

        if (resolvedInvId) {
          const { data: inv, error: invErr } = await supabase
            .from('sales_invoices')
            .select('id, invoice_no, quotation_id, subtotal, vat_amount, total_amount, notes')
            .eq('id', resolvedInvId)
            .maybeSingle()
          if (invErr) throw invErr

          if (inv?.quotation_id) {
            const { data: qtItems, error: qtErr } = await supabase
              .from('quotation_items')
              .select('id, item_name, description, quantity, unit, unit_price, total_amount')
              .eq('quotation_id', inv.quotation_id)
              .order('id', { ascending: true })
            if (qtErr) throw qtErr
            if (!cancelled) {
              setItems(
                (qtItems || []).map((it) => {
                  const qty = Number(it.quantity || 0)
                  const price = Number(it.unit_price || 0)
                  return {
                    id: it.id,
                    name: it.item_name || it.description || '-',
                    qty,
                    unit: it.unit || 'รายการ',
                    unitPrice: price,
                    total: Number(it.total_amount || qty * price),
                  }
                })
              )
            }
            return
          }

          const { data: blItems } = await supabase
            .from('sales_invoice_items')
            .select('id, item_name, description, quantity, unit, unit_price, total_amount')
            .eq('billing_id', resolvedInvId)
            .order('seq', { ascending: true })
            .then((r) => (r.error ? { data: [] } : r))
            .catch(() => ({ data: [] }))

          if (blItems && blItems.length > 0) {
            if (!cancelled) {
              setItems(
                blItems.map((it) => {
                  const qty = Number(it.quantity || 0)
                  const price = Number(it.unit_price || 0)
                  return {
                    id: it.id,
                    name: it.item_name || it.description || '-',
                    qty,
                    unit: it.unit || 'รายการ',
                    unitPrice: price,
                    total: Number(it.total_amount || qty * price),
                  }
                })
              )
            }
            return
          }

          if (inv && !cancelled) {
            setItems([
              {
                id: inv.id,
                name: inv.notes || `เรียกเก็บตามใบแจ้งหนี้ ${inv.invoice_no || ''}`,
                qty: 1,
                unit: 'งวด',
                unitPrice: Number(inv.subtotal || inv.total_amount || 0),
                total: Number(inv.subtotal || inv.total_amount || 0),
              },
            ])
          }
          return
        }

        if (resolvedExpId) {
          const { data: exp, error: expErr } = await supabase
            .from('expenses')
            .select('id, expense_no, description, subtotal, vat_amount, wht_amount, total_amount, account_code')
            .eq('id', resolvedExpId)
            .maybeSingle()
          if (expErr) throw expErr
          if (exp && !cancelled) {
            setItems([
              {
                id: exp.id,
                name: exp.description || `ค่าใช้จ่าย ${exp.expense_no || ''}`,
                qty: 1,
                unit: 'รายการ',
                unitPrice: Number(exp.subtotal || exp.total_amount || 0),
                total: Number(exp.subtotal || exp.total_amount || 0),
              },
            ])
            if (Number(exp.vat_amount || 0) > 0 || Number(exp.wht_amount || 0) > 0) {
              setSummaryNote(
                `VAT 7%: ${baht(exp.vat_amount || 0)} บ. · หัก ณ ที่จ่าย: ${baht(exp.wht_amount || 0)} บ. · สุทธิ: ${baht(exp.total_amount || 0)} บ.`
              )
            }
          }
        }
      } catch (err) {
        console.error('SourceItemsBreakdown load error:', err)
        if (!cancelled) setError('ไม่สามารถโหลดรายการที่มาของยอดเงินได้')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadSourceItems()
    return () => {
      cancelled = true
    }
  }, [resolvedPoId, resolvedGrId, resolvedIssId, resolvedExpId, resolvedInvId])

  if (!resolvedPoId && !resolvedGrId && !resolvedIssId && !resolvedExpId && !resolvedInvId) {
    return null
  }

  const totalItemsAmount = items.reduce((s, it) => s + Number(it.total || 0), 0)

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
      <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
          <PackageSearch className="h-3.5 w-3.5 text-sky-600 shrink-0" />
          <span>{title}</span>
        </div>
        {items.length > 0 && (
          <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
            {items.length} รายการ
          </span>
        )}
      </div>

      {loading ? (
        <div className="p-4 text-center text-xs text-slate-400">กำลังโหลดรายการที่มาของยอดเงิน...</div>
      ) : error ? (
        <div className="p-3.5 flex items-center gap-2 text-xs text-rose-600 bg-rose-50/50">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : items.length === 0 ? (
        <div className="p-4 text-center text-xs text-slate-400">
          ไม่พบรายการสินค้าย่อยในเอกสารอ้างอิงนี้ (อาจเป็นยอดยกมาหรือรายการปรับปรุงบัญชี)
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="table-auto w-full text-left text-xs">
            <thead className="bg-slate-50/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="px-3 py-2 w-8 text-center">#</th>
                <th className="px-3 py-2">รายการที่ซื้อ / เบิก / บริการ</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">จำนวน</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">ราคา/หน่วย</th>
                <th className="px-3 py-2 text-right whitespace-nowrap">รวม (บาท)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {items.map((it, idx) => (
                <tr key={it.id || idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-3 py-2 text-center text-slate-400">{idx + 1}</td>
                  <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-200">{it.name}</td>
                  <td className="px-3 py-2 text-right font-sans tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {it.qty.toLocaleString('th-TH', { maximumFractionDigits: 2 })} {it.unit}
                  </td>
                  <td className="px-3 py-2 text-right font-sans tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {baht(it.unitPrice)}
                  </td>
                  <td className="px-3 py-2 text-right font-sans tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                    {baht(it.total)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 dark:bg-slate-800/70 border-t border-slate-200 dark:border-slate-700">
              <tr>
                <td colSpan="4" className="px-3 py-2 text-right font-bold text-slate-600 dark:text-slate-300">
                  รวมมูลค่ารายการ (ก่อนภาษี)
                </td>
                <td className="px-3 py-2 text-right font-sans tabular-nums font-bold text-sky-800 dark:text-sky-300 whitespace-nowrap">
                  {baht(totalItemsAmount)}
                </td>
              </tr>
              {summaryNote && (
                <tr>
                  <td colSpan="5" className="px-3 py-1.5 text-right text-[11px] text-slate-500 dark:text-slate-400">
                    {summaryNote}
                  </td>
                </tr>
              )}
            </tfoot>
          </table>
        </div>
      )}
    </div>
  )
}
