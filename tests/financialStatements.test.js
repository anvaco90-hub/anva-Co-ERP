import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildBalanceSheet, buildIncomeStatement } from '../src/lib/financialStatements.js'

const amountOf = (lines, name) => lines.find((l) => l.name === name)?.amount

test('income statement: gross profit, other income, expenses, net profit', () => {
  const { lines, net } = buildIncomeStatement([
    { account_code: '4110-01', account_name: 'งานก่อสร้าง', amount: 1000 },
    { account_code: '4210-01', account_name: 'ดอกเบี้ยรับ', amount: 5.1 },
    { account_code: '5110-01', account_name: 'วัสดุ', amount: -600.2 },
    { account_code: '5210-01', account_name: 'เงินเดือน', amount: -100 },
    { account_code: '6100-01', account_name: 'ดอกเบี้ยจ่าย', amount: -4.9 },
  ])
  assert.equal(amountOf(lines, 'กำไร (ขาดทุน) ขั้นต้น'), 399.8)
  assert.equal(amountOf(lines, 'รวมค่าใช้จ่ายในการขายและบริหาร'), 104.9)
  assert.equal(net, 300)
  assert.equal(amountOf(lines, 'กำไร (ขาดทุน) สุทธิ'), 300)
})

test('income statement: every income and cost code lands in exactly one group', () => {
  for (let first = 40; first <= 99; first += 1) {
    const { net, lines } = buildIncomeStatement([{ account_code: `${first}10-01`, account_name: 'x', amount: 7 }])
    assert.equal(net, 7, `${first}10-01`)
    assert.equal(lines.filter((l) => l.type === 'row').length, 1)
  }
})

const tb = (code, net) => ({ account_code: code, account_name: code, opening: net, debit: 0, credit: 0 })

test('balance sheet: open profit sits under equity and both sides agree', () => {
  const { lines, assets, claims, difference } = buildBalanceSheet([
    { account_code: '1110-02', account_name: 'ธนาคาร', opening: 100, debit: 900, credit: 50 },
    tb('1520-01', 200), tb('1590-01', -20), tb('2110-01', -130), tb('2210-01', -300), tb('3210-01', -200), tb('4110-01', -800), tb('5110-01', 300),
  ])
  assert.equal(assets, 1130)
  assert.equal(claims, 1130)
  assert.equal(difference, 0)
  assert.equal(amountOf(lines, 'รวมสินทรัพย์ไม่หมุนเวียน'), 180)
  assert.equal(amountOf(lines, 'กำไร (ขาดทุน) ที่ยังไม่ปิดบัญชี'), 500)
})

test('balance sheet: after the closing the profit is in 3210-01 and the open line is gone', () => {
  const { lines, difference } = buildBalanceSheet([tb('1110-01', 700), tb('3210-01', -700), tb('4110-01', 0), tb('5110-01', 0)])
  assert.equal(amountOf(lines, 'กำไร (ขาดทุน) ที่ยังไม่ปิดบัญชี'), undefined)
  assert.equal(difference, 0)
})

test('balance sheet: a line without an account and an odd code stay visible', () => {
  const { lines, difference } = buildBalanceSheet([{ ...tb(null, 5), account_name: null }, tb('X-1', 2), tb('2110-01', -6)])
  assert.equal(amountOf(lines, 'ไม่ระบุบัญชี'), 5)
  assert.equal(amountOf(lines, 'รวมรายการที่ไม่จัดหมวด'), 7)
  assert.equal(difference, 1)
})

test('no journals: no lines, so the page shows its empty text', () => {
  assert.deepEqual(buildIncomeStatement([]).lines, [])
  assert.deepEqual(buildBalanceSheet().lines, [])
})
