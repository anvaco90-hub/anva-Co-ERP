import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { digitsInput, normalizeTaxIdInput } from '../src/lib/taxId.js'

describe('normalizeTaxIdInput', () => {
  it('keeps only digits', () => assert.equal(normalizeTaxIdInput('12ab34 x'), '1234'))
  it('cuts at 13', () => assert.equal(normalizeTaxIdInput('12345678901234567'), '1234567890123'))
  it('accepts pasted 1-2345-67890-12-3', () => assert.equal(normalizeTaxIdInput('1-2345-67890-12-3'), '1234567890123'))
  it('empty stays empty', () => {
    assert.equal(normalizeTaxIdInput(''), '')
    assert.equal(normalizeTaxIdInput(null), '')
  })
})

it('digitsInput keeps 10 digits of a phone, pasted with or without dashes', () => {
  assert.equal(digitsInput('081-234-5678', 10), '0812345678')
  assert.equal(digitsInput('08123456789999', 10), '0812345678')
})
