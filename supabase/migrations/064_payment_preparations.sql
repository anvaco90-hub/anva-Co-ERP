-- ============================================================================
-- Migration 064: Payment Preparation (PAY) & Approval Workflow (Feature 3)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_pay_prep_items_parent ON public.payment_preparation_items(payment_preparation_id);

ALTER TABLE public.payment_preparations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_preparation_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated all payment_preparations" ON public.payment_preparations;
CREATE POLICY "Allow authenticated all payment_preparations"
  ON public.payment_preparations FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow authenticated all payment_preparation_items" ON public.payment_preparation_items;
CREATE POLICY "Allow authenticated all payment_preparation_items"
  ON public.payment_preparation_items FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

