// Journal entries for the new modules (daily labor, fleet card, office/salary allocation).
// Each builder returns entries for RPC post_module_jvs(prefix, entries): one JV per project.
// shortcut: account codes are fixed here, move to account settings if the chart differs per company.
import { OFFICE } from './siteAllocation.js'
import { laborWhtGroups } from './dailyLabor.js'

export const JV_ACCOUNTS = {
  labor: '5120-01', // ต้นทุนค่าแรงงานก่อสร้างและหน้างาน
  fuel: '5220-01', // ค่าน้ำมันเชื้อเพลิง (Fleet Card)
  inputVat: '1150-01', // ภาษีซื้อ
  whtPnd3: '2120-01', // ภาษีหัก ณ ที่จ่ายค้างจ่าย ภ.ง.ด.3
  salary: '5210-01', // เงินเดือนพนักงาน
  office: '5270-01', // ค่าใช้จ่ายอื่น ๆ (ออฟฟิศ)
  officeAlloc: '5150-01', // ค่าใช้จ่ายออฟฟิศปันส่วนเข้าโครงการ (seed ใน 113)
  salaryAlloc: '5120-01', // เงินเดือนที่ปันเข้าหน้างาน = ต้นทุนค่าแรงหน้างาน
}
export const PAY_ACCOUNTS = [
  ['1110-02', 'ธนาคารกสิกรไทย (1110-02)'],
  ['1110-03', 'ธนาคารไทยพาณิชย์ (1110-03)'],
  ['1110-01', 'เงินสดในมือ (1110-01)'],
  ['1120-01', 'เงินสดย่อย (1120-01)'],
]

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
const monthEnd = (m) => {
  const [y, mm] = m.split('-').map(Number)
  return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10)
}
const byProject = (rows, amountOf) => {
  const g = new Map()
  for (const r of rows) {
    const k = r.project_id || ''
    g.set(k, r2((g.get(k) || 0) + Number(amountOf(r) || 0)))
  }
  return [...g.entries()].filter(([, a]) => a > 0)
}
const pair = (dr, cr, amount, desc) => [
  { code: dr, debit: amount, credit: 0, desc },
  { code: cr, debit: 0, credit: amount, desc },
]

export const laborPrefix = (sheetId) => `LABOR:${sheetId}:`
/**
 * One JV per project. sheet.wht_rate (%) is withheld per worker on the pay date (ภ.ง.ด.3):
 * Dr labor gross / Cr WHT 2120-01 / Cr pay account net, plus one WHT_3 tax record per worker.
 */
export function laborEntries(sheet, lines, payCode, date) {
  const rate = Number(sheet.wht_rate) || 0
  return byProject(lines, (l) => l.amount).map(([pid, amount]) => {
    // one tax record per worker, on the JV of the worker's main project; WHT lines split by project
    const groups = laborWhtGroups(lines, rate)
    const projWht = r2(groups.reduce((s, g) => s + (g.parts.find((p) => p.project_id === pid)?.wht || 0), 0))
    const tax = groups
      .filter((g) => g.home === pid && g.wht > 0)
      .map((g) => ({ tax_type: 'WHT_3', base: g.base, wht_rate: rate, wht: g.wht, doc_no: `${sheet.title || 'ค่าแรงรายวัน'} (${g.name})`, party_name: g.name }))
    const wht = projWht
    const desc = `ค่าแรงรายวัน ${sheet.title || ''}`.trim()
    return {
      key: `${laborPrefix(sheet.id)}${pid || 'none'}`,
      date,
      project_id: pid || null,
      description: desc,
      lines: [
        { code: JV_ACCOUNTS.labor, debit: amount, credit: 0, desc },
        ...(wht > 0 ? [{ code: JV_ACCOUNTS.whtPnd3, debit: 0, credit: wht, desc: `หัก ณ ที่จ่าย ${rate}% ${desc}` }] : []),
        { code: payCode, debit: 0, credit: r2(amount - wht), desc },
      ],
      tax,
    }
  })
}

export const fleetPrefix = (month) => `FLEET:${month}:`
/** Rows with vat_claim: amount includes 7% VAT, split to input VAT with one tax record per invoice. */
export const fleetVat = (r) => {
  if (!r.vat_claim) return { base: r2(r.amount), vat: 0 }
  const base = r2(Number(r.amount || 0) / 1.07)
  return { base, vat: r2(Number(r.amount || 0) - base) }
}
export function fleetEntries(rows, month, payCode) {
  return byProject(rows, (r) => r.amount).map(([pid, amount]) => {
    const own = rows.filter((r) => (r.project_id || '') === pid && Number(r.amount) > 0)
    const vat = r2(own.reduce((s, r) => s + fleetVat(r).vat, 0))
    const desc = `ค่าน้ำมัน Fleet Card ${month}`
    return {
      key: `${fleetPrefix(month)}${pid || 'none'}`,
      date: monthEnd(month),
      project_id: pid || null,
      description: `ค่าน้ำมัน Fleet Card เดือน ${month}`,
      lines: [
        { code: JV_ACCOUNTS.fuel, debit: r2(amount - vat), credit: 0, desc },
        ...(vat > 0 ? [{ code: JV_ACCOUNTS.inputVat, debit: vat, credit: 0, desc: `ภาษีซื้อ ${desc}` }] : []),
        { code: payCode, debit: 0, credit: amount, desc },
      ],
      tax: own.filter((r) => r.vat_claim).map((r) => ({
        tax_type: 'INPUT_VAT', ...fleetVat(r), doc_no: r.slip_no, party_name: r.station_name || 'ปั๊มน้ำมัน',
      })),
    }
  })
}

/** officeRows / salaryRows: [{ key, amount }] from allocateOfficeCost / allocateSalaries. Office share stays put. */
export const allocPrefix = (month) => `ALLOC:${month}:`
export function allocationEntries(month, officeRows = [], salaryRows = []) {
  const keys = new Set([...officeRows, ...salaryRows].map((r) => r.key).filter((k) => k !== OFFICE))
  const amt = (rows, k) => r2(rows.find((r) => r.key === k)?.amount)
  return [...keys]
    .map((pid) => {
      const office = amt(officeRows, pid)
      const salary = amt(salaryRows, pid)
      return {
        key: `${allocPrefix(month)}${pid}`,
        date: monthEnd(month),
        project_id: pid,
        description: `ปันส่วนค่าใช้จ่ายออฟฟิศและเงินเดือนเข้าโครงการ เดือน ${month}`,
        lines: [
          ...(office > 0 ? pair(JV_ACCOUNTS.officeAlloc, JV_ACCOUNTS.office, office, `ปันส่วนค่าใช้จ่ายออฟฟิศ ${month}`) : []),
          ...(salary > 0 ? pair(JV_ACCOUNTS.salaryAlloc, JV_ACCOUNTS.salary, salary, `ปันส่วนเงินเดือนออฟฟิศ ${month}`) : []),
        ],
      }
    })
    .filter((e) => e.lines.length)
}

/** Debit total of a set of entries (for the confirm message). */
export const entriesTotal = (entries) => r2(entries.flatMap((e) => e.lines).reduce((s, l) => s + l.debit, 0))

export const RETENTION_ACCOUNTS = {
  cost: '5130-01', // ต้นทุนค่าจ้างผู้รับเหมาช่วง
  inputVat: '1150-01', // ภาษีซื้อ
  whtPnd3: '2120-01', // ภ.ง.ด.3 (บุคคล)
  whtPnd53: '2120-02', // ภ.ง.ด.53 (นิติบุคคล)
  retention: '2140-01', // เงินประกันผลงานค้างจ่าย (role retention_payable)
  payable: '2110-02', // เจ้าหนี้ผู้รับเหมาช่วง
}
// fallback for rows saved before 116 had wht_form
export const isCompanyName = (name = '') => /บริษัท|บจก|หจก|ห้างหุ้นส่วน|จำกัด|co\.|ltd/i.test(name)

/**
 * Contractor retention: one JV recognising the work, then one JV per payment.
 * WHT is withheld when paying, so it is credited and reported in each payment's month:
 * balances are held gross of WHT, and a payment of net cash N clears N + its WHT share (WHT / net total).
 * The share is rounded on the running total per kind, so paying in parts clears both balances to the satang.
 */
export const retentionPrefix = (id) => `RET:${id}:`
export function retentionEntries(r, calc, payments = [], payCode, recogDate) {
  const A = RETENTION_ACCOUNTS
  const who = r.contractor_name || 'ผู้รับเหมา'
  const whtType = r.wht_form || (isCompanyName(who) ? 'WHT_53' : 'WHT_3')
  const whtCode = whtType === 'WHT_53' ? A.whtPnd53 : A.whtPnd3
  const k = calc.total > 0 ? calc.wht / calc.total : 0 // WHT per baht of net cash
  const retentionGross = r2(calc.retention * (1 + k))
  const line = (code, debit, credit, desc) => ({ code, debit: r2(debit), credit: r2(credit), desc })
  const recog = [
    line(A.cost, calc.subtotal, 0, `ค่าจ้าง ${who}`),
    line(A.inputVat, calc.vat, 0, `ภาษีซื้อ ${who}`),
    line(A.retention, 0, retentionGross, `เงินประกันผลงานค้างจ่าย ${who}`),
    line(A.payable, 0, r2(calc.subtotal + calc.vat - retentionGross), `ค้างจ่ายค่างาน ${who}`),
  ].filter((l) => l.debit || l.credit)
  const base = { project_id: r.project_id || null }
  const docNo = r.retention_no || who
  const retentionWht = r2(retentionGross - calc.retention)
  const pools = {
    work: { cash: calc.workPayable, wht: r2(calc.wht - retentionWht), paid: 0 },
    retention: { cash: calc.retention, wht: retentionWht, paid: 0 },
  }
  const whtOf = new Map()
  const baseOf = new Map() // WHT income base, also on the running total so a fully paid contract reports exactly the subtotal
  let whtSum = 0
  const baseUpTo = () => (calc.wht > 0 ? r2((whtSum * calc.subtotal) / calc.wht) : 0)
  for (const p of [...payments].sort((a, b) => String(a.pay_date).localeCompare(String(b.pay_date)) || String(a.id).localeCompare(String(b.id)))) {
    const pool = pools[p.kind === 'retention' ? 'retention' : 'work']
    const upTo = () => (pool.cash > 0 ? r2((pool.paid * pool.wht) / pool.cash) : 0)
    const before = upTo()
    pool.paid = r2(pool.paid + r2(p.amount))
    whtOf.set(p, r2(upTo() - before))
    const baseBefore = baseUpTo()
    whtSum = r2(whtSum + whtOf.get(p))
    baseOf.set(p, r2(baseUpTo() - baseBefore))
  }
  return [
    {
      ...base,
      key: `${retentionPrefix(r.id)}work`,
      date: recogDate,
      description: `ตั้งหนี้ค่างานผู้รับเหมา ${who}`,
      lines: recog,
      tax: calc.vat > 0 ? [{ tax_type: 'INPUT_VAT', base: calc.subtotal, vat: calc.vat, doc_no: docNo, party_name: who }] : [],
    },
    ...payments.map((p, i) => {
      const held = p.kind === 'retention'
      const desc = `${held ? 'จ่ายคืนเงินประกันผลงาน' : 'จ่ายค่างาน'} ${who}`
      const cash = r2(p.amount)
      const wht = whtOf.get(p)
      return {
        ...base,
        key: `${retentionPrefix(r.id)}pay:${p.id || i}`,
        date: p.pay_date,
        description: desc,
        lines: [
          line(held ? A.retention : A.payable, cash + wht, 0, desc),
          ...(wht > 0 ? [line(whtCode, 0, wht, `หัก ณ ที่จ่าย 3% ${who}`)] : []),
          line(payCode, 0, cash, desc),
        ],
        tax: wht > 0 ? [{ tax_type: whtType, base: baseOf.get(p), wht_rate: 3, wht, doc_no: `${docNo} (${p.pay_date})`, party_name: who }] : [],
      }
    }),
  ].filter((e) => e.lines.length)
}
