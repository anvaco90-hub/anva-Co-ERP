import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isDocumentFile, isFileUnused } from '../src/lib/fileUsage.js'

// rows: the table after the save. failOn: a column whose count query fails.
const db = (rows, failOn) => ({
  from: () => ({
    select: () => ({
      eq: async (col, key) =>
        col === failOn
          ? { count: null, error: { message: 'network' } }
          : { count: rows.filter((r) => r[col] === key).length, error: null },
    }),
  }),
})
const COLS = ['signature_url', 'attachment_url']

test('a replaced file that no row uses may be deleted', async () => {
  assert.equal(await isFileUnused(db([{ attachment_url: 'new' }]), 'quotations', COLS, 'old'), true)
})

test('a file still used by a copied record is kept', async () => {
  assert.equal(await isFileUnused(db([{ image_url: 'new' }, { image_url: 'old' }]), 'company_assets', ['image_url'], 'old'), false)
})

test('a file used through another column is kept', async () => {
  assert.equal(await isFileUnused(db([{ signature_url: 'old' }]), 'quotations', COLS, 'old'), false)
})

test('a file is kept when the check itself fails or gives no count', async () => {
  assert.equal(await isFileUnused(db([], 'attachment_url'), 'quotations', COLS, 'old'), false)
  const noCount = { from: () => ({ select: () => ({ eq: async () => ({ count: null, error: null }) }) }) }
  assert.equal(await isFileUnused(noCount, 'quotations', COLS, 'old'), false)
})

test('PDF and Office files are not shown as pictures', () => {
  for (const key of ['quotations/2026-12/a.pdf', 'a.PDF', 'https://x/a.pdf?token=1', 'a.xlsx', 'a.xls', 'a.docx', 'a.doc', 'data:application/pdf;base64,AA']) {
    assert.equal(isDocumentFile(key), true, key)
  }
  for (const key of ['a.jpg', 'a.pdf.png', 'data:image/png;base64,AA', '', null]) assert.equal(isDocumentFile(key), false, String(key))
})
