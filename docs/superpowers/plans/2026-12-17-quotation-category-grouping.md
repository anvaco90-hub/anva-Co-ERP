# Quotation Category Grouping and Print Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Project quotations group lines by BOQ category and let the user hide lines from the customer print with eye toggles.

**Architecture:** Three new columns on `quotation_items`. Grouping and print math are pure functions in `src/lib/quotationPrintUtils.js`. The form, detail page and print modal render from those functions. No new table and no header rows.

**Tech Stack:** React, Vite, Tailwind, Supabase, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-17-quotation-category-grouping-design.md`

## Global Constraints

- Do not commit, push or merge. The user does all git. End by listing changed files.
- Migration `156` goes to dev (`uvtwigedoqnjevamcvre`) only. Ask before applying it.
- Apply the migration before running the app: ordering by `sort_order` fails without the column.
- Eyes and categories apply to project quotations only. Product quotations save `category = null`, `print_hidden = false`.
- Keep the current row layout. Do not shorten existing comments.
- Hiding never changes a stored total.

## Review Focus

- A quotation made before this change (no category, `sort_order` 0): form, detail and print look as they do today.
- Every line closed: category names and totals still print; with `แสดงหมวด` off the existing fallback row shows.
- Same category name on non-adjacent lines: one group, one total.
- Duplicate, then save twice: line order and eyes stay the same.
- VAT-included display: per-line rounding can differ from the grand total by a few satang. Show it, do not force it.

---

### Task 1: Migration 156

**Files:**
- Create: `supabase/migrations/156_quotation_item_category.sql`

- [ ] **Step 1: Write the file**

```sql
begin;
alter table public.quotation_items
  add column if not exists category text,
  add column if not exists sort_order integer not null default 0,
  add column if not exists print_hidden boolean not null default false;
commit;
notify pgrst, 'reload schema';
```

- [ ] **Step 2: Ask the user, then apply to dev** (SQL Editor; table grants are table-wide, so no new grant or policy)
- [ ] **Step 3: Verify**: `select category, sort_order, print_hidden from quotation_items limit 1;` returns without error.

### Task 2: Grouping and print functions

**Files:**
- Modify: `src/lib/quotationPrintUtils.js`
- Test: `tests/quotationPrintUtils.test.js`

**Interfaces (Produces):**
- `groupLinesByCategory(items) -> [{ category: string|null, rows: [{ item, idx }] }]`, groups ordered by first appearance, `idx` is the index in `items`, blank category is `null`.
- `buildCustomerPrintGroups(items, quotation, { priceDisplayMode, vatRate, includePricing, open = {} }) -> [{ category, total, rows }]`. `rows` are sanitized like `getCustomerPrintItems` output. `open` maps category name to a boolean from the modal checkbox.
- `getCustomerPrintItems` additionally drops `print_hidden` lines on project quotations.

- [ ] **Step 1: Write the failing tests**

```js
const project = { type: 'project', tax_type: 'vat_excluded' }
const lines = [
  { item_name: 'สายไฟ', category: 'DC', quantity: 2, unit: 'M', unit_price: 100 },
  { item_name: 'ค่าแรงเดินสาย', category: 'DC', quantity: 1, unit: 'งาน', unit_price: 50 },
  { item_name: 'MC4', category: 'DC', quantity: 1, unit: 'ชิ้น', unit_price: 30, print_hidden: true },
  { item_name: 'อื่นๆ', quantity: 1, unit: 'ชิ้น', unit_price: 5 },
]

it('category total includes hidden and labor lines', () => {
  const [dc, none] = buildCustomerPrintGroups(lines, project)
  assert.equal(dc.total, 280)
  assert.deepEqual(dc.rows.map((r) => r.item_name), ['สายไฟ'])
  assert.equal(none.category, null)
  assert.equal(dc.total + none.total, 285)
})

it('open=false hides a category; open=true reopens a fully closed one', () => {
  assert.equal(buildCustomerPrintGroups(lines, project, { open: { DC: false } })[0].rows.length, 0)
  const closed = lines.map((l) => ({ ...l, print_hidden: true }))
  assert.equal(buildCustomerPrintGroups(closed, project)[0].rows.length, 0)
  assert.equal(buildCustomerPrintGroups(closed, project, { open: { DC: true } })[0].rows.length, 2)
})

it('does not add VAT twice to VAT-included line prices', () => {
  const q = { type: 'project', tax_type: 'vat_included' }
  const line = [{ item_name: 'A', category: 'X', quantity: 1, unit: 'ชิ้น', unit_price: 107 }]
  const total = (mode) => buildCustomerPrintGroups(line, q, { priceDisplayMode: mode, vatRate: 7 })[0].total
  assert.equal(total('post_vat'), 107)
  assert.equal(total('pre_vat'), 100)
})

it('getCustomerPrintItems drops hidden lines on project quotations', () => {
  assert.deepEqual(getCustomerPrintItems(lines, project).map((r) => r.item_name), ['สายไฟ', 'อื่นๆ'])
})
```

- [ ] **Step 2: Run** `node --test tests/quotationPrintUtils.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** Move the per-line sanitize and pricing code of `getCustomerPrintItems` into one internal function used by both exports. Unit price conversion depends on `inferQuotationTaxType(quotation)`:
  - stored excluded, shown `post_vat`: multiply by `1 + vatRate/100`
  - stored included, shown `pre_vat`: divide by `1 + vatRate/100`
  - otherwise: unchanged

  `total` is the `round2` sum of priced line totals over all lines in the group, before any filter. A group with a `null` category ignores `open`.
- [ ] **Step 4: Run** the same command. Expected: PASS. If an existing test expects the double VAT, stop and report it.

### Task 3: Carry the three fields

**Files:**
- Modify: `src/lib/boqToQuotation.js` (`buildQuotationItemsFromBoq`)
- Modify: `src/pages/quotations/QuotationForm.jsx` (`applyBoqData`, duplicate load, edit load, save)
- Test: `tests/dualQuotationPricing.test.js`

- [ ] **Step 1: Write the failing test**

```js
it('keeps BOQ category and order on quotation lines', () => {
  const rows = buildQuotationItemsFromBoq({}, [{ category: 'DC', item_name: 'A' }, { item_name: 'B' }])
  assert.deepEqual(rows.map((r) => [r.category, r.sort_order, r.print_hidden]), [['DC', 0, false], [null, 1, false]])
})
```

- [ ] **Step 2: Run** `node --test tests/dualQuotationPricing.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** in `buildQuotationItemsFromBoq`. `BOQDetail` spreads these rows, so the direct create path needs no change.
- [ ] **Step 4: Form.** `applyBoqData`, duplicate and edit load copy `category: x.category || ''` and `print_hidden: Boolean(x.print_hidden)`. Both line queries order by `sort_order` then `id`. Save writes `category` (trimmed or `null`), `sort_order: idx` and `print_hidden`, subject to the product rule in Global Constraints.
- [ ] **Step 5: Run** `node --test tests/*.test.js`. Expected: all pass.

### Task 4: Form category headers and eyes

**Files:**
- Modify: `src/pages/quotations/QuotationForm.jsx` (item card)

**Interfaces (Consumes):** `groupLinesByCategory(items)`.

- [ ] **Step 1:** Render rows by group (project mode; product mode stays one headerless group). `idx` keeps pointing into `items`; the `#` column counts in display order.
- [ ] **Step 2:** Header for a named category: eye button, name, total (sum of `lineTotals[idx].lineTotal`), and `+ เพิ่มรายการในหมวด`, which inserts `{ ...EMPTY_ITEM, category }` after the group's last line.
- [ ] **Step 3:** Line eye (lucide `Eye` / `EyeOff`) in the action cell next to the delete button. Closed rows are dimmed with `opacity-50`, still editable. The header eye sets all lines of the group to `print_hidden = !allHidden`. All eyes are `disabled={planLocked}` and carry `aria-pressed` and an `aria-label`.
- [ ] **Step 4:** `npx vite build`. Expected: success.

### Task 5: Detail page and list print

**Files:**
- Modify: `src/pages/quotations/QuotationDetail.jsx` (line query, items table)
- Modify: `src/pages/quotations/QuotationList.jsx` (print line query)

- [ ] **Step 1:** Both queries order by `sort_order` then `id`.
- [ ] **Step 2:** Detail table renders by `groupLinesByCategory` on project quotations: one full-width header row per named category (name, sum of `total_amount`), `EyeOff` marker on hidden lines, read only. Keep `stockRows[idx]` indexed by the original `idx`.
- [ ] **Step 3:** `npx vite build`. Expected: success.

### Task 6: Print modal

**Files:**
- Modify: `src/components/reports/QuotationPrintModal.jsx`

**Interfaces (Consumes):** `buildCustomerPrintGroups`.

- [ ] **Step 1:** State `showCategories` (true), `showCategoryTotal` (true), `open` ({}); `handleReset` restores them. Not saved.
- [ ] **Step 2:** On project quotations with at least one named category, add to the ribbon: `แสดงหมวด`, `ราคารวมหมวด`, one checkbox per category (checked when it has printed rows), `เลือกทั้งหมด`, `ล้าง`.
- [ ] **Step 3:** With `showCategories` on, the table prints a header row per named category (name, total when `showCategoryTotal`) followed by its rows. Total sits in the last column, also when the `จำนวนเงิน` column is off. Numbering runs across printed rows. Off: today's flat list.
- [ ] **Step 4:** `npx vite build` and `node --test tests/*.test.js`. Expected: success.

### Task 7: Verify

- [ ] Run `/code-review` on the diff and fix findings.
- [ ] On `localhost:5173` (dev): create a quotation from a BOQ, close some eyes, save, reopen, check the print preview. Do not click the print button from the Chrome tool. Saving writes to dev, so ask first.
- [ ] List changed files and what was not verified.
