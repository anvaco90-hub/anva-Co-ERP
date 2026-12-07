-- ============================================================================
-- Migration 079: Store Issue Approval Workflow (รออนุมัติ -> อนุมัติแล้ว / ไม่อนุมัติ)
-- Stock deduction & GL posting occur ONLY when approved.
-- Roles: confirm = store/admin/purchasing (same as 071), approve/reject = admin/management/store/purchasing
-- (same as canApprove in IssueList.jsx). anon/public cannot execute. Reload PostgREST schema after running.
-- ============================================================================

begin;

ALTER TABLE public.stock_issues
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'อนุมัติแล้ว',
  ADD COLUMN IF NOT EXISTS requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS reject_reason text;

ALTER TABLE public.stock_issues DROP CONSTRAINT IF EXISTS stock_issues_approval_status_check;
ALTER TABLE public.stock_issues ADD CONSTRAINT stock_issues_approval_status_check
  CHECK (approval_status IN ('รออนุมัติ', 'อนุมัติแล้ว', 'ไม่อนุมัติ'));

CREATE INDEX IF NOT EXISTS idx_stock_issues_approval_status ON public.stock_issues(approval_status);

-- Helper to deduct stock + consume FIFO lots + post GL for an approved stock issue
CREATE OR REPLACE FUNCTION public._finalize_stock_issue_posting(p_issue_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_issue record;
  v_line record;
  v_cur_qty numeric(12,2);
  v_avg_cost numeric(15,2);
  v_total numeric(15,2) := 0;
  v_inv_acc_id uuid;
  v_cost_acc_id uuid;
  v_jv_no text;
  v_jv_id uuid;
BEGIN
  SELECT * INTO v_issue FROM public.stock_issues WHERE id = p_issue_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบใบเบิกสินค้าที่ต้องการ';
  END IF;

  FOR v_line IN
    SELECT * FROM public.stock_issue_items WHERE issue_id = p_issue_id
  LOOP
    SELECT coalesce(qty_on_hand, 0), coalesce(avg_unit_cost, 0)
    INTO v_cur_qty, v_avg_cost
    FROM public.inventory_items
    WHERE id = v_line.item_id
    FOR UPDATE;

    IF v_cur_qty < v_line.quantity THEN
      RAISE EXCEPTION 'สต็อกสินค้าคงเหลือไม่เพียงพอสำหรับการอนุมัติเบิก (ต้องการ %, คงเหลือ %)', v_line.quantity, v_cur_qty;
    END IF;

    UPDATE public.inventory_items
    SET qty_on_hand = greatest(coalesce(qty_on_hand, 0) - v_line.quantity, 0),
        updated_at = now()
    WHERE id = v_line.item_id;

    BEGIN
      PERFORM public.consume_stock_lots_fifo(v_line.item_id, v_line.quantity);
    EXCEPTION WHEN undefined_function THEN
      NULL;
    END;

    v_total := v_total + round(v_line.quantity * coalesce(nullif(v_line.unit_cost, 0), v_avg_cost), 2);
  END LOOP;

  IF v_total > 0 AND v_issue.journal_entry_id IS NULL THEN
    SELECT id INTO v_inv_acc_id FROM public.chart_of_accounts WHERE account_code = '1140-01' LIMIT 1;
    IF coalesce(v_issue.issue_target, 'project') = 'office' THEN
      SELECT id INTO v_cost_acc_id FROM public.chart_of_accounts WHERE account_code = '5230-01' LIMIT 1;
    END IF;
    IF v_cost_acc_id IS NULL THEN
      SELECT id INTO v_cost_acc_id FROM public.chart_of_accounts WHERE account_code = '5110-01' LIMIT 1;
    END IF;

    IF v_inv_acc_id IS NOT NULL AND v_cost_acc_id IS NOT NULL THEN
      BEGIN
        v_jv_no := public.generate_journal_entry_no(current_date, 'JV');
      EXCEPTION WHEN OTHERS THEN
        v_jv_no := 'JV' || to_char(current_date, 'YYYYMM') || lpad(floor(random()*9000 + 1000)::text, 4, '0');
      END;

      INSERT INTO public.journal_entries (
        entry_no, entry_date, reference_type, reference_id, project_id, description, accounting_status
      ) VALUES (
        v_jv_no, current_date, 'ISS', p_issue_id, v_issue.project_id,
        'เบิกวัสดุจากคลังสโตร์ ' || v_issue.issue_no, 'อนุมัติแล้ว'
      ) RETURNING id INTO v_jv_id;

      INSERT INTO public.journal_entry_lines (
        journal_entry_id, account_id, debit, credit, line_description
      ) VALUES
        (v_jv_id, v_cost_acc_id, v_total, 0, 'ต้นทุนเบิกวัสดุ - ' || v_issue.issue_no),
        (v_jv_id, v_inv_acc_id, 0, v_total, 'ตัดสต็อกวัสดุคงเหลือ - ' || v_issue.issue_no);

      UPDATE public.stock_issues SET journal_entry_id = v_jv_id WHERE id = p_issue_id;
    END IF;
  END IF;
END;
$$;

-- Replace confirm_stock_issue with optional p_require_approval (defaults to true)
DROP FUNCTION IF EXISTS public.confirm_stock_issue(uuid, jsonb, text, text, text, text);
DROP FUNCTION IF EXISTS public.confirm_stock_issue(uuid, jsonb, text, text, text, text, boolean);
CREATE OR REPLACE FUNCTION public.confirm_stock_issue(
  p_project_id uuid DEFAULT NULL,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_notes text DEFAULT NULL,
  p_issue_target text DEFAULT 'project',
  p_issue_reason text DEFAULT 'ตัดวัสดุไปใช้',
  p_target_location text DEFAULT NULL,
  p_require_approval boolean DEFAULT true
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_issue_id uuid;
  v_issue_no text;
  v_item jsonb;
  v_item_id uuid;
  v_qty numeric(12,2);
  v_avg_cost numeric(15,2);
  v_target text := coalesce(nullif(trim(p_issue_target), ''), 'project');
  v_status text := CASE WHEN coalesce(p_require_approval, true) THEN 'รออนุมัติ' ELSE 'อนุมัติแล้ว' END;
BEGIN
  -- role-guard-071
  IF coalesce(auth.role(), '') <> 'service_role'
     AND coalesce(public.get_my_role(), '') <> ALL (ARRAY['store','admin','purchasing']) THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' USING errcode = '42501';
  END IF;

  BEGIN
    v_issue_no := public.next_doc_no('ISS');
  EXCEPTION WHEN OTHERS THEN
    v_issue_no := 'ISS' || to_char(current_date, 'YYMM') || lpad(floor(random()*9000 + 1000)::text, 4, '0');
  END;

  INSERT INTO public.stock_issues (
    issue_no, project_id, issue_date, notes, issue_target, issue_reason, target_location,
    approval_status, requested_by, issued_by, approved_at, created_at
  ) VALUES (
    v_issue_no, p_project_id, current_date, p_notes, v_target,
    coalesce(nullif(trim(p_issue_reason), ''), 'ตัดวัสดุไปใช้'),
    p_target_location, v_status, auth.uid(), auth.uid(),
    CASE WHEN v_status = 'อนุมัติแล้ว' THEN now() ELSE NULL END,
    now()
  ) RETURNING id INTO v_issue_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_item_id := (v_item->>'item_id')::uuid;
    v_qty := coalesce((v_item->>'quantity')::numeric, 0);
    CONTINUE WHEN v_item_id IS NULL OR v_qty <= 0;

    SELECT coalesce(avg_unit_cost, 0)
    INTO v_avg_cost
    FROM public.inventory_items
    WHERE id = v_item_id;

    INSERT INTO public.stock_issue_items (issue_id, item_id, quantity, unit_cost)
    VALUES (v_issue_id, v_item_id, v_qty, v_avg_cost);
  END LOOP;

  IF NOT coalesce(p_require_approval, true) THEN
    PERFORM public._finalize_stock_issue_posting(v_issue_id);
  END IF;

  RETURN v_issue_id;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_stock_issue(uuid, jsonb, text, text, text, text, boolean)
  FROM public, anon;
GRANT EXECUTE ON FUNCTION public.confirm_stock_issue(uuid, jsonb, text, text, text, text, boolean)
  TO authenticated, service_role;

-- Approve pending stock issue
CREATE OR REPLACE FUNCTION public.approve_stock_issue(p_issue_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text;
BEGIN
  -- role-guard-079
  IF coalesce(auth.role(), '') <> 'service_role'
     AND coalesce(public.get_my_role(), '') <> ALL (ARRAY['admin','management','store','purchasing']) THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' USING errcode = '42501';
  END IF;

  SELECT approval_status INTO v_status FROM public.stock_issues WHERE id = p_issue_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบใบเบิกสินค้า';
  END IF;
  IF v_status <> 'รออนุมัติ' THEN
    RAISE EXCEPTION 'ใบเบิกนี้อยู่ในสถานะ "%" แล้ว ไม่สามารถอนุมัติซ้ำได้', v_status;
  END IF;

  PERFORM public._finalize_stock_issue_posting(p_issue_id);

  UPDATE public.stock_issues
  SET approval_status = 'อนุมัติแล้ว',
      approved_by = auth.uid(),
      approved_at = now()
  WHERE id = p_issue_id;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_stock_issue(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.approve_stock_issue(uuid)
  TO authenticated, service_role;

-- Reject pending stock issue
CREATE OR REPLACE FUNCTION public.reject_stock_issue(
  p_issue_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text;
BEGIN
  -- role-guard-079
  IF coalesce(auth.role(), '') <> 'service_role'
     AND coalesce(public.get_my_role(), '') <> ALL (ARRAY['admin','management','store','purchasing']) THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' USING errcode = '42501';
  END IF;

  SELECT approval_status INTO v_status FROM public.stock_issues WHERE id = p_issue_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบใบเบิกสินค้า';
  END IF;
  IF v_status <> 'รออนุมัติ' THEN
    RAISE EXCEPTION 'ใบเบิกนี้อยู่ในสถานะ "%" แล้ว ไม่สามารถปฏิเสธได้', v_status;
  END IF;

  UPDATE public.stock_issues
  SET approval_status = 'ไม่อนุมัติ',
      approved_by = auth.uid(),
      approved_at = now(),
      reject_reason = nullif(trim(p_reason), '')
  WHERE id = p_issue_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reject_stock_issue(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.reject_stock_issue(uuid, text)
  TO authenticated, service_role;

-- Internal helper: only the SECURITY DEFINER functions above (running as owner) may call it
REVOKE ALL ON FUNCTION public._finalize_stock_issue_posting(uuid) FROM public, anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
