import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  createExpense,
  payExpense,
  reimburseExpenseAdvance,
  payPaymentPreparation,
  voidPaymentPreparation,
  fetchPoExpense,
  cancelExpenseDoc,
  fetchExpense,
  buildExpenseFromPo,
  previewPaymentWht,
  savePaymentSchedule,
} from '../src/lib/expensesApi.js'

function fakeClient(config = {}) {
  const calls = []
  return {
    calls,
    rpc(name, args) {
      calls.push({ rpc: name, args })
      return Promise.resolve(config.rpc?.[name] ?? { data: null, error: null })
    },
    from(table) {
      const rec = { table, ops: [] }
      calls.push(rec)
      const b = new Proxy({}, {
        get: (_, op) =>
          op === 'then'
            ? (ok, ko) => Promise.resolve(config[table] ?? { data: [], error: null }).then(ok, ko)
            : (...a) => (rec.ops.push([op, ...a]), b),
      })
      return b
    },
  }
}

describe('expensesApi', () => {
  it('createExpense calls create_expense with p_header/p_items and throws error message', async () => {
    const c = fakeClient({ rpc: { create_expense: { data: { id: 'e1' }, error: null } } })
    assert.deepEqual(await createExpense({ a: 1 }, [{ b: 2 }], c), { id: 'e1' })
    assert.deepEqual(c.calls[0], { rpc: 'create_expense', args: { p_header: { a: 1 }, p_items: [{ b: 2 }] } })
    const bad = fakeClient({ rpc: { create_expense: { data: null, error: { message: 'ยังไม่ได้ตั้งค่าบัญชี' } } } })
    await assert.rejects(createExpense({}, [], bad), { message: 'ยังไม่ได้ตั้งค่าบัญชี' })
  })

  it('payExpense maps camelCase args to p_ params', async () => {
    const c = fakeClient()
    await payExpense({ expenseId: 'e1', amount: 5, payDate: '2026-01-01', method: 'cash', paymentAccountId: 'a1' }, c)
    assert.deepEqual(c.calls[0].args, {
      p_expense_id: 'e1', p_amount: 5, p_pay_date: '2026-01-01', p_method: 'cash',
      p_payment_account_id: 'a1', p_reference: null, p_notes: null, p_slip_keys: [], p_advance_payer: null,
    })
  })

  it('reimburseExpenseAdvance maps args to p_ params and surfaces the double-reimburse refusal', async () => {
    const c = fakeClient()
    await reimburseExpenseAdvance({ expenseId: 'e1', paymentAccountId: 'b1', payDate: '2026-12-22', slipKey: 'k1' }, c)
    assert.deepEqual(c.calls[0], {
      rpc: 'reimburse_expense_advance',
      args: {
        p_expense_id: 'e1', p_payment_account_id: 'b1', p_pay_date: '2026-12-22',
        p_slip_reference: null, p_slip_key: 'k1', p_slip_name: null,
      },
    })
    const bad = fakeClient({ rpc: { reimburse_expense_advance: { data: null, error: { message: 'คืนเงินสำรองจ่ายของเอกสาร EXP1 แล้ว' } } } })
    await assert.rejects(
      reimburseExpenseAdvance({ expenseId: 'e1', paymentAccountId: 'b1', payDate: '2026-12-22' }, bad),
      /คืนเงินสำรองจ่ายของเอกสาร EXP1 แล้ว/
    )
  })

  it('payPaymentPreparation maps camelCase args to p_ params and surfaces RPC errors', async () => {
    const c = fakeClient()
    await payPaymentPreparation({ id: 'p1', payDate: '2026-01-01', paymentAccountId: 'a1', whtForm: 'WHT_3' }, c)
    assert.deepEqual(c.calls[0], {
      rpc: 'pay_payment_preparation',
      args: { p_id: 'p1', p_pay_date: '2026-01-01', p_payment_account_id: 'a1', p_wht_form: 'WHT_3', p_slip_keys: null, p_approver: null },
    })
    const bad = fakeClient({ rpc: { pay_payment_preparation: { data: null, error: { message: 'โอนจ่ายแล้ว' } } } })
    await assert.rejects(payPaymentPreparation({ id: 'p1', payDate: 'd', paymentAccountId: 'a' }, bad), { message: 'โอนจ่ายแล้ว' })
  })

  it('voidPaymentPreparation maps args to p_id/p_reason and surfaces RPC errors', async () => {
    const c = fakeClient({ rpc: { void_payment_preparation: { data: { id: 'p1', status: 'ยกเลิก' }, error: null } } })
    assert.deepEqual(await voidPaymentPreparation({ id: 'p1', reason: 'ผิดยอด' }, c), { id: 'p1', status: 'ยกเลิก' })
    assert.deepEqual(c.calls[0], { rpc: 'void_payment_preparation', args: { p_id: 'p1', p_reason: 'ผิดยอด' } })
    const bad = fakeClient({ rpc: { void_payment_preparation: { data: null, error: { message: 'ยื่นแล้ว' } } } })
    await assert.rejects(voidPaymentPreparation({ id: 'p1', reason: 'x' }, bad), { message: 'ยื่นแล้ว' })
  })

  it('fetchPoExpense filters po_id and excludes cancelled', async () => {
    const c = fakeClient({ expenses: { data: [{ id: 'e1' }], error: null } })
    assert.deepEqual(await fetchPoExpense('po1', c), { id: 'e1' })
    const ops = c.calls[0].ops
    assert.ok(ops.some((o) => o[0] === 'eq' && o[1] === 'po_id' && o[2] === 'po1'))
    assert.ok(ops.some((o) => o[0] === 'neq' && o[1] === 'status' && o[2] === 'ยกเลิก'))
    assert.equal(await fetchPoExpense('po2', fakeClient()), null)
  })

  it('cancelExpenseDoc reverses payments of a paid EXP, but leaves a PO-linked one to cancel_expense', async () => {
    const c = fakeClient()
    await cancelExpenseDoc({ id: 'e1', po_id: null }, 40, 'x', c)
    await cancelExpenseDoc({ id: 'e2', po_id: null }, 0, 'x', c)
    await cancelExpenseDoc({ id: 'e3', po_id: 'po1' }, 40, 'x', c)
    assert.deepEqual(c.calls.map((k) => k.rpc), ['set_expense_status', 'cancel_expense', 'cancel_expense'])
    assert.equal(c.calls[0].args.p_status, 'ยกเลิก')
  })

  it('fetchExpense uses PO payments when linked, EXP otherwise', async () => {
    const linked = fakeClient({ expenses: { data: [{ id: 'e1', po_id: 'po1' }], error: null } })
    await fetchExpense('e1', linked)
    const pay = linked.calls.find((x) => x.table === 'payment_transactions').ops
    assert.ok(pay.some((o) => o[0] === 'in' && o[1] === 'document_type' && o[2].join() === 'PO,EXP'))
    assert.ok(pay.some((o) => o[0] === 'eq' && o[1] === 'document_id' && o[2] === 'po1'))
    await assert.rejects(fetchExpense('x', fakeClient()), /ไม่พบ/)
  })

  it('fetchExpense keeps the repayment of an advance apart from the payments', async () => {
    const c = fakeClient({ expenses: { data: [{ id: 'e1', reimbursement_status: 'คืนเงินแล้ว' }], error: null } })
    await fetchExpense('e1', c)
    const [pay, repay] = c.calls.filter((x) => x.table === 'payment_transactions').map((x) => x.ops)
    assert.ok(pay.some((o) => o[0] === 'in' && o[2].join() === 'EXP'))
    assert.ok(repay.some((o) => o[0] === 'eq' && o[2] === 'advance_reimburse'))
  })

  it('buildExpenseFromPo maps header and items', () => {
    const { header, items } = buildExpenseFromPo(
      { id: 'po1', po_no: 'PO-1', project_id: 'p', quotation_id: 'q', vendor_id: 'v', contact_id: 'c', tax_type: 'vat_included' },
      [{ item_name: 'x', quantity: 2, unit: 'ea', unit_price: 10, extra: 1 }]
    )
    assert.equal(header.reference_no, 'PO-1')
    assert.deepEqual(
      [header.po_id, header.project_id, header.quotation_id, header.vendor_id, header.contact_id, header.tax_type],
      ['po1', 'p', 'q', 'v', 'c', 'vat_included']
    )
    assert.deepEqual(items, [{ item_name: 'x', quantity: 2, unit: 'ea', unit_price: 10, discount_percent: 0, account_code: '' }])
  })

  it('buildExpenseFromPo defaults tax_type to vat_excluded', () => {
    assert.equal(buildExpenseFromPo({ id: 'po1', po_no: 'PO-2' }, []).header.tax_type, 'vat_excluded')
  })

  it('previewPaymentWht: 3 installments sum exactly to WHT total', () => {
    const total = 1000, wht = 1000
    let paid = 0, whtPaid = 0
    for (const amt of [300, 300, 400]) {
      whtPaid += previewPaymentWht({ payAmount: amt, totalAmount: total, whtTotal: wht, whtPaidSoFar: whtPaid, paidSoFar: paid })
      paid += amt
    }
    assert.equal(Math.round(whtPaid * 100), 100000)
  })

  it('previewPaymentWht: odd split sums exactly; full single payment = whole WHT; never negative', () => {
    let paid = 0, whtPaid = 0
    for (const amt of [333.33, 333.33, 333.34]) {
      whtPaid += previewPaymentWht({ payAmount: amt, totalAmount: 1000, whtTotal: 30.01, whtPaidSoFar: whtPaid, paidSoFar: paid })
      paid += amt
    }
    assert.equal(Math.round(whtPaid * 100), 3001)
    assert.equal(previewPaymentWht({ payAmount: 1000, totalAmount: 1000, whtTotal: 30 }), 30)
    assert.equal(previewPaymentWht({ payAmount: 500, totalAmount: 1000, whtTotal: 30, whtPaidSoFar: 40 }), 0)
    assert.equal(previewPaymentWht({ payAmount: 1000, totalAmount: 1000, whtTotal: 30, whtPaidSoFar: 40 }), 0)
  })
})

describe('savePaymentSchedule contractor trade', () => {
  it('sends contractor_trade only for contractor payments', async () => {
    const c = fakeClient()
    await savePaymentSchedule('e1', { channel: 'contractor', contractorTrade: 'โซล่าเซลล์' }, c)
    assert.deepEqual(c.calls[0].ops[0], ['update', { pay_reminder: 'contractor', contractor_trade: 'โซล่าเซลล์' }])
    const t = fakeClient()
    await savePaymentSchedule('e2', { channel: 'transfer', contractorTrade: 'โยธา' }, t)
    assert.deepEqual(t.calls[0].ops[0], ['update', { pay_reminder: 'transfer' }])
  })
})

describe('savePaymentSchedule payee fields', () => {
  it('sends bank and billing date only when filled', async () => {
    const c = fakeClient()
    await savePaymentSchedule('e1', { channel: 'transfer', payee: { payee_bank_name: ' กสิกร ', payee_bank_account_no: '', billing_date: '2026-12-01' } }, c)
    assert.deepEqual(c.calls[0].ops[0], ['update', { pay_reminder: 'transfer', payee_bank_name: 'กสิกร', billing_date: '2026-12-01' }])
  })
})

describe('savePaymentSchedule rows', () => {
  it('replaces the instalments in one database call and passes its error on', async () => {
    const c = fakeClient()
    await savePaymentSchedule('e1', { channel: 'transfer', rows: [{ due_date: '2026-12-01', amount: '50', note: '' }] }, c)
    assert.deepEqual(c.calls.filter((x) => x.rpc), [{ rpc: 'replace_expense_schedule', args: { p_expense_id: 'e1', p_rows: [{ due_date: '2026-12-01', amount: 50, note: null }] } }])
    assert.ok(!c.calls.some((x) => x.table === 'expense_payment_schedules'))
    const bad = fakeClient({ rpc: { replace_expense_schedule: { data: null, error: { message: 'boom' } } } })
    await assert.rejects(savePaymentSchedule('e1', { channel: 'transfer', rows: [] }, bad), /boom/)
  })
})
