-- ============================================================
-- Migration 085: HR Media Attachments (Photos for Employees & Leaves)
-- ============================================================

begin;

ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS avatar_url text;

ALTER TABLE public.leave_requests
  ADD COLUMN IF NOT EXISTS attachment_url text;

ALTER TABLE public.company_assets
  ADD COLUMN IF NOT EXISTS image_url text;

commit;

notify pgrst, 'reload schema';
