-- 250: a project cannot return more than it was issued, also when two people save at once.
-- Bug (dev, 2026-12-30): "can still return" was checked only in the page (returnableQty.js). Two tabs each returned 2
-- when 2 were left: ADJ2026-0025 and ADJ2026-0026 both saved, so stock was 2 too high and project cost 200 too low.
-- A page left open while someone else returned the goods has the same effect.
--
-- 1. adjust_stock_by: an increase with a project is refused above (approved issues - earlier returns) of that project and
--    item, the rule of returnableQty.js. It is counted after the inventory_items row is locked, so the second save
--    sees the first. Not limited, as in the page: decreases, and returns from the office or a site (no project).
-- 2. cancel_stock_issue: its "already returned" check (162) ran before the item rows were locked, so a return saved at
--    the same moment was missed. The rows are now locked first, in the order the function already uses.
--
-- Both are patched in place, marker return-cap-250. Each needs its anchor exactly once, otherwise nothing changes.
-- Existing over-returns are not corrected: they only make "can still return" 0.
-- Run in the SQL Editor as one script, after 178 and 222. Any order with the frontend. Re-running is safe.
-- Rollback: remove the text between "/* return-cap-250 */" and "/* end-250 */" from both functions.

begin;

do $do$
declare
  r record;
  def text;
  cnt int;
begin
  for r in
    select * from (values
      ('public.adjust_stock_by(uuid, uuid, numeric, numeric, text)',
       'v_new := v_cur + round(p_delta, 2);',
       $a$/* return-cap-250 */
  if p_delta > 0 and p_source_project_id is not null then
    declare
      v_left numeric;
    begin
      select coalesce((select sum(si.quantity)
                         from stock_issue_items si join stock_issues s on s.id = si.issue_id
                        where s.project_id = p_source_project_id and si.item_id = p_item_id
                          and coalesce(s.approval_status, '') not in ('รออนุมัติ', 'ไม่อนุมัติ', 'ยกเลิก')), 0)
           - coalesce((select sum(a.qty_after - a.qty_before)
                         from stock_adjustments a
                        where a.source_project_id = p_source_project_id and a.item_id = p_item_id
                          and a.qty_after > a.qty_before), 0)
        into v_left;
      if round(p_delta, 2) > v_left then
        raise exception 'คืนเกินที่โครงการเบิกไป (คืนได้อีก %) อาจมีคนคืนไปแล้ว กรุณาโหลดหน้าใหม่', trim_scale(greatest(v_left, 0));
      end if;
    end;
  end if;
  /* end-250 */
  $a$),
      ('public.cancel_stock_issue(uuid, text)',
       'if v_issue.project_id is not null then',
       $a$/* return-cap-250 */
  perform 1 from inventory_items
    where id in (select item_id from stock_issue_items where issue_id = p_issue_id) order by id for update;
  /* end-250 */
  $a$)
    ) as t(fn, anchor, added)
  loop
    def := pg_get_functiondef(r.fn::regprocedure);
    if position('return-cap-250' in def) > 0 then
      raise notice '% already patched (250), skipped', r.fn;
      continue;
    end if;
    cnt := (length(def) - length(replace(def, r.anchor, ''))) / length(r.anchor);
    if cnt <> 1 then
      raise exception '%: anchor found % times, expected 1, nothing was changed', r.fn, cnt;
    end if;
    execute replace(def, r.anchor, r.added || r.anchor);
  end loop;
end $do$;

commit;

notify pgrst, 'reload schema';
