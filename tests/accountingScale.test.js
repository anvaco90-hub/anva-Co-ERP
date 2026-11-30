import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  thaiBahtText,
  getThaiDigitScale,
  formatWithCommas,
  parseNumberFromCommas,
} from '../src/lib/accounting.js'

describe('Thai Baht Text & Digit Scale Helpers (src/lib/accounting.js)', () => {
  it('converts exact amounts to correct Thai Baht text', () => {
    assert.equal(thaiBahtText(0), 'ศูนย์บาทถ้วน')
    assert.equal(thaiBahtText('0.00'), 'ศูนย์บาทถ้วน')
    assert.equal(thaiBahtText(1), 'หนึ่งบาทถ้วน')
    assert.equal(thaiBahtText(11), 'สิบเอ็ดบาทถ้วน')
    assert.equal(thaiBahtText(21), 'ยี่สิบเอ็ดบาทถ้วน')
    assert.equal(thaiBahtText(101), 'หนึ่งร้อยเอ็ดบาทถ้วน')
    assert.equal(thaiBahtText(1000), 'หนึ่งพันบาทถ้วน')
    assert.equal(thaiBahtText(1001), 'หนึ่งพันเอ็ดบาทถ้วน')
    assert.equal(thaiBahtText(10000), 'หนึ่งหมื่นบาทถ้วน')
    assert.equal(thaiBahtText(100000), 'หนึ่งแสนบาทถ้วน')
    assert.equal(thaiBahtText(1000000), 'หนึ่งล้านบาทถ้วน')
    assert.equal(thaiBahtText(1000001), 'หนึ่งล้านเอ็ดบาทถ้วน')
    assert.equal(thaiBahtText(1234567.50), 'หนึ่งล้านสองแสนสามหมื่นสี่พันห้าร้อยหกสิบเจ็ดบาทห้าสิบสตางค์')
  })

  it('identifies exact scale names (หลักหน่วย, สิบ, ร้อย, พัน, หมื่น, แสน, ล้าน)', () => {
    assert.equal(getThaiDigitScale(0).scaleName, '0 บาท')
    assert.equal(getThaiDigitScale(5).scaleName, 'หลักหน่วย')
    assert.equal(getThaiDigitScale(50).scaleName, 'หลักสิบ')
    assert.equal(getThaiDigitScale(500).scaleName, 'หลักร้อย')
    assert.equal(getThaiDigitScale(5000).scaleName, 'หลักพัน')
    assert.equal(getThaiDigitScale(50000).scaleName, 'หลักหมื่น')
    assert.equal(getThaiDigitScale(100000).scaleName, 'หลักแสน')
    assert.equal(getThaiDigitScale(500000).scaleName, 'หลักแสน')
    assert.equal(getThaiDigitScale(1000000).scaleName, 'หลักล้าน')
    assert.equal(getThaiDigitScale(15000000).scaleName, 'หลักสิบล้าน')
    assert.equal(getThaiDigitScale(150000000).scaleName, 'หลักร้อยล้าน')
  })

  it('formats with commas and parses correctly', () => {
    assert.equal(formatWithCommas('100000'), '100,000')
    assert.equal(formatWithCommas('100000.50'), '100,000.50')
    assert.equal(formatWithCommas('12345678.9'), '12,345,678.9')
    assert.equal(parseNumberFromCommas('100,000.50'), '100000.50')
  })
})
