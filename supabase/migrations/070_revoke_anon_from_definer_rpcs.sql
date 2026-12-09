-- MIGRATION 070: เอาสิทธิ์ anon/public ออกจาก RPC security definer ที่เขียนสต็อก/จัดซื้อ/บัญชี
-- ปัญหา: migration 017/018/019/031/032/033/042/043 grant execute ให้ public + anon
--        ฟังก์ชันเหล่านี้เป็น security definer และไม่ตรวจ role จึงถูกเรียกโดยไม่ล็อกอินได้
-- แก้: revoke จาก public, anon ทุก signature ที่มีอยู่จริง (วนจาก pg_proc ไม่ต้องเดา signature)
--      เหลือ authenticated + service_role เหมือนเดิม จึงไม่กระทบผู้ใช้ที่ล็อกอิน
-- ยังไม่ได้ใส่การตรวจ role ราย role ในตัวฟังก์ชัน (ต้องเขียนเนื้อฟังก์ชันใหม่ แยกทำทีหลัง)
-- ทำซ้ำได้ หลังรัน: reload PostgREST schema

begin;

do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'confirm_stock_issue',
        'create_purchase_requisition',
        'create_purchase_order',
        'adjust_stock',
        'confirm_goods_receipt',
        'post_goods_receipt_accounting_and_ap'
      )
  loop
    execute format('revoke execute on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated, service_role', r.sig);
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';
