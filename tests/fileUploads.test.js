import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { onRequestPost as uploadUrl } from '../functions/api/files/upload-url.js'
import { onRequestPost as viewUrls } from '../functions/api/files/view-urls.js'
import { WRITE_ROLES } from '../src/lib/permissions.js'

const env = {
  R2_ACCOUNT_ID: 'x', R2_ACCESS_KEY_ID: 'x', R2_SECRET_ACCESS_KEY: 'x', R2_BUCKET: 'b',
  SUPABASE_URL: 'https://stub', SUPABASE_ANON_KEY: 'x',
}
const OFFICE = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
}

// Real handlers; only the get_my_role lookup is stubbed. Signing is local, nothing reaches R2.
async function call(t, handler, role, body) {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(role), { status: 200 }))
  const request = new Request('https://stub/', {
    method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body),
  })
  const res = await handler({ request, env })
  return { status: res.status, data: await res.json() }
}
const upload = (t, role, kind, name = 'a.jpg', contentType = 'image/jpeg') =>
  call(t, uploadUrl, role, { kind, name, contentType, size: 10 })

// A role that may edit the document but not upload its file gets a 403 that localhost never shows.
test('every role that can edit a document can upload its files', async (t) => {
  const uses = {
    quotations: ['quotations', 'purchasing'],
    'delivery-notes': ['expenses', 'accounting'],
    'company-assets': ['accounting'],
  }
  for (const [kind, modules] of Object.entries(uses)) {
    for (const role of new Set(['admin', ...modules.flatMap((m) => WRITE_ROLES[m])])) {
      assert.equal((await upload(t, role, kind)).status, 200, `${role} uploads ${kind}`)
    }
  }
})

test('every role can see asset photos, since the asset page is open to every role', async (t) => {
  const { data: { key } } = await upload(t, 'admin', 'company-assets')
  for (const role of ['admin', 'management', 'accounting', 'purchasing', 'store']) {
    assert.ok((await call(t, viewUrls, role, { keys: [key] })).data.urls[key], role)
  }
})

test('quotations accept Excel and Word, and the stored file can be opened', async (t) => {
  for (const [ext, type] of Object.entries(OFFICE)) {
    const { status, data } = await upload(t, 'admin', 'quotations', `boq.${ext}`, type)
    assert.equal(status, 200, ext)
    assert.ok(data.key.endsWith(`.${ext}`), data.key)
    assert.ok((await call(t, viewUrls, 'admin', { keys: [data.key] })).data.urls[data.key], ext)
  }
  assert.equal((await upload(t, 'admin', 'items', 'a.xlsx', OFFICE.xlsx)).status, 400)
})

test('the browser-side type check lets the same Office files through', () => {
  const src = readFileSync(new URL('../src/lib/files.js', import.meta.url), 'utf8')
  for (const type of Object.values(OFFICE)) assert.ok(src.includes(type), type)
})

// Files belong in R2. A base64 copy in a table fills the database, and again in audit_log on every edit.
test('no page turns a file into base64', () => {
  const root = new URL('../src/', import.meta.url)
  const hits = readdirSync(root, { recursive: true })
    .filter((f) => /\.jsx?$/.test(f))
    .filter((f) => readFileSync(new URL(f.replaceAll('\\', '/'), root), 'utf8').includes('readAsDataURL'))
  assert.deepEqual(hits, [])
})
