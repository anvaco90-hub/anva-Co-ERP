-- ============================================================================
-- Migration 064: Payment Preparation (PAY) & Approval Workflow (Feature 3)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.payment_preparations (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  pay_no text NOT NULL UNIQUE,
  pay_date date NOT NULL DEFAULT CURRENT_DATE,
  mode text NOT NULL DEFAULT 'bill_batch', -- 'bill_batch' | 'direct_payment'
  batch_scope text DEFAULT 'single_vendor', -- 'single_vendor' | 'multi_vendor'
  vendor_id uuid,
  recipient_name text,
  bank_name text,
  bank_account_no text,
  bank_account_name text,
  request_reason text,
  prepared_by text,
  requested_by text,
  approvers jsonb DEFAULT '[]'::jsonb,
  approved_by_list jsonb DEFAULT '[]'::jsonb,
  total_gross numeric(15,2) NOT NULL DEFAULT 0,
  total_wht numeric(15,2) NOT NULL DEFAULT 0,
  net_amount numeric(15,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'รอดำเนินการ', -- 'รอดำเนินการ' | 'อนุมัติแล้ว' | 'โอนจ่ายแล้ว' | 'ยกเลิก'
  attachments jsonb DEFAULT '[]'::jsonb,
  notes text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payment_preparation_items (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  payment_preparation_id uuid NOT NULL REFERENCES public.payment_preparations(id) ON DELETE CASCADE,
  expense_id uuid REFERENCES public.expenses(id) ON DELETE SET NULL,
  seq integer NOT NULL DEFAULT 1,
  description text NOT NULL,
  account_code text DEFAULT '2110-01',
  vendor_name text,
  bank_name text,
  bank_account_no text,
  gross_amount numeric(15,2) NOT NULL DEFAULT 0,
  wht_rate numeric(5,2) NOT NULL DEFAULT 0,
  wht_amount numeric(15,2) NOT NULL DEFAULT 0,
  net_amount numeric(15,2) NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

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
