import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Saving an edit replaces the stored items, so a form whose items failed to load must refuse to save.
const forms = [
  ['src/pages/boq/BOQForm.jsx', 'loadErrorOf(bRes, itemsRes)'],
  ['src/pages/purchasing/POForm.jsx', 'loadErrorOf(a, b)'],
  ['src/pages/purchasing/PRForm.jsx', 'loadErrorOf(a, b)'],
  ['src/pages/quotations/QuotationForm.jsx', 'loadErrorOf(qRes, itRes, planRes)'],
]

for (const [file, source] of forms) {
  test(`${file} refuses to save when the saved document did not load in full`, () => {
    const code = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
    assert.ok(code.includes(`setSourceError(${source})`), 'load errors of the header and items are recorded')
    const save = code.slice(code.indexOf('async function save('))
    const guard = save.search(/if \(sourceError\) \{\s*setError\([^\n]*\n(?:\s*window\.scrollTo[^\n]*\n)?\s*return\s*\}/)
    assert.ok(guard > 0, 'save() returns early on sourceError')
    assert.ok(guard < save.indexOf('setBusy(true)'), 'the guard runs before any write')
  })
}
