import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRdPrepContent } from '../src/lib/accounting.js'

const row = { documentNo: 'WT1', date: '2026-12-01', name: 'บริษัท ข', taxId: '0105566012345', branchCode: '00002', address: '2 ถนน', incomeType: 'ค่าเช่า', base: 100, rate: 5, wht: 5, condition: 2, missing: [] }

test('one line per record with payee, address, branch and condition', () => {
  assert.equal(buildRdPrepContent([row]), '﻿1|0105566012345|00002|บริษัท ข|2 ถนน|20261201|ค่าเช่า|5.00|100.00|5.00|2\r\n')
})

test('separators and line breaks inside text do not split the record', () => {
  const out = buildRdPrepContent([{ ...row, name: 'ก|ข\r\nค', address: '1\nซอย|2' }])
  assert.equal(out.trimEnd().split('\r\n').length, 1)
  assert.equal(out.split('|').length, 11)
})

test('a record with missing payee data stops the file and names the document', () => {
  assert.throws(() => buildRdPrepContent([row, { ...row, documentNo: 'WT9', missing: ['ที่อยู่'] }]), /WT9.*ที่อยู่/)
})
