import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h, Fragment } from 'react'
import { optionLook } from '../src/lib/optionLook.js'
import { readOptions, splitSelectClass } from '../src/lib/selectOptions.js'

const kind = (label, opts) => optionLook(label, opts).kind

test('dropdown choices get the icon and colour of their meaning', () => {
  assert.equal(kind('ทุกสถานะ'), 'all')
  assert.equal(kind('ทั้งปี'), 'all')
  assert.equal(kind('ยกเลิก'), 'bad')
  assert.equal(kind('เกินกำหนดส่งมอบ (2)'), 'bad')
  assert.equal(kind('ใกล้ครบกำหนด 7 วัน (1)'), 'soon')
  assert.equal(kind('รอรับของ'), 'soon')
  assert.equal(kind('ยังไม่ยื่น'), 'soon')
  assert.equal(kind('จ่ายแล้ว'), 'done')
  assert.equal(kind('ส่งมอบครบแล้ว (3)'), 'done')
  // a date basis is not a finished state
  assert.equal(kind('วันครบกำหนด'), 'date')
  assert.equal(kind('ธันวาคม'), 'date')
  assert.equal(kind('พ.ศ. 2569 (ปัจจุบัน)'), 'date')
  assert.equal(kind('นิติบุคคล'), 'company')
  assert.equal(kind('บุคคลธรรมดา'), 'person')
  assert.equal(kind('อะไรก็ได้'), 'other')
})

test('sort choices are read by what they sort on, not as statuses', () => {
  assert.equal(kind('วันที่ครบกำหนด (ใกล้ → ไกล)', { sort: true }), 'date')
  assert.equal(kind('ชื่อ (ก-ฮ)', { sort: true }), 'name')
  assert.equal(kind('คงเหลือ (น้อย → มาก)', { sort: true }), 'number')
})

test('store choices are told apart by icon and colour', () => {
  assert.deepEqual(['รับเข้าสโตร์', 'ปรับปรุงสต็อก', 'ยกมา'].map((l) => kind(l)), ['receive', 'adjust', 'opening'])
  assert.deepEqual(['คืนของ (3)', 'ตัดชำรุด (1)', 'ค้างคืน (2)'].map((l) => kind(l)), ['returned', 'damaged', 'soon'])
  assert.deepEqual(['7 วันล่าสุด', 'ช่วงวันที่', 'รายปี'].map((l) => kind(l)), ['date', 'date', 'date'])
})

test('money accounts are told apart', () => {
  assert.equal(kind('ธนาคารกสิกรไทย (1110-02)'), 'bank')
  assert.equal(kind('โอนเงินผ่านธนาคาร'), 'bank')
  assert.equal(kind('เงินสดย่อย (1120-01)'), 'cash')
})

test('names that only contain a status syllable stay neutral', () => {
  assert.equal(kind('บุญรอด ใจดี'), 'other')
  assert.equal(kind('โครงการรอบเมือง'), 'other')
  assert.equal(kind('งานครอบหลังคา'), 'other')
})

test('a select reads its <option> children like the browser does', () => {
  const list = readOptions([
    h('option', { key: 'a', value: '' }, '-- เลือก --'),
    false,
    h(Fragment, { key: 'f' }, h('option', { value: 7 }, 'ปี ', 2569), h('option', null, 'ฝ่ายช่าง')),
    h('optgroup', { key: 'g', label: 'ธนาคาร' }, [h('option', { key: 'x', value: 'x', disabled: true }, 'KBANK')]),
  ])
  assert.deepEqual(list, [
    { value: '', label: '-- เลือก --', disabled: false, group: '' },
    { value: '7', label: 'ปี 2569', disabled: false, group: '' },
    { value: 'ฝ่ายช่าง', label: 'ฝ่ายช่าง', disabled: false, group: '' },
    { value: 'x', label: 'KBANK', disabled: true, group: 'ธนาคาร' },
  ])
})

test('width and margin classes go to the wrapper, the rest to the button', () => {
  assert.deepEqual(splitSelectClass('erp-field !w-auto min-w-[14rem] flex-1 !py-1 mt-1'), {
    box: '!w-auto min-w-[14rem] flex-1 mt-1',
    field: 'erp-field !py-1 w-full',
  })
})
