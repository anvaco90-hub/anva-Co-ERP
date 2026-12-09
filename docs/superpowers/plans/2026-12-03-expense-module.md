# Expense (EXP) Module Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** สร้างโมดูลค่าใช้จ่าย (EXP) เต็มหน้าแบบ FlowAccount พร้อมชำระเงินเป็นงวด/ก้อนเดียว และเมนูตั้งค่าบัญชีที่ใช้ร่วมทั้ง EXP, PO, BL/INV/CN

**Architecture:** ขยายตาราง `expenses` เดิม + `expense_items`; เงินจ่ายทั้งหมดอยู่ใน `payment_transactions` (view คำนวณยอดจ่าย/สถานะ); RPC แบบอะตอมมิกตามต้นแบบ BL (`create_tax_receipt`); รหัสบัญชีทุกตัวอ่านผ่านบทบาท `acct_role(role_key)` ที่ผู้ใช้ตั้งเองได้; EXP ที่ผูก PO ไม่ลงบัญชี (PO/GRN เป็นเจ้าของต้นทุน) และจ่ายผ่าน `PaymentActionModal`

**Tech Stack:** React + Vite + Tailwind, Supabase (Postgres RPC, RLS), `node:test` (tests ใน `tests/*.test.js`, รันด้วย `node --test tests/<file>`), ชุดตรวจ SQL ใน `supabase/tests/*_checks.sql`

**Spec:** `docs/superpowers/specs/2026-12-03-expense-module-design.md`

## Global Constraints

- **ห้าม commit/push/merge** (ผู้ใช้ทำ git เอง): ทุก task จบด้วยขั้น "แสดงรายการไฟล์ที่เปลี่ยน" ไม่มีขั้น commit
- Supabase project ref `uvtwigedoqnjevamcvre`; ทุก migration ปิดท้ายด้วย `notify pgrst, 'reload schema';` (RPC 404 = schema ยังไม่ reload)
- migration รันเองใน SQL editor; ชุดตรวจ SQL ใช้รูปแบบเดียวกับ `supabase/tests/053_sales_docs_standalone_checks.sql` (do-block จบด้วย exception `OK: ...` เพื่อ rollback)
- เลขเอกสาร: `next_monthly_doc_no('EXP', date)` → `EXP2026120001`; ใบสำคัญจ่าย `next_monthly_doc_no('PV', date)`
- บัญชี WHT: `2120-01` (ภ.ง.ด.3) / `2120-02` (ภ.ง.ด.53) — **ห้ามใช้ `2140-01`** (คือเงินค้ำประกันผลงาน)
- ไม่มีรหัสบัญชีฝังในโค้ด EXP/PO-payment: ใช้ `acct_role(role_key)` (SQL) / `getRoleCodes()` (JS); บทบาทที่ไม่ได้ตั้ง → ปฏิเสธด้วย `ยังไม่ได้ตั้งค่าบัญชี: <label>`
- ไม่ลบบัญชีจริง (ปิดใช้งานเท่านั้น); ห้ามปิดบัญชีที่ผูกบทบาท/บัญชีรับจ่ายเงิน
- ข้อความ UI/ข้อผิดพลาดเป็นภาษาไทย; ใช้ `computeDocTotals`/`lineTotal`/`emptyItem` (`src/lib/salesDocForm.js`), SQL `sales_doc_totals`, `sales_doc_check_items`, `sales_billing_void_journal` ซ้ำ ไม่เขียนใหม่
- รูปแบบรายการ (JSON) ใช้คีย์เดียวกับ BL: `item_name, quantity, unit, unit_price, discount_percent` เพิ่ม `account_code`; `tax_type` ∈ `vat_excluded|vat_included|vat_exempt`
- ผู้ใช้ที่ทำ EXP ได้: `admin`, `accounting`, `management`; `purchasing` สร้างจาก PO ได้

## Review Focus

1. จ่ายเงินสองคนพร้อมกันจนเกินยอดคงเหลือ → ต้องล็อกแถว `expenses` (`for update`) และปฏิเสธครั้งที่สอง (Task 5)
2. ราคารวม VAT + ส่วนลด + หลายบรรทัดหลายหมวดบัญชี: JV ต้อง Dr = Cr ถึงสตางค์ (Task 4)
3. สร้าง EXP จาก PO เดียวกันพร้อมกัน/ซ้ำ → unique index กันที่ DB ไม่ใช่แค่ปุ่ม (Task 4, 10)
4. ปิดใช้งานบัญชีที่ผูกบทบาทอยู่ หรือผูกบทบาทกับบัญชีหมวดผิด/ปิดอยู่ → DB ปฏิเสธ ไม่ใช่แค่ UI (Task 1)
5. EXP เดิม (legacy) ต้องแสดงสถานะถูก ไม่ถูกลงบัญชีซ้ำ และไม่หายจากรายการ/ต้นทุนโปรเจค (Task 4, 7)

---

## File Structure

| ไฟล์ | หน้าที่ |
|---|---|
| `supabase/migrations/057_accounting_account_roles.sql` | บทบาทบัญชี, บัญชีรับจ่ายเงิน, `acct_role`, ตัวกัน |
| `supabase/migrations/058_expenses_documents.sql` | คอลัมน์/ตาราง EXP, view, `create/update/cancel_expense` |
| `supabase/migrations/059_expense_payments.sql` | `pay_expense`, `cancel_expense_payment` |
| `supabase/migrations/060_sales_docs_account_roles.sql` | BL/INV/CN อ่านบัญชีจากบทบาท (เฟส 2) |
| `supabase/tests/057_…_checks.sql`, `058_…`, `059_…`, `060_…` | ชุดตรวจ SQL ต่อ migration |
| `src/lib/accountRoles.js` | `ROLE_DEFS`, โหลด/บันทึกบทบาท, CRUD บัญชีรับจ่ายเงิน |
| `src/lib/expensesApi.js` | ห่อ RPC/คิวรี EXP + `buildExpenseFromPo`, `previewPaymentWht` |
| `src/pages/accounting/AccountSettingsPage.jsx` | หน้าตั้งค่าบัญชี |
| `src/pages/expenses/ExpenseListPage.jsx`, `ExpenseFormPage.jsx`, `ExpenseDetailPage.jsx` | หน้า EXP |
| `src/components/expenses/PayExpenseModal.jsx` | dialog ชำระเงิน (EXP ไม่ผูก PO) |
| แก้: `App.jsx`, `lib/roles.js`, `lib/navigation.js`, `pages/purchasing/PODetail.jsx`, `lib/poPaymentAccounting.js`, `components/PaymentActionModal.jsx`, `pages/accounting/InternalExpensesPage.jsx`, `ExpensesPage.jsx`, `ChartOfAccountsPage.jsx`, `lib/creditNoteAccounting.js`, `components/accounting/CreditNoteModal.jsx`, `lib/salesDocuments.js` | |

# เฟส 1 — EXP + ตั้งค่าบัญชี + PO

### Task 1: บทบาทบัญชีและบัญชีรับจ่ายเงิน (DB)

**Files:**
- Create: `supabase/migrations/057_accounting_account_roles.sql`, `supabase/tests/057_account_roles_checks.sql`

**Interfaces:**
- Produces (SQL): ตาราง `accounting_account_roles(role_key text pk, label text, account_id uuid not null → chart_of_accounts, required_category text, updated_at, updated_by)`; ตาราง `company_payment_accounts(id uuid pk, account_id uuid → chart_of_accounts, kind text check in ('cash','bank'), display_name text, bank_name text, account_no text, is_active bool default true, sort_order int)`; `acct_role(p_role text) returns uuid`; `acct_role_code(p_role text) returns text` — ทั้งสองปฏิเสธด้วย `ยังไม่ได้ตั้งค่าบัญชี: <label>` เมื่อไม่มีแถว
- Phase-1 role keys → (label, required_category, default code): `ap_trade` (เจ้าหนี้การค้า, Liability, `2110-01`), `input_vat` (ภาษีซื้อ, Asset, `1150-01`), `wht_payable_pnd3` (Liability, `2120-01`), `wht_payable_pnd53` (Liability, `2120-02`), `advance_deposit` (เงินจ่ายล่วงหน้า/มัดจำ, Asset, `1170-01`), `employee_advance_payable` (เงินสำรองจ่ายพนักงานรอคืน, Liability, `2160-01`), `retention_payable` (Liability, `2140-01`), `default_expense` (Expense, `5270-01`)

- [ ] **Step 1: เขียนชุดตรวจ `057_account_roles_checks.sql`** (ยังไม่มี migration): check1 `acct_role('ap_trade')` = id ของ `2110-01`; check2 ลบแถวบทบาท `employee_advance_payable` ในธุรกรรมทดสอบแล้ว `acct_role` ต้อง raise ข้อความมี `ยังไม่ได้ตั้งค่าบัญชี`; check3 update บทบาท `ap_trade` ไปบัญชีหมวด `Expense` ต้อง raise; check4 ไปบัญชี `is_active=false` ต้อง raise; check5 ตั้ง `is_active=false` ให้บัญชีที่ผูก `ap_trade` อยู่ ต้อง raise; check6 `company_payment_accounts` seed มี 4 แถว (`1110-01`,`1120-01` = cash; `1110-02`,`1110-03` = bank) และปิดใช้งานบัญชี COA ของแถวที่ active ต้อง raise
- [ ] **Step 2: รันชุดตรวจใน SQL editor** — Expected: FAIL (`relation "accounting_account_roles" does not exist` หรือ `function acct_role`)
- [ ] **Step 3: เขียน migration 057**: สร้างบัญชี `1170-01` (Asset, เงินจ่ายล่วงหน้า/มัดจำผู้ขาย) และ `2160-01` (Liability, เงินสำรองจ่ายพนักงานรอคืน) ถ้ายังไม่มี (`on conflict (account_code) do nothing`); สร้างสองตาราง + seed ตามค่าเริ่มต้นข้างบน (หา id ด้วย `account_code`; ชื่อ/ธนาคารของ `company_payment_accounts` คัดจาก `src/lib/companyAccounts.js`, `account_no` ใส่ `null`); trigger `before insert or update` บน `accounting_account_roles` ตรวจบัญชี `is_active` และ `account_category = required_category`; trigger `before update of is_active` บน `chart_of_accounts` ปฏิเสธการปิดบัญชีที่อยู่ใน `accounting_account_roles` หรือ `company_payment_accounts` (active); RLS: อ่านได้ทุก authenticated, เขียนได้เฉพาะ `get_my_role() in ('admin','accounting')`; `grant` ให้ authenticated; ปิดด้วย `notify pgrst, 'reload schema';`
- [ ] **Step 4: รัน migration แล้วรันชุดตรวจ** — Expected: `OK: all 057 checks passed (test data rolled back)`
- [ ] **Step 5: แสดงรายการไฟล์ที่เปลี่ยน**

### Task 2: ไลบรารีบทบาทบัญชี (JS)

**Files:**
- Create: `src/lib/accountRoles.js`, `tests/accountRoles.test.js`

**Interfaces:**
- Consumes: ตารางจาก Task 1; client แบบเดียวกับ `fakeClient` ใน `tests/salesDocumentsApi.test.js`
- Produces:
  - `export const ROLE_DEFS: Array<{ key, label, category, defaultCode, phase }>` (ค่าเดียวกับ Task 1, phase 1 ก่อน; เฟส 2 เพิ่มใน Task 12)
  - `validateRoleAssignment(roleKey: string, account: { account_category, is_active }): string` — คืน `''` ถ้าผ่าน ไม่ผ่านคืนข้อความไทย
  - `fetchAccountRoles(client?): Promise<Array<{ role_key, label, account_id, account_code, account_name_th }>>`
  - `saveAccountRole(roleKey, accountId, client?): Promise<void>`
  - `getRoleCodes(client?): Promise<Record<string, string>>` (role_key → account_code, cache ในหน่วยความจำ; มี `invalidateRoleCodes()`)
  - `fetchPaymentAccounts({ activeOnly = true }, client?)`, `savePaymentAccount(row, client?)`, `deactivatePaymentAccount(id, client?)` — แถวมี `id, account_id, account_code, kind, display_name, bank_name, account_no, is_active`

- [ ] **Step 1: เขียนเทสต์** `validateRoleAssignment('ap_trade', {account_category:'Expense', is_active:true})` มีข้อความไม่ว่าง; หมวดตรง+ใช้งาน = `''`; บัญชีปิดใช้งาน = ข้อความไม่ว่าง; `getRoleCodes` คืน map ตามแถวที่ fake ส่งมา และเรียก client ครั้งเดียวเมื่อเรียกซ้ำ; `saveAccountRole` เรียก `update` บน `accounting_account_roles` ด้วย `account_id` และ `invalidateRoleCodes` ทำให้เรียกครั้งถัดไปโหลดใหม่
- [ ] **Step 2: รัน** `node --test tests/accountRoles.test.js` — Expected: FAIL (module not found)
- [ ] **Step 3: เขียน `src/lib/accountRoles.js`** ตาม Interfaces (ใช้ `supabase` จาก `./supabase.js` เป็นค่าเริ่มต้นแบบเดียวกับ `salesDocumentsApi.js`)
- [ ] **Step 4: รัน** เทสต์เดิม — Expected: PASS
- [ ] **Step 5: แสดงรายการไฟล์ที่เปลี่ยน**

### Task 3: หน้า "ตั้งค่าบัญชี" + ตัวกัน COA

**Files:**
- Create: `src/pages/accounting/AccountSettingsPage.jsx`
- Modify: `src/App.jsx` (route `account-settings` ใต้ `accounting`, ห่อด้วย `guard`), `src/lib/roles.js:48-51` (เมนู "ตั้งค่าบัญชี", roles `['admin','accounting']`), `src/lib/navigation.js` (ชื่อหน้าตามรูปแบบบรรทัด 154/169), `src/pages/accounting/ChartOfAccountsPage.jsx` (แสดงข้อความ error จาก DB เมื่อปิดบัญชีที่ผูกอยู่; ไม่เพิ่มปุ่มลบ)

**Interfaces:**
- Consumes: `ROLE_DEFS`, `fetchAccountRoles`, `saveAccountRole`, `validateRoleAssignment`, `fetchPaymentAccounts`, `savePaymentAccount`, `deactivatePaymentAccount` (Task 2); `AccountFormModal` ใน `ChartOfAccountsPage.jsx` (export เพิ่มเพื่อใช้ "เพิ่มบัญชีใหม่")
- Produces: route `/accounting/account-settings`

- [ ] **Step 1: เขียนหน้า** สองส่วน — (ก) ตารางบทบาท: ชื่อบทบาท, dropdown ค้นหา (`SearchableSelect`) เฉพาะบัญชีที่ active และหมวดตรง, ปุ่มบันทึกรายแถว; ก่อนบันทึกแสดง confirm "เอกสารใหม่จะลงบัญชีนี้ เอกสารเก่าไม่เปลี่ยน ยอดจะแยกหลายบัญชี" (ข) ตารางบัญชีเงินสด/ธนาคาร: เพิ่ม/แก้/ปิดใช้งาน (ชื่อแสดง, ธนาคาร, เลขบัญชี, เลือกบัญชี COA หมวด Asset); ปุ่ม "เพิ่มบัญชีใหม่ใน COA" เปิด `AccountFormModal` แล้วเลือกต่อได้
- [ ] **Step 2: ผูก route/เมนู/ชื่อหน้า** ตามไฟล์ข้างบน
- [ ] **Step 3: ตรวจ** `npm run build` — Expected: build สำเร็จ; เปิด `npm run dev` ทดสอบมือ: เปลี่ยน `ap_trade` ไปบัญชีหมวด Expense ต้องไม่มีตัวเลือก/ถูกปฏิเสธ, ปิดบัญชีที่ผูกใน COA ต้องขึ้นข้อความผิดพลาด
- [ ] **Step 4: แสดงรายการไฟล์ที่เปลี่ยน**

### Task 4: เอกสาร EXP (DB): คอลัมน์, รายการ, view, create/update/cancel

**Files:**
- Create: `supabase/migrations/058_expenses_documents.sql`, `supabase/tests/058_expenses_documents_checks.sql`

**Interfaces:**
- Consumes: `acct_role`, `acct_role_code` (Task 1); `sales_doc_totals`, `sales_doc_check_items`, `sales_billing_void_journal`, `next_monthly_doc_no`, `get_my_role()`
- Produces (SQL):
  - คอลัมน์ใหม่ `expenses`: `po_id uuid → purchase_orders`, `quotation_id`, `reference_no`, `tax_type text default 'vat_excluded'`, `discount_amount numeric(15,2)`, `wht_form text` (`WHT_3|WHT_53`), `attachment_keys jsonb default '[]'`, `evidence_keys jsonb default '[]'`, `internal_note`, `expense_kind text default 'general'` (`general|internal`), `journal_entry_id`, `cancelled_at`, `cancel_reason`, `is_legacy boolean default false` (backfill `true` ให้แถวเดิมทั้งหมด)
  - ตาราง `expense_items(id, expense_id → expenses on delete cascade, line_no int, item_name, quantity, unit, unit_price, discount_percent, line_total, account_code)`; backfill 1 แถวต่อ EXP เดิม (ยอด = `subtotal`, `account_code` = ของแถวเดิม)
  - คอลัมน์ใหม่ `payment_transactions`: `slip_keys jsonb default '[]'`, `payment_method text`, `status text default 'active'`, `cancelled_at`, `cancel_reason`
  - unique index `ux_expense_active_po on expenses(po_id) where po_id is not null and status <> 'ยกเลิก'`
  - view `expenses_with_payment` (`security_invoker = true`): ทุกคอลัมน์ `expenses` + `paid_amount`, `remaining_amount`, `pay_status` (`รอชำระเงิน|ชำระบางส่วน|ชำระเงินแล้ว|ยกเลิก`). ยอดจ่ายรวม = `sum(amount_paid + coalesce(wht_amount,0))` ของ `payment_transactions` ที่ `coalesce(status,'active') <> 'cancelled'` และ (`document_type='EXP' and document_id = e.id` หรือ `e.po_id is not null and document_type='PO' and document_id = e.po_id`); แถว `is_legacy`: `จ่ายเงินแล้ว`→`ชำระเงินแล้ว`, อื่นๆ→`รอชำระเงิน` (`ยกเลิก` ตาม `status`)
  - `create_expense(p_header jsonb, p_items jsonb) returns expenses`, `update_expense(p_id uuid, p_header jsonb, p_items jsonb) returns expenses`, `cancel_expense(p_id uuid, p_reason text) returns expenses`
  - คีย์ `p_header`: `expense_date, due_date, vendor_id, contact_id, project_id, quotation_id, po_id, reference_no, tax_type, vat_rate, discount_amount, wht_rate, wht_form, vendor_tax_invoice_no, tax_invoice_date, expense_category, description, internal_note, attachment_keys, evidence_keys, expense_kind`

- [ ] **Step 1: เขียนชุดตรวจ 058** — check1 `create_expense` (ไม่ผูก PO, `vat_excluded`, 2 บรรทัดหมวด `5110-01`/`5220-01`, ส่วนลด 100, WHT 3%) → `expense_no` ขึ้นต้น `EXP`, ยอดตรง `sales_doc_totals`, JV หนึ่งใบ Dr = Cr, Dr แยกตามหมวดรวม = subtotal, Dr `input_vat` = vat, Cr `ap_trade` = total; check2 `vat_included` + ส่วนลด + 3 บรรทัดที่ปัดเศษไม่ลงตัว (เช่น 3 บรรทัด ×33.33) → Dr = Cr ถึงสตางค์ และผลรวมบรรทัด = subtotal; check3 `vat_exempt` ไม่มีบรรทัดภาษีซื้อและไม่มี `tax_records`; check4 มีรายการ INPUT_VAT ใน `tax_records` เมื่อมี VAT (ตรวจ constraint ค่า `tax_type` ของ `tax_records` ก่อน ถ้าไม่รับ `INPUT_VAT` ให้ใช้ค่าที่รับและบันทึกในหมายเหตุ migration); check5 สร้างจาก `po_id` → **ไม่มี JV ใหม่**, `journal_entry_id is null`, และสร้างซ้ำ `po_id` เดียวกันต้อง raise (unique), หลัง `cancel_expense` สร้างใหม่ได้; check6 ยอดรวมของ EXP ผูก PO ไม่เท่ายอด PO (`purchase_orders.total_amount` — ยืนยันชื่อคอลัมน์ก่อน) เกิน 0.01 ต้อง raise; check7 `update_expense` ตอนมีการจ่ายแล้วต้อง raise, ตอนไม่มีการจ่าย JV เดิมถูกกลับรายการและมี JV ใหม่ตรงยอดใหม่; check8 `cancel_expense` มีการจ่ายที่ไม่ยกเลิกต้อง raise, ไม่มีแล้วกลับรายการ JV; check9 บทบาท `ap_trade` ถูกลบ → `create_expense` raise `ยังไม่ได้ตั้งค่าบัญชี`; check10 view: แถว legacy `จ่ายเงินแล้ว` → `ชำระเงินแล้ว` และ backfill ทำให้ EXP เดิมทุกใบมี `expense_items` ≥ 1 แถว; check11 role `purchasing` สร้างได้เมื่อมี `po_id` แต่ไม่ได้เมื่อไม่มี
- [ ] **Step 2: รันชุดตรวจ** — Expected: FAIL (`function create_expense does not exist`)
- [ ] **Step 3: เขียน migration 058**. กฎ `create_expense`: ตรวจสิทธิ์ (`admin|accounting|management`; `purchasing` เฉพาะเมื่อมี `po_id`), เรียก `sales_doc_check_items`, ตรวจ `account_code` ทุกบรรทัดมีใน COA และ active, ออกเลข `next_monthly_doc_no('EXP', expense_date)`, คำนวณด้วย `sales_doc_totals`, `status = 'รอดำเนินการ'`; ไม่ผูก PO → สร้าง JV (`reference_type 'EXP'`, `accounting_status 'รอดำเนินการ'` ตามต้นแบบ `create_tax_receipt`): Dr ต่อหมวดบัญชี (แบ่ง `subtotal` ตามสัดส่วน `line_total` ปัดสองตำแหน่ง บรรทัดสุดท้ายรับเศษ), Dr `acct_role('input_vat')`, Cr `acct_role('ap_trade')` ยอดรวม; มี VAT → แถว `tax_records` INPUT_VAT; ผูก PO → ไม่สร้าง JV/tax_record. `update_expense` ใช้ `for update` ล็อกแถว, ห้ามเมื่อมีการจ่าย active หรือ `is_legacy`, กลับรายการ JV เก่าด้วย `sales_billing_void_journal` แล้วสร้างใหม่. `cancel_expense` ตามข้อ 7 ของ spec. RLS/grant ตารางใหม่ตามรูปแบบ `tax_receipts_role_policy`; ปิดด้วย `notify pgrst, 'reload schema';`
- [ ] **Step 4: รัน migration + ชุดตรวจ** — Expected: `OK: all 058 checks passed (test data rolled back)`; แล้วตรวจมือว่า `ExpensesPage` เดิมยังโหลด EXP เดิมได้
- [ ] **Step 5: แสดงรายการไฟล์ที่เปลี่ยน**

### Task 5: การชำระเงิน EXP (DB)

**Files:**
- Create: `supabase/migrations/059_expense_payments.sql`, `supabase/tests/059_expense_payments_checks.sql`

**Interfaces:**
- Consumes: Task 1, 4
- Produces:
  - `pay_expense(p_expense_id uuid, p_amount numeric, p_pay_date date, p_method text, p_payment_account_id uuid, p_reference text, p_notes text, p_slip_keys jsonb, p_advance_payer text) returns payment_transactions` — `p_method` ∈ `cash|transfer|employee_advance`; `p_payment_account_id` อ้าง `company_payment_accounts.id` (บังคับเมื่อ cash/transfer และ `kind` ต้องตรง: cash→cash, transfer→bank; ว่างเมื่อ employee_advance); `p_slip_keys` เป็นอาร์เรย์ได้ว่าง
  - `cancel_expense_payment(p_payment_id uuid, p_reason text) returns void`
  - กฎ WHT ต่อครั้ง: ถ้าหลังจ่ายแล้วคงเหลือ ≤ 0.005 → `wht = wht_amount_รวม − WHT_ที่หักไปแล้ว`, ไม่เช่นนั้น `wht = round(wht_amount_รวม × p_amount / total_amount, 2)` (ไม่เกินส่วนที่เหลือ)

- [ ] **Step 1: เขียนชุดตรวจ 059** — check1 จ่ายก้อนเดียว (ยอด = คงเหลือ) → JV: Dr `ap_trade` = ยอดตัดหนี้, Cr บัญชีของ `company_payment_accounts` = ยอด − WHT, Cr `wht_payable_pnd3/53` (ตาม `expenses.wht_form`) = WHT; `payment_transactions` มี `transaction_no` ขึ้นต้น `PV`, `document_type='EXP'`, `amount_paid` = ยอด − WHT, `wht_amount`; `pay_status` = `ชำระเงินแล้ว`; check2 จ่าย 3 งวด (30%/30%/ที่เหลือ) ที่มี WHT 3% → ผลรวม WHT สามงวด = WHT ของเอกสารพอดี, สถานะ `ชำระบางส่วน` ×2 แล้ว `ชำระเงินแล้ว`; check3 `cash` เลือกบัญชี kind=bank ต้อง raise, `transfer` เลือก kind=cash ต้อง raise; check4 ไม่แนบสลิป (`'[]'`) ต้องผ่าน; check5 `employee_advance` → Cr `employee_advance_payable`; check6 จ่ายเกินคงเหลือ, ยอด 0/ติดลบ, EXP ยกเลิก, EXP ผูก PO (ต้องใช้การจ่ายของ PO), EXP legacy ต้อง raise; check7 จำลองสองครั้งต่อเนื่องที่ครั้งที่สองเกินคงเหลือ → ครั้งที่สอง raise (ตรวจว่า `for update` ถูกใช้ด้วยการอ่านซอร์สฟังก์ชันจาก `pg_get_functiondef` ว่ามี `for update`); check8 `cancel_expense_payment` → JV ถูกกลับรายการ, `payment_transactions.status='cancelled'`, `tax_records` WHT ของ JV นั้นถูกยกเลิก, `remaining_amount` กลับมา; ยกเลิกซ้ำต้อง raise; check9 บทบาท `wht_payable_pnd53` ไม่ได้ตั้ง + EXP มี WHT ภ.ง.ด.53 → raise `ยังไม่ได้ตั้งค่าบัญชี`
- [ ] **Step 2: รัน** — Expected: FAIL (`function pay_expense does not exist`)
- [ ] **Step 3: เขียน migration 059** ตาม Interfaces; ใช้ `for update` บน `expenses`; ออกเลข `PV` ด้วย `next_monthly_doc_no('PV', p_pay_date)`; `payment_stage` = `full` ถ้าปิดยอด ไม่เช่นนั้น `installment`; เขียน `tax_records` WHT (`tax_type = wht_form`, ฐาน = `round(subtotal × p_amount / total_amount, 2)`); JV `accounting_status 'รอดำเนินการ'`; `cancel_expense_payment` ใช้ `sales_billing_void_journal`; ปิดด้วย `notify pgrst, 'reload schema';`
- [ ] **Step 4: รัน migration + ชุดตรวจ** — Expected: `OK: all 059 checks passed (test data rolled back)`
- [ ] **Step 5: แสดงรายการไฟล์ที่เปลี่ยน**

### Task 6: `expensesApi.js` (JS)

**Files:**
- Create: `src/lib/expensesApi.js`, `tests/expensesApi.test.js`

**Interfaces:**
- Consumes: RPC/view จาก Task 4–5; `detectWhtFormType` (`src/lib/poPaymentAccounting.js`); `computeDocTotals`
- Produces:
  - `createExpense(header, items, client?)`, `updateExpense(id, header, items, client?)`, `cancelExpense(id, reason, client?)`, `payExpense(args, client?)` (`args` = ชื่อคีย์ camelCase ของ 9 พารามิเตอร์ Task 5), `cancelExpensePayment(paymentId, reason, client?)` — เรียก `client.rpc` ชื่อเดียวกับ SQL, โยน `Error(message)` เมื่อ error
  - `fetchExpenses({ search, payStatus, projectId, from, to, page = 1, pageSize = 20 }, client?) → { rows, total }` จาก view `expenses_with_payment` เรียงวันที่ใหม่สุดก่อน
  - `fetchExpense(id, client?) → { expense, items, payments }` (`payments` = `payment_transactions` ของ EXP หรือของ PO ที่ผูก, ไม่รวม cancelled)
  - `fetchPoExpense(poId, client?) → expense | null` (ใบที่ `status <> 'ยกเลิก'`)
  - `buildExpenseFromPo(po, poItems) → { header, items }` — header: `po_id, project_id, quotation_id, reference_no = po.po_no, vendor/contact ของ PO, tax_type จาก PO`; items แปลงเป็นคีย์ `item_name, quantity, unit, unit_price, discount_percent: 0, account_code: ''`
  - `previewPaymentWht({ payAmount, totalAmount, whtTotal, whtPaidSoFar }) → number` ตรงกับกฎ WHT ใน Task 5

- [ ] **Step 1: เขียนเทสต์** (รูปแบบ `fakeClient` เดิม): `createExpense` เรียก rpc `create_expense` ด้วย `{p_header,p_items}` และโยนข้อความ error; `fetchPoExpense` กรอง `po_id` และสถานะ; `buildExpenseFromPo` คัดคีย์ครบและ `reference_no` = เลข PO; `previewPaymentWht`: ยอด 3 งวด (30/30/ปิดยอด) บนฐาน WHT 1,000.00 → รวม = 1000.00 พอดี, และงวดเดียวเต็มยอด = ทั้งก้อน, ไม่เป็นลบเมื่อ `whtPaidSoFar` เกิน
- [ ] **Step 2: รัน** `node --test tests/expensesApi.test.js` — Expected: FAIL (module not found)
- [ ] **Step 3: เขียน `src/lib/expensesApi.js`** ตาม Interfaces
- [ ] **Step 4: รัน** — Expected: PASS
- [ ] **Step 5: แสดงรายการไฟล์ที่เปลี่ยน**

### Task 7: หน้ารายการ EXP

**Files:**
- Create: `src/pages/expenses/ExpenseListPage.jsx`
- Modify: `src/App.jsx` (route `expenses` → `ExpenseListPage`, เพิ่ม `expenses/new`, `expenses/:id` ใต้ `accounting`), `src/pages/accounting/ExpensesPage.jsx` (เก็บส่วนคืนเงินสำรองจ่าย; ปุ่ม "สร้าง" ไปที่ `/accounting/expenses/new`; ถ้าหน้านี้ถูกแทนที่ทั้งหมดต้องย้ายการ "คืนเงินสำรองจ่าย" ไปไว้ในหน้ารายละเอียดและแจ้งในรายงานงาน)

**Interfaces:**
- Consumes: `fetchExpenses` (Task 6); `ListToolbar`, `Pagination`, `StatusBadge`, `SkeletonTable`, `useFileUrl`
- Produces: หน้ารายการที่ลิงก์แถวไป `/accounting/expenses/:id`

- [ ] **Step 1: ก่อนเขียน** อ่านตัวจัดการ "คืนเงินสำรองจ่าย" ใน `ExpensesPage.jsx` (บรรทัด ~150–210) และตัดสินใจว่าจะคงในหน้าเดิมต่อ (แนะนำ: คงหน้า `ExpensesPage` เป็นแท็บ "เงินสำรองจ่ายรอคืน" ในหน้ารายการใหม่ หรือลิงก์จากหน้ารายการ) — ห้ามทำให้ขั้นตอนคืนเงินเดิมใช้ไม่ได้
- [ ] **Step 2: เขียนหน้ารายการ** คอลัมน์ตามภาพ: รูปสลิป/เอกสารแรก (`attachment_keys[0]` หรือสลิปจ่ายล่าสุด), วันที่, เลขที่ (ไอคอนไฟล์แนบ), ผู้จำหน่าย/โปรเจค (HQ เมื่อไม่มีโปรเจค), หมวดหมู่, ยอดรวม, `pay_status` (`StatusBadge`); ตัวกรองสถานะ/โครงการ/ช่วงวันที่/ค้นหา; ปุ่ม "สร้างใหม่" และ "สร้างค่าใช้จ่ายสำนักงาน" (`?kind=internal`); EXP legacy แสดงปกติ
- [ ] **Step 3: ตรวจ** `npm run build` สำเร็จ; ตรวจมือ: EXP เดิมทั้งหมดปรากฏและสถานะถูกต้อง, ต้นทุนโปรเจคใน `ProjectDetail` ไม่เปลี่ยน
- [ ] **Step 4: แสดงรายการไฟล์ที่เปลี่ยน**

### Task 8: ฟอร์มสร้าง/แก้ EXP

**Files:**
- Create: `src/pages/expenses/ExpenseFormPage.jsx`

**Interfaces:**
- Consumes: `createExpense`, `updateExpense`, `fetchExpense`, `fetchPoExpense`, `buildExpenseFromPo` (Task 6); `DocItemsEditor`, `computeDocTotals`, `emptyItem`, `SearchableSelect`, `SearchableProjectSelect`, `CurrencyInput`, `uploadFile`/`uploadPaymentSlip` (`src/lib/files.js`), `detectWhtFormType`
- Produces: route `/accounting/expenses/new` (query `po`, `kind=internal`) และโหมดแก้ไข `/accounting/expenses/:id?edit=1`

- [ ] **Step 1: เขียนฟอร์ม** ตามภาพที่ 2–3: ผู้จำหน่าย (+ที่อยู่/เลขผู้เสียภาษีแสดงอ่านอย่างเดียวจากทะเบียน), โครงการ (ว่าง = HQ), เลขที่อ้างอิง, ประเภทราคา (`tax_type`), รายละเอียด, ตารางรายการ (`DocItemsEditor` + คอลัมน์หมวดบัญชีต่อบรรทัด จากบัญชี COA หมวด Expense/Asset ที่ active, ค่าเริ่มต้น = บทบาท `default_expense` จาก `getRoleCodes`), ส่วนลด, VAT 7%, หัก ณ ที่จ่าย (อัตรา + `wht_form` จาก `detectWhtFormType`), เลขที่/วันที่ใบกำกับภาษี (เมื่อมี VAT), หมายเหตุ, โน้ตภายใน, ช่องแนบไฟล์ 2 ช่อง (ทั่วไป ≤10 ไฟล์ / หลักฐานการเงิน ≤10 ไฟล์) ผ่าน `uploadFile`; สรุปยอดด้วย `computeDocTotals`
- [ ] **Step 2: โหมดจาก PO (`?po=<id>`)**: โหลด PO+รายการ → `buildExpenseFromPo`; ถ้า `fetchPoExpense` พบ EXP อยู่แล้ว ให้เปลี่ยนเส้นทางไปหน้านั้นทันที; ล็อกช่องรายการ/จำนวน/ราคา/ส่วนลด/ประเภทราคา (แก้ได้เฉพาะหมวดบัญชีต่อบรรทัด, WHT, ไฟล์, หมายเหตุ) และแสดงข้อความ "ยอดผูกกับ PO แก้ที่ PO"
- [ ] **Step 3: ตรวจ** `npm run build`; ตรวจมือ: สร้าง EXP ทั้ง VAT รวม/แยก/ไม่มี VAT แล้วยอดตรงกับตัวอย่างที่คำนวณมือ; สร้างจาก PO แล้วไม่มี JV ใหม่ในหน้า Journals; ฟอร์มปฏิเสธเมื่อไม่ได้ตั้งบทบาท `ap_trade` โดยแสดงข้อความไทยจาก RPC
- [ ] **Step 4: แสดงรายการไฟล์ที่เปลี่ยน**

### Task 9: หน้ารายละเอียด EXP + ชำระเงิน

**Files:**
- Create: `src/pages/expenses/ExpenseDetailPage.jsx`, `src/components/expenses/PayExpenseModal.jsx`

**Interfaces:**
- Consumes: `fetchExpense`, `payExpense`, `cancelExpensePayment`, `cancelExpense`, `previewPaymentWht` (Task 6); `fetchPaymentAccounts` (Task 2); `CancelDocDialog`; `PaymentActionModal` (props เดียวกับที่ `PurchasingHub.jsx` ส่ง — อ่านจากบรรทัดที่เรียกใช้)
- Produces: route `/accounting/expenses/:id`

- [ ] **Step 1: เขียน `PayExpenseModal`** ช่อง: วันที่จ่าย, ยอดที่ตัดหนี้ (เติมค่าเริ่มต้น = คงเหลือ; ตรวจ `0 < ยอด ≤ คงเหลือ`), วิธีจ่าย (เงินสด/โอน/พนักงานสำรองจ่าย) กรองรายการบัญชีตาม `kind`, เลขอ้างอิง, หมายเหตุ, สลิป 0..n ไฟล์ (`uploadPaymentSlip`), ชื่อผู้สำรองจ่าย (เมื่อสำรองจ่าย); แสดงพรีวิว WHT/ยอดโอนสุทธิจาก `previewPaymentWht`
- [ ] **Step 2: เขียนหน้ารายละเอียด** แสดงหัวเอกสาร/รายการ/ยอด/ไฟล์แนบ + แท็บ "บันทึกการชำระเงิน" (ตารางการจ่าย: เลข PV, วันที่, วิธี, ยอด, WHT, สลิป, ปุ่มยกเลิกรายครั้ง) + ปุ่ม แก้ไข/ยกเลิกเอกสาร (ตามกฎ Task 4); ปุ่ม "เพิ่มการชำระเงิน": ไม่ผูก PO → `PayExpenseModal`; ผูก PO → เปิด `PaymentActionModal` (`docType='PO'`, `docId=expense.po_id`) แล้วรีเฟรชเมื่อปิด; EXP legacy แสดงอ่านอย่างเดียว
- [ ] **Step 3: ตรวจ** `npm run build`; ตรวจมือ: จ่ายเงินสด/โอน/เป็นงวด/ยกเลิกรายครั้งแล้วสถานะ-ยอดในหน้ารายการเปลี่ยนตาม; EXP ผูก PO จ่ายจากหน้านี้แล้วหน้า PO เห็นรายการจ่ายเดียวกัน
- [ ] **Step 4: แสดงรายการไฟล์ที่เปลี่ยน**

### Task 10: ปุ่มในหน้า PO + เลิกใช้ modal เดิม

**Files:**
- Modify: `src/pages/purchasing/PODetail.jsx` (แถบปุ่ม ~บรรทัด 513), `src/pages/accounting/InternalExpensesPage.jsx`, `src/pages/accounting/ExpensesPage.jsx`
- Delete (หลังไม่มีการอ้างอิง): `src/pages/accounting/ExpenseFormModal.jsx` — ก่อนลบให้ย้าย `EXPENSE_ACCOUNTS`/`WHT_RATES` ไปไฟล์ที่ยังใช้ หรือคงไว้ถ้ามีผู้ import

**Interfaces:**
- Consumes: `fetchPoExpense` (Task 6)

- [ ] **Step 1: ปุ่มใน `PODetail.jsx`** แสดงกับ PO ทุกใบ โหลด `fetchPoExpense(po.id)`: ไม่มี → "สร้างรายการค่าใช้จ่าย" นำทางไป `/accounting/expenses/new?po=${po.id}`; มี → "ดูค่าใช้จ่าย <expense_no>" ไป `/accounting/expenses/${id}`; ซ่อนปุ่มสำหรับ role ที่ไม่ใช่ `admin|accounting|management|purchasing`
- [ ] **Step 2: เปลี่ยนปุ่ม "สร้าง" ใน `InternalExpensesPage.jsx`/`ExpensesPage.jsx`** ให้ไปฟอร์มใหม่ (`?kind=internal` สำหรับ OPEX); ค้นหาการ import `ExpenseFormModal` ด้วย `grep -rn ExpenseFormModal src` ให้เหลือ 0 ก่อนลบไฟล์
- [ ] **Step 3: ตรวจ** `npm run build` ผ่าน; ตรวจมือ: PO ที่ยังไม่มี EXP → สร้าง → กลับมาหน้า PO ปุ่มเปลี่ยนเป็นลิงก์; กดสร้างซ้ำผ่าน URL ตรง ถูกเปลี่ยนเส้นทางไป EXP เดิม; ยกเลิก EXP แล้วปุ่มกลับเป็น "สร้าง"
- [ ] **Step 4: แสดงรายการไฟล์ที่เปลี่ยน**

### Task 11: การจ่ายเงินของ PO อ่านบัญชีจากบทบาท

**Files:**
- Modify: `src/lib/poPaymentAccounting.js` (`computePoPaymentAccountingPlan`, `ensureAdvanceDepositAccountId`, `ADVANCE_DEPOSIT_ACCOUNT_CODE`), `src/components/PaymentActionModal.jsx` (ทุกจุดที่ฝัง `'2110-01'`, `'1150-01'`, `'1170-01'`, `'2120-0x'` — ค้นด้วย `grep -n "'[1-5][0-9]\{3\}-[0-9]\{2\}'"`)
- Test: `tests/poPaymentAccounting.test.js` (ใหม่)

**Interfaces:**
- Consumes: `getRoleCodes` (Task 2)
- Produces: `computePoPaymentAccountingPlan({ ..., roleCodes })` โดย `roleCodes = { ap_trade, advance_deposit, wht_payable_pnd3, wht_payable_pnd53 }` ค่าเริ่มต้นเท่ารหัสเดิม; ผลลัพธ์ `debitTargetCode` และ `whtAccountCode` ใช้ค่าจาก `roleCodes`

- [ ] **Step 1: เขียนเทสต์** ด้วย `roleCodes = { ap_trade:'2111-99', advance_deposit:'1171-99', wht_payable_pnd3:'2121-91', wht_payable_pnd53:'2121-92' }`: จ่ายหลังรับของ → `debitTargetCode === '2111-99'`; ก่อนรับของ → `'1171-99'`; WHT นิติบุคคล → `whtAccountCode === '2121-92'`; ไม่ส่ง `roleCodes` → ได้ `2110-01`/`1170-01`/`2120-02` เท่าเดิม (ถดถอย); ยอดตัวเลขเท่าเดิมทุกกรณี (`totalDebit === totalCredit`)
- [ ] **Step 2: รัน** `node --test tests/poPaymentAccounting.test.js` — Expected: FAIL
- [ ] **Step 3: แก้ `poPaymentAccounting.js`** ให้รับ/ใช้ `roleCodes`; `ensureAdvanceDepositAccountId` หา id จากบทบาท `advance_deposit` (ไม่สร้างบัญชีเองตอนรันอีก)
- [ ] **Step 4: แก้ `PaymentActionModal.jsx`** โหลด `getRoleCodes()` ตอนเปิดแล้วส่งเข้าแผน และใช้ในการค้นบัญชี `chart_of_accounts` แทนรหัสฝัง
- [ ] **Step 5: รัน** เทสต์ใหม่ + `node --test tests/` ทั้งหมด — Expected: PASS; แล้ว `npm run build`
- [ ] **Step 6: แสดงรายการไฟล์ที่เปลี่ยน**

# เฟส 2 — BL/INV/CN ใช้บัญชีชุดเดียวกัน

> เริ่มเมื่อเฟส 1 ผ่านครบ; เฟสนี้ต้อง **ไม่เปลี่ยนผลลัพธ์เมื่อใช้ค่าเริ่มต้น**

### Task 12: BL/INV/CN (SQL) อ่านบัญชีจากบทบาท

**Files:**
- Create: `supabase/migrations/060_sales_docs_account_roles.sql`, `supabase/tests/060_sales_docs_account_roles_checks.sql`

**Interfaces:**
- Consumes: `acct_role` (Task 1)
- Produces: บทบาทเพิ่ม `ar_trade` (Asset, `1130-01`), `wht_receivable` (Asset, `1160-01`), `output_vat` (Liability, `2130-01`), `output_vat_undue` (Liability, `2130-02`), `revenue_product` (Revenue, `4110-01`), `revenue_service` (Revenue, `4110-02`), `revenue_other` (Revenue, `4120-01`); `sales_billing_account_id(p_code)` คงอยู่ (ใช้โดยโค้ดรับเงินสด/ธนาคาร) แต่จุดเรียกบัญชีที่เป็นบทบาทเปลี่ยนไปใช้ `acct_role(...)`

- [ ] **Step 1: ก่อนเขียน — รันชุดตรวจเดิม** `supabase/tests/050…055` ทั้งหมดบน DB ปัจจุบัน บันทึกว่าผ่านทั้งหมด (baseline); แล้วหาฉบับล่าสุดของแต่ละฟังก์ชันด้วย `grep -n "create or replace function public.<ชื่อ>" supabase/migrations/05*.sql` สำหรับ `create_tax_receipt`, `create_billing_note`, `create_cash_tax_receipt`, `on_sales_invoice_status_change`, `cancel_sales_document` และรายการรหัสที่ฝัง (ผลนับไว้แล้ว: `1130-01`, `1160-01`, `2130-01`, `2130-02`, `4110-01`, `4110-02`, `4120-01` และบัญชีเงินสด/ธนาคารใน 052)
- [ ] **Step 2: เขียนชุดตรวจ 060**: check1 ด้วยค่าเริ่มต้น สร้าง BL→INV แล้ว JV ตรงกับผลเดิมทุกบรรทัด (รหัสบัญชี/ยอด); check2 ตั้ง `ar_trade` ไปบัญชีทดสอบใหม่แล้วออก BL ใหม่ → Dr ไปบัญชีใหม่; check3 BL ที่ออกก่อนเปลี่ยนบทบาทแล้วยกเลิกหลังเปลี่ยน → กลับรายการใช้บัญชีเดิมจากบรรทัด JV เดิม ไม่ใช่บัญชีใหม่; check4 บทบาทถูกลบ → ออก BL ไม่ได้และข้อความมี `ยังไม่ได้ตั้งค่าบัญชี`; check5 ประเภทรายได้ product/service/other ลงบทบาทถูกตัว
- [ ] **Step 3: รัน** ชุดตรวจ 060 — Expected: FAIL (ไม่มีบทบาทใหม่)
- [ ] **Step 4: เขียน migration 060**: seed บทบาทใหม่; `create or replace` ฟังก์ชันที่ระบุใน Step 1 โดยคัดจาก **ฉบับล่าสุด** แล้วแทนเฉพาะจุดเรียกรหัสบัญชีที่เป็นบทบาทด้วย `acct_role(...)` (ห้ามเปลี่ยนตรรกะอื่น); ปิดด้วย `notify pgrst, 'reload schema';`
- [ ] **Step 5: รันชุดตรวจ 050…055 + 060 ทั้งหมด** — Expected: ผ่านเท่ากับ baseline และ `OK: all 060 checks passed (test data rolled back)`
- [ ] **Step 6: แสดงรายการไฟล์ที่เปลี่ยน**

### Task 13: ใบลดหนี้/เอกสารขาย (JS) อ่านบัญชีจากบทบาท

**Files:**
- Modify: `src/lib/creditNoteAccounting.js` (`CN_ACCOUNT_CODES`, รหัสที่ฝัง), `src/components/accounting/CreditNoteModal.jsx` (`'4110-01'` ×2), `src/lib/salesDocuments.js` (`'4110-02'`, `'4120-01'`), `src/lib/accountRoles.js` (`ROLE_DEFS` เพิ่ม phase 2), `src/pages/accounting/AccountSettingsPage.jsx` (แสดงบทบาทใหม่)
- Test: `tests/creditNoteAccounting.test.js` (มีอยู่แล้ว เพิ่มเคส), `tests/salesDocuments.test.js`

**Interfaces:**
- Consumes: `getRoleCodes` (Task 2), บทบาทจาก Task 12
- Produces: ฟังก์ชันใน `creditNoteAccounting.js` รับ `roleCodes` (ค่าเริ่มต้นเท่ารหัสเดิม) เพื่อให้ผู้เรียกที่ไม่ส่งยังได้ผลเดิม

- [ ] **Step 1: รัน** `node --test tests/creditNoteAccounting.test.js tests/salesDocuments.test.js` เป็น baseline — Expected: PASS
- [ ] **Step 2: เพิ่มเทสต์** ส่ง `roleCodes` ที่ override `ar_trade`/`output_vat`/`revenue_product` แล้วบรรทัด JV ที่คำนวณใช้รหัสใหม่; ไม่ส่ง → ผลเดิมทุกค่า
- [ ] **Step 3: รัน** — Expected: FAIL เฉพาะเคส override
- [ ] **Step 4: แก้ไฟล์ตาม Files**; `CreditNoteModal.jsx` โหลด `getRoleCodes()` แล้วส่งต่อ; เพิ่มบทบาทเฟส 2 ใน `ROLE_DEFS`
- [ ] **Step 5: รัน** `node --test tests/` ทั้งหมด + `npm run build` — Expected: PASS
- [ ] **Step 6: แสดงรายการไฟล์ที่เปลี่ยน**

---

## Self-Review

- **ครอบคลุม spec:** กฎ "ใครเป็นเจ้าของต้นทุน" (Task 4, 5, 9, 11), ปุ่ม PO ทุกใบ/ไปหน้า EXP เดิม/unique (Task 4, 10), ชำระเป็นงวด/เงินสดหรือโอน/สลิปไม่บังคับ/พนักงานสำรองจ่าย (Task 5, 9), ใช้ `payment_transactions` + view (Task 4), เมนูตั้งค่าบัญชี + บัญชีรับจ่ายเงิน CRUD (Task 1–3), บั๊ก `2140-01` (Global Constraints, Task 1 seed), ข้อมูลเดิม/legacy (Task 4, 7), เลิก modal เดิม (Task 10), เฟส 2 BL/INV/CN (Task 12–13)
- **เปิดไว้ให้ผู้สร้างยืนยันจากโค้ดจริง (ไม่ใช่ช่องว่างของแผน):** ชื่อคอลัมน์ยอดของ `purchase_orders`, ค่าที่ `tax_records.tax_type` รับ, การย้ายขั้นตอน "คืนเงินสำรองจ่าย" ใน Task 7, props ของ `PaymentActionModal` ใน Task 9
- **ความสอดคล้องของชื่อ:** `acct_role`, `getRoleCodes`, `roleCodes`, `pay_expense`/`payExpense`, `expenses_with_payment`, `pay_status`, `fetchPoExpense`, `buildExpenseFromPo`, `previewPaymentWht` ใช้ตรงกันทุก task
