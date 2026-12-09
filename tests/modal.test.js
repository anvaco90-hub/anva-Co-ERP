import test from 'node:test'
import assert from 'node:assert/strict'
import { shouldCloseOnKey } from '../src/lib/modal.js'

const ev = (key, inField = false, defaultPrevented = false) => ({
  key,
  defaultPrevented,
  target: { closest: () => (inField ? {} : null) },
})

test('Esc closes the top modal when focus is outside a field', () => {
  assert.equal(shouldCloseOnKey(ev('Escape'), true), true)
})

test('Esc never closes a modal under another modal, from inside a field, or after a handler consumed it', () => {
  assert.equal(shouldCloseOnKey(ev('Escape'), false), false)
  assert.equal(shouldCloseOnKey(ev('Escape', true), true), false)
  assert.equal(shouldCloseOnKey(ev('Escape', false, true), true), false)
  assert.equal(shouldCloseOnKey(ev('Enter'), true), false)
})
