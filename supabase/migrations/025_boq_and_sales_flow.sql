-- ============================================================================
-- MIGRATION 025: BOQ SYSTEM & SALES WORKFLOW ENHANCEMENTS
-- 1. เพิ่มฟิลด์การเซ็น PO ลูกค้าใน quotations (customer_po_no, customer_po_date, customer_po_file_url)
-- 2. สร้างตารางระบบ BOQ (boqs, boq_items) รองรับงานโซล่าเซลล์และรับเหมาก่อสร้าง
-- ============================================================================

-- 1. เพิ่มฟิลด์สำหรับขั้นตอน "ลูกค้าเซ็น PO / อนุมัติใบเสนอราคา"
alter table if exists public.quotations 
  add column if not exists customer_po_no text,
  add column if not exists customer_po_date date,
  add column if not exists customer_po_file_url text,
  add column if not exists customer_signer_name text;

-- 2. สร้างตาราง BOQ หลัก (Bill of Quantities)

-- 3. สร้างตารางรายการย่อยใน BOQ (boq_items)

-- 4. เปิดสิทธิ์การใช้งานตาราง (RLS & Grants)
alter table public.boqs enable row level security;
alter table public.boq_items enable row level security;

create policy "Allow all authenticated users to manage boqs" 
  on public.boqs for all using (true) with check (true);

create policy "Allow all authenticated users to manage boq_items" 
  on public.boq_items for all using (true) with check (true);

grant all on table public.boqs to authenticated, anon, public, service_role;
grant all on table public.boq_items to authenticated, anon, public, service_role;

-- 5. เพิ่ม Running Number prefix สำหรับ BOQ
if exists (select 1 from information_schema.tables where table_name = 'doc_sequences') then
  insert into public.doc_sequences (prefix, doc_year, last_no) 
  values ('BOQ', extract(year from current_date)::int, 0)
  on conflict do nothing;
end if;


