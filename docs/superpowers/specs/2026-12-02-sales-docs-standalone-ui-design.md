# ใบวางบิล / ใบเสร็จ / ใบลดหนี้: หน้าจอแบบ QT + สร้างแบบอ้างอิงหรือไม่อ้างอิง

ต่อยอดจาก `2026-12-02-sales-billing-documents-design.md` (chain QT → BL → INV → CN, การลงบัญชี, cascade cancel ยังใช้ตามเดิมทุกข้อ เว้นที่เขียนไว้ที่นี่)

## เจตนา

ผู้ใช้ต้องการให้ BL / INV / CN ทำงานเหมือนเอกสารจัดซื้อ (QT → PR → PO):
- หน้ารายการ ฟอร์มสร้าง และหน้ารายละเอียด หน้าตาเหมือนหน้า QT
- สร้างเอกสารเองได้จากหน้ารายการ โดยเลือกได้ว่าจะอ้างอิงเอกสารก่อนหน้าหรือไม่ แบบเดียวกับ PO ที่เลือก PR หรือ "สั่งซื้อตรง"
- เมนูทั้งสามย้ายไปอยู่ใต้ "งานขายและเสนอราคา" แทน "บัญชีและรายงาน"

เหตุผล: เดิมสร้าง BL ได้ทางเดียวจากแผงงวดของ QT, INV จาก BL, CN จาก INV และหน้าจอเป็นตารางเรียบ ๆ ไม่เหมือนส่วนอื่นของระบบ

## เป้าหมาย / ไม่ทำ / ห้ามเกิด

เป้าหมาย
- BL: อ้างอิง QT (เลือกงวด) หรือไม่อ้างอิง (กรอกลูกค้า + รายการเอง)
- INV: อ้างอิง BL หรือไม่อ้างอิง (ขายเงินสด)
- CN: ต้องอ้างอิง INV เสมอ (ประมวลรัษฎากร ม.86/10 ใบลดหนี้ต้องอ้างใบกำกับภาษีเดิม)
- หน้า List / Form / Detail ชุดเดียวใช้ร่วมกันทั้ง 3 ประเภท หน้าตาตามหน้า QT

ไม่ทำ
- แก้ไขรายการ/ยอดของ BL หรือ INV หลังสร้าง (JV ลงแล้ว): ผิดให้ยกเลิกแล้วออกใหม่ (วันที่ BL ยังแก้ได้ตามเดิม)
- CN แบบไม่อ้างอิง
- แก้ไฟล์ QuotationList / QuotationForm / QuotationDetail (ยกเว้นปุ่มในแผงงวดที่เปลี่ยนไปเปิดฟอร์มใหม่)
- สต็อก: BL/INV แบบไม่อ้างอิงไม่ตัดสต็อก

ห้ามเกิด
- เอกสารเดิม (ที่มาจาก QT, legacy) ลงบัญชีหรือแสดงผลต่างจากเดิม
- JV ไม่สมดุล หรือลงบัญชีซ้ำ
- ลิงก์เก่า `/accounting/billing...` ใช้ไม่ได้

## ทางที่พิจารณา

1. **ชุดหน้าจอใหม่ 3 หน้าใช้ร่วมกัน (เลือก)**: คัดลอกโครงหน้าตา QT มาเป็น component ใหม่ ไม่แตะไฟล์ QT เสี่ยงต่ำ แลกกับต้องตามแก้ถ้าหน้า QT เปลี่ยนหน้าตา
2. แก้หน้า QT ให้รองรับหลายประเภทเอกสาร: เหมือน 100% แต่ตรรกะ BOQ/PR/สต็อกปนบัญชี เสี่ยงทำ QT พัง
3. คงหน้ารายการเดิม เพิ่มแค่ฟอร์ม: ไม่ตรงความต้องการ "หน้าตาเหมือน QT"

ผู้ใช้เลือกทางที่ 1 และให้ทำแบบ native (ไม่ใช้ subagent)

## พฤติกรรม

| เอกสาร | อ้างอิง | ไม่อ้างอิง |
|---|---|---|
| BL | เลือก QT → เลือกงวดที่ยังไม่วางบิล → 1 บรรทัด "งวดที่ N ตามใบเสนอราคา {qt_no}" ยอดตามงวด ดึงลูกค้า โครงการ ประเภทงาน vat_point VAT/WHT จาก QT (แก้ไม่ได้ ยกเว้นวันที่/ครบกำหนด/หมายเหตุ) | เลือกลูกค้าจากทะเบียน (snapshot ชื่อ เลขภาษี ที่อยู่) โครงการไม่บังคับ เลือกประเภทงาน (project/product → ค่าเริ่มต้น vat_point ตาม `defaultVatPoint`) กรอกรายการ ส่วนลด VAT (รวม/แยก/ยกเว้น) WHT แบบฟอร์ม QT |
| INV | เลือก BL สถานะรอเก็บเงินที่ยังไม่มี INV → แสดงรายการของ BL แบบอ่านอย่างเดียว กรอกวันที่รับเงิน บัญชีรับเงิน % WHT สลิป (บังคับ) | ขายเงินสด: กรอกเหมือน BL ไม่อ้างอิง + ส่วนรับเงินเหมือนฝั่งอ้างอิง |
| CN | เลือก INV ที่ยังไม่ยกเลิก → ฟอร์มลดหนี้ตามตรรกะเดิมของ `CreditNoteModal` / `creditNoteAccounting.js` | ไม่มี |

ช่องเลือกอ้างอิงใช้ `SearchableSelect` แบบหน้า PO: ตัวเลือกแรก "ไม่อ้างอิง (ออกตรง)" (ไม่มีใน CN) ตามด้วยเอกสารที่ใช้ได้ (เลขที่ · ลูกค้า · ยอด · สถานะ)

ทางลัดเดิมยังอยู่ แต่ไปเปิดฟอร์มใหม่พร้อมเติมค่าให้:
- แผงงวดใน QT → `/sales/billing/new?quotation_id=..&seq=..`
- ปุ่ม "ออกใบเสร็จ" ใน BL → `/sales/receipts/new?billing_id=..`
- ปุ่ม "ออกใบลดหนี้" ใน INV → `/sales/credit-notes/new?tax_receipt_id=..`

## การลงบัญชี

- BL อ้างอิง QT: เหมือนเดิม
- BL ไม่อ้างอิง: trigger เดิม แต่ประเภทงานมาจาก `coalesce(quotations.type, sales_invoices.sale_type)` → 4110-02 / 4120-01, VAT ตาม `vat_point` ของ BL
- INV อ้างอิง BL: `create_tax_receipt` เดิม
- INV ไม่อ้างอิง (ใหม่, JV `RC` สถานะรอดำเนินการ, ลงวันที่ออก):
  - Dr บัญชีรับเงิน (1110-xx / 1120-xx) = total − wht
  - Dr 1160-01 = wht (ถ้า > 0)
  - Cr รายได้ 4110-02 / 4120-01 = subtotal
  - Cr 2130-01 = vat (ถ้า > 0) + `tax_records` OUTPUT_VAT ลงเลข IV
  - ไม่ผ่าน AR (1130-01)
- CN: เหมือนเดิม ถ้า INV ไม่มี BL ให้ข้ามการปรับยอด/สถานะ BL (ทั้งตอนออกและตอนยกเลิก CN)
- ยกเลิก: INV ไม่อ้างอิงยกเลิกตรงไม่ได้ ต้องออก CN (กฎเดิมของ INV) ส่วน BL ไม่อ้างอิงยกเลิกได้ตามกฎ BL เดิม

## ฐานข้อมูล (migration 053, idempotent)

- `sales_invoices` เพิ่ม: `sale_type text check in ('project','product')`, `customer_name text`, `customer_tax_id text`, `customer_address text`, `customer_branch text`, `tax_type text` (ค่าเดียวกับ QT: vat_included / vat_excluded / vat_exempt)
- `tax_receipts`: `billing_id` เป็น nullable; เพิ่ม `sale_type`, `customer_name`, `customer_tax_id`, `customer_address`, `customer_branch`, `tax_type`, `discount_amount numeric(15,2) default 0` (`notes` มีแล้วจาก 051; ไม่ต้องมี vat_point เพราะ INV ไม่อ้างอิงรับรู้ VAT ที่ INV เสมอ)
- ตารางรายการใหม่ 2 ตาราง (FK + on delete cascade, RLS role เดียวกับตารางแม่):
  - `sales_invoice_items(id, billing_id → sales_invoices, seq, item_id, item_code, item_name not null, description, quantity > 0, unit, unit_price, discount_percent, total_amount)`
  - `tax_receipt_items(...)` คอลัมน์เดียวกัน FK `tax_receipt_id → tax_receipts`
  - BL เก่าไม่มีรายการ: หน้าจอ/ใบพิมพ์แสดง 1 บรรทัดสังเคราะห์จากยอด (เหมือนปัจจุบัน)
- RPC ใหม่ (security definer, ตรวจ role admin/accounting/management แบบ 051):
  - `create_billing_note(p_header jsonb, p_items jsonb) returns sales_invoices`: ใช้ทั้งแบบอ้างอิง QT (header มี quotation_id + installment_seq, ตรวจ QT ไม่ถูกยกเลิก และงวดซ้ำกันด้วย unique index เดิม; ยอดงวดยังคำนวณฝั่ง client ด้วย `buildBillingAmounts` เหมือนปัจจุบัน) และไม่อ้างอิง; insert BL (เลข `next_monthly_doc_no('BL', issue_date)`, สถานะรอเก็บเงิน) + items ในทรานแซกชันเดียว trigger ลงบัญชีเอง แทนการ insert ฝั่ง client ใน `createBillingForInstallment`
  - `create_cash_tax_receipt(p_header jsonb, p_items jsonb, p_receive_account_code text, p_wht_rate numeric, p_slip_keys jsonb) returns tax_receipts`: validation เดียวกับ `create_tax_receipt` (สลิป ≥ 1, บัญชี 1110/1120, wht 0–100) แล้ว insert INV + items + JV ข้างบน
  - เอกสารแบบไม่อ้างอิง: ยอดใน header ฝั่ง server คำนวณซ้ำจาก items + tax_type + vat_rate + discount (ไม่เชื่อยอดจาก client) ใช้สูตรเดียวกับ `calculateTaxBreakdown` ใน `src/lib/tax.js`
- `cancel_sales_document` และส่วน CN: รองรับ `billing_id is null`

## หน้าจอ

Routes ใหม่ (เปลี่ยน `/accounting/billing|tax-invoices|credit-notes[/:id]` เป็น `<Navigate>` ไปที่ใหม่):

| | รายการ | สร้าง | รายละเอียด |
|---|---|---|---|
| BL | `/sales/billing` | `/sales/billing/new` | `/sales/billing/:id` |
| INV | `/sales/receipts` | `/sales/receipts/new` | `/sales/receipts/:id` |
| CN | `/sales/credit-notes` | `/sales/credit-notes/new` | `/sales/credit-notes/:id` |

guard role: admin, accounting, management (ตาม RLS ของ tax_receipts)

เมนู `src/lib/roles.js` ใต้ "งานขายและเสนอราคา": ใบเสนอราคา (QT) → ใบวางบิล (BL) → ใบเสร็จ/ใบกำกับภาษี (INV) → ใบลดหนี้ (CN) → BOQ → ทะเบียนลูกค้า ลบ 3 รายการออกจาก "บัญชีและรายงาน" และ `AccountingLayout` อัปเดต breadcrumb ใน `src/lib/navigation.js`

**รายการ** (โครงตาม `QuotationList`): หัวเรื่อง + คำอธิบาย + ปุ่ม "สร้าง…" · การ์ดสรุป 4 ใบ (ทั้งหมด + สถานะหลัก 2 ใบ + ยกเลิก, แสดงจำนวนและยอดรวม, คลิกเพื่อกรอง) · ช่องค้นหา + ช่วงวันที่ · ตาราง: เลขที่/วันที่, ลูกค้า/โครงการ, อ้างอิง (ลิงก์, หรือ "ออกตรง"), ยอดรวม, สถานะ, เมนู ⋯ (ดู, พิมพ์, สร้างเอกสารถัดไป, ยกเลิก) · แบ่งหน้า

**ฟอร์มสร้าง** (โครงตาม `QuotationForm`/`POForm`, การ์ดเป็นขั้นตอนมีเลขกำกับ):
1. เอกสารอ้างอิง
2. ลูกค้า & โครงการ (`CustomerSelectField`, `SearchableProjectSelect`) + ประเภทงาน + vat_point (BL)
3. รายการ (ตารางแก้ได้: ชื่อ, รายละเอียด, จำนวน, หน่วย, ราคา/หน่วย, ส่วนลด %, รวม; อ่านอย่างเดียวเมื่ออ้างอิง)
4. สรุปยอด (ส่วนลด, VAT แบบ, WHT) · INV เพิ่มการ์ด "รับเงิน" (วันที่, บัญชีรับเงิน, WHT %, อัปโหลดสลิป)
ปุ่มบันทึก → เรียก RPC → ไปหน้ารายละเอียด

**รายละเอียด** (โครงตาม `QuotationDetail`): หัว (เลขที่, สถานะ, ชื่อเอกสารตาม `printTitle`) + แถบ chain QT → BL → INV → CN · ข้อมูลลูกค้า · ตารางรายการ · สรุปยอด · สลิป (INV) · JV ที่เกี่ยวข้อง · ปุ่ม: พิมพ์, สร้างเอกสารถัดไป, ยกเลิก (`CancelDocDialog` เดิม)

ใบพิมพ์ `SalesDocPrintModal`: ใช้รายการจากตารางใหม่ถ้ามี, ไม่มีก็บรรทัดสังเคราะห์; ข้อมูลลูกค้าจาก snapshot บนเอกสารถ้ามี, ไม่มีก็จาก QT

## ทิ้ง / แทนที่

- `SalesDocList.jsx`, `SalesDocDetail.jsx`, `BillingNotesPage/TaxReceiptsPage/CreditNotesPage.jsx` → แทนด้วยชุดใหม่
- `CreateTaxReceiptModal.jsx` → ส่วนรับเงินย้ายเข้าฟอร์ม INV
- `CreditNoteModal.jsx`: คงไว้ (ใช้ใน `PaymentActionModal` และ `ArAgingPage`) ฟอร์ม CN ใหม่ใช้ส่วนคำนวณ/บันทึกจาก `creditNoteAccounting.js` ตัวเดียวกัน ไม่เขียนตรรกะลงบัญชีซ้ำ

## การทดสอบ

- `node --test tests/*.test.js`: helper ใหม่ (สร้าง payload ฟอร์ม, คำนวณยอดจาก items, ตัวเลือกอ้างอิง, เส้นทาง redirect)
- `supabase/tests/053_*.sql` (BEGIN…ROLLBACK): BL ไม่อ้างอิง product → Cr 4120-01; INV เงินสด JV สมดุลและไม่แตะ 1130-01; tax_records ถูกสร้าง; CN บน INV เงินสดไม่พังและไม่แตะ BL; ยกเลิก INV เงินสดถูกบล็อก; ยอดจาก client ที่ผิดถูกคำนวณใหม่

## การตัดสินใจของ Claude (ผู้ใช้ตรวจได้)

- RPC เดียว `create_billing_note` แทน insert ฝั่ง client เพื่อให้ BL + items อยู่ในทรานแซกชันเดียว
- ตารางรายการแยก 2 ตาราง (มี FK) แทนตารางรวม
- เอกสารหลังสร้างแก้รายการไม่ได้
- URL ใหม่ใต้ `/sales/...` + redirect ลิงก์เก่า
- ไม่ตัดสต็อกจาก BL/INV ไม่อ้างอิง
- role ที่เห็นเมนู = admin/accounting/management (ฝ่ายจัดซื้อ/สโตร์ไม่เห็นแม้อยู่ในหมวดงานขาย)
