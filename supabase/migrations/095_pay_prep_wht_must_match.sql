-- 095: pay_payment_preparation refuses a bill line whose stored WHT differs from what pay_expense books now.
-- The preparation keeps wht_amount / net_amount from the day it was made, but pay_expense recalculates WHT at payment
-- time. After a bill edit or another payment, the printout and bank file showed one net amount and the journal another.
-- The exception rolls back the whole payment. Patches the live function (072/074) and changes nothing else.
-- Check with supabase/tests/095_pay_prep_wht_must_match_checks.sql (always rolls back)

begin;

do $do$
declare
  def text;
  anchor text := 'select coalesce(sum(gross_amount), 0), coalesce(sum(wht_amount), 0), coalesce(sum(net_amount), 0)';
  patch text := $new$-- wht-check-095
  for v_it in
    select i.expense_id, sum(coalesce(i.wht_amount, 0)) as planned,
           (select coalesce(sum(pt.wht_amount), 0) from payment_transactions pt
             where pt.document_type = 'EXP' and pt.document_id = i.expense_id
               and pt.slip_reference_no = v_p.pay_no and coalesce(pt.status, 'active') <> 'cancelled') as booked
    from payment_preparation_items i
    where i.payment_preparation_id = v_p.id and i.expense_id is not null
    group by i.expense_id
  loop
    if abs(v_it.planned - v_it.booked) > 0.01 then
      raise exception 'ภาษีหัก ณ ที่จ่ายของ % ในใบเตรียมจ่าย (%) ไม่ตรงกับยอดที่คำนวณตอนจ่าย (%) ให้ยกเลิกใบ % แล้วสร้างใหม่',
        (select expense_no from expenses where id = v_it.expense_id), v_it.planned, v_it.booked, v_p.pay_no;
    end if;
  end loop;

  $new$;
begin
  def := pg_get_functiondef('public.pay_payment_preparation(uuid, date, uuid, text, jsonb, text)'::regprocedure);
  if position('wht-check-095' in def) = 0 then
    if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
      raise exception 'anchor line not found exactly once, nothing was changed';
    end if;
    execute replace(def, anchor, patch || anchor);
  end if;
end $do$;

commit;
