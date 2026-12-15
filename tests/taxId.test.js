import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeTaxIdInput } from '../src/lib/taxId.js'

describe('normalizeTaxIdInput', () => {
  it('keeps only digits', () => assert.equal(normalizeTaxIdInput('12ab34 x'), '1234'))
  it('cuts at 13', () => assert.equal(normalizeTaxIdInput('12345678901234567'), '1234567890123'))
  it('accepts pasted 1-2345-67890-12-3', () => assert.equal(normalizeTaxIdInput('1-2345-67890-12-3'), '1234567890123'))
  it('empty stays empty', () => {
    assert.equal(normalizeTaxIdInput(''), '')
    assert.equal(normalizeTaxIdInput(null), '')
  })
})
