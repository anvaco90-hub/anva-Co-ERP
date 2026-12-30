-- 171: cancelling a sales document posts its reversal journal as approved.
-- Bug (found testing 170): cancel_sales_document voids each journal with sales_billing_void_journal. For an
-- approved journal that inserts a mirror reversal as 'รอดำเนินการ' and nobody approves it, so in approved-only
-- reports a cancelled CN / INV / BL still counts. Seen: CN2026120001 cancelled, reversal JV2026120031 pending.
-- Same fix as 162 / 163 / 164 / 167 (cancel_purchase_order): after the void, approve the pending reversal of an
-- approved original and stamp source_key = 'REV:' || original id (unique index ux_journal_entries_source_key,
-- so one journal can be reversed only once).
--
-- 1. public.sales_approve_void_reversal(original jv, doc no): internal helper, no grant to app roles.
-- 2. cancel_sales_document: patched in place (pg_get_functiondef + anchor, marker sales-rev-approve-171) after
--    the three void calls: CN journal, INV journal, BL journals. The tax-record-only call (jv null) is untouched.
--    sales_billing_void_journal itself is unchanged: 144 / 162 / 163 / 164 / 167 approve the pending reversal
--    after calling it and would break if it approved by itself.
-- 3. Backfill: pending reversals already left by cancelled CN / INV / BL are approved one by one; a row the
--    period lock (165) or another guard refuses is skipped with a NOTICE and stays pending.
--
-- Run in the SQL Editor as one script. Re-running is safe: the patch is skipped once the marker is present.

begin;

-- 1. helper
create or replace function public.sales_approve_void_reversal(p_orig_jv uuid, p_doc_no text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rev uuid;
begin
  -- no journal, or a pending one: sales_billing_void_journal just set it to 'ยกเลิก', nothing to approve
  if p_orig_jv is null
     or not exists (select 1 from journal_entries where id = p_orig_jv and accounting_status = 'อนุมัติแล้ว') then
    return;
  end if;

  select r.id into v_rev
    from journal_entries r, journal_entries o
   where o.id = p_orig_jv
     and r.reference_type = o.reference_type
     and r.reference_id is not distinct from o.reference_id
     and r.accounting_status = 'รอดำเนินการ'
     and r.description = 'กลับรายการ ' || coalesce(o.description, o.entry_no)
   order by r.created_at desc, r.entry_no desc
   limit 1;
  if v_rev is null then
    raise exception 'ยกเลิกไม่ได้: สร้างรายการกลับบัญชีของ % ไม่สำเร็จ', coalesce(p_doc_no, p_orig_jv::text);
  end if;

  update journal_entries
     set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now(),
         source_key = 'REV:' || p_orig_jv
   where id = v_rev;
end $$;

revoke all on function public.sales_approve_void_reversal(uuid, text) from public, anon, authenticated;

-- 2. patch cancel_sales_document
do $do$
declare
  def text;
  a_cn  constant text := 'perform sales_billing_void_journal((select journal_entry_id from credit_notes where id = v_ids[i]), v_nos[i]);';
  a_inv constant text := 'perform sales_billing_void_journal((select journal_entry_id from tax_receipts where id = v_ids[i]), v_nos[i]);';
  a_bl  constant text := 'perform sales_billing_void_journal(v_jv.id, v_nos[i]);';
  cnt int;
  a text;
begin
  def := pg_get_functiondef('public.cancel_sales_document(text, uuid, text, boolean)'::regprocedure);
  if position('sales-rev-approve-171' in def) > 0 then
    raise notice 'cancel_sales_document already patched (171), skipped';
    return;
  end if;
  foreach a in array array[a_cn, a_inv, a_bl] loop
    cnt := (length(def) - length(replace(def, a, ''))) / length(a);
    if cnt <> 1 then
      raise exception 'cancel_sales_document: anchor found % times, expected 1, nothing was changed: %', cnt, a;
    end if;
  end loop;
  def := replace(def, a_cn, a_cn || E'\n        /* sales-rev-approve-171 */\n        perform sales_approve_void_reversal((select journal_entry_id from credit_notes where id = v_ids[i]), v_nos[i]);');
  def := replace(def, a_inv, a_inv || E'\n        perform sales_approve_void_reversal((select journal_entry_id from tax_receipts where id = v_ids[i]), v_nos[i]);');
  def := replace(def, a_bl, a_bl || E'\n          perform sales_approve_void_reversal(v_jv.id, v_nos[i]);');
  execute def;
end $do$;

-- 3. backfill reversals already left pending by cancelled sales docs
do $do$
declare
  o record;
  n_ok int := 0;
  n_skip int := 0;
begin
  for o in
    select distinct j.id, j.entry_no, x.doc_no
      from (
        select c.journal_entry_id as jv_id, null::uuid as bl_id, c.cn_no as doc_no
          from credit_notes c where c.status = 'ยกเลิก' and c.journal_entry_id is not null
        union all
        select r.journal_entry_id, null, r.receipt_no
          from tax_receipts r where r.status = 'ยกเลิก' and r.journal_entry_id is not null
        union all
        select null, b.id, b.invoice_no
          from sales_invoices b where b.status = 'ยกเลิก'
      ) x
      join journal_entries j
        on (x.jv_id is not null and j.id = x.jv_id)
        or (x.bl_id is not null and j.reference_type = 'INV' and j.reference_id = x.bl_id
            and coalesce(j.description, '') not like 'กลับรายการ%')
     where j.accounting_status = 'อนุมัติแล้ว'
       and not exists (select 1 from journal_entries s where s.source_key = 'REV:' || j.id)
       and exists (select 1 from journal_entries r
                    where r.reference_type = j.reference_type
                      and r.reference_id is not distinct from j.reference_id
                      and r.accounting_status = 'รอดำเนินการ'
                      and r.description = 'กลับรายการ ' || coalesce(j.description, j.entry_no))
  loop
    begin
      perform sales_approve_void_reversal(o.id, o.doc_no);
      n_ok := n_ok + 1;
    exception when others then
      n_skip := n_skip + 1;
      raise notice 'skip reversal of % (%): %', o.entry_no, o.doc_no, sqlerrm;
    end;
  end loop;
  raise notice '171 backfill: approved % reversal(s), skipped %', n_ok, n_skip;
end $do$;

commit;

notify pgrst, 'reload schema';
