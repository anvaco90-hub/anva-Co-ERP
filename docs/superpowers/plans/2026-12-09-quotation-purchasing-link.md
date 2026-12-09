# Quotation to Purchasing Link Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep QT, PR and PO connected, and show one 8-step chart on all three pages.

**Architecture:** Pure functions in `src/lib` decide the PR gate, the form rules and the 8 step states. One component draws the chart. A thin loader feeds it on the PR and PO pages.

**Tech Stack:** React 18, Vite, Tailwind, Supabase JS, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-09-quotation-purchasing-link-design.md`

## Global Constraints

- No database change, no migration, no new dependency.
- Never commit, push or open a PR. The user does all git. Each task ends with tests, not a commit.
- Nothing is blocked from saving. A missing PR is a warning only.
- Stock issue and billing still need customer approval.
- Reuse `SearchableSelect`, `confirmDialog`, `toast` and the card classes already in `QuotationDetail.jsx`. Keep dark mode classes.
- UI text is Thai.
- Do not delete or shorten comments you were not asked to change.
- Keep `computeQuotationWorkflow`, `computeProcurementFlow` and `CompactProcurementSteps`; other pages and tests use them.

## Review Focus

- A QT partly issued from stock: the PR opened from it asks only for what is still short (Task 1).
- A QT that already has a direct PO: the PR opened from it does not ask for those items again (Task 1).
- A PR whose QT cannot be found (deleted, or only a number in the notes): the page still shows the PR and its POs (Task 3).
- Changing the project after choosing a QT: no PR is left linked to another project's QT (Task 2).
- Saving the link fails after the PR exists: the user lands on the PR page with an error, so a second save cannot duplicate it (Task 5, checked by hand).

## File Structure

| File | Role |
|---|---|
| `src/lib/quotationStockCheck.js` | add PR gate, ordered-item list, delivery progress |
| `src/lib/prQuotationLink.js` (new) | PR form QT rules, PO warning rule |
| `src/lib/documentChain.js` (new) | 8 step states, pure |
| `src/lib/documentChainData.js` (new) | loads data for PR and PO pages |
| `src/components/common/DocumentChain.jsx` (new) | draws the chart |
| `src/components/purchasing/PurchasingDocumentChain.jsx` (new) | PR and PO page wrapper |
| `QuotationDetail.jsx`, `PRDetail.jsx`, `PODetail.jsx`, `PRForm.jsx`, `POForm.jsx` | callers |
| `src/components/purchasing/ProcurementWorkflowStepper.jsx` | remove the default export only |

---

Before Task 1, run `anthropic-skills:erp-workflow-guard`.

### Task 1: PR gate and ordered-item helpers

**Files:**
- Modify: `src/lib/quotationStockCheck.js`
- Test: `tests/quotationStockCheck.test.js`

**Interfaces:**
- Produces:
  - `canRequestPurchase(quotation): boolean`
  - `listOrderedItems(linkedDocs: {prs, pos}): Array<item & {pr_no}>` (active PO lines labelled with `po_no`, plus lines of active PRs that have no PO)
  - `computeDeliveryProgress(items, stockRows): {totalOrdered, totalIssued, totalRemaining, isPartialDelivered}`
  - `computeQuotationShortfall({ quotation, items, boqItems = [], inventoryItems, linkedDocs }): { stockRows, stockSummary, prCoverage }`, the only place that chains `buildIssuedQtyByItemId`, `checkQuotationStock`, `summarizeQuotationStock`, `buildShortfallPrItems` (mode `cost_baseline`), `listOrderedItems` and `summarizeQuotationPrCoverage`

- [ ] **Step 1: Write the failing tests**

```js
test('canRequestPurchase does not wait for approval but closes dead quotations', () => {
  for (const status of ['draft', 'sent', 'approved']) assert.equal(canRequestPurchase({ status }), true)
  for (const status of ['rejected', 'expired', 'cancelled']) assert.equal(canRequestPurchase({ status }), false)
  assert.equal(canRequestPurchase(null), false)
})

test('listOrderedItems counts direct POs and unordered PRs once', () => {
  const rows = listOrderedItems({
    pos: [
      { id: 'po1', po_no: 'PO1', pr_id: 'pr1', status: 'open', purchase_order_items: [{ item_name: 'A', quantity: 1 }] },
      { id: 'po2', po_no: 'PO2', pr_id: null, status: 'open', purchase_order_items: [{ item_name: 'B', quantity: 2 }] },
      { id: 'po3', po_no: 'PO3', status: 'cancelled', purchase_order_items: [{ item_name: 'C', quantity: 9 }] },
    ],
    prs: [
      { id: 'pr1', pr_no: 'PR1', status: 'ordered', purchase_requisition_items: [{ item_name: 'A', quantity: 1 }] },
      { id: 'pr2', pr_no: 'PR2', status: 'pending', purchase_requisition_items: [{ item_name: 'D', quantity: 3 }] },
    ],
  })
  assert.deepEqual(rows.map((r) => [r.item_name, r.pr_no]), [['A', 'PO1'], ['B', 'PO2'], ['D', 'PR2']])
})

test('computeDeliveryProgress skips services and caps issued at ordered', () => {
  const p = computeDeliveryProgress(
    [{ quantity: 5 }, { quantity: 1 }, { quantity: 2 }],
    [{ status: 'enough', alreadyIssued: 4 }, { status: 'service' }, { status: 'enough', alreadyIssued: 9 }]
  )
  assert.deepEqual(p, { totalOrdered: 7, totalIssued: 6, totalRemaining: 1, isPartialDelivered: true })
})
```

```js
test('shortfall subtracts issued stock and direct PO lines', () => {
  const { prCoverage } = computeQuotationShortfall({
    quotation: { id: 'q1' },
    items: [{ item_id: 'i1', item_name: 'A', quantity: 5 }, { item_id: 'i2', item_name: 'B', quantity: 2 }],
    inventoryItems: [{ id: 'i1', item_name: 'A', qty_on_hand: 0 }, { id: 'i2', item_name: 'B', qty_on_hand: 0 }],
    linkedDocs: {
      issues: [{ stock_issue_items: [{ item_id: 'i1', quantity: 4 }] }],
      pos: [{ id: 'po1', po_no: 'PO1', pr_id: null, status: 'open', purchase_order_items: [{ item_name: 'B', quantity: 2 }] }],
      prs: [],
    },
  })
  assert.deepEqual(prCoverage.uncoveredItems.map((i) => [i.item_name, Number(i.quantity)]), [['A', 1]])
})
```

- [ ] **Step 2: Run** `node --test tests/quotationStockCheck.test.js`. Expected: FAIL, missing exports.
- [ ] **Step 3: Implement the four functions.** Move the logic from `QuotationDetail.jsx` (`prCoverage` memo, `deliveryProgress`). `canCreatePrFromQuotation` stays unchanged: it is the approval gate.
- [ ] **Step 4: Run the same command.** Expected: PASS.

---

### Task 2: Form rules

**Files:**
- Create: `src/lib/prQuotationLink.js`
- Test: `tests/prQuotationLink.test.js`

**Interfaces:**
- Consumes: `canRequestPurchase`, `canCreatePrFromQuotation` from `./quotationStockCheck.js`
- Produces:
  - `quotationChoices(quotations, projectId, selectedId): quotation[]`
  - `autoPickQuotation(quotations, projectId): quotation | null`
  - `keepQuotationOnProjectChange(quotation, projectId): boolean`
  - `stripQuotationNoteTag(notes): string`
  - `needsPrWarning({ isNew, hasPr, purchaseKind: 'office'|'other', hasProject, hasQuotation }): boolean`

- [ ] **Step 1: Write the failing tests**

```js
const qts = [
  { id: 'a', project_id: 'p1', status: 'approved' },
  { id: 'b', project_id: 'p1', status: 'draft' },
  { id: 'c', project_id: 'p2', status: 'rejected' },
  { id: 'd', project_id: null, status: 'sent' },
]
const ids = (rows) => rows.map((q) => q.id)

test('choices follow the project and hide dead quotations', () => {
  assert.deepEqual(ids(quotationChoices(qts, 'p1', '')), ['a', 'b'])
  assert.deepEqual(ids(quotationChoices(qts, '', '')), ['a', 'b', 'd'])
  assert.deepEqual(ids(quotationChoices(qts, 'p1', 'c')), ['a', 'b', 'c']) // saved link stays visible
})

test('auto pick needs exactly one approved quotation', () => {
  assert.equal(autoPickQuotation(qts, 'p1').id, 'a')
  assert.equal(autoPickQuotation([...qts, { id: 'e', project_id: 'p1', status: 'approved' }], 'p1'), null)
  assert.equal(autoPickQuotation(qts, ''), null)
})

test('a project change drops a quotation of another project', () => {
  assert.equal(keepQuotationOnProjectChange(qts[0], 'p2'), false)
  assert.equal(keepQuotationOnProjectChange(qts[0], 'p1'), true)
  assert.equal(keepQuotationOnProjectChange(qts[0], ''), true)
})

test('strips only the automatic reference line', () => {
  const notes = 'ด่วน\nอ้างอิงใบเสนอราคา: QT-P-202612-9432 (ขอซื้อเฉพาะส่วนที่ขาดจากสต็อก)\nส่งหน้างาน'
  assert.equal(stripQuotationNoteTag(notes), 'ด่วน\nส่งหน้างาน')
})

test('warns for a new PO without PR unless it is a plain office purchase', () => {
  const base = { isNew: true, hasPr: false, purchaseKind: 'other', hasProject: false, hasQuotation: false }
  assert.equal(needsPrWarning(base), true)
  assert.equal(needsPrWarning({ ...base, purchaseKind: 'office' }), false)
  assert.equal(needsPrWarning({ ...base, purchaseKind: 'office', hasProject: true }), true)
  assert.equal(needsPrWarning({ ...base, purchaseKind: 'office', hasQuotation: true }), true)
  assert.equal(needsPrWarning({ ...base, hasPr: true }), false)
  assert.equal(needsPrWarning({ ...base, isNew: false }), false)
})
```

- [ ] **Step 2: Run** `node --test tests/prQuotationLink.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** "Approved" means `canCreatePrFromQuotation`.
- [ ] **Step 4: Run.** Expected: PASS.

---

### Task 3: Step states

**Files:**
- Create: `src/lib/documentChain.js`
- Test: `tests/documentChain.test.js`

**Interfaces:**
- Consumes: `computeQuotationWorkflow`, `getCustomerApprovalDisplay` (`./salesFlowUtils.js`); `canRequestPurchase`, `computeDeliveryProgress` (`./quotationStockCheck.js`)
- Produces: `buildDocumentChain({ quotation, prs = [], pos = [], invoices = [], issues = [], items = [], stockRows = [], stockSummary = null, uncoveredCount = 0, currentId }): Step[]`
  - `Step = { key, num, title, state: 'done'|'active'|'pending'|'off', badge, detail, docs: [{ id, no, to, current }] }`
  - keys in order: `quote, sent, approved, pr, po, receive, deliver, ar`
  - `to`: `/quotations/:id`, `/purchasing/pr/:id`, `/purchasing/po/:id`

State rules (only active, non-cancelled documents count; call `computeQuotationWorkflow` for them and for step `ar`):

| Step | off | done | active | pending |
|---|---|---|---|---|
| quote | no QT: "ไม่มีใบเสนอราคา" | QT exists | | |
| sent | no QT | status is not `draft` | `draft` | |
| approved | no QT | approved | status `sent` | otherwise |
| pr | direct PO: "ไม่มี PR". No documents and no shortage: "ไม่ต้องสั่งซื้อ" | PRs exist and `uncoveredCount` is 0 | PRs with `uncoveredCount` > 0, or shortage and `canRequestPurchase` | shortage on a dead QT |
| po | no PR, no PO, no shortage: "ไม่ต้องสั่งซื้อ" | POs exist and every PR has a PO or status `ordered` | a PR waits for a PO: "รอเปิด PO" | otherwise |
| receive | same as `po` off | every PO received | POs exist, not all received | otherwise |
| deliver | no QT: "ไม่เกี่ยวข้อง" | nothing left to deliver and QT has material lines | approved and (issuable or an issue exists) | otherwise |
| ar | no QT: "ไม่เกี่ยวข้อง" | `step5State` is `done` | `billed`, `partial`, `ready` | otherwise |

Mark in code: `// shortcut: a partly ordered PR counts as done, compare line quantities if that misleads.`

- [ ] **Step 1: Write the failing tests**

```js
const state = (steps) => Object.fromEntries(steps.map((s) => [s.key, s.state]))
const qt = { id: 'q1', quotation_no: 'QT-1', status: 'approved' }
const pr = { id: 'pr1', pr_no: 'PR1', status: 'pending' }

test('no quotation greys the sales steps and keeps purchasing live', () => {
  const s = state(buildDocumentChain({ quotation: null, prs: [pr] }))
  assert.deepEqual([s.quote, s.sent, s.approved, s.deliver, s.ar], ['off', 'off', 'off', 'off', 'off'])
  assert.deepEqual([s.pr, s.po], ['done', 'active'])
})

test('enough stock skips purchasing and opens delivery', () => {
  const s = state(buildDocumentChain({
    quotation: qt,
    items: [{ quantity: 2 }],
    stockRows: [{ status: 'enough', alreadyIssued: 0, issueQty: 2 }],
    stockSummary: { totalChecked: 1, shortageCount: 0, issuableCount: 1 },
  }))
  assert.deepEqual([s.pr, s.po, s.receive, s.deliver], ['off', 'off', 'off', 'active'])
})

test('a PR without a PO waits at the PO step', () => {
  const steps = buildDocumentChain({ quotation: qt, prs: [pr], uncoveredCount: 0, currentId: 'pr1' })
  assert.equal(state(steps).po, 'active')
  assert.equal(steps.find((x) => x.key === 'po').badge, 'รอเปิด PO')
  assert.deepEqual(steps.find((x) => x.key === 'pr').docs, [{ id: 'pr1', no: 'PR1', to: '/purchasing/pr/pr1', current: true }])
})

test('partial receipt keeps the receive step active', () => {
  const s = state(buildDocumentChain({
    quotation: qt,
    prs: [{ ...pr, status: 'ordered' }],
    pos: [{ id: 'po1', po_no: 'PO1', pr_id: 'pr1', status: 'partial' }],
  }))
  assert.deepEqual([s.po, s.receive], ['done', 'active'])
})

test('rejected quotation with a shortage does not offer a PR', () => {
  const s = state(buildDocumentChain({
    quotation: { ...qt, status: 'rejected' },
    stockSummary: { totalChecked: 1, shortageCount: 1, issuableCount: 0 },
    uncoveredCount: 1,
  }))
  assert.equal(s.pr, 'pending')
})

test('a missing quotation still shows the PR and PO', () => {
  const steps = buildDocumentChain({ quotation: null, prs: [pr], pos: [{ id: 'po1', po_no: 'PO1', pr_id: 'pr1', status: 'received' }] })
  assert.equal(steps.find((x) => x.key === 'po').docs[0].no, 'PO1')
  assert.equal(state(steps).receive, 'done')
})
```

- [ ] **Step 2: Run** `node --test tests/documentChain.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.

---

### Task 4: Chart component and QT page

**Files:**
- Create: `src/components/common/DocumentChain.jsx`
- Modify: `src/pages/quotations/QuotationDetail.jsx`

**Interfaces:**
- Consumes: `buildDocumentChain`, `canRequestPurchase`, `listOrderedItems`, `computeDeliveryProgress`
- Produces: `<DocumentChain steps statusText actions={{ [stepKey]: ReactNode }} linkSuffix="" linkState={undefined} />`

- [ ] **Step 1: Write `DocumentChain`.** Heading "ลำดับขั้นตอนการทำงาน". Grid `grid-cols-1 sm:grid-cols-2 lg:grid-cols-4` (two rows of four). Card, circle and badge classes copied from the current QT cards: `done` emerald, `active` amber with ring, `pending` and `off` slate. The `current` document is bold.
- [ ] **Step 2: Replace the inline 5-step block** (the section starting at the "Visual Sales & Execution Workflow Pipeline" comment) with `DocumentChain`. Move the buttons unchanged:

| Step | Buttons |
|---|---|
| sent | ส่งลูกค้า, พิมพ์ PDF |
| approved | บันทึกการเซ็นอนุมัติ, ดูหลักฐาน |
| pr | "เปิด PR ส่วนที่ขาด (n)" when `canRequestPurchase` and `prCoverage.uncoveredCount > 0` |
| receive | รับเข้าสโตร์ & ส่งมอบ (`openQuickReceiveModal`), also when there is no shortage |
| deliver | เบิกสโตร์, ฟอร์มละเอียด, partial and split delivery badges |
| ar | AR Aging link |

- [ ] **Step 3: Switch purchasing links to PR.** `poShortfallUrl` and every `/purchasing/po/new?quotation_id=` become `/purchasing/pr/new?quotation_id=…&shortfall_only=1&from_qt=…&from_qt_no=…`. Labels say "เปิด PR".
- [ ] **Step 4: Split the gate.** Rename the local `canOpenPr` to `isCustomerApproved`. PR button and per-line PR links use `canRequestPurchase(quotation)`. Stock issue, billing (`canBill`) and the other approval texts keep `isCustomerApproved`; read each use before changing it, including the banner near line 1474.
- [ ] **Step 5: Delete what is now unused** (`isShortageCovered`, `linkedProcurementFlow`, their imports). The `stockRows`, `stockSummary` and `prCoverage` memos become one `computeQuotationShortfall` memo. `isSplitDeliveryDone` is not returned by `computeDeliveryProgress`: compute it on the page as `allItemsFullyIssued && flow.activeIssues.length > 1`.
- [ ] **Hook order.** `flow` and `deliveryProgress` sit after the early returns. Compute `steps` there as a plain `const`; any new hook goes above the returns. The build does not catch this.
- [ ] `computeQuotationWorkflow` stays unchanged: its `canOpenPr`, `step4*` texts have no reader outside the replaced block. Confirm with a grep.
- [ ] **Step 6: Run** `npx vite build` and `node --test tests/*.test.js`. Expected: build succeeds, all tests pass.

---

### Task 5: PR form

**Files:**
- Modify: `src/pages/purchasing/PRForm.jsx`

**Interfaces:**
- Consumes: Task 1 and Task 2 functions, `fetchQuotationLinkedDocs` (`../../lib/salesBilling`), `buildIssuedQtyByItemId`

- [ ] **Step 1: Ask for the true shortage when opened from a QT.** Replace the form's own PR query with `fetchQuotationLinkedDocs(qt)` and `computeQuotationShortfall` (pass `boqItems`). Pass `alreadyIssuedQtyByItemId` to every remaining `buildShortfallPrItems` call (store it and the ordered lines in `syncObj`). The approval warning banner (`quotationSync.isApproved === false`) stays as it is. `existingQtPrs` stays the active PRs.
- [ ] **Step 2: Add the field** "ใบเสนอราคาขาย (ไม่บังคับ)" next to the project field, using `SearchableSelect`. Load `quotations` (`id, quotation_no, customer_name, project_id, status, customer_po_no`) with `fetchAll`. Options from `quotationChoices`.
- [ ] **Step 3: Wire the behaviour.**
  - Picking or clearing sets `salesQuotationId` and `salesQuotationNo`, strips the note tag, and clears `quotationSync`. Items are not touched.
  - When the user changes the project: drop a QT that fails `keepQuotationOnProjectChange`, then fill with `autoPickQuotation` if the field is empty. Loading a saved PR does not auto fill.
  - Disabled when editing an `ordered` PR that already had a QT when loaded.
- [ ] **Step 4: Read `?project=`** on a new PR with no `quotation_id`: set the project and apply the auto fill once the QT list has loaded.
- [ ] **Step 5: Report a failed link save.** In the update loop, an error that is not a missing column, or a loop that never succeeds, shows `toast('บันทึก PR แล้ว แต่ผูกใบเสนอราคาไม่สำเร็จ: ' + message, 'error')` and still navigates to the PR page. Check the `toast` signature in `src/lib/toast.js` first.
- [ ] **Step 6: Run** `npx vite build` and the tests. Expected: pass.

---

### Task 6: PO form warning

**Files:**
- Modify: `src/pages/purchasing/POForm.jsx`

**Interfaces:**
- Consumes: `needsPrWarning`, `confirmDialog` (`../../lib/confirmDialog`)

- [ ] **Step 1: Add the field** "ประเภทการซื้อ" with "ของใช้ในออฟฟิศ" and "อื่นๆ (โครงการ / งานขาย / เติมสต็อก)", default `other`. Show it only on a new PO with no PR selected. The value is not saved.
- [ ] **Step 2: Warn in `save()`** after field validation and before `setBusy`: if `needsPrWarning(...)`, `await confirmDialog('ใบสั่งซื้อนี้ยังไม่มีใบขอซื้อ (PR) ต้องการบันทึกต่อหรือไม่?')`; return when declined. `hasProject` is a selected project or a typed project name.
- [ ] **Step 3: Read `?project=`** on a new PO with no `pr` or `quotation_id`.
- [ ] **Step 4: Run** `npx vite build` and the tests. Expected: pass.

---

### Task 7: PR and PO pages

**Files:**
- Create: `src/lib/documentChainData.js`, `src/components/purchasing/PurchasingDocumentChain.jsx`
- Modify: `src/pages/purchasing/PRDetail.jsx`, `src/pages/purchasing/PODetail.jsx`, `src/components/purchasing/ProcurementWorkflowStepper.jsx`

**Interfaces:**
- Produces:
  - `loadDocumentChain({ pr, po }, client): Promise<{ quotation, items, prs, pos, invoices, issues, stockRows, stockSummary, uncoveredCount }>`
  - `<PurchasingDocumentChain pr po statusText actions refreshKey />`

- [ ] **Step 1: Write the loader.**
  - Source QT: `extractPrSourceQuotation` on the PO, then on the PR. Look up by id, else by `quotation_no`.
  - Found: load `quotation_items`, `fetchQuotationLinkedDocs`, `inventory_items` (`fetchAll`), then `computeQuotationShortfall`.
  - Not found: `prs` is the PR, `pos` is the POs of that PR with `qty_received` lines.
  - Always add the current PR and PO to the lists if matching missed them.
- [ ] **Step 2: Write the wrapper.** Reload on `pr.id`, `po.id`, `refreshKey`. Passes `currentId`. A load error shows one line of text, not a blank page. Steps `sent, approved, deliver, ar` link to the QT page when there is a QT.
- [ ] **Step 3: Use it on both pages** with these actions, taken from the old component:

| Page | Step | Buttons |
|---|---|---|
| PR | pr | พิมพ์ใบขอซื้อ |
| PR | po | สร้าง PO, or "+ เพิ่ม PO อีกร้าน" |
| PR | receive | ไปตรวจรับใน PO, AP link |
| PO | po | พิมพ์ใบสั่งซื้อ |
| PO | receive | ตรวจรับสินค้า (scroll) or ประวัติใบรับของ, ประวัติ & Audit, AP link |

`refreshKey` covers document status and received quantity. `statusText` is `computeProcurementFlow(...).statusBadgeText`.

- [ ] **Step 4: Remove the old default export** and its unused imports. Keep `CompactProcurementSteps` and the `computeProcurementFlow` re-export.
- [ ] **Step 5: Run** `npx vite build` and `node --test tests/*.test.js`. Expected: pass.

---

### Task 8: Verify

- [ ] `anthropic-skills:erp-workflow-guard`, `pstack:blast-radius`, then `/code-review` and `/simplify` on the diff.
- [ ] Hand the user this browser list, since none of it is covered by tests:
  1. QT: "เปิด PR" appears before approval and is gone on a rejected QT.
  2. PR from that QT, save: the QT shows the PR and "รอเปิด PO".
  3. PO from the PR, receive: all three pages show the same progress.
  4. PR from the purchasing menu: pick a project with one approved QT, the field fills.
  5. Edit an old unlinked PR (for example PR2026-0010), choose its QT: the QT shows its PO.
  6. New PO without PR: warning appears; none for office supplies.
  7. "+ PR" and "+ PO" on a project page prefill the project.
- [ ] List changed files. Do not commit.
