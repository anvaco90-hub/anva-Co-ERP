-- 206: two gaps left by 205.
-- 1. An asset sold with a tax invoice (INV): the INV already books the money and a sales revenue, so booking the money
--    again on disposal doubled both. dispose_asset now also accepts a revenue account as p_proceeds_account_id: the
--    revenue the INV booked is moved out (debit) in place of the money, and only the real gain or loss is left. Output VAT
--    and PP.30 come from the INV as usual. Patched in place, marker invoice-206.
-- 2. Cancelling the purchase expense (or its PO, 096) of an asset disposed with a journal took the cost out of the ledger
--    twice. It is refused now until the disposal is cancelled.
-- shortcut: the INV is not linked or checked, the user picks the revenue account it used; add a link if they get mixed up.
-- Needs 205. Run in the SQL Editor as one script, before deploying the page. Re-running is safe.
-- Rollback: re-run the dispose_asset part of 205 and the dispose_assets_of_cancelled_expense part of 096.
begin;

do $do$
declare
  def text := pg_get_functiondef('public.dispose_asset(uuid, date, numeric, numeric, numeric, integer, numeric, uuid, uuid)'::regprocedure);
  a1 constant text := 'account_category = ''Asset''';
  a2 constant text := '''กรุณาเลือกบัญชีรับเงิน (หมวดสินทรัพย์)''';
  a3 constant text := '''เงินรับจากการจำหน่าย''';
  a text;
begin
  if position('invoice-206' in def) > 0 then
    raise notice 'dispose_asset already patched (206), skipped';
    return;
  end if;
  foreach a in array array[a1, a2, a3] loop
    if (length(def) - length(replace(def, a, ''))) / length(a) <> 1 then
      raise exception 'dispose_asset: anchor % not found exactly once, nothing was changed', a;
    end if;
  end loop;
  def := replace(def, a1, '/* invoice-206 */ account_category in (''Asset'', ''Revenue'')');
  def := replace(def, a2, '''กรุณาเลือกบัญชีรับเงิน (หมวดสินทรัพย์) หรือบัญชีรายได้ที่ใบกำกับภาษีลงไว้''');
  def := replace(def, a3, '(select case when account_category = ''Revenue'' then ''โอนรายได้ขายที่ใบกำกับภาษีลงไว้'' else ''เงินรับจากการจำหน่าย'' end from chart_of_accounts where id = p_proceeds_account_id)');
  execute def;
end $do$;

create or replace function public.dispose_assets_of_cancelled_expense() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_code text;
begin
  select asset_code into v_code from company_assets
   where source_expense_id = new.id and disposal_journal_entry_id is not null limit 1;
  if v_code is not null then
    raise exception 'ยกเลิกค่าใช้จ่าย % ไม่ได้ เพราะสินทรัพย์ % จำหน่ายและลงบัญชีแล้ว ให้ยกเลิกการจำหน่ายที่หน้าจัดการสินทรัพย์ก่อน', new.expense_no, v_code;
  end if;
  update company_assets set status = 'disposed'
  where source_expense_id = new.id and status is distinct from 'disposed';
  return new;
end $$;

commit;

notify pgrst, 'reload schema';
