import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { poPaymentModalProps } from '../src/lib/purchasing.js'

test('a PO payable is paid as its PO, carrying what was already paid', () => {
  const props = poPaymentModalProps({
    id: 'po1', po_no: 'PO-1', status: 'received', deposit_paid_amount: 300,
    purchase_order_items: [{ quantity: 1, price: 1000 }],
  })
  assert.equal(props.docType, 'PO')
  assert.equal(props.docId, 'po1')
  assert.equal(props.alreadyPaid, 300)
  assert.equal(props.hasGoodsReceipt, true)
})

test('no payable is paid as an expense, and an opening balance reduces accounts_payable', () => {
  const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')
  assert.doesNotMatch(read('pages/accounting/AccountingDashboard.jsx'), /docType="EXP"/)
  assert.match(read('components/PaymentActionModal.jsx'), /docType === 'AP'\) \{[\s\S]{0,120}from\('accounts_payable'\)/)
})
