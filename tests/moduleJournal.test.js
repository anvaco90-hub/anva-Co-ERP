import test from 'node:test'
import assert from 'node:assert/strict'
import { calcRetention } from '../src/lib/retention.js'
import { laborWht } from '../src/lib/dailyLabor.js'
import { laborEntries, fleetEntries, allocationEntries, entriesTotal, retentionEntries, JV_ACCOUNTS } from '../src/lib/moduleJournal.js'

const balanced = (e) => e.lines.reduce((s, l) => s + l.debit - l.credit, 0) === 0

test('labor: one balanced JV per project', () => {
  const es = laborEntries({ id: 's1', title: 'งวด 1' }, [
    { project_id: 'p1', amount: 1000 }, { project_id: 'p1', amount: 500 }, { project_id: null, amount: 200 },
  ], '1110-02', '2026-12-10')
  assert.deepEqual(es.map((e) => [e.key, e.project_id, e.lines[0].debit]), [['LABOR:s1:p1', 'p1', 1500], ['LABOR:s1:none', null, 200]])
  assert.ok(es.every(balanced))
  assert.equal(es[0].lines[0].code, JV_ACCOUNTS.labor)
  assert.equal(es[0].lines[1].code, '1110-02')
})

test('fleet: dated month end, grouped by project', () => {
  const es = fleetEntries([{ project_id: 'p1', amount: 300 }, { project_id: 'p1', amount: 0 }], '2026-02', '1110-01')
  assert.equal(es.length, 1)
  assert.equal(es[0].date, '2026-02-28')
  assert.equal(es[0].key, 'FLEET:2026-02:p1')
})

test('allocation: skips office share, credits the accounts the cost was booked in', () => {
  const es = allocationEntries('2026-12', [
    { key: 'p1', amount: 100, accounts: { '5270-01': 70, '5110-01': 30 } },
    { key: 'office', amount: 50, accounts: { '5270-01': 50 } },
    { key: 'p2', amount: 0, accounts: { '5270-01': 0 } },
  ])
  assert.deepEqual(es.map((e) => e.key), ['ALLOC:2026-12:p1'])
  assert.deepEqual(es[0].lines.filter((l) => l.credit).map((l) => [l.code, l.credit]).sort(), [['5110-01', 30], ['5270-01', 70]])
  assert.ok(es[0].lines.filter((l) => l.debit).every((l) => l.code === JV_ACCOUNTS.officeAlloc))
  assert.ok(es.every(balanced))
  assert.equal(entriesTotal(es), 100)
})

test('retention: balanced recognition + one JV per payment', () => {
  const calc = calcRetention({ contract_amount: 100000, vat_enabled: true, wht_enabled: true, retention_rate: 5, retention_amount: '' })
  const r = { id: 'r1', project_id: 'p1', contractor_name: 'บริษัท ก จำกัด' }
  const es = retentionEntries(r, calc, [{ id: 'x', kind: 'work', pay_date: '2026-12-01', amount: 99000 }, { id: 'y', kind: 'retention', pay_date: '2027-12-01', amount: 5000 }], '1110-02', '2026-11-01')
  assert.deepEqual(es.map((e) => e.key), ['RET:r1:work', 'RET:r1:pay:x', 'RET:r1:pay:y'])
  assert.ok(es.every(balanced))
  assert.ok(!es[0].lines.some((l) => l.code === '2120-02')) // no WHT at recognition
  assert.deepEqual(es[0].tax.map((t) => t.tax_type), ['INPUT_VAT'])
  // net total 104000, WHT 3000: paying 99000 cash withholds 99000*3000/104000
  assert.equal(es[1].tax[0].tax_type, 'WHT_53')
  assert.equal(es[1].tax[0].wht, 2855.77)
  assert.equal(es[1].lines.find((l) => l.code === '2120-02').credit, 2855.77)
  assert.equal(es[2].lines[0].code, '2140-01')
  assert.equal(es[2].tax[0].wht, 144.23) // 5000 * 3000/104000: together = 3000
})

test('fleet: vat_claim rows split input VAT and write one tax record per invoice', () => {
  const es = fleetEntries([
    { project_id: 'p1', amount: 1070, vat_claim: true, slip_no: 'T1', station_name: 'ปั๊ม ก' },
    { project_id: 'p1', amount: 500 },
  ], '2026-12', '1110-02')
  assert.equal(es.length, 1)
  assert.ok(balanced(es[0]))
  assert.deepEqual(es[0].lines.map((l) => [l.code, l.debit, l.credit]), [['5220-01', 1500, 0], ['1150-01', 70, 0], ['1110-02', 0, 1570]])
  assert.deepEqual(es[0].tax, [{ tax_type: 'INPUT_VAT', base: 1000, vat: 70, doc_no: 'T1', party_name: 'ปั๊ม ก' }])
})

test('retention: wht_form overrides the name guess', () => {
  const calc = calcRetention({ contract_amount: 1000, vat_enabled: false, wht_enabled: true, retention_rate: 0, retention_amount: '' })
  const es = retentionEntries({ id: 'r', contractor_name: 'บริษัท ข จำกัด', wht_form: 'WHT_3' }, calc, [{ id: 'p', kind: 'work', pay_date: '2026-12-01', amount: 970 }], '1110-02', '2026-12-01')
  assert.equal(es[1].tax[0].tax_type, 'WHT_3')
  assert.ok(es[1].lines.some((l) => l.code === '2120-01' && l.credit === 30))
})

test('labor: wht_rate withholds per worker, one WHT_3 record each', () => {
  const es = laborEntries({ id: 's', title: 'ม.ค.', wht_rate: 3 }, [
    { project_id: 'p1', worker_name: 'ก', amount: 1000 }, { project_id: 'p1', worker_name: 'ข', amount: 500 }, { project_id: 'p1', worker_name: 'ก', amount: 500 },
  ], '1110-02', '2026-12-10')
  assert.ok(balanced(es[0]))
  assert.deepEqual(es[0].lines.map((l) => [l.code, l.debit, l.credit]), [['5120-01', 2000, 0], ['2120-01', 0, 60], ['1110-02', 0, 1940]])
  assert.deepEqual(es[0].tax.map((t) => [t.party_name, t.base, t.wht]), [['ก', 1500, 45], ['ข', 500, 15]])
})

test('labor: list-page net equals the JV pay credit, across projects and mixed lead lines', () => {
  const sheet = { id: 's', title: 't', wht_rate: 3 }
  const lines = [
    { project_id: 'p1', worker_name: 'ก', amount: 333.33, pay_via_lead: true },
    { project_id: 'p1', worker_name: 'ก', amount: 333.33 },
    { project_id: 'p2', worker_name: 'ก', amount: 333.33, pay_via_lead: true },
  ]
  const jvNet = laborEntries(sheet, lines, '1110-02', '2026-12-10').reduce((s, e) => s + e.lines.at(-1).credit, 0)
  const { net, leadNet } = laborWht(lines, 3)
  assert.equal(Math.round(jvNet * 100) / 100, net)
  assert.equal(leadNet, 646.66) // ก: base 999.99, WHT 30.00, lead share 666.66 -> 20.00
  const tax = laborEntries(sheet, lines, '1110-02', '2026-12-10').flatMap((e) => e.tax)
  assert.deepEqual(tax.map((t) => [t.party_name, t.base, t.wht]), [['ก', 999.99, 30]]) // one record per person
})

test('retention: split payments leave no satang behind and withhold exactly the contract WHT', () => {
  const calc = calcRetention({ contract_amount: 17748.98, vat_enabled: true, wht_enabled: true, retention_rate: 10, retention_amount: '' })
  const pays = [['work', 12179.35], ['work', 2747.86], ['work', 1756.83], ['retention', 591.63], ['retention', 591.63], ['retention', 591.64]]
    .map(([kind, amount], i) => ({ id: String(i), kind, amount, pay_date: `2026-12-0${i + 1}` }))
  const es = retentionEntries({ id: 'r', contractor_name: 'ก' }, calc, pays, '1110-02', '2026-12-01')
  const bal = (code) => Math.round(es.flatMap((e) => e.lines).filter((l) => l.code === code).reduce((s, l) => s + l.credit - l.debit, 0) * 100) / 100 || 0 // -0 is 0
  assert.ok(es.every((e) => Math.abs(e.lines.reduce((s, l) => s + l.debit - l.credit, 0)) < 0.001))
  assert.equal(bal('2140-01'), 0)
  assert.equal(bal('2110-02'), 0)
  assert.equal(bal('2120-01'), calc.wht)
  const base = es.flatMap((e) => e.tax).filter((t) => t.tax_type === 'WHT_3').reduce((s, t) => s + t.base, 0)
  assert.equal(Math.round(base * 100) / 100, calc.subtotal)
})
