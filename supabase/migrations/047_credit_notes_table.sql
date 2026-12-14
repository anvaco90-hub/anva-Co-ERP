-- Create credit_notes table for Sales Credit Notes (CN) linked to sales_invoices & journal_entries

CREATE INDEX IF NOT EXISTS idx_credit_notes_invoice_id ON public.credit_notes(invoice_id);
CREATE INDEX IF NOT EXISTS idx_credit_notes_issue_date ON public.credit_notes(issue_date DESC);

ALTER TABLE public.credit_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS credit_notes_allow_all ON public.credit_notes;
CREATE POLICY credit_notes_allow_all ON public.credit_notes USING (true) WITH CHECK (true);

GRANT ALL ON TABLE public.credit_notes TO anon, authenticated, service_role;

-- Extend journal_entries.reference_type to allow 'CN' as well
ALTER TABLE public.journal_entries
  DROP CONSTRAINT IF EXISTS journal_entries_reference_type_check;

ALTER TABLE public.journal_entries
  ADD CONSTRAINT journal_entries_reference_type_check
  CHECK (reference_type IN ('INV', 'RC', 'RI', 'EXP', 'PAY', 'MANUAL', 'ISS', 'ADJ', 'PAY_PAYROLL', 'CN'));

