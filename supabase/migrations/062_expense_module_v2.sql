-- ============================================================================
-- Migration 062: Expense Module V2 (Feature 1 - EXP Multi-line, Credit, 2-Box Attachments)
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

-- expense_items already exists from 058_expenses_documents (columns line_no, item_name, discount_percent);
-- that migration revoked direct writes so only the RPCs write lines. ExpenseFormModal writes lines directly,
-- so allow it for the same roles that may read lines (058 expense_items_role_policy).
GRANT INSERT, UPDATE, DELETE ON TABLE public.expense_items TO authenticated;

DROP POLICY IF EXISTS expense_items_role_write ON public.expense_items;
CREATE POLICY expense_items_role_write ON public.expense_items
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'accounting', 'management'))
  WITH CHECK (public.get_my_role() IN ('admin', 'accounting', 'management'));

NOTIFY pgrst, 'reload schema';
