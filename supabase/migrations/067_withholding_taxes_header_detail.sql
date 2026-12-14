-- ============================================================================
-- Migration 067: Withholding Taxes Header-Detail Tables (PostgreSQL / Supabase)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_wht_items_wht_id ON public.withholding_tax_items(wht_id);

ALTER TABLE public.withholding_taxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.withholding_tax_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated all withholding_taxes" ON public.withholding_taxes;
CREATE POLICY "Allow authenticated all withholding_taxes"
  ON public.withholding_taxes FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow authenticated all withholding_tax_items" ON public.withholding_tax_items;
CREATE POLICY "Allow authenticated all withholding_tax_items"
  ON public.withholding_tax_items FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

