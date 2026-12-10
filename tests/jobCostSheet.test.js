import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildJobCostSheet, contractOf, expenseBucket } from '../src/lib/jobCostSheet.js'

describe('jobCostSheet', () => {
  it('contract from approved quotation, else project amount as VAT-inclusive', () => {
    assert.deepEqual(contractOf({}, [{ status: 'approved', quotation_no: 'QT1', after_discount: 100000, vat_amount: 7000 }, { status: 'draft', after_discount: 5 }]),
      { subtotal: 100000, vat: 7000, total: 107000, source: 'QT1' })
    assert.deepEqual(contractOf({ contract_amount: 107 }, []), { subtotal: 100, vat: 7, total: 107, source: 'มูลค่าสัญญาในโครงการ' })
  })

  it('buckets expenses by category', () => {
    assert.equal(expenseBucket({ expense_category: 'ค่าแรงช่าง' }), 'labor')
    assert.equal(expenseBucket({ expense_category: 'ค่าขนส่งสินค้า' }), 'transport')
    assert.equal(expenseBucket({ expense_category: 'ค่าน้ำมันรถ' }), 'fuel')
    assert.equal(expenseBucket({ expense_category: 'ค่าเบ็ดเตล็ด' }), 'other')
  })

  it('sums installments, received, costs; skips cancelled and PO-linked expenses', () => {
    const s = buildJobCostSheet({
      quotations: [{ status: 'approved', after_discount: 100000, vat_amount: 7000 }],
      plannedInstallments: [{}, {}, {}],
      billings: [
        { id: 'b1', installment_seq: 1, subtotal: 30000, vat_amount: 2100, total_amount: 32100, status: 'เก็บเงินแล้ว' },
        { id: 'bx', installment_seq: 2, subtotal: 999, status: 'ยกเลิก' },
      ],
      receipts: [{ billing_id: 'b1', status: 'ออกแล้ว', subtotal: 30000, total_amount: 32100, wht_amount: 900, wht_rate: 3, net_received: 31200 }],
      pos: [{ subtotal: 10000, vendors: { vendor_name: 'ร้าน ก' }, status: 'อนุมัติ' }, { subtotal: 5000, status: 'ยกเลิก' }],
      expenses: [
        { subtotal: 2000, expense_category: 'ค่าขนส่ง', status: 'จ่ายเงินแล้ว' },
        { subtotal: 7000, po_id: 'p', expense_category: 'วัสดุ', status: 'จ่ายเงินแล้ว' },
      ],
      fleet: [{ amount: 500 }],
      laborLines: [{ amount: 3000, sheet_status: 'จ่ายแล้ว' }, { amount: 800, sheet_status: 'ร่าง' }],
      retentionPayments: [{ amount: 1000 }],
      officeAllocated: 1500,
    })
    assert.deepEqual(s.installments[0], { id: 'b1', no: undefined, seq: 1, pct: 30, subtotal: 30000, vat: 2100, total: 32100, received: 32100, wht: 900, whtRate: 3, net: 31200 })
    assert.deepEqual(s.billed, { count: 1, planned: 3, pct: 30, subtotal: 30000, vat: 2100, total: 32100 })
    assert.deepEqual(s.buckets, { materials: 10000, transport: 2000, fuel: 500, labor: 4000, office: 1500, salary: 0, other: 0 })
    assert.equal(s.totalCost, 18000)
    assert.equal(s.leftAfterCost, 12000)
    assert.equal(s.projectedMargin, 82000)
    assert.equal(s.laborPending, 800)
    assert.deepEqual(s.vendors, [{ name: 'ร้าน ก', amount: 10000 }])
  })
})

it('salaryAllocated lands in its own bucket and total cost', () => {
  const s = buildJobCostSheet({ officeAllocated: 100, salaryAllocated: 250 })
  assert.equal(s.buckets.office, 100)
  assert.equal(s.buckets.salary, 250)
  assert.equal(s.totalCost, 350)
})
