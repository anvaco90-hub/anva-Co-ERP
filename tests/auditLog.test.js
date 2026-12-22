import test from 'node:test'
import assert from 'node:assert/strict'
import { describeAuditChange } from '../src/lib/auditLog.js'

test('UPDATE lists changed keys only, ignoring updated_at', () => {
  assert.deepEqual(
    describeAuditChange({ action: 'UPDATE', old_row: { a: 1, updated_at: 'x' }, new_row: { a: 2, updated_at: 'y' } }),
    [{ field: 'a', from: 1, to: 2 }],
  )
})
test('INSERT returns empty', () => {
  assert.deepEqual(describeAuditChange({ action: 'INSERT', old_row: null, new_row: { a: 1 } }), [])
})
test('DELETE returns empty', () => {
  assert.deepEqual(describeAuditChange({ action: 'DELETE', old_row: { a: 1 }, new_row: null }), [])
})
test('UPDATE ignores updated_by, compares nested values, reports added/removed keys', () => {
  assert.deepEqual(
    describeAuditChange({
      action: 'UPDATE',
      old_row: { updated_by: 'u1', tags: [1, 2], gone: 'x', same: { k: 1 } },
      new_row: { updated_by: 'u2', tags: [1, 3], added: 5, same: { k: 1 } },
    }),
    [
      { field: 'tags', from: [1, 2], to: [1, 3] },
      { field: 'gone', from: 'x', to: undefined },
      { field: 'added', from: undefined, to: 5 },
    ],
  )
})
test('UPDATE with null rows (old RPC log, empty diff) returns empty', () => {
  assert.deepEqual(describeAuditChange({ action: 'UPDATE', old_row: null, new_row: null }), [])
})
