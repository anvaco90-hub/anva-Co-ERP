import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { toast } from '../../lib/toast'
import { baht } from '../../lib/projects'
import { can, requireWrite, errorMessage } from '../../lib/permissions'
import { useAuth } from '../../context/AuthContext'
import { COST_BUCKETS, buildJobCostSheet } from '../../lib/jobCostSheet'
import { loadProjectCost } from '../../lib/projectCostData'
import { printElement } from '../../lib/printElement'
import StatusBadge from '../projects/StatusBadge'
import SearchableProjectSelect from '../../components/SearchableProjectSelect'
import Button from '../../components/common/Button'
import { exportToCSV, formatThaiDate } from '../../lib/accounting'
import PageHeader from '../../components/common/PageHeader'
import { Building2, Calculator, Calendar, Download, FileText, Layers, Package, Printer, Receipt, Save, ShoppingCart, Store, Wallet } from 'lucide-react'

const card = 'rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm'
const h2 = 'flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200'
const ico = 'h-4 w-4 text-slate-400'
const maxDate = (...ds) => ds.flat().filter(Boolean).map((d) => String(d).slice(0, 10)).sort().pop() || ''

const SOURCES = [
  ['po', 'สั่งซื้อ (PO)'],
  ['expense', 'ค่าใช้จ่ายทั่วไป'],
  ['stock', 'เบิกจากสต็อก (หักของคืนแล้ว)'],
  ['fleet', 'ค่าน้ำมัน (ฟีดการ์ด)'],
  ['labor', 'ค่าแรงรายวัน'],
  ['retention', 'ค่าประกันงาน'],
]
const DOC_PATHS = { po: '/purchasing/po/', expense: '/accounting/expenses/' }

function Table({ icon: Icon, title, head, rows, empty }) {
  return (
    <div className={`${card} overflow-x-auto`}>
      <div className={`${h2} px-4 pt-4 pb-2`}><Icon className={ico} />{title}</div>
      <table className="w-full text-left text-sm">
        <thead className="erp-thead">
          <tr>{head.map(([label, right]) => <th key={label} className={`py-3 px-4 ${right ? 'text-right' : ''}`}>{label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.length === 0 && <tr><td colSpan={head.length} className="erp-empty">{empty}</td></tr>}
          {rows.map(([key, ...cells]) => (
            <tr key={key} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
              {cells.map((c, i) => <td key={i} className={`py-2.5 px-4 ${head[i][1] ? 'text-right tabular-nums' : ''}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function JobCostSheetPage() {
  const { profile } = useAuth()
  const [params, setParams] = useSearchParams()
  const projectId = params.get('project') || ''
  const [projects, setProjects] = useState([])
  const [raw, setRaw] = useState(null)
  const [loading, setLoading] = useState(false)
  const [warnings, setWarnings] = useState([])
  const [extension, setExtension] = useState('')
  const canSeeOffice = can(profile?.role, 'accounting')

  useEffect(() => {
    supabase.from('projects').select('id, project_code, project_name').order('project_name').then(({ data }) => setProjects(data || []))
  }, [])

  const load = useCallback(async () => {
    if (!projectId) return setRaw(null)
    setLoading(true)
    const { input, warnings: warn } = await loadProjectCost(projectId, { canSeeOffice })
    setRaw(input)
    setExtension(input.project.contract_extension_end || '')
    setWarnings(warn)
    setLoading(false)
  }, [projectId, canSeeOffice])
  useEffect(() => { load() }, [load])

  const sheet = useMemo(() => raw && buildJobCostSheet(raw), [raw])
  const lastUpdate = raw
    ? maxDate(
        raw.quotations.map((q) => q.issue_date || q.created_at),
        raw.billings.map((b) => b.issue_date),
        raw.receipts.map((r) => r.issue_date),
        raw.pos.map((p) => p.order_date),
        raw.expenses.map((e) => e.expense_date),
        raw.fleet.map((f) => f.transaction_date),
        raw.laborLines.map((l) => l.end_date),
        raw.retentionPayments.map((p) => p.pay_date)
      )
    : ''

  const saveExtension = async () => {
    if (!can(profile?.role, 'accounting') && !requireWrite(profile?.role, 'projects')) return
    const { error } = await supabase.rpc('set_project_extension', { p_id: projectId, p_date: extension || null })
    if (error) return toast(errorMessage(error), 'error')
    toast('บันทึกวันต่อสัญญาแล้ว', 'success')
    load()
  }

  const p = raw?.project || {}
  const name = p.project_code ? `${p.project_code} · ${p.project_name}` : p.project_name
  const sourceLabel = Object.fromEntries(SOURCES)
  const exportLines = () =>
    exportToCSV(`ProjectCost_${p.project_code}`, sheet.lines.map((l) => ({
      ประเภท: sourceLabel[l.source], เลขที่: l.no || '', วันที่: String(l.date || '').slice(0, 10), รายการ: l.label, หมวดงบ: l.category, จำนวนเงิน: l.amount,
    })))
  const docRows = (source) => (sheet?.lines || []).filter((l) => l.source === source).map((l) => [
    l.id,
    <Link to={`${DOC_PATHS[source]}${l.id}`} className="font-semibold text-sky-600 hover:underline">{l.no || 'เปิดเอกสาร'}</Link>,
    formatThaiDate(l.date),
    l.label,
    baht(l.amount),
  ])
  const Row = ({ k, v, bold, tone = '' }) => (
    <div className={`flex justify-between gap-3 py-1 ${bold ? 'font-bold' : ''} ${tone}`}><span>{k}</span><span className="tabular-nums">{v}</span></div>
  )

  return (
    <div className="space-y-4 text-sm">
      <PageHeader
        icon={Calculator}
        title="รายงานสรุปโครงการ"
        subtitle="งบ ยอดใช้จริง ของเบิกจากสต็อก เอกสารจัดซื้อและค่าใช้จ่าย และการเบิกเงินตามงวด"
        actions={
          <div className="w-full sm:w-96">
            <SearchableProjectSelect projects={projects} value={projectId} onChange={(v) => setParams(v ? { project: v } : {})} />
          </div>
        }
      />

      {warnings.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40 p-3 text-amber-800 dark:text-amber-300">
          อ่านข้อมูลบางส่วนไม่สำเร็จ ยอดอาจไม่ครบ: {warnings.join(' · ')}
        </div>
      )}
      {!projectId && <div className={`${card} erp-empty`}>เลือกโครงการเพื่อดูต้นทุนงาน</div>}
      {projectId && loading && <div className={`${card} erp-empty`}>กำลังโหลดข้อมูล...</div>}

      {sheet && !loading && (
        <div id="project-report" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 font-semibold">{name}<StatusBadge status={p.status} /></div>
            <div className="flex gap-2">
              <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportLines}>Excel</Button>
              <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => printElement('project-report', `รายงานสรุปโครงการ ${name}`)}>พิมพ์</Button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[
              ['งบประมาณ', sheet.budget],
              [`ใช้ไป (${sheet.usagePct}%)`, sheet.directCost],
              ['คงเหลือ', sheet.remaining],
              ['สัญญา − ต้นทุน (ก่อน VAT)', sheet.contract.subtotal - sheet.directCost],
            ].map(([k, v]) => (
              <div key={k} className={`${card} p-4`}>
                <div className="text-slate-500">{k}</div>
                <div className={`pt-1 text-xl font-bold tabular-nums ${v < 0 ? 'text-rose-600' : ''}`}>{baht(v)}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className={`${card} p-4`}>
              <div className={h2}><Wallet className={ico} />ค่าใช้จ่ายตามที่มา (ก่อน VAT)</div>
              <div className="pt-2">
                {SOURCES.map(([k, label]) => <Row key={k} k={label} v={baht(sheet.sources[k])} />)}
                <Row k="ต้นทุนตรงของโครงการ" v={baht(sheet.directCost)} bold />
                {canSeeOffice && <Row k="ค่าใช้จ่ายออฟฟิศ (ปันส่วน)" v={baht(sheet.buckets.office)} />}
                {canSeeOffice && <Row k="เงินเดือนออฟฟิศ (ปันส่วน)" v={baht(sheet.buckets.salary)} />}
              </div>
            </div>
            <Table icon={Layers} title="งบเทียบใช้จริงรายหมวด" empty=""
              head={[['หมวด'], ['งบ', true], ['ใช้จริง', true], ['คงเหลือ', true]]}
              rows={sheet.categories.map((c) => [c.name, c.name, baht(c.budgeted), baht(c.actual), baht(c.budgeted - c.actual)])} />
          </div>

          <Table icon={Package} title="ของที่เบิกและคืนสต็อก" empty="ยังไม่มีการเบิกพัสดุ"
            head={[['วันที่'], ['เลขที่'], ['รายการ'], ['จำนวน', true], ['ราคา/หน่วย', true], ['รวม', true]]}
            rows={sheet.stockRows.map((r) => [
              r.id,
              formatThaiDate(r.date),
              r.no || '-',
              <>{r.itemName}{r.inPo && <span className="ml-2 text-xs text-amber-600">นับใน PO แล้ว</span>}</>,
              `${r.qty} ${r.unit}`,
              baht(r.unitCost),
              baht(r.amount),
            ])} />
          <Table icon={ShoppingCart} title="ใบสั่งซื้อ (PO)" empty="ยังไม่มี PO"
            head={[['เลขที่'], ['วันที่'], ['ร้าน / บริษัท'], ['ยอดก่อน VAT', true]]} rows={docRows('po')} />
          <Table icon={Receipt} title="ใบค่าใช้จ่าย" empty="ยังไม่มีค่าใช้จ่าย"
            head={[['เลขที่'], ['วันที่'], ['รายการ'], ['ยอดก่อน VAT', true]]} rows={docRows('expense')} />
          <Table icon={Calendar} title="ใช้จ่ายรายเดือน" empty="ยังไม่มีค่าใช้จ่าย"
            head={[['เดือน'], ['ยอด', true]]}
            rows={sheet.monthly.map((m) => [m.month, m.month ? new Date(`${m.month}-01`).toLocaleDateString('th-TH', { year: 'numeric', month: 'long' }) : 'ไม่ระบุวันที่', baht(m.amount)])} />

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className={`${card} space-y-1 p-4 lg:col-span-2`}>
              <div className={h2}><Building2 className={ico} />{p.project_code ? `${p.project_code} · ` : ''}{p.project_name}</div>
              <div className="text-slate-500">{p.site_address || 'ไม่ระบุที่อยู่โครงการ'}</div>
              <div className="grid grid-cols-1 gap-x-6 pt-2 sm:grid-cols-2">
                <Row k="วันที่เริ่ม - สิ้นสุดโครงการ" v={`${formatThaiDate(p.start_date)} ถึง ${formatThaiDate(p.end_date)}`} />
                <Row k="อัปเดตงานล่าสุด" v={lastUpdate || '-'} />
              </div>
              <div className="flex flex-wrap items-end gap-2 pt-2">
                <label>
                  <span className="erp-label inline-flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />ต่อสัญญาถึงวันที่</span>
                  <input type="date" className="erp-field w-48" value={extension} onChange={(e) => setExtension(e.target.value)} />
                </label>
                <Button variant="secondary" icon={<Save className="h-4 w-4" />} onClick={saveExtension}>บันทึก</Button>
                {p.end_date && extension && extension > p.end_date && <span className="pb-2 text-amber-600">เลยกำหนดเดิม {formatThaiDate(p.end_date)}</span>}
              </div>
            </div>
            <div className={`${card} p-4`}>
              <div className={h2}><FileText className={ico} />มูลค่าสัญญา</div>
              <div className="pt-2">
                <Row k="ยอดก่อน VAT 7%" v={baht(sheet.contract.subtotal)} />
                <Row k="VAT 7%" v={baht(sheet.contract.vat)} />
                <Row k="ยอดรวม VAT 7%" v={baht(sheet.contract.total)} bold />
                {sheet.contract.source && <div className="pt-1 text-sm text-slate-400">อ้างอิง: {sheet.contract.source}</div>}
              </div>
            </div>
          </div>

          <div className={`${card} overflow-x-auto`}>
            <div className={`${h2} px-4 pt-4 pb-2`}><Receipt className={ico} />การเบิกเงินตามงวด</div>
            <table className="w-full text-left text-sm">
              <thead className="erp-thead">
                <tr>
                  <th className="py-3 px-4">งวด</th>
                  <th className="py-3 px-4">เลขที่</th>
                  <th className="py-3 px-4 text-right">% ที่เบิก</th>
                  <th className="py-3 px-4 text-right">ก่อน VAT 7%</th>
                  <th className="py-3 px-4 text-right">VAT 7%</th>
                  <th className="py-3 px-4 text-right">รวม VAT 7%</th>
                  <th className="py-3 px-4 text-right">รับแล้ว</th>
                  <th className="py-3 px-4 text-right">หัก ณ ที่จ่าย</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {sheet.installments.length === 0 && <tr><td colSpan={8} className="erp-empty">ยังไม่มีการวางบิล</td></tr>}
                {sheet.installments.map((x) => (
                  <tr key={x.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-3 px-4">งวดที่ {x.seq}</td>
                    <td className="py-3 px-4">{x.no || '-'}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{x.pct.toFixed(2)}%</td>
                    <td className="py-3 px-4 text-right tabular-nums">{baht(x.subtotal)}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{baht(x.vat)}</td>
                    <td className="py-3 px-4 text-right tabular-nums font-semibold">{baht(x.total)}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{baht(x.received)}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{x.wht ? `${baht(x.wht)} (${x.whtRate}%)` : '-'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-slate-200 dark:border-slate-700 font-bold">
                <tr>
                  <td className="py-3 px-4" colSpan={2}>รวม {sheet.billed.count} งวด{sheet.billed.planned > sheet.billed.count ? ` (จากแผน ${sheet.billed.planned} งวด)` : ''}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{sheet.billed.pct.toFixed(2)}%</td>
                  <td className="py-3 px-4 text-right tabular-nums">{baht(sheet.billed.subtotal)}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{baht(sheet.billed.vat)}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{baht(sheet.billed.total)}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{baht(sheet.received.total)}</td>
                  <td className="py-3 px-4 text-right tabular-nums">{baht(sheet.received.wht)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className={`${card} p-4`}>
              <div className={h2}><Store className={ico} />ค่าของแยกตามร้าน / บริษัท</div>
              <div className="pt-2">
                {sheet.vendors.length === 0 && <div className="text-slate-400">ยังไม่มีรายการซื้อ</div>}
                {sheet.vendors.map((v) => <Row key={v.name} k={v.name} v={baht(v.amount)} />)}
              </div>
            </div>
            <div className={`${card} p-4`}>
              <div className={h2}><Wallet className={ico} />ค่าใช้จ่ายจริง (ก่อน VAT)</div>
              <div className="pt-2">
                {COST_BUCKETS.filter(([k]) => canSeeOffice || (k !== 'office' && k !== 'salary')).map(([k, label]) => <Row key={k} k={label} v={baht(sheet.buckets[k])} />)}
                <Row k="รวมยอดค่าใช้จ่ายทั้งหมด" v={baht(sheet.totalCost)} bold />
                {sheet.laborPending > 0 && <div className="pt-1 text-sm text-amber-600">ค่าแรงรายวันที่ยังไม่จ่าย {baht(sheet.laborPending)} (ไม่นับรวม)</div>}
              </div>
            </div>
            <div className={`${card} p-4`}>
              <div className={h2}><Calculator className={ico} />สรุป</div>
              <div className="pt-2">
                <Row k="ยอดที่เบิกเงินแล้ว (ก่อน VAT)" v={baht(sheet.received.subtotal)} />
                <Row k="ยอดรับรวม VAT" v={baht(sheet.received.total)} />
                <Row k="หัก ณ ที่จ่าย" v={baht(sheet.received.wht)} />
                <Row k="รับเงินสุทธิ" v={baht(sheet.received.net)} />
                <Row k="รวมยอดค่าใช้จ่าย" v={baht(sheet.totalCost)} />
                <Row
                  k="คงเหลือหลังหักค่าใช้จ่าย"
                  v={baht(sheet.leftAfterCost)}
                  bold
                  tone={sheet.leftAfterCost < 0 ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'}
                />
                <Row k="กำไรคาดการณ์ทั้งสัญญา" v={baht(sheet.projectedMargin)} />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
