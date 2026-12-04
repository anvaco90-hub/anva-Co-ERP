-- MIGRATION 071: ตรวจ role ภายใน RPC security definer ที่เขียนสต็อก/จัดซื้อ (ต่อจาก 070 ที่ปิดแค่ anon)
-- ปัญหา: ผู้ใช้ที่ล็อกอินแล้วทุก role (เช่น hr, accounting) เรียก supabase.rpc('adjust_stock', ...) ตรงๆ ได้
-- แก้: แทรกการตรวจ get_my_role() เป็นคำสั่งแรกหลัง begin ของแต่ละฟังก์ชัน โดยอ่านนิยามปัจจุบันจาก pg_get_functiondef
--      (ไม่เขียนเนื้อฟังก์ชันใหม่ จึงไม่ทับ logic ล่าสุดจาก 017-043)
-- สิทธิ์ตรงกับฝั่ง client (src/lib/store.js, src/lib/purchasing.js):
--   create_purchase_requisition, create_purchase_order, confirm_goods_receipt, post_goods_receipt_accounting_and_ap : purchasing, store, admin
--   confirm_stock_issue : store, admin, purchasing
--   adjust_stock        : store, admin
-- service_role (auth.role() = 'service_role') ผ่านได้
-- ทำซ้ำได้: ฟังก์ชันที่มี marker 'role-guard-071' แล้วจะข้าม ถ้าหา begin ไม่เจอจะ raise exception และ rollback ทั้งหมด
-- หลังรัน: reload PostgREST schema

begin;

do $$
declare
  spec record;
  r record;
  def text;
  p_body int;
  p_begin int;
  guard text;
begin
  for spec in
    select * from (values
      ('create_purchase_requisition',          array['purchasing','store','admin']),
      ('create_purchase_order',                array['purchasing','store','admin']),
      ('confirm_goods_receipt',                array['purchasing','store','admin']),
      ('post_goods_receipt_accounting_and_ap', array['purchasing','store','admin']),
      ('confirm_stock_issue',                  array['store','admin','purchasing']),
      ('adjust_stock',                         array['store','admin'])
    ) as t(fname, roles)
  loop
    for r in
      select p.oid, p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = spec.fname
    loop
      def := pg_get_functiondef(r.oid);
      if position('role-guard-071' in def) > 0 then
        continue;
      end if;

      p_body := position('$function$' in def);
      if p_body = 0 then
        raise exception 'ไม่พบ $function$ ใน %', r.sig;
      end if;
      p_begin := position(E'\nbegin' in substr(def, p_body));
      if p_begin = 0 then
        raise exception 'ไม่พบ begin ใน % — ไม่ได้แก้ ต้องแก้มือ', r.sig;
      end if;
      p_begin := p_body + p_begin - 1 + length(E'\nbegin');

      guard := format(
        E'\n  -- role-guard-071\n  if coalesce(auth.role(), '''') <> ''service_role'' and coalesce(get_my_role(), '''') <> all (%L::text[]) then\n    raise exception ''ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้'' using errcode = ''42501'';\n  end if;',
        spec.roles
      );

      execute substr(def, 1, p_begin - 1) || guard || substr(def, p_begin);
    end loop;
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';
