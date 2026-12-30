-- DB-side cap for credit notes: active CNs of one tax invoice (or of one legacy BL) never add up to more than its total.
-- The client already checks this (creditNoteAccounting.js); this makes a direct insert or update obey it too.
-- Fires only when total_amount, status or the parent link changes, so patching journal_entry_id on an old row is not blocked.
create or replace function public.credit_notes_cap_check()
returns trigger
language plpgsql
as $$
declare
  v_cap numeric;
  v_used numeric;
  v_label text;
begin
  if coalesce(new.status, 'ออกแล้ว') = 'ยกเลิก' then
    return new;
  end if;

  if new.tax_receipt_id is not null then
    -- lock the parent so two concurrent CNs are checked one after the other
    select total_amount, receipt_no into v_cap, v_label from tax_receipts where id = new.tax_receipt_id for update;
    select coalesce(sum(total_amount), 0) into v_used from credit_notes
      where tax_receipt_id = new.tax_receipt_id and id <> new.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก';
  elsif new.invoice_id is not null then
    -- legacy BL path: CNs taken straight off the BL (CNs of a tax invoice carry tax_receipt_id and are counted above)
    select total_amount, invoice_no into v_cap, v_label from sales_invoices where id = new.invoice_id for update;
    select coalesce(sum(total_amount), 0) into v_used from credit_notes
      where invoice_id = new.invoice_id and tax_receipt_id is null and id <> new.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก';
  else
    return new;
  end if;

  if v_cap is not null and new.total_amount + v_used > v_cap + 0.01 then
    raise exception 'ยอดใบลดหนี้ % บาท เกินยอดคงเหลือที่ลดหนี้ได้ของ % (% บาท)',
      round(new.total_amount, 2), v_label, round(greatest(v_cap - v_used, 0), 2)
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists trg_credit_notes_cap_check on public.credit_notes;
create trigger trg_credit_notes_cap_check
  before insert or update of total_amount, status, tax_receipt_id, invoice_id on public.credit_notes
  for each row execute function public.credit_notes_cap_check();
