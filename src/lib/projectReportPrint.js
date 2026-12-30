// รายงานสรุปโครงการฉบับพิมพ์: เอกสาร A4 ขาวดำ แยกจากหน้าจอ (JobCostSheetPage) แต่ใช้ตัวเลขจาก sheet ชุดเดียวกัน
import { COST_BUCKETS, COST_SOURCES, costDocGroups, monthLabel, projectAlerts } from './jobCostSheet.js'
import { escHtml } from './printElement.js'
import { date, docHtml, infoGrid, money, row, signatures, table, td } from './printDoc.js'
import { STATUS_LABELS } from './projects.js'
import { PO_STATUS } from './purchasing.js'

const share = (part, whole, digits = 1) => (whole > 0 ? `${((part / whole) * 100).toFixed(digits)}%` : '-')

const shareTable = (label, rows, whole) =>
  table([[label], ['จำนวนเงิน', 'r', '26mm'], ['สัดส่วน', 'r', '15mm']], [
    ...rows.map((r) => row([td(escHtml(r.name)), td(money(r.amount), 'r'), td(share(r.amount, whole), 'r')])),
    row([td('รวม'), td(money(whole), 'r'), td(whole > 0 ? '100.0%' : '-', 'r')], 'total'),
  ])

function summaryTable(sheet, canSeeOffice) {
  const { contract, billed, received, credited } = sheet
  const has = contract.subtotal > 0
  const ofContract = (n) => (has ? `${share(n, contract.subtotal)} ของสัญญา` : '')
  const line = (k, v, note = '', cls = '') => row([td(k), td(v, 'r'), td(note, 'memo')], cls)
  return table([['รายการ', '', '52mm'], ['จำนวนเงิน (บาท)', 'r', '36mm'], ['หมายเหตุ', 'memo']], [
    line('มูลค่าสัญญา', has ? money(contract.subtotal) : '-', has ? `รวม VAT ${money(contract.total)}${contract.source ? ` · อ้างอิง ${escHtml(contract.source)}` : ''}` : 'ยังไม่มีใบเสนอราคาหรือมูลค่าสัญญา'),
    line('วางบิลแล้ว', money(billed.subtotal), ofContract(billed.subtotal)),
    line('รับเงินแล้ว', money(received.subtotal), ofContract(received.subtotal)),
    ...(credited.refunded > 0 ? [line('หัก คืนเงินตามใบลดหนี้', money(-credited.refunded))] : []),
    line('ต้นทุนรวม', money(sheet.totalCost), canSeeOffice ? 'รวมค่าออฟฟิศปันส่วน' : 'ไม่รวมค่าออฟฟิศปันส่วน'),
    line('เงินคงเหลือปัจจุบัน', money(sheet.leftAfterCost), 'รับเงินแล้ว หักต้นทุนรวม', 'total'),
    line('กำไรคาดการณ์', has ? money(sheet.projectedMargin) : '-', has
      ? `${ofContract(sheet.projectedMargin)} · สัญญา หักงบ (หรือต้นทุนจริงถ้าเกินงบ)${credited.subtotal > 0 ? ` และใบลดหนี้ ${money(credited.subtotal)}` : ''}`
      : 'คำนวณได้เมื่อมีมูลค่าสัญญา', 'total'),
  ])
}

function budgetTable(sheet) {
  const has = sheet.budget > 0
  const used = sheet.categories.filter((c) => c.budgeted || c.actual)
  if (!has && used.length === 0) return '<p>ยังไม่ได้ตั้งงบประมาณ</p>'
  const line = (name, budget, actual, cls) => row([td(name), td(money(budget), 'r'), td(money(actual), 'r'), td(money(budget - actual), 'r'), td(share(actual, budget), 'r')], cls)
  return table([['หมวด'], ['งบประมาณ', 'r', '28mm'], ['ใช้จริง', 'r', '28mm'], ['คงเหลือ', 'r', '28mm'], ['ใช้ไป', 'r', '17mm']], [
    ...used.map((c) => line(escHtml(c.name.replace(/^หมวด/, '')), c.budgeted, c.actual)),
    ...(sheet.unallocated ? [row([td(sheet.unallocated > 0 ? 'งบที่ยังไม่ได้แบ่งหมวด' : 'แบ่งหมวดเกินงบรวม'), td(money(sheet.unallocated), 'r'), td('-', 'r'), td(money(sheet.unallocated), 'r'), td('-', 'r')])] : []),
    line('รวมทั้งโครงการ', sheet.budget, sheet.directCost, 'total'),
  ])
}

function installmentTable({ installments, billed, received, contract }) {
  if (installments.length === 0) return `<p>ยังไม่มีการวางบิล${billed.planned > 0 ? ` (แผน ${billed.planned} งวด)` : ''}</p>`
  const left = contract.subtotal - billed.subtotal
  return table([['งวด', '', '11mm'], ['เลขที่ / วันที่'], ['% สัญญา', 'r'], ['ก่อน VAT', 'r'], ['VAT', 'r'], ['รวม VAT', 'r'], ['รับแล้ว', 'r'], ['หัก ณ ที่จ่าย', 'r']], [
    ...installments.map((x) => row([
      td(escHtml(x.seq)), td(`${escHtml(x.no || '-')}<div class="sub">${date(x.date)}</div>`), td(`${x.pct.toFixed(2)}%`, 'r'),
      td(money(x.subtotal), 'r'), td(money(x.vat), 'r'), td(money(x.total), 'r'),
      td(x.received ? money(x.received) : `รอรับเงิน${x.dueDate ? `<div class="sub">ครบ ${date(x.dueDate)}</div>` : ''}`, 'r'), td(x.wht ? money(x.wht) : '-', 'r'),
    ])),
    row([`<td colspan="2">วางบิลแล้ว ${billed.count}${billed.planned > billed.count ? ` จาก ${billed.planned}` : ''} งวด</td>`, td(`${billed.pct.toFixed(2)}%`, 'r'), td(money(billed.subtotal), 'r'), td(money(billed.vat), 'r'), td(money(billed.total), 'r'), td(money(received.total), 'r'), td(money(received.wht), 'r')], 'total'),
    ...(left > 0.01 ? [row(['<td colspan="2">ยังไม่ได้วางบิล</td>', td(share(left, contract.subtotal, 2), 'r'), td(money(left), 'r'), td(money(contract.vat - billed.vat), 'r'), td(money(contract.total - billed.total), 'r'), td('', 'r'), td('', 'r')])] : []),
  ]) + (received.total > 0 ? `<p class="note">รับเข้าบัญชีสุทธิหลังหัก ณ ที่จ่าย ${money(received.net)} บาท</p>` : '')
}

function costTables(sheet) {
  const buckets = COST_BUCKETS.map(([k, name]) => ({ name, amount: sheet.buckets[k] })).filter((r) => r.amount).sort((a, b) => b.amount - a.amount)
  if (buckets.length === 0) return '<p>ยังไม่มีต้นทุนในโครงการนี้</p>'
  const months = sheet.monthly.map((m) => ({ name: monthLabel(m.month), amount: m.amount }))
  return `<div class="cols"><div>${shareTable('ประเภทต้นทุน', buckets, sheet.totalCost)}</div>
    <div>${months.length ? shareTable('เดือน (ไม่รวมค่าออฟฟิศ)', months, sheet.directCost) : ''}</div></div>
    ${sheet.vendors.length ? `<div class="gap">${shareTable('ร้าน / บริษัทที่ซื้อ', sheet.vendors, sheet.vendors.reduce((s, v) => s + v.amount, 0))}</div>` : ''}`
}

const documentTable = (sheet, groups) =>
  table([['เลขที่', '', '32mm'], ['วันที่', '', '25mm'], ['รายการ'], ['สถานะ', '', '25mm'], ['ก่อน VAT (บาท)', 'r', '28mm']], [
    ...groups.flatMap(({ key, rows, amount }) => [
      row([`<td colspan="4">${COST_SOURCES[key]} (${rows.length} รายการ)</td>`, td(money(amount), 'r')], 'group'),
      ...rows.map((r) => row([
        td(escHtml(r.no || '-')), td(date(r.date)), td(`${escHtml(r.label)}${r.detail ? `<div class="sub">${escHtml(r.detail)}</div>` : ''}`),
        td(r.inPo ? 'นับใน PO แล้ว' : PO_STATUS[r.status]?.label || ''), td(r.inPo ? '-' : money(r.amount), 'r'),
      ])),
    ]),
    row(['<td colspan="4">รวมต้นทุนตรงของโครงการ</td>', td(money(sheet.directCost), 'r')], 'total'),
  ])

/** today is YYYY-MM-DD; warnings are the data sources that failed to load. */
export function projectReportHtml({ sheet, project: p, company, today, lastUpdate, canSeeOffice, warnings = [] }) {
  const alerts = projectAlerts(sheet, p, today)
  const groups = costDocGroups(sheet)
  const info = [
    ['รหัสโครงการ', p.project_code],
    ['สถานะ', STATUS_LABELS[p.status] ?? p.status],
    ['ลูกค้า', p.client_name || p.customer_name],
    ['ระยะเวลา', p.start_date || p.end_date ? `${date(p.start_date)} – ${date(p.end_date)}` : 'ยังไม่กำหนด'],
    ['สถานที่', p.site_address],
    ['ต่อสัญญาถึง', p.contract_extension_end && date(p.contract_extension_end)],
    ['ข้อมูลล่าสุด', lastUpdate && date(lastUpdate)],
  ]
  const sections = [
    ['สรุปภาพรวม', summaryTable(sheet, canSeeOffice)],
    alerts.length > 0 && ['เรื่องที่ต้องติดตาม', `<ul>${alerts.map((a) => `<li><strong>${escHtml(a.title)}</strong> ${escHtml(a.text)}</li>`).join('')}</ul>`],
    ['งบประมาณเทียบใช้จริง', budgetTable(sheet)],
    ['การวางบิลและรับเงิน', installmentTable(sheet)],
    ['ต้นทุนโครงการ', costTables(sheet)],
    groups.length > 0 && ['รายการเอกสารต้นทุน', documentTable(sheet, groups), 'long'],
  ].filter(Boolean)

  const body = `<h1>${escHtml(p.project_name || 'ไม่มีชื่อโครงการ')}</h1>
  ${infoGrid(info)}
  ${warnings.length ? `<div class="warn">ข้อมูลบางส่วนอ่านไม่สำเร็จ ยอดอาจไม่ครบ: ${escHtml(warnings.join(' · '))}</div>` : ''}
  ${sections.map(([title, body, cls = ''], i) => `<section class="${cls}"><h2>${i + 1}. ${title}</h2>${body}</section>`).join('\n')}
  <p class="note">จำนวนเงินเป็นบาท ก่อน VAT ยกเว้นที่ระบุไว้ · ตัวเลขในวงเล็บคือยอดติดลบ</p>
  ${signatures(['ผู้จัดทำ', 'ผู้ตรวจสอบ', 'ผู้อนุมัติ'])}`
  return docHtml({ company, title: 'รายงานสรุปโครงการ', sub: [p.project_code, `วันที่พิมพ์ ${date(today)}`], body })
}
