-- ============================================================
-- Migration 069: Full HR Module Enhancements
-- 1. Extend employees (documents, bank, quotas, manager/profile links)
-- 2. Create employee_documents table
-- 3. Extend attendance_records (check-in/out timestamps, photo, OT approval)
-- 4. Extend leave_requests (Employee -> Manager -> Approved workflow)
-- 5. Extend payroll_entries (diligence_bonus, commission)
-- ============================================================

-- 1. Extend employees
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS id_card_no text,
  ADD COLUMN IF NOT EXISTS bank_name text,
  ADD COLUMN IF NOT EXISTS bank_account_no text,
  ADD COLUMN IF NOT EXISTS manager_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS annual_leave_quota numeric(4,1) NOT NULL DEFAULT 6,
  ADD COLUMN IF NOT EXISTS sick_leave_quota numeric(4,1) NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS personal_leave_quota numeric(4,1) NOT NULL DEFAULT 3;

-- 2. Create employee_documents
CREATE TABLE IF NOT EXISTS public.employee_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  emp_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  doc_type text NOT NULL DEFAULT 'general',
  doc_name text NOT NULL,
  file_url text NOT NULL,
  uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.employee_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "employee_documents_auth_all" ON public.employee_documents;
CREATE POLICY "employee_documents_auth_all" ON public.employee_documents
  FOR ALL USING (auth.role() = 'authenticated')
  WITH CHECK (auth.role() = 'authenticated');

-- 3. Extend attendance_records
ALTER TABLE public.attendance_records
  ADD COLUMN IF NOT EXISTS check_in_at timestamptz,
  ADD COLUMN IF NOT EXISTS check_out_at timestamptz,
  ADD COLUMN IF NOT EXISTS check_out_gps text,
  ADD COLUMN IF NOT EXISTS photo_url text,
  ADD COLUMN IF NOT EXISTS ot_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS ot_approved_by text,
  ADD COLUMN IF NOT EXISTS ot_approved_at timestamptz;

-- 4. Extend leave_requests for 2-step workflow (Employee -> Manager -> HR/Final Approve)
ALTER TABLE public.leave_requests
  ADD COLUMN IF NOT EXISTS manager_approved_by text,
  ADD COLUMN IF NOT EXISTS manager_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS approved_by text,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS reject_reason text;

-- 5. Extend payroll_entries for diligence_bonus (เบี้ยขยัน) & commission (ค่าคอมมิชชั่น)
ALTER TABLE public.payroll_entries
  ADD COLUMN IF NOT EXISTS diligence_bonus numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission numeric(14,2) NOT NULL DEFAULT 0;

-- 6. Allow 'employee' role on profiles if role check constraint exists
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'profiles_role_check'
  ) THEN
    ALTER TABLE public.profiles DROP CONSTRAINT profiles_role_check;
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_role_check
      CHECK (role IN ('admin', 'accounting', 'purchasing', 'store', 'hr', 'management', 'employee'));
  END IF;
END $$;
