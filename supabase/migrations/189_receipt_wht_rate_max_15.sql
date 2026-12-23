-- 189: create_tax_receipt and create_cash_tax_receipt accept a withholding rate of 0..15 % (audit S5).
-- Both accepted 0..100, while every screen limits the rate to 0..15 (WHT_MAX_RATE in src/lib/whtRate.js; 152 did the same
-- for daily_labor_sheets). A direct RPC call with 100 % booked the whole receipt as withholding tax receivable.
-- Each body is patched in place (pg_get_functiondef + replace, marker /* wht-max-15-189 */); the check is the same
-- `if v_wht_rate < 0 or v_wht_rate > 100 then` in both. Stops with nothing changed if it is not found exactly once.
-- Idempotent. Run in the SQL Editor as one script. Reload the PostgREST schema afterwards.
begin;

do $do$
declare
  r record;
  def text;
  old_t constant text := 'v_wht_rate < 0 or v_wht_rate > 100';
  new_t constant text := 'v_wht_rate < 0 or v_wht_rate > 15 /* wht-max-15-189 */';
begin
  for r in
    select p.oid, p.oid::regprocedure as sig from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in ('create_tax_receipt', 'create_cash_tax_receipt')
  loop
    def := pg_get_functiondef(r.oid);
    if position('wht-max-15-189' in def) = 0 then
      if (length(def) - length(replace(def, old_t, ''))) / length(old_t) <> 1 then
        raise exception '% : check not found exactly once, nothing was changed', r.sig;
      end if;
      execute replace(def, old_t, new_t);
    end if;
  end loop;
end $do$;

commit;

notify pgrst, 'reload schema';
