import { test } from 'node:test'
import assert from 'node:assert/strict'
import { poActionsFromLinks, prActions } from '../src/lib/purchasingFlow.js'

test('PO: links not loaded yet -> no destructive buttons', () => {
  assert.deepEqual(poActionsFromLinks({ status: 'open' }, null), { canDelete: false, canCancel: false })
})

test('PO: no links, no deposit -> delete and cancel', () => {
  assert.deepEqual(poActionsFromLinks({ status: 'open' }, []), { canDelete: true, canCancel: true })
})

test('PO: partially received (GR link) -> cancel only (PO2026-0033 case)', () => {
  const links = [{ doc_type: 'GR', doc_no: 'RI-1', status: null }]
  assert.deepEqual(poActionsFromLinks({ status: 'partial' }, links), { canDelete: false, canCancel: true })
})

test('PO: paid (PV link) or deposit -> neither', () => {
  assert.deepEqual(poActionsFromLinks({ status: 'open' }, [{ doc_type: 'PV' }]), { canDelete: false, canCancel: false })
  assert.deepEqual(poActionsFromLinks({ status: 'open', deposit_paid_amount: 500 }, []), { canDelete: false, canCancel: false })
})

test('PO: cancelled with no links -> delete only', () => {
  assert.deepEqual(poActionsFromLinks({ status: 'cancelled' }, []), { canDelete: true, canCancel: false })
})

test('PR: no PO -> delete and cancel; only cancelled POs -> cancel only; live PO -> neither', () => {
  assert.deepEqual(prActions({ status: 'pending' }, []), { canDelete: true, canCancel: true })
  assert.deepEqual(prActions({ status: 'pending' }, [{ status: 'cancelled' }]), { canDelete: false, canCancel: true })
  assert.deepEqual(prActions({ status: 'ordered' }, [{ status: 'cancelled' }, { status: 'open' }]), { canDelete: false, canCancel: false })
  assert.deepEqual(prActions({ status: 'cancelled' }, []), { canDelete: true, canCancel: false })
})
