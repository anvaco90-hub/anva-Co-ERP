import test from 'node:test'
import assert from 'node:assert/strict'
import { buildJobCostSheet } from '../src/lib/jobCostSheet.js'
import { PRINT_FONT_HEAD } from '../src/lib/printFont.js'
import { projectReportHtml } from '../src/lib/projectReportPrint.js'

const input = {
  project: { project_code: 'PJ-1', project_name: 'โซลาร์โรงงาน', status: 'in_progress', client_name: 'บริษัท ลูกค้า จำกัด', budget_total: 20000, start_date: '2026-11-01', end_date: '2027-01-31' },
  quotations: [{ status: 'approved', quotation_no: 'QT1', after_discount: 100000, vat_amount: 7000 }],
  budgetItems: [{ category: 'หมวดค่าดำเนินการและโสหุ้ย', budgeted_amount: 1000 }],
  billings: [{ id: 'b1', invoice_no: 'BL1', installment_seq: 1, issue_date: '2026-12-01', subtotal: 30000, vat_amount: 2100, total_amount: 32100, status: 'เก็บเงินแล้ว' }],
  receipts: [{ billing_id: 'b1', status: 'ออกแล้ว', subtotal: 30000, total_amount: 32100, wht_amount: 900, wht_rate: 3, net_received: 31200 }],
  pos: Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, po_no: `PO-${i}`, order_date: '2026-12-02', subtotal: 5000, vendors: { vendor_name: `ร้าน ${i}` }, status: 'received' })),
  officeAllocated: 1,
}
const company = { name: 'บริษัท ทดสอบ จำกัด', taxId: '', address: '', postcode: '', phone: '' }
const build = (over = {}, extra = {}) => {
  const all = { ...input, ...over }
  return projectReportHtml({ sheet: buildJobCostSheet(all), project: all.project, company, today: '2026-12-28', lastUpdate: '2026-12-02', canSeeOffice: true, ...extra })
}
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

test('the report states whose project it is, its period and when it was printed', () => {
  const out = text(build())
  for (const s of ['บริษัท ทดสอบ จำกัด', 'รายงานสรุปโครงการ', 'PJ-1', 'โซลาร์โรงงาน', 'บริษัท ลูกค้า จำกัด', '01 พ.ย. 2569', '31 ม.ค. 2570', '28 ธ.ค. 2569']) assert.ok(out.includes(s), s)
})

test('the summary runs from contract to expected profit', () => {
  const out = text(build())
  assert.match(out, /มูลค่าสัญญา 100,000\.00.*วางบิลแล้ว 30,000\.00.*รับเงินแล้ว 30,000\.00.*ต้นทุนรวม 40,001\.00.*เงินคงเหลือปัจจุบัน \(10,001\.00\).*กำไรคาดการณ์ 59,999\.00/)
})

test('the budget table totals spending against the budget', () => {
  assert.match(text(build()), /รวมทั้งโครงการ 20,000\.00 40,000\.00 \(20,000\.00\) 200\.0%/)
})

test('every cost document prints, not only the largest', () => {
  const out = text(build())
  for (let i = 0; i < 8; i++) assert.ok(out.includes(`PO-${i}`), `PO-${i}`)
  assert.match(out, /รวมต้นทุนตรงของโครงการ 40,000\.00/)
})

test('a stock issue already counted in a PO is listed without an amount', () => {
  const out = text(build({
    pos: [{ id: 'p', po_no: 'PO-9', order_date: '2026-12-02', subtotal: 100, status: 'received', purchase_order_items: [{ item_id: 'i1', item_name: 'สาย', quantity: 5 }] }],
    stockIssues: [{ id: 's', issue_no: 'ISS-1', issue_date: '2026-12-03', status: 'issued', stock_issue_items: [{ id: 'l', item_id: 'i1', quantity: 5, unit_cost: 20, inventory_items: { id: 'i1', item_name: 'สาย', unit: 'ม.' } }] }],
  }))
  assert.match(out, /ISS-1 03 ธ\.ค\. 2569 สาย 5 ม\. × 20\.00 นับใน PO แล้ว -/)
})

test('matters to follow up are listed in words', () => {
  assert.match(text(build()), /เรื่องที่ต้องติดตาม.*ใช้เกินงบรวม 20,000\.00/)
  assert.doesNotMatch(text(build({ project: { ...input.project, budget_total: 0 }, budgetItems: [] })), /เรื่องที่ต้องติดตาม/)
})

test('incomplete data is declared on the paper', () => {
  assert.match(text(build({}, { warnings: ['ใบสั่งซื้อ'] })), /ข้อมูลบางส่วนอ่านไม่สำเร็จ ยอดอาจไม่ครบ: ใบสั่งซื้อ/)
})

test('a project with nothing in it still prints', () => {
  const out = text(projectReportHtml({ sheet: buildJobCostSheet({}), project: { project_name: 'ใหม่' }, company, today: '2026-12-28' }))
  assert.match(out, /ยังไม่มีการวางบิล/)
  assert.doesNotMatch(out, /NaN|undefined|Infinity|null/)
})

test('the paper uses only black, white and grey', () => {
  const colors = build().match(/#[0-9a-f]{3,6}\b/gi) || []
  const tinted = colors.filter((c) => { const h = c.length === 4 ? [...c.slice(1)] : c.slice(1).match(/../g); return new Set(h).size > 1 })
  assert.deepEqual(tinted, [])
})

test('it carries the print font and page numbers', () => {
  const html = build()
  assert.ok(html.includes(PRINT_FONT_HEAD))
  assert.match(html, /counter\(page\)[^}]*counter\(pages\)/)
})

test('names from records are escaped', () => {
  assert.doesNotMatch(build({ project: { ...input.project, project_name: '<script>x</script>' } }), /<script>/)
})
