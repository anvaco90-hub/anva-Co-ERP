-- 219: four accounting fixes.
-- 1. Numbers over 9999 in a month: lpad(n, 4) cuts 10000 to "1000", a number that is already used, so every later posting
--    of that month failed. The number now grows to five digits.
-- 2. Cancelling a deposit after the goods arrived: the receipt journal had already cleared the deposit against the
--    payable, so the advance account went negative and the payable was short by the same amount. cancel_po_payment now
--    posts Dr advance / Cr payable for the part that no longer has a deposit behind it; cancel_purchase_order takes that
--    entry back with the receipt.
-- 3. VAT of a locked month could be cancelled, which changed a month already filed. A cancel (or an edit that replaces the
--    journal) is now refused while the period lock covers the end of the tax month. Unlock the period, or issue a credit note.
--    WHT keeps its own filed guard.
-- 4. cancel_ap_opening: an opening payable typed by mistake can be cancelled, once its payments are cancelled.
-- Not done: purchase orders whose deposit was cancelled before this file keep their wrong balances until the next payment
-- of that order is cancelled.
-- Five live functions are patched in place, marker cancel-fixes-219. Needs 101, 165, 209. Re-running is safe.
-- Rollback: in the five functions replace each marked text by its "anchor" below, then
--   drop trigger trg_vat_locked_month on public.tax_records; drop function public._vat_locked_month_guard(),
--   public._vat_month_locked(text, int, int), public._po_advance_rebalance(uuid), public.cancel_ap_opening(uuid, text);
begin;

-- the last day decides: a lock that covers only the first half of a month does not mean the month was filed
create or replace function public._vat_month_locked(p_tax_type text, p_month int, p_year int)
returns boolean
language sql stable security definer set search_path = public as $$
  select p_tax_type in ('INPUT_VAT', 'OUTPUT_VAT') and exists (
    select 1 from accounting_period_locks
     where cleared_at is null
       and (make_date(p_year, p_month, 1) + interval '1 month - 1 day')::date between start_date and end_date)
$$;

create or replace function public._vat_locked_month_guard()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if _vat_month_locked(old.tax_type, old.tax_month, old.tax_year) then
    raise exception 'ภาษีมูลค่าเพิ่มของ % อยู่ในเดือน %/% ที่ล็อกงวดแล้ว แก้ไขหรือยกเลิกไม่ได้ ต้องปลดล็อกงวดก่อน',
      old.document_no, old.tax_month, old.tax_year;
  end if;
  return new;
end $$;

drop trigger if exists trg_vat_locked_month on public.tax_records;
create trigger trg_vat_locked_month before update of status on public.tax_records
  for each row when (new.status = 'ยกเลิก' and old.status is distinct from new.status)
  execute function public._vat_locked_month_guard();

-- Keeps the advance account of one PO from going below zero after a cancel, and takes that entry back when it is no
-- longer needed. Same journals and same account as advance-clear-101. The caller holds the lock on the PO.
create or replace function public._po_advance_rebalance(p_po_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_adv uuid;
  v_ap uuid;
  v_po purchase_orders%rowtype;
  v_balance numeric(15,2);
  v_posted numeric(15,2);
  v_need numeric(15,2);
  v_jv uuid;
  v_desc text;
begin
  select * into v_po from purchase_orders where id = p_po_id;
  if not found then return; end if;
  select account_id into v_adv from accounting_account_roles where role_key = 'advance_deposit';
  if v_adv is null then return; end if; -- the receipt cleared nothing either

  select coalesce(sum(l.debit - l.credit), 0),
         coalesce(sum(l.debit - l.credit) filter (where j.source_key like 'DEPADJ:%'), 0)
    into v_balance, v_posted
    from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
   where l.account_id = v_adv and j.accounting_status <> 'ยกเลิก'
     and ((j.reference_type = 'PAY' and j.reference_id = p_po_id)
       or (j.reference_type = 'RI' and j.reference_id in (select id from goods_receipts where po_id = p_po_id)));

  v_need := case when v_balance < 0 then -v_balance else -least(v_balance, greatest(v_posted, 0)) end;
  if v_need = 0 then return; end if;

  select id into v_ap from chart_of_accounts where account_code = '2110-01' limit 1;
  if v_ap is null then raise exception 'ไม่พบบัญชี 2110-01 ในผังบัญชี'; end if;
  v_desc := case when v_need > 0 then 'ตั้งเจ้าหนี้คืนจากการยกเลิกมัดจำ ' else 'ยกเลิกการตั้งเจ้าหนี้คืนจากมัดจำ ' end || v_po.po_no;
  insert into journal_entries (entry_no, entry_date, reference_type, reference_id, project_id, description,
                               accounting_status, source_key, created_by)
  values (generate_journal_entry_no(current_date, 'JV'), current_date, 'PAY', p_po_id, v_po.project_id, v_desc,
          'รอดำเนินการ', 'DEPADJ:' || gen_random_uuid(), auth.uid())
  returning id into v_jv;
  insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description) values
    (v_jv, v_adv, v_po.vendor_id, greatest(v_need, 0), greatest(-v_need, 0), v_desc),
    (v_jv, v_ap, v_po.vendor_id, greatest(-v_need, 0), greatest(v_need, 0), v_desc);
  update journal_entries set accounting_status = 'อนุมัติแล้ว', approved_by = auth.uid(), approved_at = now() where id = v_jv;
end $$;

create or replace function public.cancel_ap_opening(p_ap_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ap accounts_payable%rowtype;
  v_jv journal_entries%rowtype;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการยกเลิก'; end if;
  select * into v_ap from accounts_payable where id = p_ap_id for update;
  if not found then raise exception 'ไม่พบเจ้าหนี้'; end if;
  if v_ap.po_id is not null or v_ap.ap_no not like 'AP-OB-%' then
    raise exception 'ยกเลิกได้เฉพาะยอดยกมาเจ้าหนี้ รายการนี้ให้ยกเลิกที่เอกสารต้นทาง';
  end if;
  if v_ap.status = 'cancelled' then raise exception 'ยอดยกมานี้ถูกยกเลิกแล้ว'; end if;
  if coalesce(v_ap.paid_amount, 0) > 0 or exists (
       select 1 from payment_transactions
        where document_type = 'AP' and document_id = p_ap_id and coalesce(status, 'active') <> 'cancelled') then
    raise exception 'ยอดยกมานี้มีการจ่ายเงินแล้ว ต้องยกเลิกรายการจ่ายเงินก่อน';
  end if;
  select * into v_jv from journal_entries
   where reference_type = 'MANUAL' and reference_id = p_ap_id and accounting_status <> 'ยกเลิก'
   order by created_at, entry_no limit 1;
  if not found then raise exception 'ไม่พบสมุดรายวันของยอดยกมานี้'; end if;
  perform assert_period_open(v_jv.entry_date); -- same rule as reverse_journal_entry
  perform void_journal_and_approve(v_jv.id);
  update accounts_payable set status = 'cancelled', updated_at = now() where id = p_ap_id;
  perform audit_note('accounts_payable', p_ap_id, 'CANCEL', v_ap.ap_no, btrim(p_reason));
end $$;

revoke all on function public._vat_month_locked(text, int, int) from public, anon, authenticated;
revoke all on function public._vat_locked_month_guard() from public, anon, authenticated;
revoke all on function public._po_advance_rebalance(uuid) from public, anon, authenticated;
revoke all on function public.cancel_ap_opening(uuid, text) from public, anon;
grant execute on function public.cancel_ap_opening(uuid, text) to authenticated;

do $do$
declare
  r record;
  def text;
  cnt int;
begin
  for r in select * from (values
    ('public.generate_journal_entry_no(date, text)',
     $q$lpad(v_seq::text, 4, '0')$q$,
     $q$lpad(v_seq::text, greatest(4, length(v_seq::text)), '0')$q$),
    ('public.next_monthly_doc_no(text, date)',
     $q$lpad(v_no::text, 4, '0')$q$,
     $q$lpad(v_no::text, greatest(4, length(v_no::text)), '0')$q$),
    ('public.cancel_sales_document(text, uuid, text, boolean)',
     $q$t.status = 'ยื่นภาษีแล้ว'$q$,
     $q$(t.status = 'ยื่นภาษีแล้ว' or (t.status <> 'ยกเลิก' and public._vat_month_locked(t.tax_type, t.tax_month, t.tax_year)))$q$),
    ('public.cancel_po_payment(uuid, text)',
     $q$v_amt := coalesce(nullif(v_pt.amount_paid, 0), v_pt.amount, 0);$q$,
     $q$perform public._po_advance_rebalance(v_po_id); v_amt := coalesce(nullif(v_pt.amount_paid, 0), v_pt.amount, 0);$q$),
    ('public.cancel_purchase_order(uuid, text)',
     $q$update purchase_orders set status = 'cancelled'$q$,
     $q$perform public._po_advance_rebalance(p_po_id); update purchase_orders set status = 'cancelled'$q$)
  ) as t(fn, anchor, patched)
  loop
    def := pg_get_functiondef(r.fn::regprocedure);
    if position('cancel-fixes-219' in def) > 0 then
      raise notice '% already patched (219), skipped', r.fn;
      continue;
    end if;
    cnt := (length(def) - length(replace(def, r.anchor, ''))) / length(r.anchor);
    if cnt <> 1 then
      raise exception '%: anchor found % times, expected 1, nothing was changed', r.fn, cnt;
    end if;
    execute replace(def, r.anchor, '/* cancel-fixes-219 */ ' || r.patched);
  end loop;
end $do$;

commit;

notify pgrst, 'reload schema';
