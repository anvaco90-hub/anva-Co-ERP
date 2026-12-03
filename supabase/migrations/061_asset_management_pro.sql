-- ============================================================================
-- Migration 061: Asset Management Pro Fields (Detail Form, Tracking, Period Lock)
-- ============================================================================

ALTER TABLE public.company_assets
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS quantity numeric(15,2) DEFAULT 1,
  ADD COLUMN IF NOT EXISTS unit text DEFAULT 'เครื่อง',
  ADD COLUMN IF NOT EXISTS depreciate_enabled boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS brought_forward_date date,
  ADD COLUMN IF NOT EXISTS vendor_name text,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS image_url text,
  ADD COLUMN IF NOT EXISTS attachments jsonb DEFAULT '[]'::jsonb;

ALTER TABLE public.asset_categories
  ADD COLUMN IF NOT EXISTS name_en text,
  ADD COLUMN IF NOT EXISTS depreciate_enabled boolean DEFAULT true;

ALTER TABLE public.asset_depreciation_postings
  ADD COLUMN IF NOT EXISTS status text DEFAULT 'posted';
