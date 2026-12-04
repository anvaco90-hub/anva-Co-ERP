-- ============================================================================
-- Migration 065: Asset Management & Depreciation Posting (Feature 4)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.asset_categories (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  name text NOT NULL,
  useful_life_years numeric(6,2) NOT NULL DEFAULT 5,
  depreciation_rate numeric(6,2) NOT NULL DEFAULT 20,
  asset_account_code text NOT NULL DEFAULT '1520-01',
  depreciation_account_code text NOT NULL DEFAULT '5240-01',
  accum_depr_account_code text NOT NULL DEFAULT '1590-01',
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.company_assets
  ADD COLUMN IF NOT EXISTS category_id uuid,
  ADD COLUMN IF NOT EXISTS start_use_date date,
  ADD COLUMN IF NOT EXISTS salvage_value numeric(15,2) DEFAULT 1,
  ADD COLUMN IF NOT EXISTS useful_life_years numeric(6,2) DEFAULT 5,
  ADD COLUMN IF NOT EXISTS depreciation_rate numeric(6,2) DEFAULT 20,
  ADD COLUMN IF NOT EXISTS brought_forward_depreciation numeric(15,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS warranty_expiry_date date,
  ADD COLUMN IF NOT EXISTS location text,
  ADD COLUMN IF NOT EXISTS source_type text DEFAULT 'opening_balance',
  ADD COLUMN IF NOT EXISTS source_expense_id uuid,
  ADD COLUMN IF NOT EXISTS asset_account_code text DEFAULT '1520-01',
  ADD COLUMN IF NOT EXISTS depreciation_account_code text DEFAULT '5240-01',
  ADD COLUMN IF NOT EXISTS accum_depr_account_code text DEFAULT '1590-01';

CREATE TABLE IF NOT EXISTS public.asset_depreciation_postings (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  posting_no text NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  total_depreciation numeric(15,2) NOT NULL DEFAULT 0,
  asset_count integer NOT NULL DEFAULT 0,
  journal_entry_id uuid,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.asset_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_depreciation_postings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated all asset_categories" ON public.asset_categories;
CREATE POLICY "Allow authenticated all asset_categories"
  ON public.asset_categories FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow authenticated all asset_depreciation_postings" ON public.asset_depreciation_postings;
CREATE POLICY "Allow authenticated all asset_depreciation_postings"
  ON public.asset_depreciation_postings FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);
