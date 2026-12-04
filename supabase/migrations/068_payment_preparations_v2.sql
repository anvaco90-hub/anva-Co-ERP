-- ============================================================================
-- Migration 068: Extend Payment Preparation (PAY) for full FlowAccount-style form
-- ============================================================================

ALTER TABLE public.payment_preparations
  ADD COLUMN IF NOT EXISTS due_date date,
  ADD COLUMN IF NOT EXISTS vendor_tax_id text,
  ADD COLUMN IF NOT EXISTS vendor_address text,
  ADD COLUMN IF NOT EXISTS vendor_postal_code text,
  ADD COLUMN IF NOT EXISTS vendor_branch_no text DEFAULT '00000',
  ADD COLUMN IF NOT EXISTS discount_percent numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_amount numeric(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS wht_rate numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS internal_notes text,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'THB';

ALTER TABLE public.payment_preparation_items
  ADD COLUMN IF NOT EXISTS quantity numeric(15,2) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS unit text,
  ADD COLUMN IF NOT EXISTS unit_price numeric(15,2) NOT NULL DEFAULT 0;
