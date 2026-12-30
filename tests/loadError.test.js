import test from 'node:test'
import assert from 'node:assert/strict'
import { loadErrorOf } from '../src/lib/loadError.js'

test('reports the first failed result, and nothing when all loaded', () => {
  assert.equal(loadErrorOf({ data: [] }, { data: [], error: null }), '')
  assert.equal(loadErrorOf({ data: [] }, { error: { message: 'Failed to fetch' } }, { error: { message: 'x' } }), 'Failed to fetch')
  assert.equal(loadErrorOf(undefined, null), '')
})
