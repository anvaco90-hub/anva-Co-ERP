-- ============================================================
-- Migration 073: Add ot_reject_reason to attendance_records
-- ============================================================

ALTER TABLE public.attendance_records
  ADD COLUMN IF NOT EXISTS ot_reject_reason text;
