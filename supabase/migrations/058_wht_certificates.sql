-- ============================================================================
-- Migration 058: Withholding Tax (WT / 50 Tawi) Enhancements on tax_records
-- ============================================================================

ALTER TABLE public.tax_records
  ADD COLUMN IF NOT EXISTS income_type text DEFAULT 'ค่าบริการ / จ้างทำของ',
  ADD COLUMN IF NOT EXISTS income_description text,
  ADD COLUMN IF NOT EXISTS include_e_signature boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS recipient_name text,
  ADD COLUMN IF NOT EXISTS recipient_tax_id text,
  ADD COLUMN IF NOT EXISTS recipient_address text,
  ADD COLUMN IF NOT EXISTS source_expense_id uuid;
