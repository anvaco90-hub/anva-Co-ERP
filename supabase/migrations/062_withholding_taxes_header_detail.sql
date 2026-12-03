-- ============================================================================
-- Migration 062: Withholding Taxes Header-Detail Tables (PostgreSQL / Supabase)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.withholding_taxes (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  doc_no text NOT NULL UNIQUE,
  doc_date date NOT NULL DEFAULT CURRENT_DATE,
  vendor_id uuid,
  vendor_name text NOT NULL,
  vendor_address text,
  vendor_zip text,
  vendor_tax_id text NOT NULL,
  vendor_branch text DEFAULT '00000',
  tax_form_type text NOT NULL CHECK (tax_form_type IN ('PND1', 'PND2', 'PND3', 'PND53')),
  exempt_amount numeric(15,2) NOT NULL DEFAULT 0.00,
  taxable_amount numeric(15,2) NOT NULL DEFAULT 0.00,
  vat_amount numeric(15,2) NOT NULL DEFAULT 0.00,
  grand_total numeric(15,2) NOT NULL DEFAULT 0.00,
  wht_amount numeric(15,2) NOT NULL DEFAULT 0.00,
  net_payable numeric(15,2) NOT NULL DEFAULT 0.00,
  use_e_signature boolean NOT NULL DEFAULT true,
  public_note text,
  internal_note text,
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'voided')),
  ref_expense_id uuid REFERENCES public.expenses(id) ON DELETE SET NULL,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.withholding_tax_items (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  wht_id uuid NOT NULL REFERENCES public.withholding_taxes(id) ON DELETE CASCADE,
  line_no integer NOT NULL DEFAULT 1,
  income_type_code text NOT NULL,
  income_type_name text NOT NULL,
  wht_rate numeric(5,2) NOT NULL DEFAULT 0,
  amount numeric(15,2) NOT NULL DEFAULT 0,
  vat_type text NOT NULL DEFAULT 'exclude' CHECK (vat_type IN ('exclude', 'include', 'none')),
  base_amount numeric(15,2) NOT NULL DEFAULT 0,
  wht_line_amount numeric(15,2) NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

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
