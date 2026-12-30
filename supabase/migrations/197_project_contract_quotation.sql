-- 197: was numbered 169 until 2026-12-23 (another branch used the same number).
-- The quotation a project uses as its contract while none is approved (null = the newest one).
-- Run in the SQL Editor, then the PostgREST schema reloads through the notify.
-- No foreign key on purpose: a second relationship between projects and quotations makes PostgREST reject
-- every `projects(...)` embed on quotations (PGRST201). An id that matches nothing falls back to the newest.
begin;

alter table public.projects
  add column if not exists contract_quotation_id uuid;

-- dev ran a first draft of this file that had the foreign key
alter table public.projects drop constraint if exists projects_contract_quotation_id_fkey;

notify pgrst, 'reload schema';

commit;
