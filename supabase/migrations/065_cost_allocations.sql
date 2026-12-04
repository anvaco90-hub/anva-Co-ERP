-- ============================================================================
-- Migration 065: Shared Cost Allocation across Multiple Projects (> 1 Job)
-- Supports allocating warehouse stock issues, expenses, or manual shared costs.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.cost_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alloc_no text NOT NULL UNIQUE,
  allocation_date date NOT NULL DEFAULT current_date,
  source_type text NOT NULL DEFAULT 'manual' CHECK (source_type IN ('stock_issue', 'expense', 'manual')),
  source_id uuid,
  source_doc_no text,
  title text NOT NULL,
  total_amount numeric(15,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  allocation_method text NOT NULL DEFAULT 'equal' CHECK (allocation_method IN ('equal', 'percent', 'amount')),
  notes text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.cost_allocation_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  allocation_id uuid NOT NULL REFERENCES public.cost_allocations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  share_percent numeric(7,4) NOT NULL DEFAULT 0,
  allocated_amount numeric(15,2) NOT NULL DEFAULT 0,
  notes text,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cost_allocation_lines_alloc ON public.cost_allocation_lines(allocation_id);
CREATE INDEX IF NOT EXISTS idx_cost_allocation_lines_project ON public.cost_allocation_lines(project_id);

ALTER TABLE public.cost_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cost_allocation_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow authenticated all cost_allocations" ON public.cost_allocations;
CREATE POLICY "Allow authenticated all cost_allocations"
  ON public.cost_allocations FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow authenticated all cost_allocation_lines" ON public.cost_allocation_lines;
CREATE POLICY "Allow authenticated all cost_allocation_lines"
  ON public.cost_allocation_lines FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);
