import test from 'node:test'
import assert from 'node:assert/strict'
import * as salesDocuments from '../src/lib/salesDocuments.js'

const pick = (rows, id, docType = 'BL') => salesDocuments.pickDocJournal(rows, docType, id)

// rows come newest first, as the page loads them
const own = { entry_no: 'JV-1', reference_type: 'INV', reference_id: 'bl1', description: 'ตั้งลูกหนี้การค้าและบันทึกรายได้ตามใบแจ้งหนี้ BL1' }
const receipt = { entry_no: 'JV-2', reference_type: 'RC', reference_id: 'iv1', description: 'รับชำระเงินตามใบเสร็จ IV1 (ใบแจ้งหนี้ BL1)' }
const reversal = { entry_no: 'JV-3', reference_type: 'INV', reference_id: 'bl1', description: 'กลับรายการ ตั้งลูกหนี้การค้าและบันทึกรายได้ตามใบแจ้งหนี้ BL1' }

test('a paid or cancelled BL shows its own journal, not the receipt or the reversal', () => {
  assert.equal(pick([receipt, own], 'bl1')?.entry_no, 'JV-1')
  assert.equal(pick([reversal, receipt, own], 'bl1')?.entry_no, 'JV-1')
})

// creditNoteAccounting.js stores the invoice id, not the credit note id, as the reference
const creditNote = { entry_no: 'JV-CN', reference_type: 'CN', reference_id: 'bl1', description: 'ใบลดหนี้ CN1 (อ้างอิง BL1): ราคาผิด' }

test('a credit note journal that points at the BL is shown on the credit note, not on the BL', () => {
  assert.equal(pick([creditNote, own], 'bl1')?.entry_no, 'JV-1')
  assert.equal(pick([creditNote], 'bl1'), null)
  assert.equal(pick([creditNote], 'cn1', 'CN')?.entry_no, 'JV-CN')
})

test('a receipt shows its own journal', () => {
  assert.equal(pick([receipt], 'iv1', 'INV')?.entry_no, 'JV-2')
})

test('a journal posted again after an edit wins over the older one', () => {
  assert.equal(pick([{ ...own, entry_no: 'JV-4' }, reversal, own], 'bl1')?.entry_no, 'JV-4')
})

test('without an own journal: an unlinked one that names the document, never another document\'s', () => {
  assert.equal(pick([receipt, { ...own, reference_id: null }], 'bl1')?.entry_no, 'JV-1')
  assert.equal(pick([receipt], 'bl1'), null)
  assert.equal(pick(null, 'bl1'), null)
})
