-- ขั้นที่ 8: โมดูลใบเสนอราคา (Quotation Module - QT)
-- รองรับการออกใบเสนอราคา รันเลขอัตโนมัติ (เช่น QT2026110012)
-- ข้อมูลลูกค้า, โครงการ, คลังสินค้า, ส่วนลด %, ภาษี VAT/WHT, ลายเซ็น, โน้ตภายใน, และไฟล์แนบ

------------------------------------------------------------
-- 1) ตารางลูกค้า (Customers)
------------------------------------------------------------

alter table customers enable row level security;
create policy "read_customers" on customers for select using (get_my_role() is not null);
create policy "write_customers" on customers for all using (get_my_role() in ('admin','management','accounting','purchasing','store'))
  with check (get_my_role() in ('admin','management','accounting','purchasing','store'));

------------------------------------------------------------
-- 2) ตารางใบเสนอราคา (Quotations)
------------------------------------------------------------

alter table quotations enable row level security;
alter table quotation_items enable row level security;

create policy "read_quotations" on quotations for select using (get_my_role() is not null);
create policy "write_quotations" on quotations for all using (get_my_role() in ('admin','management','accounting','purchasing','store'))
  with check (get_my_role() in ('admin','management','accounting','purchasing','store'));

create policy "read_quotation_items" on quotation_items for select using (get_my_role() is not null);
create policy "write_quotation_items" on quotation_items for all using (get_my_role() in ('admin','management','accounting','purchasing','store'))
  with check (get_my_role() in ('admin','management','accounting','purchasing','store'));

------------------------------------------------------------
-- 3) ฟังก์ชันรันเลขที่ใบเสนอราคาอัตโนมัติ (เช่น QT2026110012)
------------------------------------------------------------
create or replace function generate_quotation_no()
returns text language plpgsql security definer set search_path = public as $$
declare
  v_prefix text := 'QT' || to_char(current_date, 'YYYYMM');
  v_next int;
begin
  insert into doc_sequences (prefix, doc_year, last_no)
  values (v_prefix, 0, 1)
  on conflict (prefix, doc_year)
  do update set last_no = doc_sequences.last_no + 1
  returning last_no into v_next;

  return v_prefix || lpad(v_next::text, 4, '0');
end $$;

revoke all on function generate_quotation_no() from public, anon;
grant execute on function generate_quotation_no() to authenticated;

notify pgrst, 'reload schema';


