-- Create credit_notes table for Sales Credit Notes (CN) linked to sales_invoices & journal_entries
CREATE TABLE IF NOT EXISTS public.credit_notes (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  cn_no text NOT NULL UNIQUE,
  invoice_id uuid REFERENCES public.sales_invoices(id) ON DELETE CASCADE,
  quotation_id uuid REFERENCES public.quotations(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  issue_date date NOT NULL DEFAULT CURRENT_DATE,
  mode text NOT NULL DEFAULT 'goods',
  return_scope text NOT NULL DEFAULT 'all',
  reason text,
  refund_method text NOT NULL DEFAULT 'ar',
  subtotal numeric(15,2) NOT NULL DEFAULT 0,
  vat_rate numeric(5,2) NOT NULL DEFAULT 7,
  vat_amount numeric(15,2) NOT NULL DEFAULT 0,
  total_amount numeric(15,2) NOT NULL DEFAULT 0,
  journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz DEFAULT now()
);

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
