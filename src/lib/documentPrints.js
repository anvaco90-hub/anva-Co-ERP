// Printed documents and reports that are not a copy of the screen. Layout comes from printDoc.js; here is only what each one says.
import { thaiBahtText } from './accounting.js'
import { calcExpenseLineTotal } from './expenseFormUtils.js'
import { escHtml } from './printElement.js'
import { wageUnit } from './hrUtils.js'
import { date, docHtml, infoGrid, money, row, signatures, table, td } from './printDoc.js'
import { poAmount, poVendor, projectOf } from './purchaseCsv.js'
import { PO_STATUS, PR_STATUS } from './purchasing.js'

const num = (n) => Number(n) || 0
const text = (v) => escHtml(v || '-')
const img = (src, cls) => (src ? `<img class="${cls}" src="${escHtml(src).replace(/"/g, '&quot;')}" alt="" />` : '')
const printed = (today) => `วันที่พิมพ์ ${date(today)}`
const sum = (rows, key) => rows.reduce((s, r) => s + num(r[key]), 0)
const empty = (span) => [row([td('ไม่มีรายการ', '', span)])]

const PAY_TYPE = { salary: 'เงินเดือน', ot: 'OT', bonus: 'โบนัส', salary_ot: 'เงินเดือน + OT' }

export function payslipHtml({ company, entry: e, employee, today }) {
  const gross = num(e.gross_pay) || num(e.base_salary) + num(e.ot_amount) + num(e.diligence_bonus) + num(e.commission) + num(e.bonus)
  const deduct = num(e.ssf_employee) + num(e.wht_amount) + num(e.dept_report_deduction) + num(e.salary_deduction)
  const net = Number(e.net_pay || gross - deduct)
  const lines = (label, rows, totalLabel, total) => table([[label], ['บาท', 'r', '28mm']], [
    ...rows.map(([k, v]) => row([td(k), td(money(v), 'r')])),
    row([td(totalLabel), td(money(total), 'r')], 'total'),
  ])
  const body = `${infoGrid([
    ['พนักงาน', e.emp_name],
    ['รหัสพนักงาน', employee?.emp_code],
    ['แผนก', e.department || employee?.department],
    ['งวดจ่าย', `${date(e.pay_period_start)} – ${date(e.pay_period_end)}`],
    ['บัญชีรับเงิน', [employee?.bank_name, employee?.bank_account_no].filter(Boolean).join(' ')],
    ['วันที่จ่าย', date(e.pay_date)],
  ])}
  <div class="cols"><div>${lines('รายการได้', [
    [num(e.work_days) ? `ค่าจ้างรายวัน (${num(e.work_days)} วัน)` : 'เงินเดือนประจำ', e.base_salary],
    [`ค่าล่วงเวลา (OT ${num(e.ot_hours)} ชม.)`, e.ot_amount],
    ['เบี้ยขยัน', e.diligence_bonus],
    ['ค่าคอมมิชชั่น', e.commission],
    ...(num(e.bonus) ? [['โบนัส', e.bonus]] : []),
  ], 'รวมรายได้', gross)}</div><div>${lines('รายการหัก', [
    ['ประกันสังคม', e.ssf_employee],
    ['ภาษีหัก ณ ที่จ่าย (ภ.ง.ด.1)', e.wht_amount],
    ...(num(e.dept_report_deduction) ? [['กรมรายงาน', e.dept_report_deduction]] : []),
    ...(num(e.salary_deduction) ? [['หักเงินเดือน', e.salary_deduction]] : []),
  ], 'รวมรายการหัก', deduct)}</div></div>
  <div class="net"><span>ยอดโอนสุทธิ (${escHtml(thaiBahtText(net))})</span><span>${money(net)} บาท</span></div>`
  return docHtml({ company, title: 'ใบแจ้งเงินเดือน', no: e.run_code, sub: [`ประเภท ${PAY_TYPE[e.pay_type] || PAY_TYPE.salary}`, printed(today)], body })
}

/** Each employee may carry `photo`, a ready-to-load address. */
export function staffRosterHtml({ company, employees, showSalary, today }) {
  const heads = [['#', '', '9mm'], ['รูป', '', '16mm'], ['รหัส', '', '26mm'], ['ชื่อ - นามสกุล'], ['แผนก'], ['ตำแหน่ง'], ['วันเริ่มงาน', '', '25mm'], ['เบอร์โทร', '', '28mm'], ...(showSalary ? [['ค่าจ้าง', 'r', '36mm']] : [])]
  const rows = employees.map((e, i) => row([
    td(i + 1), td(img(e.photo, 'face')), td(text(e.emp_code), 'nw'), td(text(e.full_name)), td(text(e.department)), td(text(e.position)), td(date(e.start_date), 'nw'), td(text(e.phone)),
    ...(showSalary ? [td(`${money(e.salary)} ${wageUnit(e)}`, 'r')] : []),
  ]))
  return docHtml({ company, title: 'รายงานทะเบียนพนักงาน', sub: [`${employees.length} คน`, printed(today)], landscape: true, body: table(heads, rows.length ? rows : empty(heads.length)) })
}

/** rows: expenses with `payee` and the field named by `column` ({ label, key }), which differs between the two expense pages. */
export function expenseListHtml({ company, title, rows, column, criteria = [], today }) {
  const heads = [['#', '', '9mm'], ['วันที่', '', '25mm'], ['เลขที่เอกสาร', '', '34mm'], ['รายละเอียด'], [column.label, '', '45mm'], ['ผู้รับเงิน', '', '40mm'], ['ก่อน VAT', 'r', '26mm'], ['VAT', 'r', '22mm'], ['รวม', 'r', '28mm']]
  const body = `${infoGrid(criteria)}${table(heads, rows.length === 0 ? empty(heads.length) : [
    ...rows.map((r, i) => row([
      td(i + 1), td(date(r.expense_date), 'nw'), td(text(r.expense_no)), td(text(r.description)), td(text(r[column.key])), td(text(r.payee)),
      td(money(r.subtotal), 'r'), td(money(r.vat_amount), 'r'), td(money(r.total_amount), 'r'),
    ])),
    row([td(`รวม ${rows.length} รายการ`, '', 6), td(money(sum(rows, 'subtotal')), 'r'), td(money(sum(rows, 'vat_amount')), 'r'), td(money(sum(rows, 'total_amount')), 'r')], 'total'),
  ])}
  <p class="note">จำนวนเงินเป็นบาท · ไม่รวมรายการที่ยกเลิก</p>
  ${signatures(['ผู้จัดทำ', 'ผู้ตรวจสอบ (บัญชี)', 'ผู้อนุมัติ'])}`
  return docHtml({ company, title, sub: [printed(today)], landscape: true, body })
}

export function paymentVoucherHtml({ company, doc }) {
  const items = doc.payment_preparation_items || []
  const approvers = doc.approved_by_list?.length ? doc.approved_by_list : doc.approvers || []
  const body = `${doc.status === 'ยกเลิก' ? '<div class="warn">เอกสารนี้ถูกยกเลิก</div>' : ''}
  ${infoGrid([
    ['ผู้รับเงิน', doc.recipient_name],
    ['ประเภท', doc.mode === 'direct_payment' ? 'จ่ายตรงไม่มี VAT (ชำระหนี้/เงินทุน)' : doc.batch_scope === 'multi_vendor' ? 'รวมจ่ายหลายผู้จำหน่าย' : 'รวมบิลผู้จำหน่ายรายเดียว'],
    ['บัญชีธนาคาร', [doc.bank_name, doc.bank_account_no].filter(Boolean).join(' ')],
    ['สถานะ', doc.status],
    ['เหตุผลที่ขอ', doc.request_reason],
  ])}
  ${table([['#', '', '9mm'], ['รายการ'], ['รหัสบัญชี', '', '20mm'], ['ผู้รับเงิน', '', '38mm'], ['ยอดตั้งเบิก', 'r', '25mm'], ['หัก ณ ที่จ่าย', 'r', '22mm'], ['ยอดโอนสุทธิ', 'r', '25mm']], [
    ...items.map((it, i) => row([
      td(i + 1), td(text(it.description)), td(text(it.account_code)), td(text(it.vendor_name)),
      td(money(it.gross_amount), 'r'), td(money(it.wht_amount), 'r'), td(money(it.net_amount), 'r'),
    ])),
    row([td('รวมทั้งสิ้น', '', 4), td(money(doc.total_gross), 'r'), td(money(doc.total_wht), 'r'), td(money(doc.net_amount), 'r')], 'total'),
  ])}
  <div class="words">(${escHtml(thaiBahtText(doc.net_amount))})</div>
  ${signatures([['ผู้จัดเตรียม', doc.prepared_by], ['ผู้ขออนุมัติ', doc.requested_by], ['ผู้อนุมัติ', approvers.join(', ')]])}`
  return docHtml({ company, title: 'ใบเตรียมจ่าย / ใบสำคัญจ่าย', no: doc.pay_no, sub: [`วันที่ ${date(doc.pay_date)}`], body })
}

/** calc comes from computeReportFigures; imageUrl is a ready-to-load address. */
export function assetReportHtml({ company, asset: a, calc, statusLabel, monthsUsed, periodStart, periodEnd, imageUrl, today }) {
  const line = (k, v, cls = '') => row([td(k), td(money(v), 'r')], cls)
  const body = `<h1>${text(a.asset_name)}</h1>
  <section><h2>1. ข้อมูลสินทรัพย์</h2>
  ${img(imageUrl, 'photo')}
  ${infoGrid([
    ['รหัสสินทรัพย์', a.asset_code],
    ['สถานะ', statusLabel],
    ['หมวดหมู่', a.category],
    ['หมายเลขซีเรียล', a.serial_no],
    ['วันที่ซื้อ', date(a.purchase_date)],
    ['เริ่มใช้งาน', date(a.start_use_date || a.purchase_date)],
    ['อายุการใช้งาน', `${a.useful_life_years || 5} ปี (${Number(a.depreciation_rate || 20).toFixed(2)}% ต่อปี)`],
    ['ใช้งานแล้ว', `${num(monthsUsed)} เดือน`],
    ['ผู้จำหน่าย', a.vendor_name],
    ['หมดประกัน', a.warranty_expiry_date && date(a.warranty_expiry_date)],
    ['ที่ตั้ง', a.location],
    ['ผู้รับผิดชอบ', a.assigned_to],
    ['วันที่จำหน่าย', a.disposal_date && date(a.disposal_date)],
    ['หมายเหตุ', a.description || a.notes],
  ])}</section>
  <section><h2>2. ค่าเสื่อมราคา ${date(periodStart)} – ${date(periodEnd)}</h2>
  ${table([['รายการ'], ['จำนวนเงิน (บาท)', 'r', '40mm']], [
    line('ราคาซื้อ', calc.cost),
    line('ค่าเสื่อมราคาสะสมยกมา', calc.broughtForward),
    line('มูลค่าตามบัญชียกมา', calc.openingNbv),
    line(`ค่าเสื่อมราคาของงวด (${num(calc.activeDays)} วัน)`, calc.periodDepreciation),
    line('มูลค่าตามบัญชีสิ้นงวด', calc.netBookValue, 'total'),
  ])}
  <p class="note">มูลค่าซาก ${money(a.salvage_value ?? 1)} บาท</p></section>
  <section><h2>3. ผังบัญชี</h2>
  ${infoGrid([
    ['บัญชีสินทรัพย์', a.asset_account_code || '1520-01'],
    ['ค่าเสื่อมราคา', a.depreciation_account_code || '5240-01'],
    ['ค่าเสื่อมสะสม', a.accum_depr_account_code || '1590-01'],
  ])}</section>
  ${signatures(['ผู้จัดทำ', 'ผู้ตรวจสอบ (บัญชี)', 'ผู้อนุมัติ'])}`
  return docHtml({ company, title: 'รายงานสินทรัพย์และค่าเสื่อมราคา', no: a.asset_code, sub: [printed(today)], body })
}

/** The purchase form prints before it is saved, so the paper says it is not in the system yet. */
export function assetPurchaseHtml({ company, expenseDate, dueDate, creditDays, vendor, project, refDocNo, description, notes, items, priceType, totals, today }) {
  const lines = items.filter((r) => String(r.description || '').trim() || num(r.unit_price) > 0)
  const sums = [
    ['ยอดก่อน VAT', totals.subtotal],
    ['VAT 7%', totals.vatAmount],
    ['ยอดรวมทั้งสิ้น', totals.totalAmount],
    ...(totals.whtAmount > 0 ? [[`หัก ณ ที่จ่าย ${totals.whtRate}%`, totals.whtAmount]] : []),
  ]
  const body = `<div class="warn">ฉบับร่าง ยังไม่ได้บันทึกเข้าระบบ</div>
  ${infoGrid([
    ['ผู้จำหน่าย', vendor.name],
    ['วันที่เอกสาร', date(expenseDate)],
    ['ที่อยู่', [vendor.address, vendor.postalCode].filter(Boolean).join(' ')],
    ['ครบกำหนด', `${date(dueDate)} (เครดิต ${num(creditDays)} วัน)`],
    ['เลขผู้เสียภาษี', vendor.taxId && `${vendor.taxId} สาขา ${vendor.branchNo || '00000'}`],
    ['เลขที่อ้างอิง', refDocNo],
    ['โครงการ', project],
    ['รายละเอียด', description],
  ])}
  ${table([['#', '', '9mm'], ['รายการ'], ['หมวดหมู่', '', '36mm'], ['จำนวน', 'r', '20mm'], [`ราคา/หน่วย${priceType === 'include_vat' ? ' (รวม VAT)' : ''}`, 'r', '25mm'], ['ส่วนลด', 'r', '15mm'], ['รวม', 'r', '26mm']], [
    ...lines.map((r, i) => row([
      td(i + 1), td(text(r.description)), td(text(r.category_name)), td(`${num(r.quantity)} ${escHtml(r.unit)}`, 'r'), td(money(r.unit_price), 'r'),
      td(num(r.discount_pct) ? `${num(r.discount_pct)}%` : '-', 'r'), td(money(calcExpenseLineTotal(r)), 'r'),
    ])),
    ...sums.map(([k, v]) => row([td(k, 'r', 6), td(money(v), 'r')], 'sum')),
    row([td('ยอดจ่ายสุทธิ', 'r', 6), td(money(totals.netPayable), 'r')], 'total'),
  ])}
  <div class="words">(${escHtml(thaiBahtText(totals.netPayable))})</div>
  ${notes ? `<p class="gap">หมายเหตุ: ${escHtml(notes)}</p>` : ''}
  ${signatures(['ผู้ขอซื้อ', 'ผู้ตรวจสอบ (บัญชี)', 'ผู้อนุมัติ'])}`
  return docHtml({ company, title: 'ใบซื้อสินทรัพย์', sub: [printed(today)], body })
}

const poTotalRow = (pos, span, after) => {
  const active = pos.filter((p) => p.status !== 'cancelled')
  return row([td(`รวม ${active.length} ใบ (ไม่รวมใบที่ยกเลิก)`, '', span), td(money(active.reduce((s, p) => s + poAmount(p), 0)), 'r'), td('', '', after)], 'total')
}

export function poListHtml({ company, title = 'รายการใบสั่งซื้อ (PO)', rows, criteria = [], today }) {
  const heads = [['#', '', '9mm'], ['เลขที่ PO', '', '30mm'], ['วันที่', '', '25mm'], ['ผู้ขาย'], ['โครงการ'], ['ยอดสุทธิ (บาท)', 'r', '30mm'], ['กำหนดส่ง', '', '25mm'], ['สถานะ', '', '24mm']]
  const body = infoGrid(criteria) + table(heads, rows.length === 0 ? empty(heads.length) : [
    ...rows.map((p, i) => row([
      td(i + 1), td(text(p.po_no)), td(date(p.order_date), 'nw'), td(text(poVendor(p))), td(text(projectOf(p))), td(money(poAmount(p)), 'r'),
      td(date(p.expected_delivery_date), 'nw'), td(text(PO_STATUS[p.status]?.label || p.status)),
    ])),
    poTotalRow(rows, 5, 2),
  ])
  return docHtml({ company, title, sub: [`${rows.length} ใบ`, printed(today)], landscape: true, body })
}

export function prListHtml({ company, rows, criteria = [], today }) {
  const heads = [['#', '', '9mm'], ['เลขที่ PR', '', '32mm'], ['วันที่ขอ', '', '25mm'], ['โครงการ'], ['จำนวนรายการ', 'r', '26mm'], ['สถานะ', '', '28mm']]
  const body = infoGrid(criteria) + table(heads, rows.length === 0 ? empty(heads.length) : rows.map((r, i) => row([
    td(i + 1), td(text(r.pr_no)), td(date(r.request_date), 'nw'), td(text(projectOf(r))), td(r.purchase_requisition_items?.length || 0, 'r'), td(text(PR_STATUS[r.status]?.label || r.status)),
  ])))
  return docHtml({ company, title: 'รายการใบขอซื้อ (PR)', sub: [`${rows.length} ใบ`, printed(today)], landscape: true, body })
}

/** rows: { pr, linkedPos }, where pr is null for a PO opened without a PR. */
export function purchaseFlowHtml({ company, rows, criteria = [], today }) {
  const heads = [['เลขที่ PO', '', '34mm'], ['วันที่', '', '25mm'], ['ผู้ขาย'], ['โครงการ'], ['ยอดสุทธิ (บาท)', 'r', '30mm'], ['สถานะ', '', '26mm']]
  const body = infoGrid(criteria) + table(heads, rows.length === 0 ? empty(heads.length) : rows.flatMap(({ pr, linkedPos }) => [
    row([td(pr ? `${text(pr.pr_no)} · ${date(pr.request_date)} · ${text(projectOf(pr))} · ${text(PR_STATUS[pr.status]?.label || pr.status)}` : 'ไม่มี PR (ออก PO โดยตรง)', '', heads.length)], 'group'),
    ...(linkedPos.length ? linkedPos.map((p) => row([
      td(text(p.po_no)), td(date(p.order_date), 'nw'), td(text(poVendor(p))), td(text(projectOf(p))), td(money(poAmount(p)), 'r'), td(text(PO_STATUS[p.status]?.label || p.status)),
    ])) : [row([td('ยังไม่ออก PO', '', heads.length)])]),
  ]))
  return docHtml({ company, title: 'รายงานขั้นตอนจัดซื้อ (PR – PO)', sub: [printed(today)], landscape: true, body })
}
