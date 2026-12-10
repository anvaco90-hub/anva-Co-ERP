import test from 'node:test'
import assert from 'node:assert/strict'
import { loadDocumentChain } from '../src/lib/documentChainData.js'

const throwingClient = { from: () => { throw new Error('no query expected') } }

test('without a source quotation, the PR page POs are used as given and nothing is queried', async () => {
  const pr = { id: 'pr1', status: 'ordered' }
  const known = [{ id: 'po1', po_no: 'PO-1', pr_id: 'pr1', status: 'open' }]
  const out = await loadDocumentChain({ pr, po: null, knownPos: known }, throwingClient)
  assert.equal(out.quotation, null)
  assert.deepEqual(out.prs, [pr])
  assert.deepEqual(out.pos.map((p) => p.id), ['po1'])
})
