-- ============================================================================
-- Migration 057: Expense Module V2 (Feature 1 - EXP Multi-line, Credit, 2-Box Attachments)
-- ============================================================================

ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS credit_days integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS currency text DEFAULT 'THB',
  ADD COLUMN IF NOT EXISTS reference_no text,
  ADD COLUMN IF NOT EXISTS price_type text DEFAULT 'exclude_vat',
  ADD COLUMN IF NOT EXISTS discount_amount numeric(15,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS wht_form_type text,
  ADD COLUMN IF NOT EXISTS doc_attachments jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS payment_attachments jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS notes text;

CREATE TABLE IF NOT EXISTS public.expense_items (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  expense_id uuid NOT NULL REFERENCES public.expenses(id) ON DELETE CASCADE,
  seq integer NOT NULL DEFAULT 1,
  description text NOT NULL,
  account_code text NOT NULL DEFAULT '5110-01',
  quantity numeric(15,4) NOT NULL DEFAULT 1,
  unit text DEFAULT 'รายการ',
  unit_price numeric(15,2) NOT NULL DEFAULT 0,
  discount_pct numeric(5,2) NOT NULL DEFAULT 0,
  line_total numeric(15,2) NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expense_items_expense_id ON public.expense_items(expense_id);

ALTER TABLE public.expense_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated read expense_items" ON public.expense_items;
CREATE POLICY "Allow authenticated read expense_items"
  ON public.expense_items FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Allow authenticated insert expense_items" ON public.expense_items;
CREATE POLICY "Allow authenticated insert expense_items"
  ON public.expense_items FOR INSERT
  TO authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow authenticated update expense_items" ON public.expense_items;
CREATE POLICY "Allow authenticated update expense_items"
  ON public.expense_items FOR UPDATE
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow authenticated delete expense_items" ON public.expense_items;
CREATE POLICY "Allow authenticated delete expense_items"
  ON public.expense_items FOR DELETE
  TO authenticated
  USING (true);
