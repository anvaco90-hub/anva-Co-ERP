-- ============================================================
-- Migration 088: Add ot_reject_reason to attendance_records
-- ============================================================

begin;

ALTER TABLE public.attendance_records
  ADD COLUMN IF NOT EXISTS ot_reject_reason text;

commit;

notify pgrst, 'reload schema';
