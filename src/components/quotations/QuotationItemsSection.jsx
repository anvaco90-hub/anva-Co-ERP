import { useState } from 'react'
import { Link } from 'react-router-dom'
import { EyeOff, ShoppingCart, Truck } from 'lucide-react'
import { baht } from '../../lib/projects'
import { QUOTATION_TYPES, inferLineProfit, inferQuotationTaxType, round2 } from '../../lib/tax'
import { groupLinesByCategory, resolveQuotationType } from '../../lib/quotationPrintUtils'
import { qtyText } from '../../lib/deliveryNotice'
import Button from '../common/Button'
import CategoryCard from './CategoryCard'
import StatusBadge from '../common/StatusBadge'
import { CountBar } from '../common/StatusProgress'
import { toneFromClass } from '../../lib/statusTone'

const TONES = {
  good: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  warn: 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  bad: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  muted: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
}
const muted = 'text-slate-500 dark:text-slate-400'
const num = 'px-3 py-2 text-right tabular-nums whitespace-nowrap'
// ช่องพื้นเทา = ข้อมูลภายใน ไม่ออกในใบที่ส่งลูกค้า
const internal = 'no-print bg-slate-50/80 dark:bg-slate-800/40'

const Pill = ({ tone, children }) => <StatusBadge group={toneFromClass(TONES[tone])} label={children} />

function SumLine({ label, value, tone = '', className = '' }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${className}`}>
      <span className={muted}>{label}</span>
      <span className={`font-semibold tabular-nums whitespace-nowrap ${tone}`}>{value}</span>
    </div>
  )
}

/** สต็อกของหนึ่งรายการ: ป้ายสถานะ + จำนวนในคลัง + สิ่งที่ทำต่อได้ */
function StockCell({ item, stock, lots = [], coverage, orderedDocUrl, issueUrl, issueQty }) {
  const ordered = Number(item.quantity) || 0
  const issued = Number(stock?.alreadyIssued) || 0
  if (!stock) return <span className="text-slate-400">-</span>
  if (stock.status === 'service') return <Pill tone="muted">งานบริการ</Pill>

  const done = ordered > 0 && issued >= ordered
  const short = Number(stock.shortfall) || 0
  const pill = done
    ? ['good', 'ส่งครบแล้ว']
    : stock.status === 'enough'
      ? ['good', 'พร้อมเบิก']
      : [stock.status === 'partial' ? 'warn' : 'bad', `ขาด ${qtyText(short)}`]
  const showOrder = !done && short > 0 && coverage.requestedQty > 0
  // ของคลังกลางล้วนไม่ต้องบอกซ้ำ บอกเฉพาะเมื่อมีของเหลือจากโครงการอื่น
  const projectLots = lots.filter((l) => !l.isCentral)

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
      <Pill tone={pill[0]}>{pill[1]}</Pill>
      {issued > 0 && !done && <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">ส่งแล้ว <CountBar done={issued} total={ordered} verb="ส่งแล้ว" /></span>}
      <span className={muted}>{stock.status === 'not_in_inventory' ? 'ไม่มีในทะเบียนคลัง' : `ในคลัง ${qtyText(stock.inStock)}`}</span>
      {issueUrl && <Link to={issueUrl} className="font-semibold text-emerald-700 hover:underline dark:text-emerald-400">เบิก {qtyText(issueQty)}</Link>}
      {showOrder && (
        <span className="font-semibold text-sky-700 dark:text-sky-300">
          สั่งแล้ว {orderedDocUrl ? <Link to={orderedDocUrl.to} state={orderedDocUrl.state} className="hover:underline">{coverage.prNos.join(', ')}</Link> : coverage.prNos.join(', ')}
          {coverage.uncoveredQty > 0 && <span className="text-rose-700 dark:text-rose-400"> ต้องสั่งเพิ่ม {qtyText(coverage.uncoveredQty)}</span>}
        </span>
      )}
      {projectLots.map((l) => (
        <span key={l.projectId} title={l.projectName} className={muted}>(เหลือจาก {l.projectCode || l.projectName} {qtyText(l.qty)})</span>
      ))}
    </div>
  )
}

/** รายการสินค้าและบริการ + สรุปยอดเงิน ในหน้ารายละเอียดใบเสนอราคา */
export default function QuotationItemsSection({
  quotation, items, stockRows, stockSummary, prCoverage, deliveryProgress, lotSourcesByItem,
  isCustomerApproved, canIssueStock, showPrButton, prShortfallUrl, linkState, getOrderedDocUrl,
  totalCost, onOpenDeliveryNotice,
}) {
  const [closedCards, setClosedCards] = useState({})
  const currency = quotation.currency || 'THB'
  const type = resolveQuotationType(quotation)
  const isProject = type === QUOTATION_TYPES.PROJECT
  const isProduct = type === QUOTATION_TYPES.PRODUCT
  const showDiscount = isProduct && (quotation.discount_mode === 'per_item' || items.some((it) => Number(it.discount_percent || 0) > 0))
  const showCost = items.some((it) => Number(it.base_cost || 0) > 0)
  const shortCount = stockSummary.shortageCount

  const issueLink = (it, stock) => {
    const left = Math.max(0, (Number(it.quantity) || 0) - (Number(stock?.alreadyIssued) || 0))
    const qty = Math.min(left, Math.floor(stock?.issueQty || 0))
    if (!isCustomerApproved || !canIssueStock || !stock?.itemId || qty <= 0) return {}
    const project = quotation.project_id ? `&project_id=${quotation.project_id}` : ''
    return {
      issueQty: qty,
      issueUrl: `/store/issue/new?item_id=${stock.itemId}&qty=${qty}&quotation_id=${quotation.id}&target=customer${project}&from_qt=${quotation.id}&from_qt_no=${encodeURIComponent(quotation.quotation_no)}`,
    }
  }

  const renderRow = ({ item: it, idx }, no) => {
    const hidden = isProject && Boolean(it.print_hidden)
    const stock = stockRows[idx]
    const coverage = prCoverage.getItemCoverage(it.item_name)
    return (
      <tr key={it.id || idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
        <td className="px-3 py-1.5 text-center tabular-nums text-slate-400">{no}</td>
        <td className="px-3 py-1.5">
          <div className={`font-semibold text-slate-900 dark:text-white ${hidden ? 'opacity-50' : ''}`}>{it.item_name}</div>
          {hidden && <span className={`no-print inline-flex items-center gap-1 text-xs font-semibold ${muted}`}><EyeOff className="h-3 w-3" /> ลูกค้าไม่เห็นในใบพิมพ์</span>}
          {it.description && <div className={`whitespace-pre-line text-xs ${muted}`}>{it.description}</div>}
        </td>
        <td className={num}><b className="text-slate-900 dark:text-white">{qtyText(it.quantity)}</b> <span className={`text-xs ${muted}`}>{it.unit || 'หน่วย'}</span></td>
        <td className={num}>{baht(it.unit_price || 0)}</td>
        {showDiscount && <td className={num}>{Number(it.discount_percent || 0) > 0 ? <span className="font-semibold text-rose-600 dark:text-rose-400">{it.discount_percent}%</span> : <span className="text-slate-400">-</span>}</td>}
        <td className={`${num} font-bold text-slate-900 dark:text-white`}>{baht(it.total_amount || 0)}</td>
        {showCost && <td className={`${num} ${internal} border-l border-slate-200 dark:border-slate-700`}>{Number(it.base_cost || 0) > 0 ? baht(it.base_cost) : <span className="text-slate-400">-</span>}</td>}
        <td className={`px-3 py-1.5 ${internal} ${showCost ? '' : 'border-l border-slate-200 dark:border-slate-700'}`}>
          <StockCell item={it} stock={stock} lots={lotSourcesByItem[stock?.itemId]} coverage={coverage} orderedDocUrl={getOrderedDocUrl(coverage.prNos[0])} {...issueLink(it, stock)} />
        </td>
      </tr>
    )
  }

  const renderTable = (rows) => (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm text-slate-600 dark:text-slate-300">
        <thead className="erp-thead">
          <tr>
            <th className="w-10 px-3 py-2 text-center">#</th>
            <th className="min-w-[200px] px-3 py-2">รายการ</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">จำนวน</th>
            <th className="px-3 py-2 text-right whitespace-nowrap">ราคา/หน่วย</th>
            {showDiscount && <th className="px-3 py-2 text-right whitespace-nowrap">ส่วนลด</th>}
            <th className="px-3 py-2 text-right whitespace-nowrap">ราคารวม</th>
            {showCost && <th className="no-print border-l border-slate-200 px-3 py-2 text-right whitespace-nowrap dark:border-slate-700">ต้นทุน/หน่วย</th>}
            <th className={`no-print min-w-[190px] px-3 py-2 whitespace-nowrap ${showCost ? '' : 'border-l border-slate-200 dark:border-slate-700'}`}>สต็อก</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{rows.map((row, i) => renderRow(row, i + 1))}</tbody>
      </table>
    </div>
  )

  const groups = isProject ? groupLinesByCategory(items) : [{ category: null, rows: items.map((item, idx) => ({ item, idx })) }]

  // ยอดเงิน
  const taxType = inferQuotationTaxType(quotation)
  const vatIncluded = taxType === 'vat_included'
  const vatRate = taxType === 'vat_exempt' ? 0 : (quotation.vat_rate ?? 7)
  const subtotal = round2(quotation.subtotal || 0)
  const afterDiscount = round2(quotation.after_discount ?? subtotal)
  const netSales = round2(afterDiscount - (vatIncluded ? Number(quotation.vat_amount || 0) : 0))
  const profit = round2(netSales - totalCost)
  const ownProfit = isProduct && items.some((it) => it.base_cost != null && inferLineProfit(it.base_cost, it.unit_price, quotation.markup_percent).profit_type)
  const markupNote = ownProfit ? 'กำไรกำหนดรายแถว' : Number(quotation.markup_percent || 0) > 0 ? `บวกกำไร ${quotation.markup_percent}%` : ''

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      {items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="mr-1.5 text-sm font-bold text-slate-900 dark:text-white">รายการสินค้าและบริการ ({items.length})</h2>
            {stockSummary.enoughCount > 0 && <Pill tone="good">สต็อกพอ {stockSummary.enoughCount}</Pill>}
            {shortCount > 0 && <Pill tone="bad">ของขาด {shortCount}</Pill>}
            {stockSummary.serviceCount > 0 && <Pill tone="muted">งานบริการ {stockSummary.serviceCount}</Pill>}
            {deliveryProgress.isPartialDelivered && <><Pill tone="warn">ค้างส่ง {qtyText(deliveryProgress.totalRemaining)}</Pill><CountBar done={deliveryProgress.totalIssued} total={deliveryProgress.totalOrdered} verb="ส่งแล้ว" /></>}
            {!isCustomerApproved && <Pill tone="warn">รอลูกค้าอนุมัติก่อนเบิก</Pill>}
          </div>
          <div className="no-print flex flex-wrap items-center gap-2">
            {showPrButton && <Button as={Link} to={prShortfallUrl} state={linkState} size="sm" icon={<ShoppingCart className="h-4 w-4" />}>เปิด PR ของที่ขาด ({prCoverage.uncoveredCount})</Button>}
            <Button variant="secondary" size="sm" icon={<Truck className="h-4 w-4" />} onClick={onOpenDeliveryNotice}>ใบแจ้งส่งมอบ</Button>
          </div>
        </div>
      )}

      {!groups.some((g) => g.category) ? renderTable(groups.flatMap((g) => g.rows)) : (
        <div className="space-y-3 p-3">
          {groups.map(({ category, rows }, i) => {
            const key = category ?? ''
            return (
              <CategoryCard
                key={key}
                no={i + 1}
                name={category || 'รายการอื่นๆ'}
                count={rows.length}
                total={rows.reduce((sum, r) => sum + Number(r.item.total_amount || 0), 0)}
                open={!closedCards[key]}
                onToggle={() => setClosedCards((prev) => ({ ...prev, [key]: !prev[key] }))}
              >
                {renderTable(rows)}
              </CategoryCard>
            )
          })}
        </div>
      )}

      {/* ซ้าย: ตัวเลขภายใน · ขวา: ยอดที่ลูกค้าเห็น */}
      <div className="flex flex-col gap-4 border-t border-slate-200 px-4 py-3 text-sm dark:border-slate-800 md:flex-row md:items-start md:justify-between">
        {totalCost > 0 ? (
          <div className="no-print w-full space-y-1 rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/40 md:max-w-xs">
            <p className={`flex items-center gap-1 text-xs font-semibold ${muted}`}><EyeOff className="h-3.5 w-3.5" /> ภายใน ลูกค้าไม่เห็น</p>
            <SumLine label="ต้นทุนรวม" value={baht(totalCost)} />
            <SumLine
              label={profit < 0 ? 'ขาดทุน (ก่อน VAT)' : 'กำไร (ก่อน VAT)'}
              value={`${baht(Math.abs(profit))}${netSales > 0 ? ` (${((Math.abs(profit) / netSales) * 100).toFixed(1)}%)` : ''}`}
              tone={profit < 0 ? 'text-rose-600 dark:text-rose-400' : profit > 0 ? 'text-emerald-700 dark:text-emerald-400' : ''}
            />
            {markupNote && <p className={`text-xs ${muted}`}>{markupNote}</p>}
          </div>
        ) : <span />}

        <div className="w-full space-y-1 md:max-w-sm">
          <SumLine label={vatIncluded ? 'รวมเป็นเงิน (รวม VAT)' : 'รวมเป็นเงิน'} value={baht(subtotal)} />
          {Number(quotation.discount_amount || 0) > 0 && !isProject && <SumLine label="ส่วนลด" value={baht(quotation.discount_amount)} tone="text-rose-600 dark:text-rose-400" />}
          {Math.abs(afterDiscount - subtotal) >= 0.01 && <SumLine label={vatIncluded ? 'หลังหักส่วนลด (รวม VAT)' : 'หลังหักส่วนลด'} value={baht(afterDiscount)} />}
          <SumLine label={taxType === 'vat_exempt' ? 'ไม่มี VAT' : `VAT ${vatRate}%${vatIncluded ? ' (รวมในยอดแล้ว)' : ''}`} value={baht(quotation.vat_amount || 0)} />
          {Number(quotation.wht_amount || 0) > 0 && <SumLine label={`หัก ณ ที่จ่าย ${quotation.wht_rate}%`} value={baht(quotation.wht_amount)} tone="text-amber-700 dark:text-amber-400" />}
          <div className="flex items-baseline justify-between gap-4 border-t-2 border-slate-800 pt-1.5 dark:border-slate-300">
            <span className="font-bold">ยอดรวมทั้งสิ้น</span>
            <span className="text-xl font-bold tabular-nums whitespace-nowrap text-sky-800 dark:text-sky-300">{baht(quotation.grand_total || 0)} <span className="text-sm">{currency}</span></span>
          </div>
        </div>
      </div>
    </div>
  )
}
