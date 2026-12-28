-- 231: cancel a document together with the documents that block it, in one transaction.
-- cancel_plan: what must be cancelled first (and what that touches), plus what cannot be cancelled from here.
--   After building the list it runs the whole cancel and rolls it back, so any other refusal (goods already issued, VAT
--   filed, locked period, no permission) is known before the user confirms. Nothing stays changed.
-- cancel_with_blockers: builds the list again and refuses when it holds something the user did not tick, then cancels
--   from the bottom up. One refusal undoes everything.
-- Both only CALL the existing cancel functions, so their guards, journals and stock moves stay the only ones.
-- Types: PR, PO, EXP, PAY (payment preparation), PAYMENT (one payment). p_status: for EXP, go back to that status
--   instead of cancelling the expense.
-- Run before the new frontend; without this file the pages show the database's own message. Re-running is safe.
-- Rollback: drop function public.cancel_with_blockers(text, uuid[], text, uuid[], text), public.cancel_plan(text, uuid[], text),
--   public._cancel_run(text, uuid[], jsonb, text, text), public._cancel_one(text, uuid, text, text),
--   public._cancel_rows(text, uuid[], text), public._cancel_po_rows(uuid, uuid), public._cancel_pay_rows(uuid[], uuid, uuid[]),
--   public._cancel_filed_wht(uuid[], uuid);
begin;

-- a filed WHT record cannot be cancelled from here: it has to be unlocked on the tax page
create or replace function public._cancel_filed_wht(p_payments uuid[], p_parent uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('type', 'WT', 'id', t.id, 'no', t.document_no, 'status', t.status,
           'parent', p_parent, 'locked', true, 'month', t.tax_month, 'year', t.tax_year) order by t.document_no), '[]'::jsonb)
    from tax_records t
   where t.status = 'ยื่นภาษีแล้ว'
     and t.journal_entry_id in (select pt.journal_entry_id from payment_transactions pt where pt.id = any (p_payments))
$$;

-- payment preparations, each followed by its filed WHT. p_roots: expenses being cancelled, left out of the note.
create or replace function public._cancel_pay_rows(p_preps uuid[], p_parent uuid, p_roots uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_rows jsonb := '[]';
  v_others text;
  v_direct int;
  v_payments uuid[];
  p record;
begin
  for p in select id, pay_no, status from payment_preparations where id = any (p_preps) order by pay_no loop
    select string_agg(distinct e.expense_no, ', ') into v_others
      from payment_preparation_items i join expenses e on e.id = i.expense_id
     where i.payment_preparation_id = p.id and e.id <> all (p_roots);
    select count(*) into v_direct from payment_preparation_items where payment_preparation_id = p.id and expense_id is null;
    select coalesce(array_agg(pt.id), '{}') into v_payments
      from payment_transactions pt
     where coalesce(pt.status, 'active') <> 'cancelled'
       and ((pt.document_type = 'PAY' and pt.document_id = p.id)
         or (pt.document_type = 'EXP' and pt.slip_reference_no = p.pay_no
             and pt.document_id in (select expense_id from payment_preparation_items where payment_preparation_id = p.id)));
    v_rows := v_rows || jsonb_build_object('type', 'PAY', 'id', p.id, 'no', p.pay_no, 'status', p.status,
      'parent', p_parent, 'locked', false,
      'note', nullif(concat_ws(' · ',
        case when v_others is not null then 'บิลอื่นในใบนี้จะกลับไปรอจ่าย: ' || v_others end,
        case when v_direct > 0 then 'รายการจ่ายตรงในใบนี้ถูกยกเลิกด้วย ' || v_direct || ' รายการ' end), ''))
      || _cancel_filed_wht(v_payments, p.id);
  end loop;
  return v_rows;
end $$;

-- what blocks one purchase order. p_parent: its own id when the order is itself in the list, null when it is the target.
create or replace function public._cancel_po_rows(p_po_id uuid, p_parent uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_rows jsonb := '[]';
  v_preps uuid[];
  v_exps uuid[];
  r record;
begin
  for r in
    select pt.id, pt.transaction_no, coalesce(nullif(pt.amount_paid, 0), pt.amount) as amount
      from payment_transactions pt
     where coalesce(pt.status, 'active') <> 'cancelled'
       and ((pt.document_type = 'PO' and pt.document_id = p_po_id)
         or (pt.document_type = 'AP' and pt.document_id in (select id from accounts_payable where po_id = p_po_id)))
     order by pt.created_at, pt.id
  loop
    v_rows := v_rows || jsonb_build_object('type', 'PV', 'id', r.id, 'no', r.transaction_no, 'status', 'active',
      'parent', p_parent, 'locked', false, 'po_id', p_po_id, 'amount', r.amount) || _cancel_filed_wht(array[r.id], r.id);
  end loop;

  -- cancelling the order cancels its expense (096), which is refused while the expense waits in a preparation (097)
  select coalesce(array_agg(id), '{}') into v_exps from expenses where po_id = p_po_id and status <> 'ยกเลิก';
  select coalesce(array_agg(distinct pp.id), '{}') into v_preps
    from payment_preparations pp join payment_preparation_items i on i.payment_preparation_id = pp.id
   where i.expense_id = any (v_exps) and pp.status in ('รอดำเนินการ', 'อนุมัติแล้ว');
  v_rows := v_rows || _cancel_pay_rows(v_preps, p_parent, v_exps);

  for r in select po_no, tax_filing_month from purchase_orders where id = p_po_id and tax_filing_month is not null loop
    v_rows := v_rows || jsonb_build_object('type', 'POTAX', 'id', 'tax:' || p_po_id, 'no', r.po_no,
      'status', r.tax_filing_month, 'parent', p_parent, 'locked', true);
  end loop;
  return v_rows;
end $$;

-- the whole list: a document comes right before the ones that block it
create or replace function public._cancel_rows(p_type text, p_ids uuid[], p_status text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_rows jsonb := '[]';
  v_preps uuid[];
  v_payments uuid[];
  r record;
begin
  if p_type = 'PR' then
    for r in
      select po.id, po.po_no, po.status,
        (select string_agg(g.grn_no, ', ' order by g.grn_no) from goods_receipts g
          where g.po_id = po.id and coalesce(g.accounting_status, '') <> 'ยกเลิก') as receipts,
        (select string_agg(e.expense_no, ', ' order by e.expense_no) from expenses e
          where e.po_id = po.id and e.status <> 'ยกเลิก') as expenses
        from purchase_orders po
       where po.pr_id = any (p_ids) and coalesce(po.status, '') <> 'cancelled' order by po.po_no
    loop
      v_rows := v_rows || jsonb_build_object('type', 'PO', 'id', r.id, 'no', r.po_no, 'status', r.status, 'parent', null,
        'locked', false, 'note', nullif(concat_ws(' · ',
          'ของที่รับแล้วจะถูกตัดออกจากสต๊อก: ' || r.receipts, 'ค่าใช้จ่ายที่ถูกยกเลิกด้วย: ' || r.expenses), ''))
        || _cancel_po_rows(r.id, r.id);
    end loop;

  elsif p_type = 'PO' then
    for r in select unnest(p_ids) as id loop
      v_rows := v_rows || _cancel_po_rows(r.id, null);
    end loop;

  elsif p_type = 'EXP' then
    -- an expense of a PO is cancelled without touching the PO's payments; only a waiting preparation stops it.
    -- Going back to an unpaid status is stopped only by a paid one.
    select coalesce(array_agg(distinct pp.id), '{}') into v_preps
      from payment_preparations pp
      join payment_preparation_items i on i.payment_preparation_id = pp.id
      join expenses e on e.id = i.expense_id
     where e.id = any (p_ids) and pp.status <> 'ยกเลิก'
       and (e.po_id is null or pp.status <> 'โอนจ่ายแล้ว')
       and (coalesce(p_status, 'ยกเลิก') = 'ยกเลิก' or pp.status = 'โอนจ่ายแล้ว');
    select coalesce(array_agg(pt.id), '{}') into v_payments
      from payment_transactions pt join expenses e on e.id = pt.document_id and e.po_id is null
     where pt.document_type = 'EXP' and e.id = any (p_ids) and coalesce(pt.status, 'active') <> 'cancelled';
    v_rows := _cancel_pay_rows(v_preps, null, p_ids) || _cancel_filed_wht(v_payments, null);

  elsif p_type = 'PAY' then
    -- the preparation itself is the target: keep only what blocks it
    select coalesce(jsonb_agg(v || '{"parent": null}'), '[]') into v_rows
      from jsonb_array_elements(_cancel_pay_rows(p_ids, null, '{}')) v where v->>'type' <> 'PAY';

  elsif p_type = 'PAYMENT' then
    select coalesce(array_agg(distinct pp.id), '{}') into v_preps
      from payment_transactions pt
      join payment_preparations pp on pp.pay_no = pt.slip_reference_no and pp.status = 'โอนจ่ายแล้ว'
      join payment_preparation_items i on i.payment_preparation_id = pp.id and i.expense_id = pt.document_id
     where pt.id = any (p_ids) and pt.document_type = 'EXP' and coalesce(pt.status, 'active') <> 'cancelled';
    v_rows := _cancel_pay_rows(v_preps, null,
        coalesce((select array_agg(document_id) from payment_transactions where id = any (p_ids)), '{}'))
      || _cancel_filed_wht(p_ids, null);

  else
    raise exception 'ประเภทเอกสารไม่รองรับ: %', coalesce(p_type, '<null>') using errcode = '22023';
  end if;

  -- one document can be reached twice (two bills in one preparation): keep the first
  select coalesce(jsonb_agg(d.v order by d.n), '[]') into v_rows
    from (select distinct on (t.v->>'id') t.v, t.n from jsonb_array_elements(v_rows) with ordinality t(v, n)
           order by t.v->>'id', t.n) d;
  return v_rows;
end $$;

create or replace function public._cancel_one(p_type text, p_id uuid, p_reason text, p_status text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_kind text;
begin
  if p_type = 'PR' then
    perform cancel_purchase_requisition(p_id, p_reason);
  elsif p_type = 'PO' then
    perform cancel_purchase_order(p_id, p_reason);
  elsif p_type = 'PAY' then
    perform void_payment_preparation(p_id, p_reason);
  elsif p_type in ('PV', 'PAYMENT') then
    select document_type into v_kind from payment_transactions where id = p_id;
    if v_kind = 'EXP' then
      perform cancel_expense_payment(p_id, p_reason);
    else
      perform cancel_po_payment(p_id, p_reason);
    end if;
  elsif p_type = 'EXP' then
    if coalesce(p_status, 'ยกเลิก') <> 'ยกเลิก' then
      perform set_expense_status(p_id, p_status, p_reason);
    -- asked here, after the preparations are cancelled: only payments made directly are left
    elsif exists (select 1 from expenses e join payment_transactions pt on pt.document_id = e.id
                   where e.id = p_id and e.po_id is null and coalesce(pt.status, 'active') <> 'cancelled') then
      perform set_expense_status(p_id, 'ยกเลิก', p_reason);
    else
      perform cancel_expense(p_id, p_reason);
    end if;
  else
    raise exception 'ประเภทเอกสารไม่รองรับ: %', coalesce(p_type, '<null>') using errcode = '22023';
  end if;
end $$;

create or replace function public._cancel_run(p_type text, p_ids uuid[], p_rows jsonb, p_reason text, p_status text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_with text;
  r record;
begin
  select string_agg(no, ', ') into v_with from (
    select pr_no as no from purchase_requisitions where p_type = 'PR' and id = any (p_ids)
    union all select po_no from purchase_orders where p_type = 'PO' and id = any (p_ids)
    union all select expense_no from expenses where p_type = 'EXP' and id = any (p_ids)
    union all select transaction_no from payment_transactions where p_type = 'PAYMENT' and id = any (p_ids)) t;
  -- bottom up: the last row blocks nothing that comes after it
  for r in select t.v from jsonb_array_elements(p_rows) with ordinality t(v, n) where not (t.v->>'locked')::boolean order by t.n desc loop
    perform _cancel_one(r.v->>'type', (r.v->>'id')::uuid, p_reason || coalesce(' (ยกเลิกพร้อม ' || v_with || ')', ''), null);
  end loop;
  for r in select unnest(p_ids) as id loop
    -- cancelling the preparation has already cancelled the payment that was asked for
    continue when p_type = 'PAYMENT' and jsonb_array_length(p_rows) > 0
      and exists (select 1 from payment_transactions where id = r.id and status = 'cancelled');
    perform _cancel_one(p_type, r.id, p_reason, p_status);
  end loop;
end $$;

-- { rows: [{type, id, no, status, parent, locked, note, ...}], refusal: text | null }
create or replace function public.cancel_plan(p_type text, p_ids uuid[], p_status text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_rows jsonb;
  v_refusal text;
begin
  perform assert_active_user();
  if coalesce(cardinality(p_ids), 0) = 0 then raise exception 'ไม่ระบุเอกสาร' using errcode = '22023'; end if;
  v_rows := _cancel_rows(p_type, p_ids, p_status);
  if exists (select 1 from jsonb_array_elements(v_rows) v where (v->>'locked')::boolean) then
    return jsonb_build_object('rows', v_rows, 'refusal', null);
  end if;

  -- trial: the inner block always ends in an exception, so everything it did is rolled back
  begin
    perform _cancel_run(p_type, p_ids, v_rows, 'ตรวจสอบก่อนยกเลิก', p_status);
    raise exception 'trial finished' using errcode = 'ZC231';
  exception
    when sqlstate 'ZC231' then null;
    when others then v_refusal := sqlerrm;
  end;

  -- the asset the refusal names (206, 220) has a page to open
  if p_type = 'EXP' and v_refusal is not null then
    select v_rows || coalesce(jsonb_agg(jsonb_build_object('type', case when v_refusal like '%(งวด %' then 'DEP' else 'ASSET' end,
             'id', a.id, 'no', a.asset_code, 'status', a.status, 'parent', null, 'locked', true)), '[]') into v_rows
      from company_assets a where a.source_expense_id = any (p_ids) and position(a.asset_code in v_refusal) > 0;
  end if;
  return jsonb_build_object('rows', v_rows, 'refusal', v_refusal);
end $$;

create or replace function public.cancel_with_blockers(p_type text, p_ids uuid[], p_reason text, p_ticked uuid[], p_status text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_rows jsonb;
  v_text text;
begin
  perform assert_active_user();
  if coalesce(cardinality(p_ids), 0) = 0 then raise exception 'ไม่ระบุเอกสาร' using errcode = '22023'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการยกเลิก'; end if;
  v_rows := _cancel_rows(p_type, p_ids, p_status);

  select string_agg(v->>'no', ', ') into v_text from jsonb_array_elements(v_rows) v where (v->>'locked')::boolean;
  if v_text is not null then raise exception 'ยกเลิกไม่ได้ ต้องจัดการเอกสารที่ยื่นภาษีแล้วก่อน: %', v_text; end if;
  -- a ticked document that is no longer in the list was cancelled by someone else meanwhile: nothing left to do for it
  select string_agg(v->>'no', ', ') into v_text from jsonb_array_elements(v_rows) v
   where (v->>'id')::uuid <> all (coalesce(p_ticked, '{}'));
  if v_text is not null then raise exception 'มีเอกสารที่ยังไม่ได้เลือก: % กรุณาปิดแล้วกดยกเลิกใหม่เพื่อตรวจอีกครั้ง', v_text; end if;

  perform _cancel_run(p_type, p_ids, v_rows, btrim(p_reason), p_status);
end $$;

revoke all on function public._cancel_filed_wht(uuid[], uuid) from public, anon, authenticated, service_role;
revoke all on function public._cancel_pay_rows(uuid[], uuid, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public._cancel_po_rows(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public._cancel_rows(text, uuid[], text) from public, anon, authenticated, service_role;
revoke all on function public._cancel_one(text, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public._cancel_run(text, uuid[], jsonb, text, text) from public, anon, authenticated, service_role;
revoke all on function public.cancel_plan(text, uuid[], text) from public, anon, service_role;
revoke all on function public.cancel_with_blockers(text, uuid[], text, uuid[], text) from public, anon, service_role;
grant execute on function public.cancel_plan(text, uuid[], text) to authenticated;
grant execute on function public.cancel_with_blockers(text, uuid[], text, uuid[], text) to authenticated;

commit;

notify pgrst, 'reload schema';
