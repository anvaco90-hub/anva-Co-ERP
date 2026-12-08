-- 096: three expense fixes.
--   1. create_expense / update_expense keep a hand-adjusted VAT (header key vat_override, at most 1 baht from the
--      computed VAT). Before this the form showed the typed VAT and the RPC silently recomputed it.
--   2. Cancelling an EXP disposes the assets registered from it, so they stop depreciating.
--      Depreciation already posted is not reversed: asset_depreciation_postings is not linked per asset.
--   3. Cancelling or deleting a PO cancels its live EXP. A PO-linked EXP has no journal of its own (058), so this is
--      the same update cancel_expense makes. Triggers, not RPC patches: PODetail / PurchasingHub also write directly.
-- Patches the live bodies of the two RPCs and changes nothing else. Safe to run twice.
-- Check with supabase/tests/096_expense_vat_override_and_cancel_cascade_checks.sql (always rolls back)
-- Rollback: drop trigger trg_expense_cancel_assets on expenses; drop trigger trg_po_cancel_expense on purchase_orders;
--           drop trigger trg_po_delete_expense on purchase_orders; make expense_vat_override return its inputs.

begin;

create or replace function public.expense_vat_override(
  h jsonb, p_tax_type text, p_sub numeric, p_vat numeric, p_total numeric, p_wht numeric, p_wht_rate numeric,
  out subtotal numeric, out vat_amount numeric, out total_amount numeric, out wht_amount numeric
) language plpgsql immutable as $$
declare
  v numeric := round(nullif(h->>'vat_override', '')::numeric, 2);
begin
  subtotal := p_sub; vat_amount := p_vat; total_amount := p_total; wht_amount := p_wht;
  if v is null then return; end if;
  if nullif(h->>'po_id', '') is not null then raise exception 'EXP ที่ผูก PO ปรับยอด VAT ไม่ได้'; end if;
  if p_tax_type = 'vat_exempt' or p_vat <= 0 then
    raise exception 'เอกสารนี้ไม่มี VAT ปรับยอด VAT ไม่ได้';
  end if;
  if v < 0 or abs(v - p_vat) > 1 then
    raise exception 'ยอด VAT ที่ปรับ (%) ต่างจากยอดที่คำนวณ (%) เกิน 1 บาท', v, p_vat;
  end if;
  vat_amount := v;
  -- VAT-included keeps the typed gross, so the base absorbs the difference
  if p_tax_type = 'vat_included' then
    subtotal := p_total - v;
  else
    total_amount := p_sub + v;
  end if;
  wht_amount := round(subtotal * coalesce(p_wht_rate, 0) / 100, 2);
end $$;

revoke all on function public.expense_vat_override(jsonb, text, numeric, numeric, numeric, numeric, numeric)
  from public, anon, authenticated, service_role;

do $do$
declare
  fn text;
  def text;
  anchor text := 'from sales_doc_totals(p_items, v_tax_type, v_vat_rate, v_discount, v_wht_rate) t;';
  patch text := $new$
  -- vat-override-096
  select o.subtotal, o.vat_amount, o.total_amount, o.wht_amount into v_sub, v_vat, v_total, v_wht
  from expense_vat_override(h, v_tax_type, v_sub, v_vat, v_total, v_wht, v_wht_rate) o;$new$;
begin
  foreach fn in array array['public.create_expense(jsonb, jsonb)', 'public.update_expense(uuid, jsonb, jsonb)'] loop
    def := pg_get_functiondef(fn::regprocedure);
    if position('vat-override-096' in def) = 0 then
      if (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 then
        raise exception 'anchor not found exactly once in %, nothing was changed', fn;
      end if;
      execute replace(def, anchor, anchor || patch);
    end if;
  end loop;
end $do$;

create or replace function public.dispose_assets_of_cancelled_expense() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update company_assets set status = 'disposed'
  where source_expense_id = new.id and status is distinct from 'disposed';
  return new;
end $$;

drop trigger if exists trg_expense_cancel_assets on public.expenses;
create trigger trg_expense_cancel_assets
  after update of status on public.expenses
  for each row when (new.status = 'ยกเลิก' and old.status is distinct from 'ยกเลิก')
  execute function public.dispose_assets_of_cancelled_expense();

create or replace function public.cancel_expense_of_cancelled_po() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update expenses
  set status = 'ยกเลิก', accounting_status = 'ยกเลิก', cancelled_at = now(),
      cancel_reason = case when tg_op = 'DELETE' then 'ลบ PO ' else 'ยกเลิก PO ' end || old.po_no,
      updated_at = now()
  where po_id = old.id and status <> 'ยกเลิก';
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

drop trigger if exists trg_po_cancel_expense on public.purchase_orders;
create trigger trg_po_cancel_expense
  after update of status on public.purchase_orders
  for each row when (new.status = 'cancelled' and old.status is distinct from 'cancelled')
  execute function public.cancel_expense_of_cancelled_po();

-- before delete: afterwards the FK has already nulled expenses.po_id
drop trigger if exists trg_po_delete_expense on public.purchase_orders;
create trigger trg_po_delete_expense
  before delete on public.purchase_orders
  for each row execute function public.cancel_expense_of_cancelled_po();

revoke all on function public.dispose_assets_of_cancelled_expense() from public, anon, authenticated, service_role;
revoke all on function public.cancel_expense_of_cancelled_po() from public, anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
