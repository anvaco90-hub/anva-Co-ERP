-- 192: close the 178 shortcut. adjust_stock(p_new_qty) SETS qty_on_hand, so two stock clerks adjusting at the same time
-- could overwrite each other. The app now calls adjust_stock_by (delta, 178) only (src/pages/store/AdjustStock.jsx).
-- adjust_stock_by is SECURITY DEFINER, so it still reaches adjust_stock after this revoke.
--
-- Run only after the build that calls adjust_stock_by is deployed to that project: a page still on the old build
-- would get 42501 on adjust_stock until it is reloaded.
-- Rollback: grant execute on function public.adjust_stock(uuid, uuid, numeric, numeric, text) to authenticated;
begin;

revoke all on function public.adjust_stock(uuid, uuid, numeric, numeric, text) from public, anon, authenticated;

-- fail loudly (and keep nothing) if the revoke did not take effect or the wrapper lost its grant
do $$
begin
  if has_function_privilege('authenticated', 'public.adjust_stock(uuid, uuid, numeric, numeric, text)', 'EXECUTE') then
    raise exception '192: authenticated can still execute adjust_stock';
  end if;
  if not has_function_privilege('authenticated', 'public.adjust_stock_by(uuid, uuid, numeric, numeric, text)', 'EXECUTE') then
    raise exception '192: authenticated lost adjust_stock_by';
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
