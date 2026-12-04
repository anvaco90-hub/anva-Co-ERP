import test from 'node:test'
import assert from 'node:assert/strict'
import {
  generateAllocDocNo,
  computeEqualSplit,
  computePercentSplit,
  computeAmountSplit,
  validateCostAllocation,
} from '../src/lib/costAllocationUtils.js'

test('generateAllocDocNo follows ALCYYYYMMXXXX format', () => {
  const no = generateAllocDocNo('2026-12-04')
  assert.match(no, /^ALC202612\d{4}$/)
})

test('computeEqualSplit distributes rounding remainder so sum matches totalAmount strictly', () => {
  const res = computeEqualSplit(100, [
    { project_id: 'p1' },
    { project_id: 'p2' },
    { project_id: 'p3' },
  ])
  assert.equal(res[0].allocated_amount, 33.33)
  assert.equal(res[1].allocated_amount, 33.33)
  assert.equal(res[2].allocated_amount, 33.34)
  const total = res.reduce((s, r) => s + r.allocated_amount, 0)
  assert.equal(Math.round(total * 100) / 100, 100)
})

test('computePercentSplit computes amounts from percentages accurately', () => {
  const res = computePercentSplit(50000, [
    { project_id: 'p1', share_percent: 60 },
    { project_id: 'p2', share_percent: 40 },
  ])
  assert.equal(res[0].allocated_amount, 30000)
  assert.equal(res[1].allocated_amount, 20000)
})

test('computeAmountSplit computes percentages from explicit amounts', () => {
  const res = computeAmountSplit(10000, [
    { project_id: 'p1', allocated_amount: 2500 },
    { project_id: 'p2', allocated_amount: 7500 },
  ])
  assert.equal(res[0].share_percent, 25)
  assert.equal(res[1].share_percent, 75)
})

test('validateCostAllocation requires at least 2 distinct projects and exact sum', () => {
  assert.match(
    validateCostAllocation({
      title: 'ค่าเช่าเครนร่วม',
      totalAmount: 10000,
      lines: [{ project_id: 'p1', allocated_amount: 10000 }],
    }),
    /อย่างน้อย 2 โครงการ/
  )
  assert.equal(
    validateCostAllocation({
      title: 'ค่าเช่าเครนร่วม',
      totalAmount: 10000,
      lines: [
        { project_id: 'p1', allocated_amount: 6000 },
        { project_id: 'p2', allocated_amount: 4000 },
      ],
    }),
    ''
  )
})
