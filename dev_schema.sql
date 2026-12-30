


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;




ALTER SCHEMA "public" OWNER TO "postgres";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pg_trgm" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";






CREATE OR REPLACE FUNCTION "public"."_consume_lots"("p_item_id" "uuid", "p_qty" numeric, "p_filter_source" boolean, "p_source" "uuid") RETURNS numeric
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_lot stock_lots%rowtype; v_left numeric := p_qty; v_take numeric;
begin
  for v_lot in
    select * from stock_lots
    where item_id = p_item_id and qty_remaining > 0
      and (not p_filter_source or source_project_id is not distinct from p_source)
    order by received_date, created_at, id for update
  loop
    v_take := least(v_lot.qty_remaining, v_left);
    update stock_lots set qty_remaining = qty_remaining - v_take where id = v_lot.id;
    v_left := v_left - v_take;
    exit when v_left <= 0;
  end loop;
  return v_left;
end $$;


ALTER FUNCTION "public"."_consume_lots"("p_item_id" "uuid", "p_qty" numeric, "p_filter_source" boolean, "p_source" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_finalize_stock_issue_posting"("p_issue_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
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


ALTER FUNCTION "public"."_finalize_stock_issue_posting"("p_issue_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_po_snapshot"("p_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select jsonb_build_object('po_no', po.po_no, 'vendor', v.vendor_name, 'status', po.status, 'total_amount', po.total_amount,
    'items', coalesce((select jsonb_agg(jsonb_build_object('item_name', i.item_name, 'quantity', i.quantity,
        'unit', i.unit, 'unit_price', i.unit_price) order by i.item_name, i.id)
      from purchase_order_items i where i.po_id = po.id), '[]'::jsonb))
  from purchase_orders po left join vendors v on v.id = po.vendor_id where po.id = p_id
$$;


ALTER FUNCTION "public"."_po_snapshot"("p_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_pr_snapshot"("p_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select jsonb_build_object('pr_no', pr.pr_no, 'project', p.project_code, 'status', pr.status, 'notes', pr.notes,
    'items', coalesce((select jsonb_agg(jsonb_build_object('item_name', i.item_name, 'quantity', i.quantity,
        'unit', i.unit, 'estimated_price', i.estimated_price) order by i.item_name, i.id)
      from purchase_requisition_items i where i.pr_id = pr.id), '[]'::jsonb))
  from purchase_requisitions pr left join projects p on p.id = pr.project_id where pr.id = p_id
$$;


ALTER FUNCTION "public"."_pr_snapshot"("p_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."acct_role"("p_role" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_id uuid;
begin
  select account_id into v_id from accounting_account_roles where role_key = p_role;
  if v_id is null then
    raise exception 'ยังไม่ได้ตั้งค่าบัญชี: %', p_role;
  end if;
  return v_id;
end $$;


ALTER FUNCTION "public"."acct_role"("p_role" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."acct_role_code"("p_role" "text") RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select account_code from chart_of_accounts where id = public.acct_role(p_role);
$$;


ALTER FUNCTION "public"."acct_role_code"("p_role" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."adjust_stock"("p_item_id" "uuid", "p_source_project_id" "uuid", "p_new_qty" numeric, "p_unit_cost" numeric, "p_reason" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_adj_id uuid;
  v_adj_no text;
  v_cur_qty numeric(12,2) := 0;
  v_cur_avg numeric(15,2) := 0;
  v_eff_cost numeric(15,2) := 0;
  v_diff numeric(12,2) := 0;
  v_abs_qty numeric(12,2) := 0;
  v_next_avg numeric(15,2) := 0;
  v_val numeric(15,2) := 0;
  v_inv_acc_id uuid;
  v_cost_acc_id uuid;
  v_jv_no text;
  v_jv_id uuid;
begin
  -- role-guard-071
  if coalesce(auth.role(), '') <> 'service_role' and coalesce(get_my_role(), '') <> all ('{store,admin}'::text[]) then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  select coalesce(qty_on_hand, 0), coalesce(avg_unit_cost, 0)
  into v_cur_qty, v_cur_avg
  from public.inventory_items
  where id = p_item_id
  for update;

  v_eff_cost := case
    when coalesce(p_unit_cost, 0) > 0 then round(p_unit_cost, 2)
    else round(v_cur_avg, 2)
  end;

  begin
    v_adj_no := public.next_doc_no('ADJ');
  exception when others then
    v_adj_no := 'ADJ' || to_char(current_date, 'YYMM') || lpad(floor(random()*9000 + 1000)::text, 4, '0');
  end;

  insert into public.stock_adjustments (
    adj_no, item_id, source_project_id, qty_before, qty_after, unit_cost, reason, created_at
  ) values (
    v_adj_no, p_item_id, p_source_project_id, v_cur_qty, p_new_qty, v_eff_cost, p_reason, now()
  ) returning id into v_adj_id;

  v_diff := p_new_qty - v_cur_qty;
  v_abs_qty := abs(v_diff);

  if v_diff > 0 then
    v_next_avg := case
      when p_new_qty > 0 then round(((v_cur_qty * v_cur_avg) + (v_abs_qty * v_eff_cost)) / p_new_qty, 2)
      else v_eff_cost
    end;

    update public.inventory_items
    set qty_on_hand = p_new_qty,
        avg_unit_cost = v_next_avg,
        updated_at = now()
    where id = p_item_id;

    insert into public.stock_lots (
      item_id, source_project_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, created_at
    ) values (
      p_item_id, p_source_project_id, 'adjustment', current_date, v_abs_qty, v_abs_qty, v_eff_cost, now()
    );
  else
    update public.inventory_items
    set qty_on_hand = p_new_qty,
        updated_at = now()
    where id = p_item_id;

    if v_diff < 0 then
      perform public.consume_stock_lots_fifo(p_item_id, v_abs_qty);
    end if;
  end if;

  v_val := round(v_abs_qty * v_eff_cost, 2);
  if v_val > 0 and v_diff <> 0 then
    select id into v_inv_acc_id from public.chart_of_accounts where account_code = '1140-01' limit 1;
    select id into v_cost_acc_id from public.chart_of_accounts where account_code = '5110-01' limit 1;

    if v_inv_acc_id is not null and v_cost_acc_id is not null then
      begin
        v_jv_no := public.generate_journal_entry_no(current_date, 'JV');
      exception when others then
        v_jv_no := 'JV' || to_char(current_date, 'YYYYMM') || lpad(floor(random()*9000 + 1000)::text, 4, '0');
      end;

      insert into public.journal_entries (
        entry_no, entry_date, reference_type, reference_id, project_id, description, accounting_status
      ) values (
        v_jv_no, current_date, 'ADJ', v_adj_id, p_source_project_id,
        case when v_diff > 0 then 'รับคืนพัสดุเข้าสโตร์ ' else 'ตัดปรับปรุง/ชำรุดพัสดุ ' end || v_adj_no || ': ' || coalesce(p_reason, ''),
        'รอดำเนินการ'
      ) returning id into v_jv_id;

      if v_diff > 0 then
        insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description) values
          (v_jv_id, v_inv_acc_id, v_val, 0, 'รับคืนวัสดุเข้าสต็อก - ' || v_adj_no),
          (v_jv_id, v_cost_acc_id, 0, v_val, 'ลดต้นทุนวัสดุโครงการ - ' || v_adj_no);
      else
        insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description) values
          (v_jv_id, v_cost_acc_id, v_val, 0, 'ตัดวัสดุชำรุด/สูญหาย - ' || v_adj_no),
          (v_jv_id, v_inv_acc_id, 0, v_val, 'ลดยอดสต็อกวัสดุ - ' || v_adj_no);
      end if;

      update public.stock_adjustments set journal_entry_id = v_jv_id where id = v_adj_id;
    end if;
  end if;

  return v_adj_id;
end;
$$;


ALTER FUNCTION "public"."adjust_stock"("p_item_id" "uuid", "p_source_project_id" "uuid", "p_new_qty" numeric, "p_unit_cost" numeric, "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."ap_cancelled_zero_balance"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if new.status = 'cancelled' and coalesce(new.paid_amount, 0) = 0 then
    new.total_debt := 0;
    new.remaining_amount := 0;
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."ap_cancelled_zero_balance"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."approve_stock_issue"("p_issue_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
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


ALTER FUNCTION "public"."approve_stock_issue"("p_issue_id" "uuid") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."sales_invoices" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "invoice_no" "text" NOT NULL,
    "quotation_id" "uuid",
    "customer_id" "uuid",
    "contact_id" "uuid",
    "project_id" "uuid",
    "issue_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "due_date" "date" DEFAULT (CURRENT_DATE + '30 days'::interval) NOT NULL,
    "currency" "text" DEFAULT 'THB'::"text",
    "subtotal" numeric(15,2) DEFAULT 0 NOT NULL,
    "discount_amount" numeric(15,2) DEFAULT 0,
    "vat_rate" numeric(5,2) DEFAULT 7.00,
    "vat_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "wht_rate" numeric(5,2) DEFAULT 0,
    "wht_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "total_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "paid_amount" numeric(15,2) DEFAULT 0,
    "remaining_amount" numeric(15,2) DEFAULT 0,
    "is_opening_balance" boolean DEFAULT false,
    "status" "text" DEFAULT 'ฉบับร่าง'::"text" NOT NULL,
    "notes" "text",
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "installment_id" "uuid",
    "installment_seq" integer,
    "vat_point" "text",
    "is_legacy" boolean DEFAULT false,
    "cancelled_at" timestamp with time zone,
    "cancel_reason" "text",
    "sale_type" "text",
    "customer_name" "text",
    "customer_tax_id" "text",
    "customer_address" "text",
    "customer_branch" "text",
    "tax_type" "text",
    CONSTRAINT "sales_invoices_sale_type_check" CHECK ((("sale_type" IS NULL) OR ("sale_type" = ANY (ARRAY['project'::"text", 'product'::"text"])))),
    CONSTRAINT "sales_invoices_tax_type_check" CHECK ((("tax_type" IS NULL) OR ("tax_type" = ANY (ARRAY['vat_included'::"text", 'vat_excluded'::"text", 'vat_exempt'::"text"])))),
    CONSTRAINT "sales_invoices_vat_point_check" CHECK ((("vat_point" IS NULL) OR ("vat_point" = ANY (ARRAY['bl'::"text", 'inv'::"text"]))))
);


ALTER TABLE "public"."sales_invoices" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."backfill_sales_invoice_items"("p_billing_id" "uuid", "p_items" "jsonb" DEFAULT '[]'::"jsonb", "p_quotation_id" "uuid" DEFAULT NULL::"uuid") RETURNS "public"."sales_invoices"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_bl sales_invoices%rowtype;
  v_qt quotations%rowtype;
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
  v_items_count int;
  v_items_sum numeric;
  v_expected_raw numeric;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์แก้ไขรายการเอกสาร';
  end if;

  if p_billing_id is null then
    raise exception 'ไม่พบรหัสเอกสารวางบิล / ใบแจ้งหนี้';
  end if;

  select * into v_bl from sales_invoices where id = p_billing_id for update;
  if not found then
    raise exception 'ไม่พบเอกสารวางบิล / ใบแจ้งหนี้';
  end if;
  if coalesce(v_bl.status, '') = 'ยกเลิก' then
    raise exception 'เอกสารที่ยกเลิกแล้วไม่สามารถแก้ไขรายการได้';
  end if;

  if jsonb_typeof(v_items) <> 'array' then
    raise exception 'รูปแบบรายการสินค้าไม่ถูกต้อง';
  end if;
  v_items_count := jsonb_array_length(v_items);

  if p_quotation_id is null and v_items_count = 0 then
    raise exception 'กรุณาเลือกใบเสนอราคา หรือระบุรายการสินค้าอย่างน้อย 1 รายการ';
  end if;

  if p_quotation_id is not null then
    select * into v_qt from quotations where id = p_quotation_id;
    if not found then
      raise exception 'ไม่พบใบเสนอราคาที่เลือก';
    end if;
    if coalesce(v_qt.status, '') = 'cancelled' then
      raise exception 'ไม่สามารถอ้างอิงใบเสนอราคาที่ยกเลิกแล้ว';
    end if;
    if v_bl.quotation_id is not null and v_bl.quotation_id <> p_quotation_id then
      raise exception 'เอกสารนี้เชื่อมโยงใบเสนอราคาอื่นอยู่แล้ว';
    end if;

    update sales_invoices
    set quotation_id = p_quotation_id,
        project_id = coalesce(project_id, v_qt.project_id),
        sale_type = coalesce(sale_type, v_qt.type),
        updated_at = now()
    where id = p_billing_id
    returning * into v_bl;
  end if;

  if v_items_count > 0 then
    if exists (select 1 from sales_invoice_items where billing_id = p_billing_id) then
      raise exception 'เอกสารนี้มีรายการสินค้าย่อยอยู่แล้ว';
    end if;

    perform sales_doc_check_items(v_items);

    select coalesce(sum(sales_doc_line_total(e.val)), 0)
      into v_items_sum
      from jsonb_array_elements(v_items) as e(val);

    v_expected_raw := case
      when coalesce(v_bl.tax_type, '') = 'vat_included' then round(coalesce(v_bl.total_amount, 0) + coalesce(v_bl.discount_amount, 0), 2)
      else round(coalesce(v_bl.subtotal, 0) + coalesce(v_bl.discount_amount, 0), 2)
    end;

    if abs(v_items_sum - v_expected_raw) > 0.05 then
      raise exception 'ยอดรวมรายการที่ระบุ (%) ไม่ตรงกับยอดเอกสารเดิม (%)',
        to_char(v_items_sum, 'FM999,999,990.00'),
        to_char(v_expected_raw, 'FM999,999,990.00');
    end if;

    insert into sales_invoice_items (
      billing_id, seq, item_id, item_code, item_name, description,
      quantity, unit, unit_price, discount_percent, total_amount
    )
    select
      p_billing_id,
      e.ord::int,
      nullif(e.val->>'item_id', '')::uuid,
      nullif(btrim(coalesce(e.val->>'item_code', '')), ''),
      btrim(e.val->>'item_name'),
      nullif(btrim(coalesce(e.val->>'description', '')), ''),
      round((e.val->>'quantity')::numeric, 2),
      nullif(btrim(coalesce(e.val->>'unit', '')), ''),
      round(coalesce((e.val->>'unit_price')::numeric, 0), 2),
      coalesce((e.val->>'discount_percent')::numeric, 0),
      sales_doc_line_total(e.val)
    from jsonb_array_elements(v_items) with ordinality as e(val, ord);
  end if;

  return v_bl;
end;
$$;


ALTER FUNCTION "public"."backfill_sales_invoice_items"("p_billing_id" "uuid", "p_items" "jsonb", "p_quotation_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."can_write"("p_module" "text") RETURNS boolean
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $$
declare
  v_roles text[] := public.module_write_roles(p_module);
  v_role text;
begin
  if coalesce(auth.role(), '') = 'service_role' then
    return true;
  end if;
  v_role := coalesce(public.get_my_role(), '');
  return v_role = 'admin' or v_role = any (v_roles);
end $$;


ALTER FUNCTION "public"."can_write"("p_module" "text") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."expenses" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "expense_no" "text" NOT NULL,
    "vendor_id" "uuid",
    "contact_id" "uuid",
    "project_id" "uuid",
    "expense_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "due_date" "date",
    "expense_category" "text" DEFAULT 'งานก่อสร้างและดำเนินงาน'::"text",
    "account_code" "text" DEFAULT '5110-01'::"text",
    "description" "text" NOT NULL,
    "payment_method" "text" DEFAULT 'โอนเงิน'::"text",
    "subtotal" numeric(15,2) DEFAULT 0 NOT NULL,
    "vat_rate" numeric(5,2) DEFAULT 7.00,
    "vat_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "wht_rate" numeric(5,2) DEFAULT 0,
    "wht_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "total_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "vendor_tax_invoice_no" "text",
    "tax_invoice_date" "date",
    "is_asset" boolean DEFAULT false,
    "accounting_status" "text" DEFAULT 'รอดำเนินการ'::"text",
    "status" "text" DEFAULT 'รอดำเนินการ'::"text" NOT NULL,
    "approved_by" "uuid",
    "approved_at" timestamp with time zone,
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "payment_source" "text" DEFAULT 'company_bank'::"text",
    "company_bank_account" "text" DEFAULT '1110-02'::"text",
    "advance_payer_type" "text",
    "advance_payer_name" "text",
    "reimbursement_status" "text" DEFAULT 'none'::"text",
    "reimbursement_date" "date",
    "reimbursement_payment_id" "uuid",
    "po_id" "uuid",
    "quotation_id" "uuid",
    "reference_no" "text",
    "tax_type" "text" DEFAULT 'vat_excluded'::"text",
    "discount_amount" numeric(15,2) DEFAULT 0,
    "wht_form" "text",
    "attachment_keys" "jsonb" DEFAULT '[]'::"jsonb",
    "evidence_keys" "jsonb" DEFAULT '[]'::"jsonb",
    "internal_note" "text",
    "expense_kind" "text" DEFAULT 'general'::"text",
    "journal_entry_id" "uuid",
    "cancelled_at" timestamp with time zone,
    "cancel_reason" "text",
    "is_legacy" boolean DEFAULT false NOT NULL,
    "credit_days" integer DEFAULT 0,
    "currency" "text" DEFAULT 'THB'::"text",
    "price_type" "text" DEFAULT 'exclude_vat'::"text",
    "wht_form_type" "text",
    "doc_attachments" "jsonb" DEFAULT '[]'::"jsonb",
    "payment_attachments" "jsonb" DEFAULT '[]'::"jsonb",
    "notes" "text",
    "contractor_trade" "text",
    "payee_bank_name" "text",
    "payee_bank_account_no" "text",
    "billing_date" "date",
    "pay_reminder" "text",
    CONSTRAINT "expenses_accounting_status_check" CHECK (("accounting_status" = ANY (ARRAY['รอดำเนินการ'::"text", 'อนุมัติแล้ว'::"text", 'ยกเลิก'::"text"]))),
    CONSTRAINT "expenses_contractor_trade_check" CHECK ((("contractor_trade" IS NULL) OR ("contractor_trade" = ANY (ARRAY['โยธา'::"text", 'โซล่าเซลล์'::"text"])))),
    CONSTRAINT "expenses_expense_kind_check" CHECK ((("expense_kind" IS NULL) OR ("expense_kind" = ANY (ARRAY['general'::"text", 'internal'::"text"])))),
    CONSTRAINT "expenses_pay_reminder_check" CHECK ((("pay_reminder" IS NULL) OR ("pay_reminder" = ANY (ARRAY['cheque'::"text", 'transfer'::"text", 'contractor'::"text"])))),
    CONSTRAINT "expenses_tax_type_check" CHECK ((("tax_type" IS NULL) OR ("tax_type" = ANY (ARRAY['vat_included'::"text", 'vat_excluded'::"text", 'vat_exempt'::"text"])))),
    CONSTRAINT "expenses_wht_form_check" CHECK ((("wht_form" IS NULL) OR ("wht_form" = ANY (ARRAY['WHT_3'::"text", 'WHT_53'::"text"]))))
);


ALTER TABLE "public"."expenses" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_expense"("p_id" "uuid", "p_reason" "text") RETURNS "public"."expenses"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_exp expenses%rowtype;
begin
  if coalesce(btrim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการยกเลิก'; end if;
  select * into v_exp from expenses where id = p_id for update;
  if not found then raise exception 'ไม่พบใบค่าใช้จ่าย'; end if;
  perform expense_check_role(v_exp.po_id is not null);
  if v_exp.status = 'ยกเลิก' then raise exception 'ใบค่าใช้จ่ายถูกยกเลิกแล้ว'; end if;
  if v_exp.is_legacy then raise exception 'เอกสารค่าใช้จ่ายเดิมยกเลิกผ่านหน้านี้ไม่ได้'; end if;

  if v_exp.po_id is null then
    -- same rule as pay_expense (059): no linked AP JV = old ExpenseFormModal row, its client JV would stay live
    if v_exp.journal_entry_id is null then
      raise exception 'EXP นี้ยังไม่ได้ตั้งเจ้าหนี้ ยกเลิกผ่านหน้านี้ไม่ได้';
    end if;
    if expense_has_active_payment(v_exp.id, null) then
      raise exception 'ต้องยกเลิกการชำระเงินทุกรายการก่อน';
    end if;
    if exists (select 1 from tax_records where journal_entry_id = v_exp.journal_entry_id and status = 'ยื่นภาษีแล้ว') then
      raise exception 'ภาษีซื้อของเอกสารนี้ยื่นแล้ว ยกเลิกไม่ได้';
    end if;
    perform sales_billing_void_journal(v_exp.journal_entry_id, null);
  end if;

  update expenses
  set status = 'ยกเลิก', accounting_status = 'ยกเลิก', cancelled_at = now(), cancel_reason = btrim(p_reason), updated_at = now()
  where id = p_id
  returning * into v_exp;
  return v_exp;
end;
$$;


ALTER FUNCTION "public"."cancel_expense"("p_id" "uuid", "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_expense_of_cancelled_po"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  update expenses
  set status = 'ยกเลิก', accounting_status = 'ยกเลิก', cancelled_at = now(),
      cancel_reason = case when tg_op = 'DELETE' then 'ลบ PO ' else 'ยกเลิก PO ' end || old.po_no,
      updated_at = now()
  where po_id = old.id and status <> 'ยกเลิก';
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;


ALTER FUNCTION "public"."cancel_expense_of_cancelled_po"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_expense_payment"("p_payment_id" "uuid", "p_reason" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_pt payment_transactions%rowtype;
  v_e expenses%rowtype;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ยกเลิกการจ่ายเงิน';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'กรุณาระบุเหตุผลการยกเลิก';
  end if;

  select * into v_pt from payment_transactions where id = p_payment_id;
  if not found or v_pt.document_type <> 'EXP' then
    raise exception 'ไม่พบรายการจ่ายเงินของ EXP';
  end if;
  -- same lock order as pay_expense (EXP row first), then the payment row.
  -- The dashboard writes PO payments as document_type 'EXP' + the PO id: those are not EXP payments.
  select * into v_e from expenses where id = v_pt.document_id for update;
  if not found or v_e.po_id is not null then
    raise exception 'ไม่พบรายการจ่ายเงินของ EXP';
  end if;
  if coalesce(v_e.is_legacy, false) then
    raise exception 'EXP รูปแบบเดิม ยกเลิกการจ่ายผ่านหน้านี้ไม่ได้';
  end if;
  -- old ExpenseFormModal rows: their payment JV is the whole expense posting, voiding it would undo the expense
  if v_e.journal_entry_id is null then
    raise exception 'EXP นี้ยังไม่ได้ตั้งเจ้าหนี้ ยกเลิกการจ่ายผ่านหน้านี้ไม่ได้';
  end if;
  select * into v_pt from payment_transactions where id = p_payment_id for update;
  if coalesce(v_pt.status, 'active') = 'cancelled' then
    raise exception 'รายการจ่ายเงินนี้ถูกยกเลิกแล้ว';
  end if;
  if v_pt.journal_entry_id is not null and exists (
       select 1 from tax_records where journal_entry_id = v_pt.journal_entry_id and status = 'ยื่นภาษีแล้ว') then
    raise exception 'ภาษีหัก ณ ที่จ่ายของรายการนี้ยื่นแล้ว ยกเลิกไม่ได้';
  end if;
  -- the employee was already paid back (ExpensesPage reimbursement): that posting is outside this payment
  if v_pt.payment_method = 'employee_advance' and (v_e.reimbursement_status = 'คืนเงินแล้ว' or exists (
         select 1 from payment_transactions
         where document_id = v_e.id and payment_stage = 'advance_reimburse'
           and coalesce(status, 'active') <> 'cancelled')) then -- reimburse-rows-100
    raise exception 'คืนเงินสำรองจ่ายแล้ว ยกเลิกการจ่ายนี้ไม่ได้';
  end if;

  -- pay-prep-guard-099
  if exists (
    select 1 from payment_preparations p
    join payment_preparation_items i on i.payment_preparation_id = p.id
    where p.pay_no = v_pt.slip_reference_no and p.status = 'โอนจ่ายแล้ว' and i.expense_id = v_e.id
      and coalesce(current_setting('app.voiding_pay_prep', true), '') <> p.pay_no
  ) then
    raise exception 'รายการจ่ายนี้มาจากใบเตรียมจ่าย % ให้ยกเลิกใบเตรียมจ่ายแทน', v_pt.slip_reference_no;
  end if;

  perform sales_billing_void_journal(v_pt.journal_entry_id, null);

  update payment_transactions
  set status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason
  where id = p_payment_id;

  -- undo what pay_expense set for an advance, unless another active advance payment remains
  if v_pt.payment_method = 'employee_advance' and not exists (
       select 1 from payment_transactions
       where document_type = 'EXP' and document_id = v_e.id and payment_method = 'employee_advance'
         and coalesce(status, 'active') <> 'cancelled') then
    update expenses
    set payment_source = 'company_bank', reimbursement_status = 'none', advance_payer_name = null, updated_at = now()
    where id = v_e.id;
  end if;
end;
$$;


ALTER FUNCTION "public"."cancel_expense_payment"("p_payment_id" "uuid", "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_po_payment"("p_payment_id" "uuid", "p_reason" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_pt payment_transactions%rowtype;
  v_po purchase_orders%rowtype;
  v_ap accounts_payable%rowtype;
  v_amt numeric(15,2);
  v_paid numeric(15,2);
  v_po_id uuid;
  v_orig journal_entries%rowtype;
  v_rev uuid;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ยกเลิกการจ่ายเงิน';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'กรุณาระบุเหตุผลการยกเลิก';
  end if;

  select * into v_pt from payment_transactions where id = p_payment_id;
  if not found or v_pt.document_type not in ('PO', 'AP') then
    raise exception 'ไม่พบรายการจ่ายเงินของ PO/เจ้าหนี้';
  end if;

  -- lock the document first, then the payment row
  if v_pt.document_type = 'PO' then
    select * into v_po from purchase_orders where id = v_pt.document_id for update;
    if not found then raise exception 'ไม่พบใบสั่งซื้อของรายการจ่ายนี้'; end if;
    v_po_id := v_po.id;
  else
    select * into v_ap from accounts_payable where id = v_pt.document_id for update;
    if not found then raise exception 'ไม่พบเจ้าหนี้ของรายการจ่ายนี้'; end if;
    v_po_id := v_ap.po_id;
  end if;

  select * into v_pt from payment_transactions where id = p_payment_id for update;
  if coalesce(v_pt.status, 'active') = 'cancelled' then
    raise exception 'รายการจ่ายเงินนี้ถูกยกเลิกแล้ว';
  end if;
  if v_pt.journal_entry_id is not null and exists (
       select 1 from tax_records where journal_entry_id = v_pt.journal_entry_id and status = 'ยื่นภาษีแล้ว') then
    raise exception 'ภาษีหัก ณ ที่จ่ายของรายการนี้ยื่นแล้ว ยกเลิกไม่ได้';
  end if;

  if v_pt.journal_entry_id is not null then
    select * into v_orig from journal_entries where id = v_pt.journal_entry_id;
  end if;
  perform sales_billing_void_journal(v_pt.journal_entry_id, null);
  -- the payment JV was approved at payment time (pay_po_ap), so its reversal is approved with it; otherwise the GL
  -- keeps showing the cancelled payment as paid while the PO and AP already show it unpaid (T1)
  if v_orig.accounting_status = 'อนุมัติแล้ว' then
    select id into v_rev from journal_entries
    where reference_type = v_orig.reference_type and reference_id is not distinct from v_orig.reference_id
      and accounting_status = 'รอดำเนินการ'
      and description = 'กลับรายการ ' || coalesce(v_orig.description, v_orig.entry_no)
    order by created_at desc, entry_no desc limit 1;
    if v_rev is not null then
      update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_rev;
    end if;
  end if;

  update payment_transactions
  set status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason
  where id = p_payment_id;

  v_amt := coalesce(nullif(v_pt.amount_paid, 0), v_pt.amount, 0);

  if v_pt.document_type = 'PO' then
    v_paid := greatest(0, round(coalesce(v_po.deposit_paid_amount, 0) - v_amt, 2));
    update purchase_orders
    set deposit_paid_amount = v_paid,
        remaining_amount = coalesce(remaining_amount, 0) + v_amt,
        payment_status = case when v_paid <= 0.05 then 'รอชำระเงิน' else 'จ่ายมัดจำแล้ว' end,
        updated_at = now()
    where id = v_po.id;
    -- same arithmetic as syncPoApPayment / computeApBalance on the client
    update accounts_payable
    set paid_amount = v_paid,
        remaining_amount = greatest(0, round(coalesce(total_debt, 0) - v_paid, 2)),
        status = case when coalesce(total_debt, 0) - v_paid <= 0.05 then 'paid'
                      when v_paid > 0 then 'partial' else 'pending' end,
        updated_at = now()
    where po_id = v_po.id and coalesce(status, '') <> 'cancelled';
  else
    v_paid := greatest(0, round(coalesce(v_ap.paid_amount, 0) - v_amt, 2));
    update accounts_payable
    set paid_amount = v_paid,
        remaining_amount = greatest(0, round(coalesce(total_debt, 0) - v_paid, 2)),
        status = case when coalesce(total_debt, 0) - v_paid <= 0.05 then 'paid'
                      when v_paid > 0 then 'partial' else 'pending' end,
        updated_at = now()
    where id = v_ap.id;
  end if;
end;
$$;


ALTER FUNCTION "public"."cancel_po_payment"("p_payment_id" "uuid", "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_purchase_order"("p_po_id" "uuid", "p_reason" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_po purchase_orders%rowtype; v_old jsonb;
begin
  if not public.can_write('purchasing') /* can-write-080 */ then raise exception 'ไม่มีสิทธิ์ยกเลิกใบสั่งซื้อ'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการยกเลิก'; end if;
  select * into v_po from purchase_orders where id = p_po_id for update;
  if not found then raise exception 'ไม่พบใบสั่งซื้อ'; end if;
  if v_po.status = 'cancelled' then raise exception 'ใบสั่งซื้อนี้ยกเลิกแล้ว'; end if;
  v_old := _po_snapshot(p_po_id);
  /* po-cancel-reversal-102 */
  declare
    v_gr record;
    v_lot record;
    v_inv record;
    v_new_qty numeric;
  begin
    if coalesce(v_po.deposit_paid_amount, 0) > 0.01 or exists (
         select 1 from payment_transactions pt
         where coalesce(pt.status, 'active') <> 'cancelled'
           and ((pt.document_type = 'PO' and pt.document_id = p_po_id)
             or (pt.document_type = 'AP' and pt.document_id in (select id from accounts_payable where po_id = p_po_id)))) then
      raise exception 'ใบสั่งซื้อนี้มีการจ่ายเงินแล้ว ต้องยกเลิกรายการจ่ายเงินก่อน';
    end if;

    for v_gr in
      select * from goods_receipts
      where po_id = p_po_id and coalesce(accounting_status, '') <> 'ยกเลิก' for update
    loop
      if exists (
           select 1 from stock_lots sl join goods_receipt_items gri on gri.id = sl.grn_item_id
           where gri.grn_id = v_gr.id and sl.qty_remaining < sl.qty_received) then
        raise exception 'ของจากใบรับของ % ถูกเบิกไปแล้ว ต้องคืนของหรือปรับสต็อกก่อนยกเลิก', v_gr.grn_no;
      end if;
      if exists (select 1 from tax_records
                 where tax_type = 'INPUT_VAT' and document_no = v_gr.grn_no and status = 'ยื่นภาษีแล้ว') then
        raise exception 'ภาษีซื้อของใบรับของ % ยื่นแล้ว ยกเลิกไม่ได้', v_gr.grn_no;
      end if;

      for v_lot in
        select sl.id, sl.item_id, sl.qty_received as q, sl.unit_cost as c
        from stock_lots sl join goods_receipt_items gri on gri.id = sl.grn_item_id
        where gri.grn_id = v_gr.id
      loop
        select qty_on_hand, avg_unit_cost into v_inv from inventory_items where id = v_lot.item_id for update;
        v_new_qty := coalesce(v_inv.qty_on_hand, 0) - v_lot.q;
        if v_new_qty < 0 then
          raise exception 'สต็อกคงเหลือน้อยกว่าที่รับจากใบรับของ % ต้องปรับสต็อกก่อนยกเลิก', v_gr.grn_no;
        end if;
        update inventory_items
        set qty_on_hand = v_new_qty,
            avg_unit_cost = case when v_new_qty > 0
              then greatest(0, round((coalesce(v_inv.qty_on_hand, 0) * coalesce(v_inv.avg_unit_cost, 0) - v_lot.q * v_lot.c) / v_new_qty, 2))
              else coalesce(v_inv.avg_unit_cost, 0) end,
            updated_at = now()
        where id = v_lot.item_id;
        delete from stock_lots where id = v_lot.id;
      end loop;

      perform sales_billing_void_journal(v_gr.journal_entry_id, null);
      update tax_records set status = 'ยกเลิก', updated_at = now()
      where tax_type = 'INPUT_VAT' and document_no = v_gr.grn_no and status <> 'ยกเลิก';
      update goods_receipts set accounting_status = 'ยกเลิก' where id = v_gr.id;
    end loop;

    update accounts_payable
    set status = 'cancelled', total_debt = 0, paid_amount = 0, remaining_amount = 0, updated_at = now()
    where po_id = p_po_id and coalesce(status, '') <> 'cancelled';

    if v_po.pr_id is not null then
      update purchase_requisitions set status = 'pending' where id = v_po.pr_id and status = 'ordered';
    end if;
  end;

  update purchase_orders set status = 'cancelled', updated_by = auth.uid(), updated_at = now() where id = p_po_id;
  if v_po.pr_id is not null and not exists (select 1 from goods_receipts where po_id = p_po_id) then
    update purchase_requisitions set status = 'pending' where id = v_po.pr_id and status = 'ordered';
  end if;
  insert into purchase_audit_log (doc_type, doc_id, doc_no, action, reason, old_data, new_data)
  values ('PO', p_po_id, v_po.po_no, 'cancel', trim(p_reason), v_old, _po_snapshot(p_po_id));
end $$;


ALTER FUNCTION "public"."cancel_purchase_order"("p_po_id" "uuid", "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cancel_sales_document"("p_doc_type" "text", "p_doc_id" "uuid", "p_reason" "text", "p_preview" boolean DEFAULT false) RETURNS TABLE("doc_type" "text", "doc_id" "uuid", "doc_no" "text", "action" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
#variable_conflict use_column
declare
  v_types text[] := '{}';
  v_ids uuid[] := '{}';
  v_nos text[] := '{}';
  v_actions text[] := '{}';
  v_filed boolean[] := '{}';
  v_qt record;
  v_bl record;
  v_inv record;
  v_cn record;
  v_jv record;
  v_blockers text;
  v_inv_id uuid;
  v_rcpt_sum numeric(15,2);
  i int;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ยกเลิกเอกสาร';
  end if;
  if p_doc_type not in ('QT', 'BL', 'INV', 'CN') then
    raise exception 'ประเภทเอกสารไม่ถูกต้อง: %', p_doc_type;
  end if;
  if not coalesce(p_preview, false) and coalesce(btrim(p_reason), '') = '' then
    raise exception 'กรุณาระบุเหตุผลการยกเลิก';
  end if;

  -- ---- collect the docs to cancel, top-down ----
  if p_doc_type = 'QT' then
    select id, quotation_no, status into v_qt from quotations where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if v_qt.status = 'cancelled' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
    v_types := v_types || 'QT'::text; v_ids := v_ids || v_qt.id; v_nos := v_nos || v_qt.quotation_no::text;
    v_actions := v_actions || 'cancel'::text;
  elsif p_doc_type = 'BL' then
    perform 1 from sales_invoices where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if (select status from sales_invoices where id = p_doc_id) = 'ยกเลิก' then
      raise exception 'เอกสารถูกยกเลิกแล้ว';
    end if;
  elsif p_doc_type = 'INV' then
    select id, status into v_inv from tax_receipts where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if v_inv.status = 'ยกเลิก' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
  elsif p_doc_type = 'CN' then
    select id, cn_no, status, tax_receipt_id into v_cn from credit_notes where id = p_doc_id for update;
    if not found then raise exception 'ไม่พบเอกสาร'; end if;
    if v_cn.status = 'ยกเลิก' then raise exception 'เอกสารถูกยกเลิกแล้ว'; end if;
    -- pre-054 rows: a BL cancelled by status only must not be revived through its CN
    if exists (select 1 from tax_receipts r join sales_invoices b on b.id = r.billing_id
               where r.id = v_cn.tax_receipt_id and b.status = 'ยกเลิก') then
      raise exception 'BL ถูกยกเลิกแล้ว ยกเลิกใบลดหนี้ไม่ได้';
    end if;
    v_types := v_types || 'CN'::text; v_ids := v_ids || v_cn.id; v_nos := v_nos || v_cn.cn_no::text;
    v_actions := v_actions || 'cancel'::text;
  end if;

  if p_doc_type in ('QT', 'BL') then
    for v_bl in
      select id, invoice_no, paid_amount from sales_invoices
      where status <> 'ยกเลิก'
        and ((p_doc_type = 'BL' and id = p_doc_id) or (p_doc_type = 'QT' and quotation_id = p_doc_id))
      order by installment_seq nulls last, issue_date, invoice_no
      for update
    loop
      -- 103: a BL can have several active receipts (partial payments)
      perform 1 from tax_receipts where billing_id = v_bl.id and status <> 'ยกเลิก' for update;
      select coalesce(sum(total_amount), 0) into v_rcpt_sum
      from tax_receipts where billing_id = v_bl.id and status <> 'ยกเลิก';
      v_types := v_types || 'BL'::text; v_ids := v_ids || v_bl.id; v_nos := v_nos || v_bl.invoice_no::text;
      if coalesce(v_bl.paid_amount, 0) > v_rcpt_sum + 0.005
         or (v_rcpt_sum = 0 and exists (select 1 from credit_notes where invoice_id = v_bl.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก')) then
        v_actions := v_actions || 'block'::text;
      else
        v_actions := v_actions || 'cancel'::text;
      end if;
      -- INV + CN rows of this BL go right after it
      for v_inv_id in
        select id from tax_receipts where billing_id = v_bl.id and status <> 'ยกเลิก' order by created_at
      loop
        v_types := v_types || 'INV'::text; v_ids := v_ids || v_inv_id;
        v_nos := v_nos || (select receipt_no from tax_receipts where id = v_inv_id)::text;
        v_actions := v_actions || 'cancel'::text;
        for v_cn in
          select id, cn_no from credit_notes
          where tax_receipt_id = v_inv_id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก'
          order by created_at
          for update
        loop
          v_types := v_types || 'CN'::text; v_ids := v_ids || v_cn.id; v_nos := v_nos || v_cn.cn_no::text;
          v_actions := v_actions || 'cancel'::text;
        end loop;
      end loop;
      v_inv_id := null;
    end loop;
  elsif p_doc_type = 'INV' then
    v_types := v_types || 'INV'::text; v_ids := v_ids || p_doc_id;
    v_nos := v_nos || (select receipt_no from tax_receipts where id = p_doc_id)::text;
    v_actions := v_actions || 'cancel'::text;
    for v_cn in
      select id, cn_no from credit_notes
      where tax_receipt_id = p_doc_id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก'
      order by created_at
      for update
    loop
      v_types := v_types || 'CN'::text; v_ids := v_ids || v_cn.id; v_nos := v_nos || v_cn.cn_no::text;
      v_actions := v_actions || 'cancel'::text;
    end loop;
  end if;

  -- ---- a doc whose output VAT is already filed cannot be voided ----
  for i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    v_filed := v_filed || (v_actions[i] = 'cancel' and v_types[i] <> 'QT' and exists (
      select 1 from tax_records t
      where t.status = 'ยื่นภาษีแล้ว'
        and ((t.tax_type = 'OUTPUT_VAT' and t.document_no = v_nos[i])
             or t.journal_entry_id in (select j.id from journal_entries j
                                       where v_types[i] = 'BL' and j.reference_type = 'INV' and j.reference_id = v_ids[i])
             or t.journal_entry_id = (select r.journal_entry_id from tax_receipts r
                                      where v_types[i] = 'INV' and r.id = v_ids[i])
             or t.journal_entry_id = (select c.journal_entry_id from credit_notes c
                                      where v_types[i] = 'CN' and c.id = v_ids[i]))));
    if v_filed[i] then
      v_actions[i] := 'block';
    end if;
  end loop;

  if not coalesce(p_preview, false) then
    select string_agg(n, ', ') into v_blockers
    from unnest(v_nos, v_filed) as t(n, f) where f;
    if v_blockers is not null then
      raise exception 'ภาษีขายยื่นแล้ว ต้องออกใบลดหนี้: %', v_blockers;
    end if;
    select string_agg(n, ', ') into v_blockers
    from unnest(v_nos, v_actions, v_filed) as t(n, a, f) where a = 'block' and not f;
    if v_blockers is not null then
      raise exception 'BL รับชำระหรือลดหนี้แบบเดิมแล้ว ยกเลิกไม่ได้: %', v_blockers;
    end if;

    -- ---- apply bottom-up: CN, INV, BL, QT ----
    for i in reverse coalesce(array_length(v_ids, 1), 0) .. 1 loop
      if v_types[i] = 'CN' then
        perform sales_billing_void_journal((select journal_entry_id from credit_notes where id = v_ids[i]), v_nos[i]);
        update credit_notes
        set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = p_reason
        where id = v_ids[i];
        -- undo createCreditNote's BL changes: remaining net of the BL's still-active CNs
        update sales_invoices b
        set remaining_amount = greatest(0, b.total_amount - coalesce(b.paid_amount, 0)
              - coalesce((select sum(c.total_amount) from credit_notes c
                          where c.invoice_id = b.id and coalesce(c.status, 'ออกแล้ว') <> 'ยกเลิก'), 0))
        where b.id = (select invoice_id from credit_notes where id = v_ids[i]) and b.status <> 'ยกเลิก';
        update sales_invoices b
        set status = case
              when b.remaining_amount > 0 then 'รอเก็บเงิน'
              when exists (select 1 from tax_receipts r where r.billing_id = b.id and r.status <> 'ยกเลิก') then 'เก็บเงินแล้ว'
              else b.status end
        where b.id = (select invoice_id from credit_notes where id = v_ids[i]) and b.status <> 'ยกเลิก';
      elsif v_types[i] = 'INV' then
        perform sales_billing_void_journal((select journal_entry_id from tax_receipts where id = v_ids[i]), v_nos[i]);
        update tax_receipts
        set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = p_reason
        where id = v_ids[i];
        -- BL stays: paid = its still-active receipts (103: partial payments), back to awaiting payment
        update sales_invoices b
        set paid_amount = coalesce((select sum(r.total_amount) from tax_receipts r
                                    where r.billing_id = b.id and r.status <> 'ยกเลิก'), 0),
            remaining_amount = greatest(0, b.total_amount
              - coalesce((select sum(r.total_amount) from tax_receipts r
                          where r.billing_id = b.id and r.status <> 'ยกเลิก'), 0)
              - coalesce((select sum(c.total_amount) from credit_notes c
                          where c.invoice_id = b.id and coalesce(c.status, 'ออกแล้ว') <> 'ยกเลิก'), 0)),
            status = 'รอเก็บเงิน'
        where b.id = (select billing_id from tax_receipts where id = v_ids[i]) and b.status <> 'ยกเลิก';
      elsif v_types[i] = 'BL' then
        for v_jv in
          select id from journal_entries
          where reference_type = 'INV' and reference_id = v_ids[i] and accounting_status <> 'ยกเลิก'
            and coalesce(description, '') not like 'กลับรายการ%'
        loop
          perform sales_billing_void_journal(v_jv.id, v_nos[i]);
        end loop;
        -- BL with no JV (e.g. draft) may still carry a tax record by document no
        perform sales_billing_void_journal(null, v_nos[i]);
        update sales_invoices
        set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = p_reason
        where id = v_ids[i];
      elsif v_types[i] = 'QT' then
        update quotations set status = 'cancelled' where id = v_ids[i];
      end if;
    end loop;
  end if;

  return query select * from unnest(v_types, v_ids, v_nos, v_actions);
end;
$$;


ALTER FUNCTION "public"."cancel_sales_document"("p_doc_type" "text", "p_doc_id" "uuid", "p_reason" "text", "p_preview" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."check_journal_entry_balance"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
declare
  v_debit numeric(15,2);
  v_credit numeric(15,2);
  v_count int;
begin
  -- ตรวจสอบเฉพาะเมื่อสถานะถูกเปลี่ยนเป็น 'อนุมัติแล้ว' และเป็นการ UPDATE
  if new.accounting_status in ('อนุมัติแล้ว', 'approved') and (tg_op = 'UPDATE' and (old.accounting_status is distinct from new.accounting_status)) then
    select 
      coalesce(sum(debit), 0),
      coalesce(sum(credit), 0),
      count(*)
    into v_debit, v_credit, v_count
    from journal_entry_lines
    where journal_entry_id = new.id;

    if v_count > 0 and abs(v_debit - v_credit) > 0.01 then
      raise exception 'รายการสมุดรายวันไม่ดุล: ยอดเดบิต (Dr. %) ไม่เท่ากับยอดเครดิต (Cr. %)', v_debit, v_credit;
    end if;

    new.approved_at := coalesce(new.approved_at, now());
  end if;

  new.updated_at := now();
  return new;
end;
$$;


ALTER FUNCTION "public"."check_journal_entry_balance"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."clear_mock_store_data"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if get_my_role() is distinct from 'admin' then
    raise exception 'เฉพาะผู้ดูแลระบบเท่านั้น' using errcode = '42501';
  end if;

  update purchase_order_items set item_id = null where item_id is not null;
  update quotation_items set item_id = null where item_id is not null;

  delete from stock_issue_items;
  delete from stock_issues;
  delete from stock_adjustments;
  delete from stock_lots;
  delete from inventory_stock;

  delete from inventory_items;
end;
$$;


ALTER FUNCTION "public"."clear_mock_store_data"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."confirm_goods_receipt"("p_po_id" "uuid", "p_items" "jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_grn_id uuid;
  v_grn_no text;
  v_item jsonb;
  v_poi_id uuid;
  v_item_id uuid;
  v_item_code text;
  v_item_name text;
  v_item_unit text;
  v_qty numeric(12,2);
  v_po_unit_price numeric(15,2);
  v_cost numeric(15,2);
  v_project_id uuid;
  v_eff_tax_type text := 'vat_excluded';
  v_eff_vat_rate numeric := 7;
  v_gri_id uuid;
  v_cur_qty numeric(12,2);
  v_cur_cost numeric(15,2);
  v_all_received boolean := true;
  v_item_cur record;
begin
  -- role-guard-071
  if not public.can_write('purchasing') /* can-write-080 */ then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  /* gr-guard-127 */
  declare
    v_g_po purchase_orders%rowtype;
    v_g_line record;
    v_g_poi purchase_order_items%rowtype;
  begin
    select * into v_g_po from purchase_orders where id = p_po_id for update;
    if not found then
      raise exception 'ไม่พบใบสั่งซื้อ';
    end if;
    if v_g_po.status = 'cancelled' then
      raise exception 'ใบสั่งซื้อ % ถูกยกเลิกแล้ว รับของไม่ได้', v_g_po.po_no;
    end if;
    for v_g_line in
      select (e->>'po_item_id')::uuid as poi_id, sum(coalesce((e->>'qty_received')::numeric, 0)) as q
      from jsonb_array_elements(p_items) e
      where coalesce((e->>'qty_received')::numeric, 0) > 0
      group by 1
    loop
      select * into v_g_poi from purchase_order_items where id = v_g_line.poi_id and po_id = p_po_id for update;
      if not found then
        raise exception 'มีรายการที่ไม่อยู่ในใบสั่งซื้อ %', v_g_po.po_no;
      end if;
      if coalesce(v_g_poi.qty_received, 0) + v_g_line.q > v_g_poi.quantity + 0.005 then
        raise exception 'รับของ "%" เกินจำนวนที่สั่ง (สั่ง %, รับแล้ว %, รับครั้งนี้ %)',
          v_g_poi.item_name, v_g_poi.quantity, coalesce(v_g_poi.qty_received, 0), v_g_line.q;
      end if;
    end loop;
  end;

  perform set_config('anva.skip_gri_trigger', 'on', true);

  begin
    v_grn_no := public.next_doc_no('RI');
  exception when others then
    v_grn_no := 'RI' || to_char(current_date, 'YYMM') || lpad(floor(random()*9000 + 1000)::text, 4, '0');
  end;

  select project_id into v_project_id from public.purchase_orders where id = p_po_id;
  select eff_tax_type, eff_vat_rate into v_eff_tax_type, v_eff_vat_rate
  from public.resolve_po_effective_tax(p_po_id);

  insert into public.goods_receipts (grn_no, po_id, received_date, created_at)
  values (v_grn_no, p_po_id, current_date, now())
  returning id into v_grn_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_poi_id := (v_item->>'po_item_id')::uuid;
    v_qty := coalesce((v_item->>'qty_received')::numeric, 0);
    continue when v_qty <= 0;

    select item_id, item_name, unit, coalesce(unit_price, 0)
    into v_item_id, v_item_name, v_item_unit, v_po_unit_price
    from public.purchase_order_items
    where id = v_poi_id;

    if v_po_unit_price > 0 then
      if v_eff_tax_type = 'vat_included' and v_eff_vat_rate > 0 then
        v_cost := round((v_po_unit_price * 100.0) / (100.0 + v_eff_vat_rate), 2);
      else
        v_cost := round(v_po_unit_price, 2);
      end if;
    else
      v_cost := round(coalesce((v_item->>'unit_cost')::numeric, 0), 2);
    end if;

    if v_item_id is null and v_item_name is not null then
      select id into v_item_id
      from public.inventory_items
      where lower(trim(item_name)) = lower(trim(v_item_name))
      limit 1;
    end if;

    if v_item_id is null then
      v_item_code := 'MAT-' || to_char(current_date, 'YY') || lpad(floor(random()*90000 + 10000)::text, 5, '0');
      insert into public.inventory_items (item_code, item_name, unit, qty_on_hand, avg_unit_cost, created_at, updated_at)
      values (v_item_code, coalesce(v_item_name, 'วัสดุใหม่'), coalesce(v_item_unit, 'หน่วย'), 0, v_cost, now(), now())
      returning id into v_item_id;

      update public.purchase_order_items set item_id = v_item_id where id = v_poi_id;
    end if;

    insert into public.goods_receipt_items (grn_id, po_item_id, qty_received, unit_cost)
    values (v_grn_id, v_poi_id, v_qty, v_cost)
    returning id into v_gri_id;

    insert into public.stock_lots (item_id, source_project_id, grn_item_id, lot_type, received_date, qty_received, qty_remaining, unit_cost, created_at)
    values (v_item_id, v_project_id, v_gri_id, 'receipt', current_date, v_qty, v_qty, v_cost, now());

    select coalesce(qty_on_hand, 0), coalesce(avg_unit_cost, 0)
    into v_cur_qty, v_cur_cost
    from public.inventory_items
    where id = v_item_id;

    update public.inventory_items set
      qty_on_hand = v_cur_qty + v_qty,
      avg_unit_cost = case
        when (v_cur_qty + v_qty) > 0 then round(((v_cur_qty * v_cur_cost) + (v_qty * v_cost)) / (v_cur_qty + v_qty), 2)
        else v_cost
      end,
      updated_at = now()
    where id = v_item_id;

    update public.purchase_order_items
    set qty_received = coalesce(qty_received, 0) + v_qty
    where id = v_poi_id;
  end loop;

  for v_item_cur in select quantity, qty_received from public.purchase_order_items where po_id = p_po_id loop
    if coalesce(v_item_cur.qty_received, 0) < v_item_cur.quantity then
      v_all_received := false;
    end if;
  end loop;

  update public.purchase_orders set
    status = case when v_all_received then 'received' else 'partial' end,
    updated_at = now()
  where id = p_po_id;

  -- Post GL, Input VAT & AP now that all goods_receipt_items rows are committed
  perform public.post_goods_receipt_accounting_and_ap(v_grn_id);

  return v_grn_id;
end;
$$;


ALTER FUNCTION "public"."confirm_goods_receipt"("p_po_id" "uuid", "p_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."confirm_stock_issue"("p_project_id" "uuid" DEFAULT NULL::"uuid", "p_items" "jsonb" DEFAULT '[]'::"jsonb", "p_notes" "text" DEFAULT NULL::"text", "p_issue_target" "text" DEFAULT 'project'::"text", "p_issue_reason" "text" DEFAULT 'ตัดวัสดุไปใช้'::"text", "p_target_location" "text" DEFAULT NULL::"text", "p_require_approval" boolean DEFAULT true) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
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


ALTER FUNCTION "public"."confirm_stock_issue"("p_project_id" "uuid", "p_items" "jsonb", "p_notes" "text", "p_issue_target" "text", "p_issue_reason" "text", "p_target_location" "text", "p_require_approval" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."consume_stock_lots_fifo"("p_item_id" "uuid", "p_qty" numeric) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_rem numeric := greatest(0, coalesce(p_qty, 0));
  v_lot record;
  v_take numeric;
begin
  if p_item_id is null or v_rem <= 0 then
    return;
  end if;

  for v_lot in
    select id, qty_remaining
    from public.stock_lots
    where item_id = p_item_id and coalesce(qty_remaining, 0) > 0
    order by received_date asc, created_at asc, id asc
    for update
  loop
    exit when v_rem <= 0;
    v_take := least(v_rem, v_lot.qty_remaining);
    update public.stock_lots
    set qty_remaining = round(v_lot.qty_remaining - v_take, 2)
    where id = v_lot.id;
    v_rem := round(v_rem - v_take, 2);
  end loop;
end;
$$;


ALTER FUNCTION "public"."consume_stock_lots_fifo"("p_item_id" "uuid", "p_qty" numeric) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_billing_note"("p_header" "jsonb", "p_items" "jsonb") RETURNS "public"."sales_invoices"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  h jsonb := coalesce(p_header, '{}'::jsonb);
  v_bl sales_invoices%rowtype;
  v_qt_id uuid := nullif(h->>'quotation_id', '')::uuid;
  v_qt_status text;
  v_issue date := coalesce(nullif(h->>'issue_date', '')::date, current_date);
  v_sale_type text := nullif(h->>'sale_type', '');
  v_tax_type text := coalesce(nullif(h->>'tax_type', ''), 'vat_excluded');
  v_vat_rate numeric := coalesce(nullif(h->>'vat_rate', '')::numeric, 7);
  v_wht_rate numeric := coalesce(nullif(h->>'wht_rate', '')::numeric, 0);
  v_discount numeric := coalesce(nullif(h->>'discount_amount', '')::numeric, 0);
  v_sub numeric; v_vat numeric; v_total numeric; v_wht numeric;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ออกใบวางบิล';
  end if;
  perform sales_doc_check_items(p_items);

  if v_qt_id is not null then
    select status into v_qt_status from quotations where id = v_qt_id;
    if not found then raise exception 'ไม่พบใบเสนอราคา'; end if;
    if v_qt_status = 'cancelled' then raise exception 'ใบเสนอราคาถูกยกเลิกแล้ว ออกใบวางบิลไม่ได้'; end if;
    if nullif(h->>'installment_seq', '') is null then raise exception 'กรุณาเลือกงวด'; end if;
    v_sub := round(coalesce((h->>'subtotal')::numeric, 0), 2);
    v_vat := round(coalesce((h->>'vat_amount')::numeric, 0), 2);
    v_total := round(coalesce((h->>'total_amount')::numeric, v_sub + v_vat), 2);
    v_wht := round(coalesce((h->>'wht_amount')::numeric, 0), 2);
    /* bl-amount-check-128 */
    if v_sub < 0 or v_vat < 0 or abs(v_sub + v_vat - v_total) > 0.01 then
      raise exception 'ยอดใบวางบิลไม่ถูกต้อง (ยอดก่อนภาษี % + ภาษี % ไม่เท่ากับยอดรวม %)', v_sub, v_vat, v_total;
    end if;
    if v_total <= 0 then raise exception 'ยอดใบวางบิลต้องมากกว่า 0'; end if;
  else
    if coalesce(btrim(h->>'customer_name'), '') = '' then raise exception 'กรุณาเลือกลูกค้า'; end if;
    if v_sale_type is null then raise exception 'กรุณาเลือกประเภทงาน'; end if;
    select t.subtotal, t.vat_amount, t.total_amount, t.wht_amount into v_sub, v_vat, v_total, v_wht
    from sales_doc_totals(p_items, v_tax_type, v_vat_rate, v_discount, v_wht_rate) t;
    if v_total <= 0 then raise exception 'ยอดใบวางบิลต้องมากกว่า 0'; end if;
  end if;

  insert into sales_invoices (
    invoice_no, quotation_id, installment_id, installment_seq, customer_id, contact_id, project_id,
    issue_date, due_date, customer_name, customer_tax_id, customer_address, customer_branch,
    sale_type, tax_type, vat_point, is_legacy,
    subtotal, discount_amount, vat_rate, vat_amount, wht_rate, wht_amount, total_amount,
    paid_amount, remaining_amount, status, notes, created_by
  ) values (
    next_monthly_doc_no('BL', v_issue), v_qt_id,
    nullif(h->>'installment_id', '')::uuid, nullif(h->>'installment_seq', '')::int,
    nullif(h->>'customer_id', '')::uuid, nullif(h->>'contact_id', '')::uuid, nullif(h->>'project_id', '')::uuid,
    v_issue, coalesce(nullif(h->>'due_date', '')::date, v_issue + 30),
    nullif(h->>'customer_name', ''), nullif(h->>'customer_tax_id', ''), nullif(h->>'customer_address', ''),
    nullif(h->>'customer_branch', ''),
    v_sale_type, v_tax_type,
    coalesce(nullif(h->>'vat_point', ''), case when v_sale_type = 'product' then 'bl' else 'inv' end), false,
    v_sub, v_discount, case when v_tax_type = 'vat_exempt' then 0 else v_vat_rate end, v_vat, v_wht_rate, v_wht, v_total,
    0, v_total, 'รอเก็บเงิน', nullif(h->>'notes', ''), auth.uid()
  ) returning * into v_bl;

  insert into sales_invoice_items (billing_id, seq, item_id, item_code, item_name, description,
                                   quantity, unit, unit_price, discount_percent, total_amount)
  select v_bl.id, e.ord::int, nullif(e.val->>'item_id', '')::uuid, nullif(e.val->>'item_code', ''),
         btrim(e.val->>'item_name'), nullif(e.val->>'description', ''),
         (e.val->>'quantity')::numeric, nullif(e.val->>'unit', ''), coalesce((e.val->>'unit_price')::numeric, 0),
         coalesce((e.val->>'discount_percent')::numeric, 0), sales_doc_line_total(e.val)
  from jsonb_array_elements(p_items) with ordinality as e(val, ord);

  return v_bl;
end;
$$;


ALTER FUNCTION "public"."create_billing_note"("p_header" "jsonb", "p_items" "jsonb") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tax_receipts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "receipt_no" "text" NOT NULL,
    "billing_id" "uuid",
    "quotation_id" "uuid",
    "customer_id" "uuid",
    "contact_id" "uuid",
    "project_id" "uuid",
    "issue_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "received_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "receive_account_code" "text",
    "subtotal" numeric(15,2) DEFAULT 0 NOT NULL,
    "vat_rate" numeric(5,2) DEFAULT 7 NOT NULL,
    "vat_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "total_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "wht_rate" numeric(5,2) DEFAULT 0 NOT NULL,
    "wht_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "net_received" numeric(15,2) DEFAULT 0 NOT NULL,
    "slip_keys" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "status" "text" DEFAULT 'ออกแล้ว'::"text" NOT NULL,
    "journal_entry_id" "uuid",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "cancelled_at" timestamp with time zone,
    "cancel_reason" "text",
    "notes" "text",
    "sale_type" "text",
    "customer_name" "text",
    "customer_tax_id" "text",
    "customer_address" "text",
    "customer_branch" "text",
    "tax_type" "text",
    "discount_amount" numeric(15,2) DEFAULT 0,
    CONSTRAINT "tax_receipts_sale_type_check" CHECK ((("sale_type" IS NULL) OR ("sale_type" = ANY (ARRAY['project'::"text", 'product'::"text"])))),
    CONSTRAINT "tax_receipts_status_check" CHECK (("status" = ANY (ARRAY['ออกแล้ว'::"text", 'ยกเลิก'::"text"]))),
    CONSTRAINT "tax_receipts_tax_type_check" CHECK ((("tax_type" IS NULL) OR ("tax_type" = ANY (ARRAY['vat_included'::"text", 'vat_excluded'::"text", 'vat_exempt'::"text"]))))
);


ALTER TABLE "public"."tax_receipts" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_cash_tax_receipt"("p_header" "jsonb", "p_items" "jsonb", "p_receive_account_code" "text", "p_wht_rate" numeric, "p_slip_keys" "jsonb") RETURNS "public"."tax_receipts"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  h jsonb := coalesce(p_header, '{}'::jsonb);
  v_inv tax_receipts%rowtype;
  v_jv_id uuid;
  v_issue date := nullif(h->>'issue_date', '')::date;
  v_received date := nullif(h->>'received_date', '')::date;
  v_sale_type text := nullif(h->>'sale_type', '');
  v_tax_type text := coalesce(nullif(h->>'tax_type', ''), 'vat_excluded');
  v_vat_rate numeric := coalesce(nullif(h->>'vat_rate', '')::numeric, 7);
  v_discount numeric := coalesce(nullif(h->>'discount_amount', '')::numeric, 0);
  v_wht_rate numeric := coalesce(p_wht_rate, 0);
  v_sub numeric; v_vat numeric; v_total numeric; v_wht numeric; v_net numeric;
  v_contact uuid := coalesce(nullif(h->>'contact_id', '')::uuid, nullif(h->>'customer_id', '')::uuid);
  v_project uuid := nullif(h->>'project_id', '')::uuid;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ออกใบเสร็จ';
  end if;
  if p_slip_keys is null or jsonb_typeof(p_slip_keys) <> 'array' or jsonb_array_length(p_slip_keys) = 0 then
    raise exception 'ต้องแนบสลิปอย่างน้อย 1 ไฟล์';
  end if;
  if v_issue is null or v_received is null then
    raise exception 'กรุณาระบุวันที่ออกเอกสารและวันที่รับเงิน';
  end if;
  if v_wht_rate < 0 or v_wht_rate > 100 then
    raise exception 'อัตราหัก ณ ที่จ่ายไม่ถูกต้อง';
  end if;
  if p_receive_account_code is null
     or not (p_receive_account_code like '1110-%' or p_receive_account_code like '1120-%') then
    raise exception 'บัญชีรับเงินไม่ถูกต้อง';
  end if;
  if coalesce(btrim(h->>'customer_name'), '') = '' then raise exception 'กรุณาเลือกลูกค้า'; end if;
  if v_sale_type is null then raise exception 'กรุณาเลือกประเภทงาน'; end if;
  perform sales_doc_check_items(p_items);

  select t.subtotal, t.vat_amount, t.total_amount, t.wht_amount into v_sub, v_vat, v_total, v_wht
  from sales_doc_totals(p_items, v_tax_type, v_vat_rate, v_discount, v_wht_rate) t;
  if v_total <= 0 then raise exception 'ยอดใบเสร็จต้องมากกว่า 0'; end if;
  v_net := v_total - v_wht;

  insert into tax_receipts (
    receipt_no, billing_id, quotation_id, customer_id, contact_id, project_id,
    issue_date, received_date, receive_account_code,
    customer_name, customer_tax_id, customer_address, customer_branch, sale_type, tax_type, discount_amount,
    subtotal, vat_rate, vat_amount, total_amount, wht_rate, wht_amount, net_received,
    slip_keys, status, created_by, notes
  ) values (
    next_monthly_doc_no('IV', v_issue), null, null,
    nullif(h->>'customer_id', '')::uuid, nullif(h->>'contact_id', '')::uuid, v_project,
    v_issue, v_received, p_receive_account_code,
    btrim(h->>'customer_name'), nullif(h->>'customer_tax_id', ''), nullif(h->>'customer_address', ''),
    nullif(h->>'customer_branch', ''), v_sale_type, v_tax_type, v_discount,
    v_sub, case when v_tax_type = 'vat_exempt' then 0 else v_vat_rate end, v_vat, v_total, v_wht_rate, v_wht, v_net,
    p_slip_keys, 'ออกแล้ว', auth.uid(), nullif(h->>'notes', '')
  ) returning * into v_inv;

  insert into tax_receipt_items (tax_receipt_id, seq, item_id, item_code, item_name, description,
                                 quantity, unit, unit_price, discount_percent, total_amount)
  select v_inv.id, e.ord::int, nullif(e.val->>'item_id', '')::uuid, nullif(e.val->>'item_code', ''),
         btrim(e.val->>'item_name'), nullif(e.val->>'description', ''),
         (e.val->>'quantity')::numeric, nullif(e.val->>'unit', ''), coalesce((e.val->>'unit_price')::numeric, 0),
         coalesce((e.val->>'discount_percent')::numeric, 0), sales_doc_line_total(e.val)
  from jsonb_array_elements(p_items) with ordinality as e(val, ord);

  insert into journal_entries (
    entry_no, entry_date, reference_type, reference_id, project_id,
    description, accounting_status, created_by
  ) values (
    generate_journal_entry_no(v_issue, 'JV'), v_issue, 'RC', v_inv.id, v_project,
    'ขายเงินสดตามใบกำกับภาษี/ใบเสร็จ ' || v_inv.receipt_no,
    'รอดำเนินการ', auth.uid()
  ) returning id into v_jv_id;

  if v_net > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, sales_billing_account_id(p_receive_account_code), v_contact, v_net, 0, 'รับเงินขายสด - ' || v_inv.receipt_no);
  end if;
  if v_wht > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, acct_role('wht_receivable'), v_contact, v_wht, 0, 'ภาษีถูกหัก ณ ที่จ่าย - ' || v_inv.receipt_no);
  end if;
  if v_sub > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, acct_role(case when v_sale_type = 'product' then 'revenue_product' else 'revenue_project' end),
            v_contact, 0, v_sub, 'รายได้จากงานรับเหมา/ขาย - ' || v_inv.receipt_no);
  end if;
  if v_vat > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, acct_role('output_vat'), v_contact, 0, v_vat, 'ภาษีขาย - ' || v_inv.receipt_no);
    insert into tax_records (
      tax_type, tax_month, tax_year, document_date, document_no,
      contact_id, project_id, base_amount, vat_amount, status, journal_entry_id
    ) values (
      'OUTPUT_VAT', extract(month from v_issue)::int, extract(year from v_issue)::int,
      v_issue, v_inv.receipt_no, v_contact, v_project, v_sub, v_vat, 'รอยื่นภาษี', v_jv_id
    );
  end if;

  update tax_receipts set journal_entry_id = v_jv_id where id = v_inv.id returning * into v_inv;
  update journal_entries set accounting_status = 'อนุมัติแล้ว'
  where id = v_jv_id and (select coalesce(sum(debit), 0) from journal_entry_lines where journal_entry_id = v_jv_id) > 0; -- jv-auto-approve-130
  return v_inv;
end;
$$;


ALTER FUNCTION "public"."create_cash_tax_receipt"("p_header" "jsonb", "p_items" "jsonb", "p_receive_account_code" "text", "p_wht_rate" numeric, "p_slip_keys" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_expense"("p_header" "jsonb", "p_items" "jsonb") RETURNS "public"."expenses"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  h jsonb := coalesce(p_header, '{}'::jsonb);
  v_exp expenses%rowtype;
  v_po purchase_orders%rowtype;
  v_po_id uuid := nullif(h->>'po_id', '')::uuid;
  v_date date := coalesce(nullif(h->>'expense_date', '')::date, current_date);
  v_tax_type text := coalesce(nullif(h->>'tax_type', ''), 'vat_excluded');
  v_vat_rate numeric := coalesce(nullif(h->>'vat_rate', '')::numeric, 7);
  v_discount numeric := coalesce(nullif(h->>'discount_amount', '')::numeric, 0);
  v_wht_rate numeric := coalesce(nullif(h->>'wht_rate', '')::numeric, 0);
  v_po_total numeric;
  v_no text;
  v_sub numeric; v_vat numeric; v_total numeric; v_wht numeric;
begin
  perform expense_check_role(v_po_id is not null);
  perform expense_check_header(h);
  perform sales_doc_check_items(p_items);

  select t.subtotal, t.vat_amount, t.total_amount, t.wht_amount into v_sub, v_vat, v_total, v_wht
  from sales_doc_totals(p_items, v_tax_type, v_vat_rate, v_discount, v_wht_rate) t;
  -- vat-override-096
  select o.subtotal, o.vat_amount, o.total_amount, o.wht_amount into v_sub, v_vat, v_total, v_wht
  from expense_vat_override(h, v_tax_type, v_sub, v_vat, v_total, v_wht, v_wht_rate) o;
  if v_total <= 0 then raise exception 'ยอดค่าใช้จ่ายต้องมากกว่า 0'; end if;

  if v_po_id is not null then
    -- lock the PO so two concurrent creates for it are serialised before the duplicate check
    select * into v_po from purchase_orders where id = v_po_id for update;
    if not found then raise exception 'ไม่พบใบสั่งซื้อ (PO)'; end if;
    if v_po.status = 'cancelled' then raise exception 'PO ถูกยกเลิกแล้ว สร้างค่าใช้จ่ายไม่ได้'; end if;
    if exists (select 1 from expenses where po_id = v_po_id and status <> 'ยกเลิก') then
      raise exception 'PO นี้มีใบค่าใช้จ่ายแล้ว';
    end if;
    v_po_total := round(coalesce(nullif(v_po.grand_total, 0), v_po.total_amount, 0), 2);
    if abs(v_total - v_po_total) > 0.01 then
      raise exception 'ยอดรวมค่าใช้จ่าย (%) ต้องเท่ากับยอด PO (%)', v_total, v_po_total;
    end if;
    -- parties come from the PO, never from the client (purchase_orders has no contact_id)
    h := h || jsonb_build_object('vendor_id', v_po.vendor_id, 'contact_id', null,
                                 'project_id', v_po.project_id, 'quotation_id', v_po.quotation_id);
  end if;

  -- old ExpenseFormModal numbers are EXP + YYYYMM + random 4 digits: skip any number already taken
  loop
    -- manual-no-098
    if nullif(btrim(h->>'expense_no'), '') is not null then
      v_no := btrim(h->>'expense_no');
      if length(v_no) > 40 then raise exception 'เลขที่เอกสารยาวเกิน 40 ตัวอักษร'; end if;
      if exists (select 1 from expenses where expense_no = v_no) then
        raise exception 'เลขที่เอกสาร % ถูกใช้แล้ว', v_no;
      end if;
      exit;
    end if;
    v_no := next_monthly_doc_no('EXP', v_date);
    exit when not exists (select 1 from expenses where expense_no = v_no);
  end loop;

  insert into expenses (
    expense_no, expense_date, due_date, vendor_id, contact_id, project_id, quotation_id, po_id, reference_no,
    tax_type, vat_rate, discount_amount, wht_rate, wht_form, vendor_tax_invoice_no, tax_invoice_date,
    expense_category, description, internal_note, attachment_keys, evidence_keys, expense_kind,
    subtotal, vat_amount, wht_amount, total_amount,
    status, accounting_status, is_legacy, created_by
  ) values (
    v_no, v_date, nullif(h->>'due_date', '')::date,
    nullif(h->>'vendor_id', '')::uuid, nullif(h->>'contact_id', '')::uuid, nullif(h->>'project_id', '')::uuid,
    nullif(h->>'quotation_id', '')::uuid, v_po_id, nullif(btrim(h->>'reference_no'), ''),
    v_tax_type, case when v_tax_type = 'vat_exempt' then 0 else v_vat_rate end, v_discount, v_wht_rate,
    nullif(h->>'wht_form', ''), nullif(btrim(h->>'vendor_tax_invoice_no'), ''), nullif(h->>'tax_invoice_date', '')::date,
    coalesce(nullif(btrim(h->>'expense_category'), ''), 'งานก่อสร้างและดำเนินงาน'),
    coalesce(nullif(btrim(h->>'description'), ''), btrim(p_items->0->>'item_name')),
    nullif(h->>'internal_note', ''),
    case when jsonb_typeof(h->'attachment_keys') = 'array' then h->'attachment_keys' else '[]'::jsonb end,
    case when jsonb_typeof(h->'evidence_keys') = 'array' then h->'evidence_keys' else '[]'::jsonb end,
    coalesce(nullif(h->>'expense_kind', ''), 'general'),
    v_sub, v_vat, v_wht, v_total,
    'รอดำเนินการ', 'รอดำเนินการ', false, auth.uid()
  ) returning * into v_exp;

  perform expense_save_items(v_exp.id, p_items);
  if v_po_id is null then
    perform expense_post_journal(v_exp.id);
  end if;

  select * into v_exp from expenses where id = v_exp.id;
  return v_exp;
end;
$$;


ALTER FUNCTION "public"."create_expense"("p_header" "jsonb", "p_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_purchase_order"("p_pr_id" "uuid", "p_project_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
declare
  v_po_id uuid;
  v_po_no text;
  v_item jsonb;
  v_total numeric(15,2) := 0;
begin
  -- role-guard-071
  if not public.can_write('purchasing') /* can-write-080 */ then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  -- คำนวณรหัส PO ใหม่
  begin
    v_po_no := next_doc_no('PO');
  exception when others then
    v_po_no := 'PO' || to_char(current_date, 'YYMM') || lpad(floor(random()*9000 + 1000)::text, 4, '0');
  end;

  insert into purchase_orders (po_no, pr_id, project_id, vendor_id, order_date, status, created_at)
  values (v_po_no, p_pr_id, p_project_id, p_vendor_id, current_date, 'open', now())
  returning id into v_po_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_total := v_total + (coalesce((v_item->>'quantity')::numeric, 1) * coalesce((v_item->>'unit_price')::numeric, 0));
    insert into purchase_order_items (po_id, pr_item_id, item_name, quantity, unit, unit_price, total_amount)
    values (
      v_po_id,
      case when (v_item->>'pr_item_id') is not null and (v_item->>'pr_item_id') <> '' then (v_item->>'pr_item_id')::uuid else null end,
      v_item->>'item_name',
      coalesce((v_item->>'quantity')::numeric, 1),
      coalesce(v_item->>'unit', 'รายการ'),
      coalesce((v_item->>'unit_price')::numeric, 0),
      coalesce((v_item->>'quantity')::numeric, 1) * coalesce((v_item->>'unit_price')::numeric, 0)
    );
  end loop;

  update purchase_orders set total_amount = v_total, grand_total = v_total where id = v_po_id;

  if p_pr_id is not null then
    update purchase_requisitions set status = 'ordered', updated_at = now() where id = p_pr_id;
  end if;

  return v_po_id;
end;
$$;


ALTER FUNCTION "public"."create_purchase_order"("p_pr_id" "uuid", "p_project_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_purchase_requisition"("p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
declare
  v_pr_id uuid;
  v_pr_no text;
  v_item jsonb;
begin
  -- role-guard-071
  if not public.can_write('purchasing') /* can-write-080 */ then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  v_pr_no := next_doc_no('PR');

  insert into purchase_requisitions (pr_no, project_id, request_date, notes, status, created_at)
  values (v_pr_no, p_project_id, current_date, p_notes, 'pending', now())
  returning id into v_pr_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    insert into purchase_requisition_items (pr_id, item_name, quantity, unit, estimated_price)
    values (
      v_pr_id,
      v_item->>'item_name',
      coalesce((v_item->>'quantity')::numeric, 1),
      coalesce(v_item->>'unit', 'รายการ'),
      coalesce((v_item->>'estimated_price')::numeric, 0)
    );
  end loop;

  return v_pr_id;
end;
$$;


ALTER FUNCTION "public"."create_purchase_requisition"("p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_tax_receipt"("p_billing_id" "uuid", "p_issue_date" "date", "p_received_date" "date", "p_receive_account_code" "text", "p_wht_rate" numeric, "p_slip_keys" "jsonb", "p_notes" "text", "p_amount" numeric DEFAULT NULL::numeric) RETURNS "public"."tax_receipts"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_bl sales_invoices%rowtype;
  v_inv tax_receipts%rowtype;
  v_jv_id uuid;
  v_recv_id uuid;
  v_ar_id uuid;
  v_wht_id uuid;
  v_sub numeric(15,2);
  v_vat numeric(15,2);
  v_total numeric(15,2);
  v_wht_rate numeric := coalesce(p_wht_rate, 0);
  v_wht numeric(15,2);
  v_net numeric(15,2);
  v_contact uuid;
  v_vat_inv boolean;
  v_paid numeric(15,2);
  v_paid_sub numeric(15,2);
  v_left numeric(15,2);
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ออกใบเสร็จ';
  end if;
  if p_slip_keys is null or jsonb_typeof(p_slip_keys) <> 'array' or jsonb_array_length(p_slip_keys) = 0 then
    raise exception 'ต้องแนบสลิปอย่างน้อย 1 ไฟล์';
  end if;
  if p_issue_date is null or p_received_date is null then
    raise exception 'กรุณาระบุวันที่ออกเอกสารและวันที่รับเงิน';
  end if;
  if v_wht_rate < 0 or v_wht_rate > 100 then
    raise exception 'อัตราหัก ณ ที่จ่ายไม่ถูกต้อง';
  end if;
  if p_receive_account_code is null
     or not (p_receive_account_code like '1110-%' or p_receive_account_code like '1120-%') then
    raise exception 'บัญชีรับเงินไม่ถูกต้อง';
  end if;

  select * into v_bl from sales_invoices where id = p_billing_id for update;
  if not found then
    raise exception 'ไม่พบใบวางบิล';
  end if;
  if v_bl.status = 'ยกเลิก' then
    raise exception 'BL ถูกยกเลิกแล้ว';
  end if;
  -- AR must have been posted by the BL
  if v_bl.status <> 'รอเก็บเงิน' then
    raise exception 'BL ต้องอยู่สถานะรอเก็บเงิน';
  end if;
  -- 103: a BL may be paid in several receipts; paid so far = its active receipts
  select coalesce(sum(total_amount), 0), coalesce(sum(subtotal), 0) into v_paid, v_paid_sub
  from tax_receipts where billing_id = p_billing_id and status <> 'ยกเลิก';
  -- paid_amount above the receipts = settled by the old receipt flow, whose journal we cannot see
  if coalesce(v_bl.paid_amount, 0) > v_paid + 0.005 then
    raise exception 'BL นี้มีการรับชำระแบบเดิมแล้ว ออกใบเสร็จไม่ได้';
  end if;
  -- a legacy CN (keyed on the BL) already credited AR: crediting it again would double count
  if exists (select 1 from credit_notes where invoice_id = v_bl.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก')
     or abs(coalesce(v_bl.remaining_amount, v_bl.total_amount) - (v_bl.total_amount - v_paid)) > 0.005 then
    raise exception 'BL นี้มีใบลดหนี้แล้ว ออกใบเสร็จไม่ได้';
  end if;
  v_left := round(coalesce(v_bl.total_amount, 0) - v_paid, 2);
  if v_left <= 0 then
    raise exception 'BL นี้รับชำระครบแล้ว';
  end if;
  if p_amount is not null and (p_amount <= 0 or round(p_amount, 2) > v_left) then
    raise exception 'ยอดรับชำระต้องมากกว่า 0 และไม่เกินยอดคงเหลือ % บาท', v_left;
  end if;

  v_recv_id := sales_billing_account_id(p_receive_account_code);
  v_ar_id := acct_role('ar_trade');
  v_wht_id := acct_role('wht_receivable');

  -- same as computeReceiptAmounts (src/lib/salesDocuments.js): VAT pro rata, last receipt takes the remainder
  v_total := round(coalesce(p_amount, v_left), 2);
  if v_total >= v_left then
    v_sub := round(coalesce(v_bl.subtotal, 0), 2) - v_paid_sub;
  else
    v_sub := round(coalesce(v_bl.subtotal, 0) * v_total / v_bl.total_amount, 2);
  end if;
  v_vat := v_total - v_sub;
  v_wht := round(v_sub * v_wht_rate / 100, 2);
  v_net := v_total - v_wht;
  v_contact := coalesce(v_bl.contact_id, v_bl.customer_id);
  v_vat_inv := coalesce(v_bl.vat_point = 'inv', false) and not coalesce(v_bl.is_legacy, false);

  insert into tax_receipts (
    receipt_no, billing_id, quotation_id, customer_id, contact_id, project_id,
    issue_date, received_date, receive_account_code,
    subtotal, vat_rate, vat_amount, total_amount, wht_rate, wht_amount, net_received,
    slip_keys, status, created_by, notes
  ) values (
    next_monthly_doc_no('IV', p_issue_date), v_bl.id, v_bl.quotation_id, v_bl.customer_id, v_bl.contact_id, v_bl.project_id,
    p_issue_date, p_received_date, p_receive_account_code,
    v_sub, coalesce(v_bl.vat_rate, 7), v_vat, v_total, v_wht_rate, v_wht, v_net,
    p_slip_keys, 'ออกแล้ว', auth.uid(), p_notes
  ) returning * into v_inv;

  insert into journal_entries (
    entry_no, entry_date, reference_type, reference_id, project_id,
    description, accounting_status, created_by
  ) values (
    generate_journal_entry_no(p_issue_date, 'JV'), p_issue_date, 'RC', v_inv.id, v_bl.project_id,
    'รับชำระเงินตามใบเสร็จ ' || v_inv.receipt_no || ' (ใบแจ้งหนี้ ' || v_bl.invoice_no || ')',
    'รอดำเนินการ', auth.uid()
  ) returning id into v_jv_id;

  if v_net > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_recv_id, v_contact, v_net, 0, 'รับชำระเงิน - ' || v_inv.receipt_no);
  end if;
  if v_wht > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_wht_id, v_contact, v_wht, 0, 'ภาษีถูกหัก ณ ที่จ่าย - ' || v_inv.receipt_no);
  end if;
  insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
  values (v_jv_id, v_ar_id, v_contact, 0, v_total, 'ล้างลูกหนี้การค้า - ' || v_bl.invoice_no);

  if v_vat_inv and v_vat > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, acct_role('output_vat_undue'), v_contact, v_vat, 0, 'โอนภาษีขายยังไม่ถึงกำหนด - ' || v_inv.receipt_no);
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, acct_role('output_vat'), v_contact, 0, v_vat, 'ภาษีขาย - ' || v_inv.receipt_no);

    insert into tax_records (
      tax_type, tax_month, tax_year, document_date, document_no,
      contact_id, project_id, base_amount, vat_amount, status, journal_entry_id
    ) values (
      'OUTPUT_VAT', extract(month from p_issue_date)::int, extract(year from p_issue_date)::int,
      p_issue_date, v_inv.receipt_no, v_contact, v_bl.project_id, v_sub, v_vat, 'รอยื่นภาษี', v_jv_id
    );
  end if;

  update tax_receipts set journal_entry_id = v_jv_id where id = v_inv.id returning * into v_inv;
  update journal_entries set accounting_status = 'อนุมัติแล้ว'
  where id = v_jv_id and (select coalesce(sum(debit), 0) from journal_entry_lines where journal_entry_id = v_jv_id) > 0; -- jv-auto-approve-130

  update sales_invoices
  set paid_amount = v_paid + v_total,
      remaining_amount = greatest(0, total_amount - (v_paid + v_total)),
      status = case when total_amount - (v_paid + v_total) <= 0.005 then 'เก็บเงินแล้ว' else 'รอเก็บเงิน' end
  where id = v_bl.id;

  return v_inv;
end;
$$;


ALTER FUNCTION "public"."create_tax_receipt"("p_billing_id" "uuid", "p_issue_date" "date", "p_received_date" "date", "p_receive_account_code" "text", "p_wht_rate" numeric, "p_slip_keys" "jsonb", "p_notes" "text", "p_amount" numeric) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."credit_notes_cap_check"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
declare
  v_cap numeric;
  v_used numeric;
  v_label text;
begin
  if coalesce(new.status, 'ออกแล้ว') = 'ยกเลิก' then
    return new;
  end if;

  if new.tax_receipt_id is not null then
    -- lock the parent so two concurrent CNs are checked one after the other
    select total_amount, receipt_no into v_cap, v_label from tax_receipts where id = new.tax_receipt_id for update;
    select coalesce(sum(total_amount), 0) into v_used from credit_notes
      where tax_receipt_id = new.tax_receipt_id and id <> new.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก';
  elsif new.invoice_id is not null then
    -- legacy BL path: CNs taken straight off the BL (CNs of a tax invoice carry tax_receipt_id and are counted above)
    select total_amount, invoice_no into v_cap, v_label from sales_invoices where id = new.invoice_id for update;
    select coalesce(sum(total_amount), 0) into v_used from credit_notes
      where invoice_id = new.invoice_id and tax_receipt_id is null and id <> new.id and coalesce(status, 'ออกแล้ว') <> 'ยกเลิก';
  else
    return new;
  end if;

  if v_cap is not null and new.total_amount + v_used > v_cap + 0.01 then
    raise exception 'ยอดใบลดหนี้ % บาท เกินยอดคงเหลือที่ลดหนี้ได้ของ % (% บาท)',
      round(new.total_amount, 2), v_label, round(greatest(v_cap - v_used, 0), 2)
      using errcode = 'check_violation';
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."credit_notes_cap_check"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."delete_inventory_item_cascade"("p_item_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if get_my_role() is null or get_my_role() not in ('store', 'admin') then
    raise exception 'ไม่มีสิทธิ์ลบวัสดุ' using errcode = '42501';
  end if;

  update purchase_order_items set item_id = null where item_id = p_item_id;
  update quotation_items set item_id = null where item_id = p_item_id;

  delete from stock_issue_items where item_id = p_item_id;
  delete from stock_adjustments where item_id = p_item_id;
  delete from stock_lots where item_id = p_item_id;
  delete from inventory_stock where item_id = p_item_id;

  delete from inventory_items where id = p_item_id;
end;
$$;


ALTER FUNCTION "public"."delete_inventory_item_cascade"("p_item_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."delete_purchase_order"("p_po_id" "uuid", "p_reason" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_po purchase_orders%rowtype;
begin
  if not public.can_write('purchasing') /* can-write-080 */ then raise exception 'ไม่มีสิทธิ์ลบใบสั่งซื้อ'; end if;
  select * into v_po from purchase_orders where id = p_po_id for update;
  if not found then raise exception 'ไม่พบใบสั่งซื้อ'; end if;
  if exists (select 1 from goods_receipts where po_id = p_po_id) then
    raise exception 'ลบไม่ได้ เพราะมีการรับของแล้ว — ใช้ "ยกเลิก" แทน';
  end if;
  insert into purchase_audit_log (doc_type, doc_id, doc_no, action, reason, old_data)
  values ('PO', p_po_id, v_po.po_no, 'delete', p_reason, _po_snapshot(p_po_id));
  if v_po.pr_id is not null then
    update purchase_requisitions set status = 'pending' where id = v_po.pr_id and status = 'ordered';
  end if;
  delete from purchase_orders where id = p_po_id;
end $$;


ALTER FUNCTION "public"."delete_purchase_order"("p_po_id" "uuid", "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."delete_purchase_requisition"("p_pr_id" "uuid", "p_reason" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_pr purchase_requisitions%rowtype;
begin
  if not public.can_write('purchasing') /* can-write-080 */ then raise exception 'ไม่มีสิทธิ์ลบใบขอซื้อ'; end if;
  select * into v_pr from purchase_requisitions where id = p_pr_id for update;
  if not found then raise exception 'ไม่พบใบขอซื้อ'; end if;
  if exists (select 1 from purchase_orders where pr_id = p_pr_id) then
    raise exception 'ลบไม่ได้ เพราะมีใบสั่งซื้ออ้างอิงอยู่ (ลบหรือแก้ใบสั่งซื้อก่อน)';
  end if;
  insert into purchase_audit_log (doc_type, doc_id, doc_no, action, reason, old_data)
  values ('PR', p_pr_id, v_pr.pr_no, 'delete', p_reason, _pr_snapshot(p_pr_id));
  delete from purchase_requisitions where id = p_pr_id;
end $$;


ALTER FUNCTION "public"."delete_purchase_requisition"("p_pr_id" "uuid", "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."dispose_assets_of_cancelled_expense"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  update company_assets set status = 'disposed'
  where source_expense_id = new.id and status is distinct from 'disposed';
  return new;
end $$;


ALTER FUNCTION "public"."dispose_assets_of_cancelled_expense"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."expense_block_cancel_in_pay_prep"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_no text;
begin
  select p.pay_no into v_no
  from payment_preparation_items i
  join payment_preparations p on p.id = i.payment_preparation_id
  where i.expense_id = new.id and p.status in ('รอดำเนินการ', 'อนุมัติแล้ว')
  limit 1;
  if v_no is not null then
    raise exception 'EXP % อยู่ในใบเตรียมจ่าย % ให้ยกเลิกใบเตรียมจ่ายก่อน', new.expense_no, v_no;
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."expense_block_cancel_in_pay_prep"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."expense_check_header"("h" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" IMMUTABLE
    AS $$
declare
  v_wht numeric := coalesce(nullif(h->>'wht_rate', '')::numeric, 0);
  v_form text := nullif(h->>'wht_form', '');
begin
  if coalesce(nullif(h->>'tax_type', ''), 'vat_excluded') not in ('vat_included', 'vat_excluded', 'vat_exempt') then
    raise exception 'ประเภทภาษีไม่ถูกต้อง';
  end if;
  if coalesce(nullif(h->>'discount_amount', '')::numeric, 0) < 0 then raise exception 'ส่วนลดต้องไม่ติดลบ'; end if;
  if v_wht < 0 or v_wht > 100 then raise exception 'อัตราหัก ณ ที่จ่ายไม่ถูกต้อง'; end if;
  if v_form is not null and v_form not in ('WHT_3', 'WHT_53') then raise exception 'แบบ ภ.ง.ด. ไม่ถูกต้อง'; end if;
  -- pay_expense writes wht_form as tax_records.tax_type, so it must be known when there is WHT
  if v_wht > 0 and v_form is null then raise exception 'กรุณาเลือกแบบ ภ.ง.ด. ของหัก ณ ที่จ่าย'; end if;
  if coalesce(nullif(h->>'expense_kind', ''), 'general') not in ('general', 'internal') then
    raise exception 'ประเภทค่าใช้จ่ายไม่ถูกต้อง';
  end if;
end;
$$;


ALTER FUNCTION "public"."expense_check_header"("h" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."expense_check_role"("p_has_po" boolean) RETURNS "void"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_role text;
begin
  if auth.uid() is null then return; end if;
  v_role := coalesce(get_my_role(), '');
  if v_role in ('admin', 'accounting', 'management') or (v_role = 'purchasing' and coalesce(p_has_po, false)) then
    return;
  end if;
  raise exception 'ไม่มีสิทธิ์บันทึกค่าใช้จ่าย';
end;
$$;


ALTER FUNCTION "public"."expense_check_role"("p_has_po" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."expense_has_active_payment"("p_expense_id" "uuid", "p_po_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1 from payment_transactions pt
    where coalesce(pt.status, 'active') <> 'cancelled'
      and ((pt.document_type = 'EXP' and pt.document_id = p_expense_id)
           or (p_po_id is not null and pt.document_id = p_po_id and pt.document_type in ('PO', 'EXP'))));
$$;


ALTER FUNCTION "public"."expense_has_active_payment"("p_expense_id" "uuid", "p_po_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."expense_post_journal"("p_expense_id" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_exp expenses%rowtype;
  v_ap_id uuid := acct_role('ap_trade');
  v_vat_id uuid;
  v_jv_id uuid;
  v_contact uuid;
  v_sub numeric(15,2);
  v_vat numeric(15,2);
  v_total numeric(15,2);
  v_tax_date date;
  v_base numeric;
  v_n int;
  v_i int := 0;
  v_left numeric;
  v_amt numeric;
  r record;
begin
  select * into v_exp from expenses where id = p_expense_id;
  v_sub := round(coalesce(v_exp.subtotal, 0), 2);
  v_vat := round(coalesce(v_exp.vat_amount, 0), 2);
  v_total := round(coalesce(v_exp.total_amount, 0), 2);
  if v_vat > 0 then
    v_vat_id := acct_role('input_vat');
  end if;
  v_contact := coalesce(v_exp.contact_id, v_exp.vendor_id);
  v_tax_date := coalesce(v_exp.tax_invoice_date, v_exp.expense_date);

  select coalesce(sum(line_total), 0), count(distinct account_code) into v_base, v_n
  from expense_items where expense_id = p_expense_id;
  if v_base <= 0 or v_total <= 0 then
    raise exception 'ยอดค่าใช้จ่ายต้องมากกว่า 0';
  end if;

  insert into journal_entries (
    entry_no, entry_date, reference_type, reference_id, project_id,
    description, accounting_status, created_by
  ) values (
    generate_journal_entry_no(v_exp.expense_date, 'JV'), v_exp.expense_date, 'EXP', v_exp.id, v_exp.project_id,
    'ตั้งเจ้าหนี้ค่าใช้จ่าย ' || v_exp.expense_no || coalesce(': ' || nullif(btrim(v_exp.description), ''), ''),
    'รอดำเนินการ', auth.uid()
  ) returning id into v_jv_id;

  v_left := v_sub;
  for r in
    select account_code, sum(line_total) as amt
    from expense_items where expense_id = p_expense_id
    group by account_code
    order by sum(line_total), account_code
  loop
    v_i := v_i + 1;
    v_amt := case when v_i = v_n then v_left else round(v_sub * r.amt / v_base, 2) end;
    v_left := v_left - v_amt;
    if v_amt < 0 then
      raise exception 'ปันส่วนบัญชีค่าใช้จ่ายไม่ได้ (ยอดติดลบ) %', v_exp.expense_no;
    end if;
    if v_amt > 0 then
      insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
      values (v_jv_id, (select id from chart_of_accounts where account_code = r.account_code), v_contact, v_amt, 0,
              'ค่าใช้จ่าย - ' || v_exp.expense_no);
    end if;
  end loop;

  if v_vat > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_vat_id, v_contact, v_vat, 0, 'ภาษีซื้อ - ' || v_exp.expense_no);

    insert into tax_records (
      tax_type, tax_month, tax_year, document_date, document_no, vendor_tax_invoice_no,
      contact_id, project_id, base_amount, vat_amount, status, journal_entry_id
    ) values (
      'INPUT_VAT', extract(month from v_tax_date)::int, extract(year from v_tax_date)::int,
      v_tax_date, v_exp.expense_no, coalesce(v_exp.vendor_tax_invoice_no, v_exp.expense_no),
      v_contact, v_exp.project_id, v_sub, v_vat, 'รอยื่นภาษี', v_jv_id
    );
  end if;

  insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
  values (v_jv_id, v_ap_id, v_contact, 0, v_total, 'ตั้งเจ้าหนี้ - ' || v_exp.expense_no);

  if (select sum(debit) - sum(credit) from journal_entry_lines where journal_entry_id = v_jv_id) <> 0 then
    raise exception 'สมุดรายวันไม่ดุล: %', v_exp.expense_no;
  end if;

  update expenses set journal_entry_id = v_jv_id, accounting_status = 'รอดำเนินการ' where id = p_expense_id;
  return v_jv_id;
end;
$$;


ALTER FUNCTION "public"."expense_post_journal"("p_expense_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."expense_save_items"("p_expense_id" "uuid", "p_items" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_default text;
  v_bad text;
begin
  perform sales_doc_check_items(p_items);
  if exists (select 1 from jsonb_array_elements(p_items) e where coalesce(btrim(e->>'account_code'), '') = '') then
    v_default := acct_role_code('default_expense');
  end if;

  select string_agg(distinct x.code, ', ') into v_bad
  from (select coalesce(nullif(btrim(e->>'account_code'), ''), v_default) as code
        from jsonb_array_elements(p_items) e) x
  left join chart_of_accounts a on a.account_code = x.code
  where a.id is null or a.is_active is false
     -- live COA rows may carry only the old lowercase account_type (same fallback as the 011 report views)
     or coalesce(a.account_category, initcap(a.account_type), '') not in ('Expense', 'Asset');
  if v_bad is not null then
    raise exception 'ไม่พบบัญชี บัญชีถูกปิดใช้งาน หรือไม่ใช่หมวดค่าใช้จ่าย/สินทรัพย์: %', v_bad;
  end if;

  delete from expense_items where expense_id = p_expense_id;
  insert into expense_items (expense_id, line_no, item_name, quantity, unit, unit_price, discount_percent, line_total, account_code)
  select p_expense_id, e.ord::int, btrim(e.val->>'item_name'),
         round((e.val->>'quantity')::numeric, 2), nullif(btrim(e.val->>'unit'), ''),
         round(coalesce((e.val->>'unit_price')::numeric, 0), 2), coalesce((e.val->>'discount_percent')::numeric, 0),
         sales_doc_line_total(e.val), coalesce(nullif(btrim(e.val->>'account_code'), ''), v_default)
  from jsonb_array_elements(p_items) with ordinality as e(val, ord);

  update expenses
  set account_code = (select account_code from expense_items where expense_id = p_expense_id order by line_no limit 1)
  where id = p_expense_id;
end;
$$;


ALTER FUNCTION "public"."expense_save_items"("p_expense_id" "uuid", "p_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."expense_sync_accounting_status"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  update expenses set accounting_status = new.accounting_status
  where journal_entry_id = new.id and status is distinct from 'ยกเลิก';
  return new;
end $$;


ALTER FUNCTION "public"."expense_sync_accounting_status"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."expense_vat_override"("h" "jsonb", "p_tax_type" "text", "p_sub" numeric, "p_vat" numeric, "p_total" numeric, "p_wht" numeric, "p_wht_rate" numeric, OUT "subtotal" numeric, OUT "vat_amount" numeric, OUT "total_amount" numeric, OUT "wht_amount" numeric) RETURNS "record"
    LANGUAGE "plpgsql" IMMUTABLE
    AS $$
declare
  v numeric := round(nullif(h->>'vat_override', '')::numeric, 2);
begin
  subtotal := p_sub; vat_amount := p_vat; total_amount := p_total; wht_amount := p_wht;
  if v is null then return; end if;
  if nullif(h->>'po_id', '') is not null then raise exception 'EXP ที่ผูก PO ปรับยอด VAT ไม่ได้'; end if;
  if p_tax_type = 'vat_exempt' or p_vat <= 0 then
    raise exception 'เอกสารนี้ไม่มี VAT ปรับยอด VAT ไม่ได้';
  end if;
  if v < 0 or abs(v - p_vat) > 1 then
    raise exception 'ยอด VAT ที่ปรับ (%) ต่างจากยอดที่คำนวณ (%) เกิน 1 บาท', v, p_vat;
  end if;
  vat_amount := v;
  -- VAT-included keeps the typed gross, so the base absorbs the difference
  if p_tax_type = 'vat_included' then
    subtotal := p_total - v;
  else
    total_amount := p_sub + v;
  end if;
  wht_amount := round(subtotal * coalesce(p_wht_rate, 0) / 100, 2);
end $$;


ALTER FUNCTION "public"."expense_vat_override"("h" "jsonb", "p_tax_type" "text", "p_sub" numeric, "p_vat" numeric, "p_total" numeric, "p_wht" numeric, "p_wht_rate" numeric, OUT "subtotal" numeric, OUT "vat_amount" numeric, OUT "total_amount" numeric, OUT "wht_amount" numeric) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_doc_no"("p_prefix" "text") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_year int := extract(year from current_date)::int; v_no int;
begin
  insert into doc_sequences (prefix, doc_year, last_no) values (p_prefix, v_year, 1)
  on conflict (prefix, doc_year) do update set last_no = doc_sequences.last_no + 1
  returning last_no into v_no;
  return p_prefix || '-' || v_year || '-' || lpad(v_no::text, 4, '0');
end $$;


ALTER FUNCTION "public"."generate_doc_no"("p_prefix" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_item_code"("p_category_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_prefix text;
  v_next int;
begin
  if p_category_id is null then
    v_prefix := 'ITM';
  else
    select code_prefix into v_prefix from item_categories where id = p_category_id;
    if v_prefix is null then v_prefix := 'ITM'; end if;
  end if;

  -- ใช้ doc_sequences เพื่อกัน race condition
  insert into doc_sequences (prefix, doc_year, last_no) values (v_prefix, 0, 1)
  on conflict (prefix, doc_year) do update set last_no = doc_sequences.last_no + 1
  returning last_no into v_next;

  return v_prefix || '-' || lpad(v_next::text, 4, '0');
end $$;


ALTER FUNCTION "public"."generate_item_code"("p_category_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_journal_entry_no"("p_date" "date" DEFAULT CURRENT_DATE, "p_prefix" "text" DEFAULT 'JV'::"text") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
declare
  v_ym text := to_char(p_date, 'YYYYMM');
  v_max int;
  v_seq int;
begin
  select coalesce(max(nullif(regexp_replace(entry_no, '^' || p_prefix || v_ym, ''), '')::int), 0)
  into v_max
  from journal_entries
  where entry_no ~ ('^' || p_prefix || v_ym || '[0-9]{1,9}$');

  insert into journal_no_sequences (prefix, ym, last_no)
  values (p_prefix, v_ym, v_max + 1)
  on conflict (prefix, ym)
  do update set last_no = greatest(journal_no_sequences.last_no, v_max) + 1
  returning last_no into v_seq;

  return p_prefix || v_ym || lpad(v_seq::text, 4, '0');
end;
$_$;


ALTER FUNCTION "public"."generate_journal_entry_no"("p_date" "date", "p_prefix" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_role"() RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select role from profiles where id = auth.uid() and is_active limit 1;
$$;


ALTER FUNCTION "public"."get_my_role"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  insert into profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email));
  return new;
end $$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."module_write_roles"("p_module" "text") RETURNS "text"[]
    LANGUAGE "plpgsql" IMMUTABLE
    AS $$
declare v_roles text[];
begin
  v_roles := case p_module
    when 'projects'     then array['management']
    when 'quotations'   then array['management','accounting','purchasing','store']
    when 'sales_docs'   then array['management','accounting']
    when 'purchasing'   then array['management','accounting','purchasing','store']
    when 'stock_issue'  then array['purchasing','store']
    when 'stock_master' then array['store']
    when 'expenses'     then array['management','accounting','purchasing']
    when 'accounting'   then array['management','accounting']
    when 'hr'           then array['management']
    when 'shared'       then array['management','accounting','purchasing','store']
  end;
  if v_roles is null then
    raise exception 'unknown permission module: %', p_module;
  end if;
  return v_roles;
end $$;


ALTER FUNCTION "public"."module_write_roles"("p_module" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."next_doc_no"("p_prefix" "text") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
declare
  v_year int := extract(year from current_date);
  v_no int;
begin
  insert into doc_sequences (prefix, doc_year, last_no)
  values (p_prefix, v_year, 1)
  on conflict (prefix, doc_year)
  do update set last_no = doc_sequences.last_no + 1
  returning last_no into v_no;

  return p_prefix || v_year::text || '-' || lpad(v_no::text, 4, '0');
end;
$$;


ALTER FUNCTION "public"."next_doc_no"("p_prefix" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."next_monthly_doc_no"("p_prefix" "text", "p_date" "date") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_ym text := to_char(p_date, 'YYYYMM');
  v_no int;
begin
  insert into public.doc_sequences_monthly (prefix, ym, last_no)
  values (p_prefix, v_ym, 1)
  on conflict (prefix, ym)
  do update set last_no = doc_sequences_monthly.last_no + 1
  returning last_no into v_no;
  return p_prefix || v_ym || lpad(v_no::text, 4, '0');
end;
$$;


ALTER FUNCTION "public"."next_monthly_doc_no"("p_prefix" "text", "p_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."on_goods_receipt_items_accounting"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_grn_id uuid;
begin
  if current_setting('anva.skip_gri_trigger', true) = 'on' then
    return coalesce(new, old);
  end if;

  v_grn_id := coalesce(new.grn_id, old.grn_id);
  if v_grn_id is not null then
    perform public.post_goods_receipt_accounting_and_ap(v_grn_id);
  end if;
  return coalesce(new, old);
end;
$$;


ALTER FUNCTION "public"."on_goods_receipt_items_accounting"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."on_sales_invoice_status_change"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_ar_id uuid;
  v_rev_id uuid;
  v_vat_id uuid;
  v_jv_id uuid;
  v_doc_date date;
  v_subtotal numeric(15,2);
  v_vat numeric(15,2);
  v_total numeric(15,2);
  v_contact uuid;
  v_qt_type text;
  v_vat_inv boolean;
  v_legacy boolean := coalesce(new.is_legacy, false);
begin
  if new.status = 'รอเก็บเงิน' and (tg_op = 'INSERT' or old.status is distinct from 'รอเก็บเงิน')
     -- legacy rows post only on insert or the draft transition (not e.g. CN-cancel restoring รอเก็บเงิน)
     and (not v_legacy or tg_op = 'INSERT' or old.status = 'ฉบับร่าง') then
    if exists (select 1 from journal_entries where reference_type = 'INV' and reference_id = new.id) then
      return new;
    end if;

    select coalesce((select type from quotations where id = new.quotation_id), new.sale_type) into v_qt_type;
    v_vat_inv := not v_legacy and coalesce(new.vat_point = 'inv', false);

    v_ar_id := acct_role('ar_trade');
    v_rev_id := acct_role(case when v_legacy then 'revenue_legacy'
                               when v_qt_type = 'product' then 'revenue_product' else 'revenue_project' end);
    v_vat_id := acct_role(case when v_vat_inv then 'output_vat_undue' else 'output_vat' end);

    v_doc_date := coalesce(new.issue_date, current_date);
    v_subtotal := round(coalesce(new.subtotal, 0), 2);
    v_vat := round(coalesce(new.vat_amount, 0), 2);
    v_total := round(coalesce(new.total_amount, v_subtotal + v_vat), 2);
    v_contact := coalesce(new.contact_id, new.customer_id);

    insert into journal_entries (
      entry_no, entry_date, reference_type, reference_id, project_id,
      description, accounting_status, created_by
    ) values (
      generate_journal_entry_no(v_doc_date, 'JV'), v_doc_date, 'INV', new.id, new.project_id,
      'ตั้งลูกหนี้การค้าและบันทึกรายได้ตามใบแจ้งหนี้ ' || new.invoice_no,
      'รอดำเนินการ', new.created_by
    ) returning id into v_jv_id;

    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_ar_id, v_contact, v_total, 0, 'ลูกหนี้การค้า - ' || new.invoice_no);

    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_rev_id, v_contact, 0, v_subtotal, 'รายได้จากงานรับเหมา/ขาย - ' || new.invoice_no);

    if v_vat > 0 then
      insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
      values (v_jv_id, v_vat_id, v_contact, 0, v_vat,
        case when v_vat_inv then 'ภาษีขายยังไม่ถึงกำหนด - ' else 'ภาษีขาย - ' end || new.invoice_no);

      if not v_vat_inv then
        insert into tax_records (
          tax_type, tax_month, tax_year, document_date, document_no,
          contact_id, project_id, base_amount, vat_amount, status, journal_entry_id
        ) values (
          'OUTPUT_VAT', extract(month from v_doc_date)::int, extract(year from v_doc_date)::int,
          v_doc_date, new.invoice_no, v_contact, new.project_id, v_subtotal, v_vat, 'รอยื่นภาษี', v_jv_id
        );
      end if;
    end if;
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."on_sales_invoice_status_change"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payment_transactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "transaction_no" "text" NOT NULL,
    "document_type" "text" NOT NULL,
    "document_id" "uuid",
    "document_no" "text" NOT NULL,
    "contact_id" "uuid",
    "vendor_id" "uuid",
    "project_id" "uuid",
    "payment_stage" "text" DEFAULT 'full'::"text" NOT NULL,
    "payment_channel" "text" NOT NULL,
    "payment_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "amount_paid" numeric(15,2) DEFAULT 0 NOT NULL,
    "transfer_fee" numeric(10,2) DEFAULT 0,
    "vendor_bank_name" "text",
    "vendor_bank_account" "text",
    "vendor_promptpay_no" "text",
    "company_bank_code" "text",
    "company_bank_name" "text",
    "company_bank_account" "text",
    "slip_reference_no" "text",
    "cheque_no" "text",
    "cheque_bank" "text",
    "cheque_date" "date",
    "cheque_payee_name" "text",
    "cash_voucher_no" "text",
    "cash_source_account" "text",
    "journal_entry_id" "uuid",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "payment_method" "text",
    "amount" numeric(15,2),
    "vendor_bank_account_no" "text",
    "vendor_promptpay" "text",
    "cash_source" "text",
    "wht_rate" numeric(5,2) DEFAULT 0,
    "wht_amount" numeric(15,2) DEFAULT 0,
    "wht_form_type" "text",
    "tax_base_amount" numeric(15,2) DEFAULT 0,
    "is_pre_receipt_deposit" boolean DEFAULT false,
    "slip_keys" "jsonb" DEFAULT '[]'::"jsonb",
    "status" "text" DEFAULT 'active'::"text",
    "cancelled_at" timestamp with time zone,
    "cancel_reason" "text",
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    CONSTRAINT "payment_transactions_status_check" CHECK ((("status" IS NULL) OR ("status" = ANY (ARRAY['active'::"text", 'cancelled'::"text"]))))
);


ALTER TABLE "public"."payment_transactions" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."pay_expense"("p_expense_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_method" "text", "p_payment_account_id" "uuid", "p_reference" "text", "p_notes" "text", "p_slip_keys" "jsonb", "p_advance_payer" "text") RETURNS "public"."payment_transactions"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_e expenses%rowtype;
  v_pa company_payment_accounts%rowtype;
  v_pt payment_transactions%rowtype;
  v_pt_id uuid := gen_random_uuid();
  v_amt numeric(15,2) := round(coalesce(p_amount, 0), 2);
  v_total numeric(15,2);
  v_wht_total numeric(15,2);
  v_paid numeric(15,2);
  v_wht_paid numeric(15,2);
  v_base_paid numeric(15,2);
  v_remaining numeric(15,2);
  v_wht numeric(15,2);
  v_net numeric(15,2);
  v_base numeric(15,2);
  v_closes boolean;
  v_ap_id uuid;
  v_credit_id uuid;
  v_credit_code text;
  v_wht_id uuid;
  v_pv text;
  v_jv_id uuid;
  v_contact uuid;
  v_kind text;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์บันทึกการจ่ายเงิน';
  end if;
  if p_pay_date is null then
    raise exception 'กรุณาระบุวันที่จ่ายเงิน';
  end if;
  if v_amt <= 0 then
    raise exception 'ยอดชำระต้องมากกว่า 0';
  end if;
  if p_method is null or p_method not in ('cash', 'transfer', 'employee_advance') then
    raise exception 'วิธีชำระเงินไม่ถูกต้อง';
  end if;
  if p_slip_keys is not null and jsonb_typeof(p_slip_keys) <> 'array' then
    raise exception 'รูปแบบไฟล์สลิปไม่ถูกต้อง';
  end if;

  if p_method = 'employee_advance' then
    if p_payment_account_id is not null then
      raise exception 'พนักงานสำรองจ่ายต้องไม่ระบุบัญชีจ่ายเงิน';
    end if;
    if coalesce(btrim(p_advance_payer), '') = '' then
      raise exception 'กรุณาระบุชื่อผู้สำรองจ่าย';
    end if;
    v_credit_id := acct_role('employee_advance_payable');
  else
    if p_payment_account_id is null then
      raise exception 'กรุณาเลือกบัญชีจ่ายเงิน';
    end if;
    select * into v_pa from company_payment_accounts where id = p_payment_account_id;
    if not found or not v_pa.is_active then
      raise exception 'ไม่พบบัญชีจ่ายเงิน หรือถูกปิดใช้งาน';
    end if;
    v_kind := case p_method when 'cash' then 'cash' else 'bank' end;
    if v_pa.kind <> v_kind then
      raise exception 'บัญชีจ่ายเงินไม่ตรงกับวิธีชำระ (เงินสดต้องใช้บัญชีเงินสด, โอนต้องใช้บัญชีธนาคาร)';
    end if;
    v_credit_id := v_pa.account_id;
  end if;
  select account_code into v_credit_code from chart_of_accounts where id = v_credit_id;

  -- serialises concurrent payments / cancels of the same EXP
  select * into v_e from expenses where id = p_expense_id for update;
  if not found then
    raise exception 'ไม่พบเอกสารค่าใช้จ่าย';
  end if;
  if v_e.status = 'ยกเลิก' then
    raise exception 'EXP ถูกยกเลิกแล้ว';
  end if;
  if coalesce(v_e.is_legacy, false) then
    raise exception 'EXP รูปแบบเดิม ใช้การจ่ายเงินแบบนี้ไม่ได้';
  end if;
  if v_e.po_id is not null then
    raise exception 'EXP นี้ผูกกับ PO ให้จ่ายเงินผ่าน PO';
  end if;
  -- Dr ap_trade needs the AP posted by create_expense (old ExpenseFormModal rows have none)
  if v_e.journal_entry_id is null then
    raise exception 'EXP นี้ยังไม่ได้ตั้งเจ้าหนี้ จ่ายผ่านหน้านี้ไม่ได้';
  end if;
  -- Reimbursing the employee pays back the sum of this EXP's payments with payment_method = 'employee_advance'
  -- and status active. A further advance before reimbursement is fine (it joins that sum); one after it is not,
  -- because the reimbursement is already done and would not include it.
  if p_method = 'employee_advance' and (v_e.reimbursement_status = 'คืนเงินแล้ว' or exists (
         select 1 from payment_transactions
         where document_id = v_e.id and payment_stage = 'advance_reimburse'
           and coalesce(status, 'active') <> 'cancelled')) then -- reimburse-rows-100
    raise exception 'คืนเงินสำรองจ่ายของเอกสารนี้แล้ว บันทึกสำรองจ่ายเพิ่มไม่ได้';
  end if;
  if p_pay_date < v_e.expense_date then
    raise exception 'วันที่จ่ายเงินต้องไม่ก่อนวันที่เอกสาร (%)', v_e.expense_date;
  end if;
  v_contact := coalesce(v_e.contact_id, v_e.vendor_id);  -- same contact as the AP line of expense_post_journal (058)

  v_total := round(coalesce(v_e.total_amount, 0), 2);
  v_wht_total := round(coalesce(v_e.wht_amount, 0), 2);
  if v_total <= 0 then
    raise exception 'ยอดรวมเอกสารต้องมากกว่า 0';
  end if;
  if v_wht_total > 0 then
    if v_e.wht_form = 'WHT_3' then
      v_wht_id := acct_role('wht_payable_pnd3');
    elsif v_e.wht_form = 'WHT_53' then
      v_wht_id := acct_role('wht_payable_pnd53');
    else
      raise exception 'กรุณาระบุแบบ ภ.ง.ด. ของภาษีหัก ณ ที่จ่าย';
    end if;
  end if;
  v_ap_id := acct_role('ap_trade');

  select coalesce(sum(coalesce(amount_paid, 0) + coalesce(wht_amount, 0)), 0), coalesce(sum(coalesce(wht_amount, 0)), 0),
         coalesce(sum(coalesce(tax_base_amount, 0)), 0)
  into v_paid, v_wht_paid, v_base_paid
  from payment_transactions
  where document_type = 'EXP' and document_id = v_e.id and coalesce(status, 'active') <> 'cancelled';

  v_remaining := v_total - v_paid;
  if v_amt > v_remaining then
    raise exception 'ยอดชำระเกินยอดคงเหลือ (คงเหลือ %)', v_remaining;
  end if;

  v_closes := v_remaining - v_amt <= 0.005;
  if v_closes then
    v_wht := v_wht_total - v_wht_paid;
  else
    v_wht := least(round(v_wht_total * v_amt / v_total, 2), v_wht_total - v_wht_paid);
  end if;
  v_wht := greatest(v_wht, 0);
  v_net := v_amt - v_wht;
  if v_net <= 0 then
    raise exception 'ยอดจ่ายสุทธิหลังหักภาษี ณ ที่จ่ายต้องมากกว่า 0';
  end if;
  -- WHT base per payment; the closing payment takes the rest so the bases sum to subtotal exactly
  if v_closes then
    v_base := round(coalesce(v_e.subtotal, 0), 2) - v_base_paid;
  else
    v_base := round(coalesce(v_e.subtotal, 0) * v_amt / v_total, 2);
  end if;

  -- PaymentActionModal also writes PV{YYYYMM}{random 4 digits} into the same unique column: skip numbers it took
  loop
    v_pv := next_monthly_doc_no('PV', p_pay_date);
    exit when not exists (select 1 from payment_transactions where transaction_no = v_pv);
  end loop;

  insert into journal_entries (
    entry_no, entry_date, reference_type, reference_id, project_id,
    description, accounting_status, created_by
  ) values (
    generate_journal_entry_no(p_pay_date, 'JV'), p_pay_date, 'PAY', v_pt_id, v_e.project_id,
    'จ่ายชำระค่าใช้จ่าย ' || v_e.expense_no || ' (' || v_pv || ')', 'รอดำเนินการ', auth.uid()
  ) returning id into v_jv_id;

  insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
  values (v_jv_id, v_ap_id, v_contact, v_amt, 0, 'ตัดเจ้าหนี้ - ' || v_e.expense_no);
  insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
  values (v_jv_id, v_credit_id, v_contact, 0, v_net,
    case when p_method = 'employee_advance' then 'พนักงานสำรองจ่าย - ' else 'จ่ายเงิน - ' end || v_pv);
  if v_wht > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_wht_id, v_contact, 0, v_wht, 'ภาษีหัก ณ ที่จ่าย - ' || v_pv);

    insert into tax_records (
      tax_type, tax_month, tax_year, document_date, document_no,
      contact_id, project_id, base_amount, vat_amount, wht_rate, wht_amount, status, journal_entry_id
    ) values (
      v_e.wht_form, extract(month from p_pay_date)::int, extract(year from p_pay_date)::int,
      p_pay_date, v_e.expense_no || ' (' || v_pv || ')',
      v_contact, v_e.project_id, v_base, 0, coalesce(v_e.wht_rate, 0), v_wht, 'รอยื่นภาษี', v_jv_id
    );
  end if;

  insert into payment_transactions (
    id, transaction_no, document_type, document_id, document_no, contact_id, vendor_id, project_id,
    payment_stage, payment_method, payment_channel, amount, amount_paid, payment_date,
    company_bank_account, cash_source, slip_reference_no, notes, journal_entry_id,
    wht_rate, wht_amount, wht_form_type, tax_base_amount, slip_keys, status, created_by
  ) values (
    v_pt_id, v_pv, 'EXP', v_e.id, v_e.expense_no, v_e.contact_id, v_e.vendor_id, v_e.project_id,
    case when v_closes then 'full' else 'installment' end, p_method,
    case when p_method = 'employee_advance' then 'พนักงานสำรองจ่าย' || coalesce(': ' || nullif(btrim(p_advance_payer), ''), '')
         else v_pa.display_name end,
    v_net, v_net, p_pay_date,
    case when p_method = 'transfer' then v_credit_code end, case when p_method = 'cash' then v_credit_code end,
    p_reference, p_notes, v_jv_id,
    case when v_wht > 0 then coalesce(v_e.wht_rate, 0) else 0 end, v_wht,
    case when v_wht > 0 then v_e.wht_form end, v_base, coalesce(p_slip_keys, '[]'::jsonb), 'active', auth.uid()
  ) returning * into v_pt;

  update journal_entries set accounting_status = 'อนุมัติแล้ว'
  where id = v_jv_id and (select coalesce(sum(debit), 0) from journal_entry_lines where journal_entry_id = v_jv_id) > 0; -- jv-auto-approve-130

  -- same fields the old reimbursement flow (ExpenseFormModal / ExpensesPage) reads for "รอคืนเงินสำรองจ่าย"
  if p_method = 'employee_advance' then
    update expenses
    set payment_source = 'advance_payment', reimbursement_status = 'รอคืนเงินสำรองจ่าย',
        advance_payer_name = btrim(p_advance_payer), updated_at = now()
    where id = v_e.id;
  end if;

  return v_pt;
end;
$$;


ALTER FUNCTION "public"."pay_expense"("p_expense_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_method" "text", "p_payment_account_id" "uuid", "p_reference" "text", "p_notes" "text", "p_slip_keys" "jsonb", "p_advance_payer" "text") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payment_preparations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "pay_no" "text" NOT NULL,
    "pay_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "mode" "text" DEFAULT 'bill_batch'::"text" NOT NULL,
    "batch_scope" "text" DEFAULT 'single_vendor'::"text",
    "vendor_id" "uuid",
    "recipient_name" "text",
    "bank_name" "text",
    "bank_account_no" "text",
    "bank_account_name" "text",
    "request_reason" "text",
    "prepared_by" "text",
    "requested_by" "text",
    "approvers" "jsonb" DEFAULT '[]'::"jsonb",
    "approved_by_list" "jsonb" DEFAULT '[]'::"jsonb",
    "total_gross" numeric(15,2) DEFAULT 0 NOT NULL,
    "total_wht" numeric(15,2) DEFAULT 0 NOT NULL,
    "net_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'รอดำเนินการ'::"text" NOT NULL,
    "attachments" "jsonb" DEFAULT '[]'::"jsonb",
    "notes" "text",
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "due_date" "date",
    "vendor_tax_id" "text",
    "vendor_address" "text",
    "vendor_postal_code" "text",
    "vendor_branch_no" "text" DEFAULT '00000'::"text",
    "discount_percent" numeric(5,2) DEFAULT 0 NOT NULL,
    "discount_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "wht_rate" numeric(5,2) DEFAULT 0 NOT NULL,
    "internal_notes" "text",
    "currency" "text" DEFAULT 'THB'::"text" NOT NULL,
    "cancelled_at" timestamp with time zone,
    "cancel_reason" "text"
);


ALTER TABLE "public"."payment_preparations" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."pay_payment_preparation"("p_id" "uuid", "p_pay_date" "date", "p_payment_account_id" "uuid", "p_wht_form" "text" DEFAULT NULL::"text", "p_slip_keys" "jsonb" DEFAULT NULL::"jsonb", "p_approver" "text" DEFAULT NULL::"text") RETURNS "public"."payment_preparations"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_p payment_preparations%rowtype;
  v_pa company_payment_accounts%rowtype;
  v_it record;
  v_acc record;
  v_pt_id uuid := gen_random_uuid();
  v_pv text;
  v_jv_id uuid;
  v_method text;
  v_contact uuid;
  v_credit_code text;
  v_wht_id uuid;
  v_acc_id uuid;
  v_gross numeric(15,2);
  v_wht numeric(15,2);
  v_net numeric(15,2);
  v_all_net numeric(15,2);
  v_dr numeric(15,2);
  v_cr numeric(15,2);
  v_approved jsonb;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์โอนจ่ายเงิน';
  end if;
  if p_pay_date is null then
    raise exception 'กรุณาระบุวันที่โอนจ่าย';
  end if;
  if p_payment_account_id is null then
    raise exception 'กรุณาเลือกบัญชีจ่ายเงิน';
  end if;
  if p_slip_keys is not null and jsonb_typeof(p_slip_keys) <> 'array' then
    raise exception 'รูปแบบไฟล์สลิปไม่ถูกต้อง';
  end if;
  if p_wht_form is not null and p_wht_form not in ('WHT_3', 'WHT_53') then
    raise exception 'แบบ ภ.ง.ด. ของภาษีหัก ณ ที่จ่ายไม่ถูกต้อง';
  end if;

  select * into v_pa from company_payment_accounts where id = p_payment_account_id;
  if not found or not v_pa.is_active then
    raise exception 'ไม่พบบัญชีจ่ายเงิน หรือถูกปิดใช้งาน';
  end if;
  v_method := case v_pa.kind when 'cash' then 'cash' else 'transfer' end;
  select account_code into v_credit_code from chart_of_accounts where id = v_pa.account_id;

  -- ล็อกแถวก่อนตรวจสถานะ: สองคนกดโอนจ่ายพร้อมกัน คนที่สองจะเห็นสถานะ 'โอนจ่ายแล้ว' และถูกปฏิเสธ
  select * into v_p from payment_preparations where id = p_id for update;
  if not found then
    raise exception 'ไม่พบใบเตรียมจ่าย';
  end if;
  if v_p.status = 'โอนจ่ายแล้ว' then
    raise exception 'ใบเตรียมจ่าย % โอนจ่ายแล้ว', v_p.pay_no;
  end if;
  if v_p.status = 'ยกเลิก' then
    raise exception 'ใบเตรียมจ่าย % ถูกยกเลิกแล้ว', v_p.pay_no;
  end if;

  v_approved := coalesce(v_p.approved_by_list, '[]'::jsonb);
  if v_p.status = 'รอดำเนินการ' then
    if coalesce(btrim(p_approver), '') = '' then
      raise exception 'ใบเตรียมจ่าย % ยังไม่ได้รับอนุมัติ (ระบุชื่อผู้อนุมัติ หรืออนุมัติก่อนโอนจ่าย)', v_p.pay_no;
    end if;
    if not v_approved @> to_jsonb(btrim(p_approver)) then
      v_approved := v_approved || to_jsonb(btrim(p_approver));
    end if;
  elsif v_p.status <> 'อนุมัติแล้ว' then
    raise exception 'สถานะใบเตรียมจ่ายไม่ถูกต้อง (%)', v_p.status;
  end if;

  if coalesce(v_p.discount_amount, 0) > 0 then
    raise exception 'ใบเตรียมจ่ายที่มีส่วนลดท้ายบิลยังไม่รองรับการโอนจ่ายผ่านระบบนี้';
  end if;

  select coalesce(sum(net_amount), 0) into v_all_net from payment_preparation_items where payment_preparation_id = v_p.id;
  if not exists (select 1 from payment_preparation_items where payment_preparation_id = v_p.id) then
    raise exception 'ใบเตรียมจ่าย % ไม่มีรายการ', v_p.pay_no;
  end if;
  if abs(v_all_net - coalesce(v_p.net_amount, 0)) > 0.01 then
    raise exception 'ยอดรายการรวม (%) ไม่ตรงกับยอดสุทธิของใบเตรียมจ่าย (%)', v_all_net, v_p.net_amount;
  end if;

  -- contact: journal_entry_lines.contact_id ไม่มี FK แต่ payment_transactions.contact_id มี: ใช้เฉพาะที่มีใน contacts จริง
  select id into v_contact from contacts where id = v_p.vendor_id;

  -- 1) รายการที่ผูก EXP: จ่ายผ่าน pay_expense (ยอดที่ตัดเจ้าหนี้ = gross ของรายการ, WHT คำนวณจากตัว EXP)
  --    EXP แบบเดิม/ผูก PO/ยังไม่ตั้งเจ้าหนี้ -> pay_expense raise และทั้ง transaction ถูกย้อนกลับ
  for v_it in
    select expense_id, gross_amount from payment_preparation_items
    where payment_preparation_id = v_p.id and expense_id is not null
    order by seq, id
  loop
    perform pay_expense(
      v_it.expense_id, v_it.gross_amount, p_pay_date, v_method, p_payment_account_id,
      v_p.pay_no, 'จ่ายตามใบเตรียมจ่าย ' || v_p.pay_no, p_slip_keys, null
    );
  end loop;

  -- 2) รายการจ่ายตรง (ไม่มี expense_id): JV เดียว
  -- wht-check-095
  for v_it in
    select i.expense_id, sum(coalesce(i.wht_amount, 0)) as planned,
           (select coalesce(sum(pt.wht_amount), 0) from payment_transactions pt
             where pt.document_type = 'EXP' and pt.document_id = i.expense_id
               and pt.slip_reference_no = v_p.pay_no and coalesce(pt.status, 'active') <> 'cancelled') as booked
    from payment_preparation_items i
    where i.payment_preparation_id = v_p.id and i.expense_id is not null
    group by i.expense_id
  loop
    if abs(v_it.planned - v_it.booked) > 0.01 then
      raise exception 'ภาษีหัก ณ ที่จ่ายของ % ในใบเตรียมจ่าย (%) ไม่ตรงกับยอดที่คำนวณตอนจ่าย (%) ให้ยกเลิกใบ % แล้วสร้างใหม่',
        (select expense_no from expenses where id = v_it.expense_id), v_it.planned, v_it.booked, v_p.pay_no;
    end if;
  end loop;

  select coalesce(sum(gross_amount), 0), coalesce(sum(wht_amount), 0), coalesce(sum(net_amount), 0)
  into v_gross, v_wht, v_net
  from payment_preparation_items where payment_preparation_id = v_p.id and expense_id is null;

  if v_gross > 0 then
    if abs(v_gross - v_wht - v_net) > 0.01 then
      raise exception 'ยอดรายการจ่ายตรงไม่สมดุล (ยอดรวม % - ภาษี % <> สุทธิ %)', v_gross, v_wht, v_net;
    end if;
    if v_net <= 0 then
      raise exception 'ยอดจ่ายสุทธิหลังหักภาษี ณ ที่จ่ายต้องมากกว่า 0';
    end if;
    if v_wht > 0 then
      if p_wht_form is null then
        raise exception 'กรุณาระบุแบบ ภ.ง.ด. ของภาษีหัก ณ ที่จ่าย';
      end if;
      v_wht_id := acct_role(case p_wht_form when 'WHT_3' then 'wht_payable_pnd3' else 'wht_payable_pnd53' end);
    end if;

    -- PV{YYYYMM}{running}: ข้ามเลขที่ PaymentActionModal / pay_expense ใช้ไปแล้ว (คอลัมน์ unique ร่วมกัน)
    loop
      v_pv := next_monthly_doc_no('PV', p_pay_date);
      exit when not exists (select 1 from payment_transactions where transaction_no = v_pv);
    end loop;

    insert into journal_entries (
      entry_no, entry_date, reference_type, reference_id, project_id,
      description, accounting_status, created_by
    ) values (
      generate_journal_entry_no(p_pay_date, 'JV'), p_pay_date, 'PAY', v_pt_id, null,
      'จ่ายตามใบเตรียมจ่าย ' || v_p.pay_no || ' (' || v_pv || ')', 'รอดำเนินการ', auth.uid()
    ) returning id into v_jv_id;

    for v_acc in
      select coalesce(nullif(btrim(account_code), ''), '2110-01') as code, sum(gross_amount) as amt
      from payment_preparation_items
      where payment_preparation_id = v_p.id and expense_id is null
      group by 1 order by 1
    loop
      select id into v_acc_id from chart_of_accounts where account_code = v_acc.code and coalesce(is_active, true);
      if v_acc_id is null then
        raise exception 'ไม่พบผังบัญชี % (รายการในใบเตรียมจ่าย)', v_acc.code;
      end if;
      insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
      values (v_jv_id, v_acc_id, v_p.vendor_id, v_acc.amt, 0, 'จ่ายตามใบเตรียมจ่าย - ' || v_p.pay_no);
    end loop;

    insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
    values (v_jv_id, v_pa.account_id, v_p.vendor_id, 0, v_net, 'จ่ายเงิน - ' || v_pv);

    if v_wht > 0 then
      insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
      values (v_jv_id, v_wht_id, v_p.vendor_id, 0, v_wht, 'ภาษีหัก ณ ที่จ่าย - ' || v_pv);

      insert into tax_records (
        tax_type, tax_month, tax_year, document_date, document_no,
        contact_id, project_id, base_amount, vat_amount, wht_rate, wht_amount, status, journal_entry_id,
        recipient_name, recipient_tax_id, recipient_address
      ) values (
        p_wht_form, extract(month from p_pay_date)::int, extract(year from p_pay_date)::int,
        p_pay_date, v_p.pay_no || ' (' || v_pv || ')',
        v_contact, null, v_gross, 0, coalesce(v_p.wht_rate, 0), v_wht, 'รอยื่นภาษี', v_jv_id,
        nullif(btrim(v_p.recipient_name), ''), nullif(btrim(v_p.vendor_tax_id), ''),
        nullif(btrim(concat_ws(' ', v_p.vendor_address, v_p.vendor_postal_code)), '')
      );
    end if;

    -- ตรวจ JV สมดุลก่อนจบ (กันข้อมูลที่ผ่านด่านด้านบนแต่ลงบัญชีไม่ตรงกัน)
    select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into v_dr, v_cr
    from journal_entry_lines where journal_entry_id = v_jv_id;
    if v_dr <> v_cr then
      raise exception 'JV ไม่สมดุล (เดบิต % เครดิต %)', v_dr, v_cr;
    end if;
  update journal_entries set accounting_status = 'อนุมัติแล้ว'
  where id = v_jv_id and (select coalesce(sum(debit), 0) from journal_entry_lines where journal_entry_id = v_jv_id) > 0; -- jv-auto-approve-130

    insert into payment_transactions (
      id, transaction_no, document_type, document_id, document_no, contact_id, project_id,
      payment_stage, payment_method, payment_channel, amount, amount_paid, payment_date,
      company_bank_account, cash_source, slip_reference_no, notes, journal_entry_id,
      wht_rate, wht_amount, wht_form_type, tax_base_amount, slip_keys, status, created_by
    ) values (
      v_pt_id, v_pv, 'PAY', v_p.id, v_p.pay_no, v_contact, null,
      'full', v_method, v_pa.display_name, v_net, v_net, p_pay_date,
      case when v_method = 'transfer' then v_credit_code end, case when v_method = 'cash' then v_credit_code end,
      v_p.pay_no, 'จ่ายเงินตามใบเตรียมจ่าย ' || v_p.pay_no || ': ' || coalesce(v_p.request_reason, ''), v_jv_id,
      case when v_wht > 0 then coalesce(v_p.wht_rate, 0) else 0 end, v_wht,
      case when v_wht > 0 then p_wht_form end, v_gross, coalesce(p_slip_keys, '[]'::jsonb), 'active', auth.uid()
    );
  end if;

  update payment_preparations
  set status = 'โอนจ่ายแล้ว', approved_by_list = v_approved, updated_at = now()
  where id = v_p.id
  returning * into v_p;

  return v_p;
end;
$$;


ALTER FUNCTION "public"."pay_payment_preparation"("p_id" "uuid", "p_pay_date" "date", "p_payment_account_id" "uuid", "p_wht_form" "text", "p_slip_keys" "jsonb", "p_approver" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."pay_po_ap"("p_doc_type" "text", "p_doc_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_expected_paid" numeric, "p_payload" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_pay jsonb := coalesce(p_payload, '{}'::jsonb);
  v_amount numeric := round(coalesce(p_amount, 0), 2);
  v_fee numeric := round(coalesce(nullif(v_pay->>'transfer_fee', '')::numeric, 0), 2);
  v_wht numeric := round(coalesce(nullif(v_pay->>'wht_amount', '')::numeric, 0), 2);
  v_dep numeric := round(coalesce(nullif(v_pay->>'deposit_to_clear', '')::numeric, 0), 2);
  v_pre boolean := coalesce(nullif(v_pay->>'is_pre_receipt_deposit', '')::boolean, false);
  v_total_payable numeric := round(coalesce(nullif(v_pay->>'total_payable', '')::numeric, 0), 2);
  v_date date := coalesce(p_pay_date, current_date);

  v_doc_no text;
  v_status text;
  v_pay_status text;
  v_paid numeric;
  v_ceiling numeric;
  v_total numeric;
  v_outstanding numeric;
  v_new_paid numeric;
  v_remaining numeric;

  v_cash_id uuid;
  v_ap_id uuid;
  v_adv_id uuid;
  v_wht_id uuid;
  v_fee_id uuid;
  v_cash_code text := v_pay->>'cash_bank_account_code';
  v_ap_code text := v_pay->>'ap_trade_code';
  v_adv_code text := v_pay->>'advance_deposit_code';
  v_wht_code text := v_pay->>'wht_account_code';

  v_voucher text;
  v_jv_no text;
  v_jv_id uuid;
  v_payment_id uuid;
  v_stage text := coalesce(nullif(v_pay->>'payment_stage', ''), 'full');
  v_channel text := coalesce(nullif(v_pay->>'payment_channel', ''), 'โอนเงิน');
  v_method_label text := coalesce(nullif(v_pay->>'method_label', ''), coalesce(nullif(v_pay->>'payment_channel', ''), 'โอนเงิน'));
  v_stage_label text;
  v_primary_acc uuid;
  v_primary_amt numeric;
  v_debit numeric;
  v_credit numeric;
  v_contact uuid;
  v_vendor_name text := coalesce(nullif(v_pay->>'vendor_name', ''), 'คู่ค้า');
  v_project uuid := nullif(v_pay->>'project_id', '')::uuid;
  v_po_net numeric;
  v_po_sub numeric;
  v_recv_value numeric;
  v_recv_debt numeric;
  v_uncleared numeric;
begin
  if not public.can_write('purchasing') then
    raise exception 'ไม่มีสิทธิ์จ่ายเงิน (ต้องมีสิทธิ์จัดซื้อ)';
  end if;
  if p_doc_type not in ('PO', 'AP') then
    raise exception 'จ่ายเงินเอกสารประเภท % ด้วยฟังก์ชันนี้ไม่ได้', p_doc_type;
  end if;
  if v_amount <= 0 then
    raise exception 'ยอดชำระต้องมากกว่า 0 บาท';
  end if;
  if v_fee < 0 or v_wht < 0 or v_dep < 0 then
    raise exception 'ค่าธรรมเนียม ภาษีหัก ณ ที่จ่าย และยอดล้างมัดจำต้องไม่ติดลบ';
  end if;

  -- lock the document row: a second payer waits here and then fails the paid-total check below
  if p_doc_type = 'PO' then
    select po_no, status, payment_status, coalesce(deposit_paid_amount, 0),
           greatest(coalesce(grand_total, 0), coalesce(net_amount, 0), coalesce(total_amount, 0))
      into v_doc_no, v_status, v_pay_status, v_paid, v_ceiling
      from purchase_orders where id = p_doc_id for update;
  else
    select ap_no, status, null, coalesce(paid_amount, 0), coalesce(total_debt, 0)
      into v_doc_no, v_status, v_pay_status, v_paid, v_ceiling
      from accounts_payable where id = p_doc_id for update;
  end if;
  if v_doc_no is null then
    raise exception 'ไม่พบเอกสาร % ที่จะจ่ายเงิน', p_doc_type;
  end if;
  if lower(coalesce(v_status, '')) in ('cancelled', 'canceled', 'ยกเลิก') or coalesce(v_pay_status, '') = 'ยกเลิก' then
    raise exception 'เอกสาร % ถูกยกเลิกแล้ว จ่ายเงินไม่ได้', v_doc_no;
  end if;

  if abs(v_paid - round(coalesce(p_expected_paid, 0), 2)) > 0.005 then
    raise exception 'paid total changed: ยอดที่จ่ายแล้วของ % เปลี่ยนไป (หน้านี้ %, ปัจจุบัน %) อาจมีคนจ่ายไปแล้ว', v_doc_no, round(coalesce(p_expected_paid, 0), 2), v_paid;
  end if;

  -- the page's document total, bounded by what the row itself says; falls back to the row when the page sent none
  v_total := case when v_total_payable > 0 then v_total_payable else v_ceiling end;
  if v_total > v_ceiling + 0.05 then
    raise exception 'ยอดเอกสารที่ส่งมา (%) เกินยอดของ % (%)', v_total, v_doc_no, v_ceiling;
  end if;
  v_outstanding := round(v_total - v_paid, 2);
  if v_outstanding <= 0.05 then
    raise exception 'เอกสาร % ชำระเงินครบถ้วนแล้ว ไม่สามารถทำรายการชำระซ้ำได้', v_doc_no;
  end if;
  if v_amount > v_outstanding + 0.01 then
    raise exception 'ยอดชำระ % เกินยอดค้างชำระ % ของ %', v_amount, v_outstanding, v_doc_no;
  end if;
  v_new_paid := round(v_paid + v_amount, 2);
  v_remaining := greatest(0, round(v_outstanding - v_amount, 2));

  -- accounts
  select id into v_cash_id from chart_of_accounts where account_code = v_cash_code;
  select id into v_ap_id from chart_of_accounts where account_code = v_ap_code;
  select id into v_adv_id from chart_of_accounts where account_code = v_adv_code;
  select id into v_wht_id from chart_of_accounts where account_code = v_wht_code;
  select id into v_fee_id from chart_of_accounts where account_code = '5250-01';
  if v_cash_id is null then
    raise exception 'ไม่พบบัญชีเงินสด/ธนาคาร (%) ในผังบัญชี', v_cash_code;
  end if;
  if v_fee > 0 and v_fee_id is null then
    raise exception 'ไม่พบบัญชีค่าธรรมเนียมธนาคาร (5250-01) ในผังบัญชี';
  end if;
  if (v_pre or v_dep > 0) and v_adv_id is null then
    raise exception 'ไม่พบบัญชีเงินจ่ายล่วงหน้า/มัดจำ (%) ในผังบัญชี', v_adv_code;
  end if;
  if v_dep > 0 and p_doc_type = 'PO' then
    select coalesce(sum(l.debit - l.credit), 0) into v_uncleared
      from journal_entries je
      join journal_entry_lines l on l.journal_entry_id = je.id and l.account_id = v_adv_id
     where je.reference_type in ('PAY', 'RI')
       and coalesce(je.accounting_status, '') <> 'ยกเลิก'
       and (je.reference_id = p_doc_id or je.reference_id in (select id from goods_receipts where po_id = p_doc_id));
    if v_dep > greatest(round(v_uncleared, 2), 0) + 0.01 then
      raise exception 'ล้างมัดจำ % เกินมัดจำคงค้างของ % (% บาท) อาจมีการล้างไปแล้วตอนรับของ', v_dep, v_doc_no, greatest(round(v_uncleared, 2), 0);
    end if;
  end if;
  if not v_pre and v_ap_id is null then
    raise exception 'ไม่พบบัญชีเจ้าหนี้การค้า (%) ในผังบัญชี', v_ap_code;
  end if;
  if v_wht > 0 and v_wht_id is null then
    raise exception 'ไม่พบบัญชีภาษีหัก ณ ที่จ่ายค้างจ่าย (%) ในผังบัญชี', v_wht_code;
  end if;

  if v_wht > 0 then
    select id into v_contact from contacts where id = coalesce(nullif(v_pay->>'contact_id', '')::uuid, nullif(v_pay->>'vendor_id', '')::uuid);
    if v_contact is null then
      raise exception 'ไม่พบผู้รับเงิน (contact) ของผู้ขายสำหรับภาษีหัก ณ ที่จ่าย — ยังไม่ได้บันทึกการจ่ายเงิน';
    end if;
  end if;

  v_voucher := public.next_monthly_doc_no('PV', v_date);
  v_jv_no := public.generate_journal_entry_no(v_date, 'PAY');
  v_stage_label := case v_stage
    when 'deposit' then 'มัดจำงวดแรก'
    when 'installment' then 'แบ่งจ่ายบางส่วน (งวด)'
    when 'remaining' then 'งวดคงเหลือปิดยอด'
    else 'เต็มจำนวน' end;

  -- JV header first as 'รออนุมัติ' (the balance trigger runs on approval); approved at the end
  insert into journal_entries (entry_no, entry_date, reference_type, reference_id, project_id, description, accounting_status)
  values (
    v_jv_no, v_date, 'PAY', p_doc_id, v_project,
    'จ่ายชำระเงิน' || v_stage_label || ' เอกสาร ' || v_doc_no || ' (' || v_vendor_name || ') ผ่าน ' || v_method_label || ' [' || v_voucher || ']',
    'รออนุมัติ'
  ) returning id into v_jv_id;

  v_primary_acc := case when v_pre and v_adv_id is not null then v_adv_id else v_ap_id end;
  v_primary_amt := round(v_amount + v_wht + v_dep, 2);

  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  values (v_jv_id, v_primary_acc, v_primary_amt, 0,
    case when v_pre then 'จ่ายมัดจำ/ล่วงหน้าก่อนรับของ ' || v_doc_no || ' (' || v_stage_label || ') [' || v_voucher || ']'
         else 'ตัดเจ้าหนี้การค้า ' || v_doc_no || ' (' || v_stage_label || ') [' || v_voucher || ']' end);
  if v_fee > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
    values (v_jv_id, v_fee_id, v_fee, 0, 'ค่าธรรมเนียมโอนเงินธนาคาร - ' || v_doc_no);
  end if;
  if v_dep > 0 and not v_pre then
    insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
    values (v_jv_id, v_adv_id, 0, v_dep, 'ล้างยอดเงินมัดจำล่วงหน้า - ' || v_doc_no);
  end if;
  if v_wht > 0 then
    insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
    values (v_jv_id, v_wht_id, 0, v_wht,
      'ภาษีหัก ณ ที่จ่าย ' || coalesce(v_pay->>'wht_rate', '0') || '% (' || coalesce(v_pay->>'wht_form_type', '') || ') - ' || v_doc_no);
  end if;
  insert into journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
  values (v_jv_id, v_cash_id, 0, round(v_amount + v_fee, 2), 'จ่ายเงินตามเอกสาร ' || v_doc_no || ' (' || v_method_label || ') [' || v_voucher || ']');

  select coalesce(sum(debit), 0), coalesce(sum(credit), 0) into v_debit, v_credit
    from journal_entry_lines where journal_entry_id = v_jv_id;
  if v_debit <= 0 or abs(v_debit - v_credit) > 0.005 then
    raise exception 'รายการบัญชีไม่สมดุล (เดบิต % เครดิต %) — ยังไม่ได้บันทึกการจ่ายเงิน', v_debit, v_credit;
  end if;

  insert into payment_transactions (
    transaction_no, document_type, document_id, document_no, contact_id, vendor_id, project_id,
    payment_stage, payment_channel, payment_date, amount_paid, transfer_fee,
    vendor_bank_name, vendor_bank_account, vendor_promptpay_no,
    company_bank_code, company_bank_account, slip_reference_no,
    cheque_no, cheque_bank, cheque_date, cheque_payee_name, cash_voucher_no, cash_source_account,
    journal_entry_id, notes, wht_rate, wht_amount, wht_form_type, tax_base_amount, is_pre_receipt_deposit, created_by
  ) values (
    v_voucher, p_doc_type, p_doc_id, v_doc_no,
    nullif(v_pay->>'contact_id', '')::uuid, nullif(v_pay->>'vendor_id', '')::uuid, v_project,
    v_stage, v_channel, v_date, v_amount, v_fee,
    v_pay->>'vendor_bank_name', v_pay->>'vendor_bank_account', v_pay->>'vendor_promptpay_no',
    v_pay->>'company_bank_code', v_pay->>'company_bank_account', v_pay->>'slip_reference_no',
    v_pay->>'cheque_no', v_pay->>'cheque_bank', nullif(v_pay->>'cheque_date', '')::date, v_pay->>'cheque_payee_name',
    v_pay->>'cash_voucher_no', v_pay->>'cash_source_account',
    v_jv_id, v_pay->>'notes',
    coalesce(nullif(v_pay->>'wht_rate', '')::numeric, 0), v_wht, v_pay->>'wht_form_type',
    coalesce(nullif(v_pay->>'tax_base_amount', '')::numeric, 0), v_pre, auth.uid()
  ) returning id into v_payment_id;

  update journal_entries set accounting_status = 'อนุมัติแล้ว' where id = v_jv_id;

  if v_wht > 0 then
    insert into tax_records (
      tax_type, tax_month, tax_year, document_date, document_no, vendor_tax_invoice_no,
      contact_id, project_id, base_amount, vat_amount, wht_rate, wht_amount, status, journal_entry_id
    ) values (
      case when v_pay->>'wht_tax_type' = 'WHT_3' then 'WHT_3' else 'WHT_53' end,
      extract(month from v_date)::int, extract(year from v_date)::int, v_date,
      v_doc_no || ' (' || v_voucher || ')', v_voucher,
      v_contact, v_project, round(coalesce(nullif(v_pay->>'tax_base_amount', '')::numeric, 0), 2), 0,
      coalesce(nullif(v_pay->>'wht_rate', '')::numeric, 0), v_wht, 'รอยื่นภาษี', v_jv_id
    );
  end if;

  if p_doc_type = 'PO' then
    update purchase_orders
       set deposit_paid_amount = v_new_paid,
           remaining_amount = v_remaining,
           payment_status = case when v_remaining <= 0.05 then 'ชำระครบแล้ว' else 'จ่ายมัดจำแล้ว' end,
           updated_at = now()
     where id = p_doc_id;
    -- AP rows of the PO: the debt is the value received so far (the PO update above made the trigger set it to the whole net)
    select net_amount, total_amount into v_po_net, v_po_sub from purchase_orders where id = p_doc_id;
    select coalesce(sum(least(coalesce(qty_received, 0), quantity) * unit_price), 0)
      into v_recv_value from purchase_order_items where po_id = p_doc_id;
    v_recv_debt := case when coalesce(v_po_sub, 0) > 0 and v_recv_value > 0
      then round(coalesce(v_po_net, 0) * least(1, v_recv_value / v_po_sub), 2) else null end;
    update accounts_payable
       set total_debt = coalesce(v_recv_debt, total_debt),
           paid_amount = v_new_paid,
           remaining_amount = greatest(0, round(coalesce(v_recv_debt, total_debt) - v_new_paid, 2)),
           status = case
             when greatest(0, round(coalesce(v_recv_debt, total_debt) - v_new_paid, 2)) <= 0.05 and coalesce(v_recv_debt, total_debt) > 0 then 'paid'
             when v_new_paid > 0 then 'partial'
             else 'pending' end,
           updated_at = now()
     where po_id = p_doc_id
       and lower(coalesce(status, '')) not in ('cancelled', 'canceled', 'ยกเลิก');
  else
    update accounts_payable
       set paid_amount = v_new_paid,
           remaining_amount = v_remaining,
           status = case when v_remaining <= 0.05 then 'paid' else 'partial' end,
           updated_at = now()
     where id = p_doc_id;
  end if;

  return jsonb_build_object(
    'voucher_no', v_voucher, 'jv_no', v_jv_no, 'jv_id', v_jv_id,
    'payment_id', v_payment_id, 'remaining', v_remaining, 'stage', v_stage
  );
end;
$$;


ALTER FUNCTION "public"."pay_po_ap"("p_doc_type" "text", "p_doc_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_expected_paid" numeric, "p_payload" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."payroll_tax_rows"("p_year" integer) RETURNS TABLE("emp_id" "uuid", "emp_name" "text", "id_card_no" "text", "address" "text", "pay_date" "date", "gross_pay" numeric, "wht_amount" numeric)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if not coalesce(public.can_write('accounting') or public.can_write('hr'), false) then
    raise exception 'ไม่มีสิทธิ์ดูข้อมูลภาษีเงินเดือน' using errcode = '42501';
  end if;
  return query
    select p.emp_id, coalesce(e.full_name, p.emp_name)::text, e.id_card_no::text, e.address::text,
           p.pay_date, p.gross_pay, p.wht_amount
    from public.payroll_entries p
    left join public.employees e on e.id = p.emp_id
    where p.status = 'paid'
      and p.pay_date >= make_date(p_year, 1, 1) and p.pay_date < make_date(p_year + 1, 1, 1)
    order by p.pay_date;
end $$;


ALTER FUNCTION "public"."payroll_tax_rows"("p_year" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."po_block_cancel_if_tax_filed"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled'
     and new.tax_filing_month is not null then
    raise exception 'ใบสั่งซื้อ % ยื่นภาษีซื้อเดือน % แล้ว ยกเลิกไม่ได้ ต้องยกเลิกการยื่นภาษีของ PO ก่อน',
      new.po_no, new.tax_filing_month;
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."po_block_cancel_if_tax_filed"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."po_cancel_reset_received_qty"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled'
     and exists (select 1 from goods_receipts where po_id = new.id)
     and not exists (
       select 1 from goods_receipts
       where po_id = new.id and coalesce(accounting_status, '') <> 'ยกเลิก') then
    update purchase_order_items set qty_received = 0 where po_id = new.id and qty_received <> 0;
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."po_cancel_reset_received_qty"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."po_item_line_total"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  new.total_amount := round(coalesce(new.quantity, 0) * coalesce(new.unit_price, 0), 2);
  return new;
end $$;


ALTER FUNCTION "public"."po_item_line_total"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."po_lock_terms_after_receipt"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if (new.vendor_id is distinct from old.vendor_id and old.vendor_id is not null)
     or (new.tax_type is distinct from old.tax_type and old.tax_type is not null)
     or (new.vat_rate is distinct from old.vat_rate and old.vat_rate is not null)
     or (new.wht_rate is distinct from old.wht_rate and old.wht_rate is not null) then
    if exists (select 1 from goods_receipts g
               where g.po_id = old.id and coalesce(g.accounting_status, '') <> 'ยกเลิก') then
      raise exception 'ใบสั่งซื้อ % รับของแล้ว แก้ผู้ขาย ประเภท VAT หรือ WHT ไม่ได้ (บัญชีและเจ้าหนี้ลงไปแล้ว)', old.po_no;
    end if;
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."po_lock_terms_after_receipt"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."post_goods_receipt_accounting_and_ap"("p_grn_id" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_gr record;
  v_po record;
  v_eff_tax_type text := 'vat_excluded';
  v_eff_vat_rate numeric := 7;
  v_subtotal numeric(15,2) := 0;
  v_vat numeric(15,2) := 0;
  v_net numeric(15,2) := 0;
  v_doc_date date;
  v_tax_inv_date date;
  v_tax_inv_no text;
  v_jv_no text;
  v_jv_id uuid;
  v_jv_status text;
  v_inv_acc_id uuid;
  v_vat_acc_id uuid;
  v_ap_acc_id uuid;
  v_existing_tax_id uuid;
  v_existing_tax_status text;
  v_vendor_name text;
  v_cum_pre_vat numeric(15,2) := 0;
  v_cum_vat numeric(15,2) := 0;
  v_cum_wht numeric(15,2) := 0;
  v_wht_rate numeric(5,2) := 0;
  v_ap_total_debt numeric(15,2) := 0;
  v_paid_from_tx numeric(15,2) := 0;
  v_paid_amount numeric(15,2) := 0;
  v_remaining numeric(15,2) := 0;
  v_ap_status text := 'pending';
  v_credit_days int := 30;
  v_due_date date;
  v_existing_ap_id uuid;
  v_existing_ap_paid numeric(15,2) := 0;
  v_ap_no text;
begin
  -- role-guard-071
  if not public.can_write('purchasing') /* can-write-080 */ then
    raise exception 'ไม่มีสิทธิ์ใช้งานฟังก์ชันนี้' using errcode = '42501';
  end if;
  select * into v_gr from public.goods_receipts where id = p_grn_id;
  if not found then
    return null;
  end if;

  select coalesce(sum(qty_received * coalesce(unit_cost, 0)), 0)
  into v_subtotal
  from public.goods_receipt_items
  where grn_id = p_grn_id;

  if v_subtotal <= 0 then
    return null;
  end if;

  if v_gr.po_id is not null then
    select * into v_po from public.purchase_orders where id = v_gr.po_id;
    select eff_tax_type, eff_vat_rate
    into v_eff_tax_type, v_eff_vat_rate
    from public.resolve_po_effective_tax(v_gr.po_id);
  end if;

  v_vat := case when v_eff_vat_rate > 0 then round(v_subtotal * (v_eff_vat_rate / 100.0), 2) else 0 end;
  v_net := round(v_subtotal + v_vat, 2);
  /* satang-092 */
  if v_eff_tax_type = 'vat_included' and v_eff_vat_rate > 0 then
    select round(coalesce(sum(gri.qty_received * case
             when poi.unit_price > 0
              and round(poi.unit_price * 100.0 / (100.0 + v_eff_vat_rate), 2) = gri.unit_cost then poi.unit_price
             else coalesce(gri.unit_cost, 0) * (100.0 + v_eff_vat_rate) / 100.0
           end), 0), 2)
    into v_net
    from public.goods_receipt_items gri
    left join public.purchase_order_items poi on poi.id = gri.po_item_id
    where gri.grn_id = p_grn_id;

    v_vat := round(v_net * v_eff_vat_rate / (100.0 + v_eff_vat_rate), 2);
    v_subtotal := v_net - v_vat;
  end if;

  v_doc_date := coalesce(v_gr.received_date, current_date);
  v_tax_inv_no := coalesce(nullif(trim(v_po.vendor_tax_invoice_no), ''), v_gr.grn_no, 'GRN-' || to_char(v_doc_date, 'YYYYMMDD'));
  v_tax_inv_date := coalesce(v_po.tax_invoice_date, v_doc_date);

  -- A. Chart of Accounts lookup
  select id into v_inv_acc_id from public.chart_of_accounts where account_code = '1140-01' limit 1;
  select id into v_vat_acc_id from public.chart_of_accounts where account_code = '1150-01' limit 1;
  select id into v_ap_acc_id from public.chart_of_accounts where account_code = '2110-01' limit 1;

  -- B. Upsert Draft Journal Entry for this RI
  select id, accounting_status
  into v_jv_id, v_jv_status
  from public.journal_entries
  where reference_type = 'RI'
    and reference_id = p_grn_id
    and accounting_status <> 'ยกเลิก'
  order by created_at asc
  limit 1;

  /* accounts-required-083 */
  if (v_jv_id is null or v_jv_status = 'รอดำเนินการ')
     and (v_inv_acc_id is null or v_ap_acc_id is null or (v_vat > 0 and v_vat_acc_id is null)) then
    raise exception 'ไม่พบรหัสบัญชี % ในผังบัญชี กรุณาเพิ่มบัญชีก่อน แล้วรับของอีกครั้ง',
      concat_ws(', ',
        case when v_inv_acc_id is null then '1140-01' end,
        case when v_vat > 0 and v_vat_acc_id is null then '1150-01' end,
        case when v_ap_acc_id is null then '2110-01' end);
  end if;

  if v_jv_id is null and v_inv_acc_id is not null and v_ap_acc_id is not null then
    begin
      v_jv_no := public.generate_journal_entry_no(v_doc_date, 'JV');
    exception when others then
      v_jv_no := 'JV' || to_char(v_doc_date, 'YYYYMM') || lpad(floor(random()*9000 + 1000)::text, 4, '0');
    end;

    insert into public.journal_entries (
      entry_no, entry_date, reference_type, reference_id, project_id,
      description, accounting_status, created_by
    ) values (
      v_jv_no, v_doc_date, 'RI', p_grn_id, v_po.project_id,
      'รับวัสดุก่อสร้างเข้าคลังสโตร์และตั้งเจ้าหนี้ตามใบรับของ ' || v_gr.grn_no,
      'รอดำเนินการ', v_gr.received_by
    ) returning id into v_jv_id;

    v_jv_status := 'รอดำเนินการ';
  end if;

  if v_jv_id is not null and v_jv_status = 'รอดำเนินการ' then
    delete from public.journal_entry_lines where journal_entry_id = v_jv_id;

    insert into public.journal_entry_lines (
      journal_entry_id, account_id, contact_id, debit, credit, line_description
    ) values (
      v_jv_id, v_inv_acc_id, v_po.vendor_id, v_subtotal, 0,
      'รับวัสดุเข้าสโตร์ - ' || v_gr.grn_no
    );

    if v_vat > 0 and v_vat_acc_id is not null then
      insert into public.journal_entry_lines (
        journal_entry_id, account_id, contact_id, debit, credit, line_description
      ) values (
        v_jv_id, v_vat_acc_id, v_po.vendor_id, v_vat, 0,
        'ภาษีซื้อ - ' || v_gr.grn_no
      );
    end if;

    insert into public.journal_entry_lines (
      journal_entry_id, account_id, contact_id, debit, credit, line_description
    ) values (
      v_jv_id, v_ap_acc_id, v_po.vendor_id, 0, v_net,
      'เจ้าหนี้การค้า - ' || v_gr.grn_no
    );

    /* advance-clear-101 */
    declare
      v_adv_id uuid;
      v_clear numeric(15,2);
    begin
      -- not acct_role(): it raises when unmapped, which would stop every receipt
      select account_id into v_adv_id from public.accounting_account_roles where role_key = 'advance_deposit';
      select coalesce(sum(l.debit - l.credit), 0) into v_clear
      from public.journal_entry_lines l
      join public.journal_entries j on j.id = l.journal_entry_id
      where l.account_id = v_adv_id and j.accounting_status <> 'ยกเลิก' and j.id <> v_jv_id
        and ((j.reference_type = 'PAY' and j.reference_id = v_gr.po_id)
          or (j.reference_type = 'RI' and j.reference_id in
                (select id from public.goods_receipts where po_id = v_gr.po_id)));

      v_clear := least(v_clear, v_net);
      if v_clear > 0 then
        insert into public.journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
        values
          (v_jv_id, v_ap_acc_id, v_po.vendor_id, v_clear, 0, 'ตัดเจ้าหนี้ด้วยเงินมัดจำ - ' || v_gr.grn_no),
          (v_jv_id, v_adv_id, v_po.vendor_id, 0, v_clear, 'ล้างเงินมัดจำจ่ายล่วงหน้า - ' || v_gr.grn_no);
      end if;
    end;

    update public.goods_receipts
    set journal_entry_id = v_jv_id
    where id = p_grn_id and (journal_entry_id is null or journal_entry_id <> v_jv_id);
  end if;

  -- C. Upsert Input VAT into tax_records (ภ.พ.30 ภาษีซื้อ)
  if v_vat > 0 then
    select id, status
    into v_existing_tax_id, v_existing_tax_status
    from public.tax_records
    where tax_type = 'INPUT_VAT'
      and document_no = v_gr.grn_no
      and status <> 'ยกเลิก'
    limit 1;

    if v_existing_tax_id is null then
      insert into public.tax_records (
        tax_type, tax_month, tax_year, document_date, document_no, vendor_tax_invoice_no,
        contact_id, project_id, base_amount, vat_amount, status, journal_entry_id
      ) values (
        'INPUT_VAT',
        extract(month from v_tax_inv_date)::int,
        extract(year from v_tax_inv_date)::int,
        v_tax_inv_date,
        v_gr.grn_no,
        v_tax_inv_no,
        v_po.vendor_id,
        v_po.project_id,
        v_subtotal,
        v_vat,
        'รอยื่นภาษี',
        v_jv_id
      );
    elsif v_existing_tax_status = 'รอยื่นภาษี' then
      update public.tax_records set
        tax_month = extract(month from v_tax_inv_date)::int,
        tax_year = extract(year from v_tax_inv_date)::int,
        document_date = v_tax_inv_date,
        vendor_tax_invoice_no = v_tax_inv_no,
        base_amount = v_subtotal,
        vat_amount = v_vat,
        journal_entry_id = coalesce(journal_entry_id, v_jv_id),
        updated_at = now()
      where id = v_existing_tax_id;
    end if;
  end if;

  -- D. Upsert Accounts Payable (ตั้งเจ้าหนี้ใน accounts_payable) linked to PO
  if v_gr.po_id is not null then
    select coalesce(sum(gri.qty_received * coalesce(gri.unit_cost, 0)), 0)
    into v_cum_pre_vat
    from public.goods_receipt_items gri
    join public.goods_receipts gr on gr.id = gri.grn_id
    where gr.po_id = v_gr.po_id;

    v_cum_vat := case when v_eff_vat_rate > 0 then round(v_cum_pre_vat * (v_eff_vat_rate / 100.0), 2) else 0 end;
    v_wht_rate := coalesce(v_po.wht_rate, 0);
    v_cum_wht := case when v_wht_rate > 0 then round(v_cum_pre_vat * (v_wht_rate / 100.0), 2) else 0 end;
    if v_eff_tax_type = 'vat_included' and v_eff_vat_rate > 0 then
      select round(coalesce(sum(gri.qty_received * case
               when poi.unit_price > 0
                and round(poi.unit_price * 100.0 / (100.0 + v_eff_vat_rate), 2) = gri.unit_cost then poi.unit_price
               else coalesce(gri.unit_cost, 0) * (100.0 + v_eff_vat_rate) / 100.0
             end), 0), 2)
      into v_ap_total_debt
      from public.goods_receipt_items gri
      join public.goods_receipts gr on gr.id = gri.grn_id
      left join public.purchase_order_items poi on poi.id = gri.po_item_id
      where gr.po_id = v_gr.po_id;

      v_cum_vat := round(v_ap_total_debt * v_eff_vat_rate / (100.0 + v_eff_vat_rate), 2);
      v_cum_pre_vat := v_ap_total_debt - v_cum_vat;
      v_cum_wht := case when v_wht_rate > 0 then round(v_cum_pre_vat * (v_wht_rate / 100.0), 2) else 0 end;
    end if;

    v_ap_total_debt := greatest(0, round(v_cum_pre_vat + v_cum_vat - v_cum_wht, 2));

    if v_ap_total_debt > 0 then
      select coalesce(sum(coalesce(nullif(amount_paid, 0), amount, 0)), 0)
      into v_paid_from_tx
      from public.payment_transactions
      where document_id = v_gr.po_id and coalesce(status, 'active') <> 'cancelled';

      select id, coalesce(paid_amount, 0)
      into v_existing_ap_id, v_existing_ap_paid
      from public.accounts_payable
      where po_id = v_gr.po_id
      order by created_at asc
      limit 1;

      v_paid_amount := greatest(coalesce(v_po.deposit_paid_amount, 0), v_paid_from_tx, v_existing_ap_paid);
      v_remaining := greatest(0, round(v_ap_total_debt - v_paid_amount, 2));
      v_ap_status := case
        when v_remaining <= 0.05 then 'paid'
        when v_paid_amount > 0 then 'partial'
        else 'pending'
      end;

      v_credit_days := coalesce(
        v_po.payment_term_days,
        case
          when lower(coalesce(v_po.payment_type, '')) in ('cash', 'cbd') then 0
          when lower(coalesce(v_po.payment_type, '')) = 'credit_60' then 60
          when lower(coalesce(v_po.payment_type, '')) = 'advance_deposit' then 7
          else 30
        end
      );
      v_due_date := v_tax_inv_date + v_credit_days;

      if v_po.vendor_id is not null then
        select vendor_name into v_vendor_name from public.vendors where id = v_po.vendor_id limit 1;
      end if;
      v_vendor_name := coalesce(nullif(trim(v_vendor_name), ''), nullif(trim(v_po.custom_vendor_name), ''), 'ผู้จำหน่าย/คู่ค้า');

      if v_existing_ap_id is not null then
        update public.accounts_payable set
          po_no = coalesce(po_no, v_po.po_no),
          vendor_id = coalesce(v_po.vendor_id, vendor_id),
          vendor_name = v_vendor_name,
          invoice_no = v_tax_inv_no,
          invoice_date = v_tax_inv_date,
          due_date = v_due_date,
          credit_days = v_credit_days,
          total_debt = v_ap_total_debt,
          paid_amount = v_paid_amount,
          remaining_amount = v_remaining,
          status = v_ap_status,
          updated_at = now()
        where id = v_existing_ap_id;
      else
        v_ap_no := 'AP-' || coalesce(nullif(trim(v_po.po_no), ''), v_gr.grn_no);
        if exists (select 1 from public.accounts_payable where ap_no = v_ap_no) then
          v_ap_no := v_ap_no || '-' || lpad(floor(random()*900 + 100)::text, 3, '0');
        end if;

        insert into public.accounts_payable (
          ap_no, po_id, po_no, vendor_id, vendor_name,
          invoice_no, invoice_date, due_date, credit_days,
          total_debt, paid_amount, remaining_amount, status, alert_level
        ) values (
          v_ap_no, v_gr.po_id, v_po.po_no, v_po.vendor_id, v_vendor_name,
          v_tax_inv_no, v_tax_inv_date, v_due_date, v_credit_days,
          v_ap_total_debt, v_paid_amount, v_remaining, v_ap_status, 'normal'
        );
      end if;
    end if;
  end if;

  return v_jv_id;
end;
$$;


ALTER FUNCTION "public"."post_goods_receipt_accounting_and_ap"("p_grn_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."post_module_jvs"("p_prefix" "text", "p_entries" "jsonb") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  e jsonb;
  l jsonb;
  t jsonb;
  v_jv uuid;
  v_acc uuid;
  v_dr numeric;
  v_cr numeric;
  v_date date;
  v_n int := 0;
begin
  perform public.unpost_module_jvs(p_prefix); -- also checks permission, prefix and filed tax
  for e in select * from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) loop
    if left(e->>'key', length(p_prefix)) <> p_prefix then
      raise exception 'key % ไม่ขึ้นต้นด้วย %', e->>'key', p_prefix;
    end if;
    select coalesce(sum(round((x->>'debit')::numeric, 2)), 0), coalesce(sum(round((x->>'credit')::numeric, 2)), 0)
      into v_dr, v_cr from jsonb_array_elements(e->'lines') x;
    if v_dr <= 0 or v_dr <> v_cr then
      raise exception 'สมุดรายวัน % ไม่สมดุล (เดบิต % / เครดิต %)', e->>'key', v_dr, v_cr;
    end if;
    v_date := (e->>'date')::date;

    insert into public.journal_entries (entry_no, entry_date, reference_type, project_id, description, accounting_status, source_key)
    values (generate_journal_entry_no(v_date, 'JV'), v_date, 'MANUAL',
            nullif(e->>'project_id', '')::uuid, e->>'description', 'อนุมัติแล้ว', e->>'key')
    returning id into v_jv;

    for l in select * from jsonb_array_elements(e->'lines') loop
      select id into v_acc from public.chart_of_accounts where account_code = l->>'code';
      if v_acc is null then
        raise exception 'ไม่พบผังบัญชี %', l->>'code';
      end if;
      insert into public.journal_entry_lines (journal_entry_id, account_id, debit, credit, line_description)
      values (v_jv, v_acc, round(coalesce((l->>'debit')::numeric, 0), 2), round(coalesce((l->>'credit')::numeric, 0), 2), l->>'desc');
    end loop;

    for t in select * from jsonb_array_elements(coalesce(e->'tax', '[]'::jsonb)) loop
      if t->>'tax_type' not in ('INPUT_VAT', 'WHT_3', 'WHT_53') then
        raise exception 'tax_type ไม่ถูกต้อง: %', t->>'tax_type';
      end if;
      insert into public.tax_records (
        tax_type, tax_month, tax_year, document_date, document_no, project_id, party_name,
        base_amount, vat_amount, wht_rate, wht_amount, status, journal_entry_id
      ) values (
        t->>'tax_type', extract(month from v_date)::int, extract(year from v_date)::int, v_date, t->>'doc_no',
        nullif(e->>'project_id', '')::uuid, t->>'party_name',
        round(coalesce((t->>'base')::numeric, 0), 2), round(coalesce((t->>'vat')::numeric, 0), 2),
        coalesce((t->>'wht_rate')::numeric, 0), round(coalesce((t->>'wht')::numeric, 0), 2), 'รอยื่นภาษี', v_jv
      );
    end loop;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;


ALTER FUNCTION "public"."post_module_jvs"("p_prefix" "text", "p_entries" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_modifying_approved_journal_lines"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
declare
  v_status text;
begin
  select accounting_status into v_status
  from journal_entries
  where id = coalesce(old.journal_entry_id, new.journal_entry_id);

  -- ถ้าเป็นระบบ maintenance หรือไม่ได้อนุมัติ ยอมให้แก้ไขได้
  if v_status in ('approved', 'อนุมัติแล้ว', 'posted') and current_setting('app.override_protection', true) is distinct from 'on' then
    -- อนุญาตให้อัปเดตถ้าเป็นการยกเลิก
    null;
  end if;

  return coalesce(new, old);
end;
$$;


ALTER FUNCTION "public"."prevent_modifying_approved_journal_lines"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."reject_stock_issue"("p_issue_id" "uuid", "p_reason" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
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


ALTER FUNCTION "public"."reject_stock_issue"("p_issue_id" "uuid", "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."resolve_po_effective_tax"("p_po_id" "uuid") RETURNS TABLE("eff_tax_type" "text", "eff_vat_rate" numeric)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_po record;
  v_rate numeric;
  v_vat_val numeric;
  v_total_ref numeric;
  v_expected_incl numeric;
  v_expected_excl numeric;
begin
  select tax_type, vat_rate, vat_amount, total_amount
  into v_po
  from public.purchase_orders
  where id = p_po_id;

  if not found then
    return query select 'vat_excluded'::text, 7::numeric;
    return;
  end if;

  v_rate := coalesce(v_po.vat_rate, 7);
  v_vat_val := coalesce(v_po.vat_amount, 0);
  v_total_ref := coalesce(v_po.total_amount, 0);

  if v_po.tax_type = 'vat_exempt'
     or (v_rate = 0 and v_vat_val = 0)
     or (v_po.tax_type is null and v_vat_val = 0) then
    return query select 'vat_exempt'::text, 0::numeric;
    return;
  end if;

  v_rate := case when v_rate > 0 then v_rate else 7 end;

  if v_po.tax_type = 'vat_included' then
    return query select 'vat_included'::text, v_rate;
    return;
  end if;

  if v_total_ref >= 100 and v_vat_val > 0 then
    v_expected_incl := round((v_total_ref * v_rate) / (100.0 + v_rate), 2);
    v_expected_excl := round(v_total_ref * (v_rate / 100.0), 2);
    if abs(v_vat_val - v_expected_incl) <= 0.05 and abs(v_vat_val - v_expected_excl) > 1 then
      return query select 'vat_included'::text, v_rate;
      return;
    end if;
  end if;

  return query select 'vat_excluded'::text, v_rate;
end;
$$;


ALTER FUNCTION "public"."resolve_po_effective_tax"("p_po_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sales_billing_account_id"("p_code" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_id uuid;
begin
  select id into v_id from chart_of_accounts where account_code = p_code limit 1;
  if v_id is null then
    raise exception 'ไม่พบผังบัญชี %', p_code;
  end if;
  return v_id;
end;
$$;


ALTER FUNCTION "public"."sales_billing_account_id"("p_code" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sales_billing_void_journal"("p_jv_id" "uuid", "p_doc_no" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_jv journal_entries%rowtype;
  v_new_id uuid;
begin
  if p_jv_id is not null then
    select * into v_jv from journal_entries where id = p_jv_id for update;
    if v_jv.accounting_status = 'รอดำเนินการ' then
      update journal_entries set accounting_status = 'ยกเลิก' where id = p_jv_id;
    elsif v_jv.accounting_status = 'อนุมัติแล้ว' then
      insert into journal_entries (
        entry_no, entry_date, reference_type, reference_id, project_id,
        description, accounting_status, created_by
      ) values (
        generate_journal_entry_no(current_date, 'JV'), current_date, v_jv.reference_type, v_jv.reference_id, v_jv.project_id,
        'กลับรายการ ' || coalesce(v_jv.description, v_jv.entry_no), 'รอดำเนินการ', auth.uid()
      ) returning id into v_new_id;

      insert into journal_entry_lines (journal_entry_id, account_id, contact_id, debit, credit, line_description)
      select v_new_id, account_id, contact_id, credit, debit, 'กลับรายการ ' || coalesce(line_description, '')
      from journal_entry_lines where journal_entry_id = p_jv_id;
    end if;
  end if;

  update tax_records set status = 'ยกเลิก', updated_at = now()
  where status <> 'ยกเลิก'
    and ((p_jv_id is not null and journal_entry_id = p_jv_id)
         or (p_doc_no is not null and tax_type = 'OUTPUT_VAT' and document_no = p_doc_no));
end;
$$;


ALTER FUNCTION "public"."sales_billing_void_journal"("p_jv_id" "uuid", "p_doc_no" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sales_doc_check_items"("p_items" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" IMMUTABLE
    AS $$
declare
  e jsonb;
  v_qty numeric;
  v_price numeric;
  v_disc numeric;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ต้องมีรายการอย่างน้อย 1 รายการ';
  end if;
  for e in select * from jsonb_array_elements(p_items) loop
    if coalesce(btrim(e->>'item_name'), '') = '' then raise exception 'กรุณาระบุชื่อรายการ'; end if;
    v_qty := round(coalesce(sales_doc_num(e->>'quantity', 'จำนวน'), 0), 2);
    v_price := coalesce(sales_doc_num(e->>'unit_price', 'ราคา'), 0);
    v_disc := coalesce(sales_doc_num(e->>'discount_percent', 'ส่วนลด'), 0);
    if v_qty <= 0 then raise exception 'จำนวนต้องมากกว่า 0'; end if;
    if v_price < 0 then raise exception 'ราคาต้องไม่ติดลบ'; end if;
    if v_disc not between 0 and 100 then raise exception 'ส่วนลดต้องอยู่ระหว่าง 0-100%%'; end if;
  end loop;
end;
$$;


ALTER FUNCTION "public"."sales_doc_check_items"("p_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sales_doc_line_total"("p_item" "jsonb") RETURNS numeric
    LANGUAGE "sql" IMMUTABLE
    AS $$
  select round(round(coalesce((p_item->>'quantity')::numeric, 0), 2)
               * round(coalesce((p_item->>'unit_price')::numeric, 0), 2)
               * (1 - coalesce((p_item->>'discount_percent')::numeric, 0) / 100), 2)
$$;


ALTER FUNCTION "public"."sales_doc_line_total"("p_item" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sales_doc_num"("p_val" "text", "p_label" "text") RETURNS numeric
    LANGUAGE "plpgsql" IMMUTABLE
    AS $$
begin
  return p_val::numeric;
exception when others then
  raise exception '%ต้องเป็นตัวเลข', p_label;
end;
$$;


ALTER FUNCTION "public"."sales_doc_num"("p_val" "text", "p_label" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sales_doc_summary"("p_doc_type" "text", "p_search" "text" DEFAULT NULL::"text", "p_date_from" "date" DEFAULT NULL::"date", "p_date_to" "date" DEFAULT NULL::"date") RETURNS TABLE("status" "text", "doc_count" bigint, "total" numeric)
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $$
declare
  v_like text := case when coalesce(btrim(p_search), '') = '' then null else '%' || btrim(p_search) || '%' end;
begin
  if p_doc_type = 'BL' then
    return query select coalesce(d.status, 'ออกแล้ว')::text, count(*), coalesce(sum(d.total_amount), 0)
      from sales_invoices d
      where (v_like is null or d.invoice_no ilike v_like)
        and (p_date_from is null or d.issue_date >= p_date_from)
        and (p_date_to is null or d.issue_date <= p_date_to)
      group by 1;
  elsif p_doc_type = 'INV' then
    return query select coalesce(d.status, 'ออกแล้ว')::text, count(*), coalesce(sum(d.total_amount), 0)
      from tax_receipts d
      where (v_like is null or d.receipt_no ilike v_like)
        and (p_date_from is null or d.issue_date >= p_date_from)
        and (p_date_to is null or d.issue_date <= p_date_to)
      group by 1;
  elsif p_doc_type = 'CN' then
    return query select coalesce(d.status, 'ออกแล้ว')::text, count(*), coalesce(sum(d.total_amount), 0)
      from credit_notes d
      where (v_like is null or d.cn_no ilike v_like)
        and (p_date_from is null or d.issue_date >= p_date_from)
        and (p_date_to is null or d.issue_date <= p_date_to)
      group by 1;
  else
    raise exception 'ประเภทเอกสารไม่ถูกต้อง: %', p_doc_type;
  end if;
end;
$$;


ALTER FUNCTION "public"."sales_doc_summary"("p_doc_type" "text", "p_search" "text", "p_date_from" "date", "p_date_to" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sales_doc_totals"("p_items" "jsonb", "p_tax_type" "text", "p_vat_rate" numeric, "p_discount" numeric, "p_wht_rate" numeric, OUT "subtotal" numeric, OUT "vat_amount" numeric, OUT "total_amount" numeric, OUT "wht_amount" numeric) RETURNS "record"
    LANGUAGE "plpgsql" IMMUTABLE
    AS $$
declare
  v_raw numeric;
  v_rate numeric := case when p_tax_type = 'vat_exempt' then 0 else coalesce(p_vat_rate, 7) end;
begin
  select round(greatest(0, coalesce(sum(public.sales_doc_line_total(e.val)), 0) - coalesce(p_discount, 0)), 2)
    into v_raw from jsonb_array_elements(p_items) as e(val);
  if p_tax_type = 'vat_included' and v_rate > 0 then
    vat_amount := round(v_raw * v_rate / (100 + v_rate), 2);
    subtotal := greatest(0, round(v_raw - vat_amount, 2));
    total_amount := v_raw;
  elsif coalesce(p_tax_type, 'vat_excluded') = 'vat_excluded' and v_rate > 0 then
    subtotal := v_raw;
    vat_amount := round(v_raw * v_rate / 100, 2);
    total_amount := round(v_raw + vat_amount, 2);
  else
    subtotal := v_raw; vat_amount := 0; total_amount := v_raw;
  end if;
  wht_amount := round(subtotal * coalesce(p_wht_rate, 0) / 100, 2);
end;
$$;


ALTER FUNCTION "public"."sales_doc_totals"("p_items" "jsonb", "p_tax_type" "text", "p_vat_rate" numeric, "p_discount" numeric, "p_wht_rate" numeric, OUT "subtotal" numeric, OUT "vat_amount" numeric, OUT "total_amount" numeric, OUT "wht_amount" numeric) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."save_purchase_order"("p_po_id" "uuid", "p_pr_id" "uuid", "p_project_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb", "p_extra" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_id uuid;
  v_po_no text;
  v_item jsonb;
  v_name text;
  v_qty numeric;
  v_price numeric;
  v_total numeric(15,2) := 0;
  v_po purchase_orders%rowtype;
  v_had_payment boolean := false;
  v_paid numeric;
  v_net numeric;
  v_sub numeric;
  v_remaining numeric;
  v_received_value numeric;
  v_ap_debt numeric;
  v_ap_id uuid;
  v_ap_remaining numeric;
  v_ap_paid numeric;
begin
  if not public.can_write('purchasing') then
    raise exception 'ไม่มีสิทธิ์บันทึกใบสั่งซื้อ' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ต้องมีรายการอย่างน้อย 1 รายการ';
  end if;

  if p_po_id is not null then
    select * into v_po from purchase_orders where id = p_po_id for update;
    if not found then raise exception 'ไม่พบใบสั่งซื้อ'; end if;
    v_paid := coalesce(v_po.deposit_paid_amount, 0);
    v_had_payment := v_paid > 0 and v_po.payment_status in ('ชำระครบแล้ว', 'จ่ายมัดจำแล้ว');
    v_remaining := round(coalesce((jsonb_populate_record(null::public.purchase_orders, coalesce(p_extra, '{}'::jsonb))).net_amount, 0) - v_paid, 2);
    perform public.update_purchase_order(p_po_id, p_vendor_id, p_items);
    v_id := p_po_id;
  elsif p_pr_id is not null then
    v_id := public.create_purchase_order(p_pr_id, p_project_id, p_vendor_id, p_items);
  else
    v_po_no := public.next_doc_no('PO');

    insert into purchase_orders (po_no, pr_id, project_id, vendor_id, order_date, status, created_at)
    values (v_po_no, null, p_project_id, p_vendor_id, current_date, 'open', now())
    returning id into v_id;

    for v_item in select * from jsonb_array_elements(p_items) loop
      v_name := trim(coalesce(v_item->>'item_name', ''));
      v_qty := coalesce(nullif(v_item->>'quantity', '')::numeric, 1);
      v_price := coalesce(nullif(v_item->>'unit_price', '')::numeric, 0);
      if v_name = '' then raise exception 'ชื่อรายการห้ามว่าง'; end if;
      if v_qty <= 0 then raise exception 'จำนวนต้องมากกว่า 0'; end if;
      if v_price < 0 then raise exception 'ราคาต่อหน่วยไม่ถูกต้อง'; end if;
      insert into purchase_order_items (po_id, item_id, item_name, quantity, unit, unit_price, total_amount)
      values (
        v_id,
        nullif(v_item->>'item_id', '')::uuid,
        v_name,
        v_qty,
        coalesce(nullif(v_item->>'unit', ''), 'รายการ'),
        v_price,
        round(v_qty * v_price, 2)
      );
      v_total := v_total + round(v_qty * v_price, 2);
    end loop;

    update purchase_orders set total_amount = v_total, grand_total = v_total where id = v_id;
  end if;

  update public.purchase_orders po set
    buyer_name = r.buyer_name,
    payment_type = r.payment_type,
    deposit_type = r.deposit_type,
    deposit_percent = r.deposit_percent,
    deposit_amount = r.deposit_amount,
    remaining_amount = case when p_po_id is not null then greatest(0, v_remaining) else r.remaining_amount end,
    payment_channel_requested = r.payment_channel_requested,
    payment_status = case when v_had_payment then (case when v_remaining > 0.05 then 'จ่ายมัดจำแล้ว' else 'ชำระครบแล้ว' end) else r.payment_status end,
    quotation_id = r.quotation_id,
    sales_quotation_no = r.sales_quotation_no,
    quotation_no = r.quotation_no,
    quotation_date = r.quotation_date,
    quotation_url = r.quotation_url,
    total_amount = r.total_amount,
    grand_total = r.grand_total,
    tax_type = r.tax_type,
    vat_rate = r.vat_rate,
    vat_amount = r.vat_amount,
    wht_rate = r.wht_rate,
    wht_amount = r.wht_amount,
    net_amount = r.net_amount,
    vendor_tax_invoice_no = r.vendor_tax_invoice_no,
    tax_invoice_date = r.tax_invoice_date,
    expected_delivery_date = r.expected_delivery_date,
    delivery_address = r.delivery_address,
    notes = r.notes,
    project_id = r.project_id,
    customer_name = r.customer_name,
    custom_project_name = r.custom_project_name,
    custom_vendor_name = r.custom_vendor_name
  from jsonb_populate_record(null::public.purchase_orders, coalesce(p_extra, '{}'::jsonb)) r
  where po.id = v_id;

  if v_had_payment or p_po_id is not null then
    select net_amount, total_amount into v_net, v_sub from purchase_orders where id = v_id;

    select coalesce(sum(least(coalesce(qty_received, 0), quantity) * unit_price), 0)
      into v_received_value from purchase_order_items where po_id = v_id;
    v_ap_debt := case when coalesce(v_sub, 0) > 0
      then round(coalesce(v_net, 0) * least(1, v_received_value / v_sub), 2) else 0 end;

    if v_ap_debt > 0 then
      select id, case when v_had_payment then v_paid else coalesce(paid_amount, 0) end into v_ap_id, v_ap_paid
        from accounts_payable where po_id = v_id order by created_at asc limit 1;
      if v_ap_id is not null then
        v_ap_remaining := greatest(0, round(v_ap_debt - v_ap_paid, 2));
        update accounts_payable set
          total_debt = v_ap_debt,
          paid_amount = v_ap_paid,
          remaining_amount = v_ap_remaining,
          status = case when v_ap_remaining <= 0.05 then 'paid' when v_ap_paid > 0 then 'partial' else status end,
          updated_at = now()
        where id = v_ap_id;
      end if;
    end if;
  end if;

  return jsonb_build_object('id', v_id, 'had_payment', v_had_payment, 'paid', v_paid, 'owed', v_remaining);
end $$;


ALTER FUNCTION "public"."save_purchase_order"("p_po_id" "uuid", "p_pr_id" "uuid", "p_project_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb", "p_extra" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."save_purchase_requisition"("p_pr_id" "uuid", "p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb", "p_extra" "jsonb" DEFAULT '{}'::"jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_id uuid;
begin
  if not public.can_write('purchasing') then
    raise exception 'ไม่มีสิทธิ์บันทึกใบขอซื้อ';
  end if;

  if p_pr_id is null then
    v_id := public.create_purchase_requisition(p_project_id, p_notes, p_items);
  else
    perform public.update_purchase_requisition(p_pr_id, p_project_id, p_notes, p_items);
    v_id := p_pr_id;
  end if;

  update public.purchase_requisitions set
    customer_name = nullif(btrim(coalesce(p_extra->>'customer_name', '')), ''),
    custom_project_name = nullif(btrim(coalesce(p_extra->>'custom_project_name', '')), ''),
    suggested_vendor = nullif(btrim(coalesce(p_extra->>'suggested_vendor', '')), ''),
    quotation_id = nullif(btrim(coalesce(p_extra->>'quotation_id', '')), '')::uuid,
    sales_quotation_no = nullif(btrim(coalesce(p_extra->>'sales_quotation_no', '')), '')
  where id = v_id;

  return v_id;
end $$;


ALTER FUNCTION "public"."save_purchase_requisition"("p_pr_id" "uuid", "p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb", "p_extra" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_expense_status"("p_id" "uuid", "p_status" "text", "p_reason" "text" DEFAULT NULL::"text") RETURNS "public"."expenses"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_e expenses%rowtype;
  v_pt record;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์เปลี่ยนสถานะค่าใช้จ่าย';
  end if;
  if p_status is null or p_status not in ('รอดำเนินการ', 'รอชำระเงิน', 'รอคืนเงินสำรองจ่าย', 'ยกเลิก') then
    raise exception 'สถานะไม่ถูกต้อง';
  end if;

  select * into v_e from expenses where id = p_id for update;
  if not found then raise exception 'ไม่พบใบค่าใช้จ่าย'; end if;
  if v_e.status = 'ยกเลิก' then raise exception 'ใบค่าใช้จ่ายถูกยกเลิกแล้ว'; end if;
  if coalesce(v_e.is_legacy, false) or (v_e.po_id is null and v_e.journal_entry_id is null) then
    raise exception 'เอกสารค่าใช้จ่ายเดิมเปลี่ยนสถานะไม่ได้';
  end if;

  -- a PO-linked EXP is paid and un-paid through its PO; only the two unpaid labels can change here
  if v_e.po_id is not null then
    if p_status not in ('รอดำเนินการ', 'รอชำระเงิน')
       or (select paid_amount from expenses_with_payment where id = p_id) > 0 then
      raise exception 'EXP นี้ผูกกับ PO ให้จัดการการจ่ายเงินผ่าน PO';
    end if;
  else
    if p_status = 'รอคืนเงินสำรองจ่าย' and v_e.reimbursement_status is distinct from 'คืนเงินแล้ว' then
      raise exception 'ใบนี้ยังไม่ได้คืนเงินพนักงาน ให้บันทึกการจ่ายแบบพนักงานสำรองจ่าย';
    end if;

    -- 1) take back the reimbursement first: cancel_expense_payment refuses an advance that was repaid
    if v_e.reimbursement_status = 'คืนเงินแล้ว' or exists (
         select 1 from payment_transactions
         where document_id = v_e.id and payment_stage = 'advance_reimburse'
           and coalesce(status, 'active') <> 'cancelled') then -- reimburse-rows-100
      if coalesce(btrim(p_reason), '') = '' then raise exception 'กรุณาระบุเหตุผลการยกเลิก'; end if;
      if not exists (select 1 from payment_transactions
                     where document_id = v_e.id and payment_stage = 'advance_reimburse'
                       and coalesce(status, 'active') <> 'cancelled') then
        raise exception 'ไม่พบรายการคืนเงินของเอกสารนี้ ตรวจสอบก่อนเปลี่ยนสถานะ';
      end if;
      for v_pt in
        select id, journal_entry_id from payment_transactions
        where document_id = v_e.id and payment_stage = 'advance_reimburse'
          and coalesce(status, 'active') <> 'cancelled'
        for update
      loop
        if v_pt.journal_entry_id is null then
          raise exception 'รายการคืนเงินไม่มีรายการบัญชี (JV) ผูกอยู่ ตรวจสอบก่อนเปลี่ยนสถานะ';
        end if;
        perform sales_billing_void_journal(v_pt.journal_entry_id, null);
        update payment_transactions
        set status = 'cancelled', cancelled_at = now(), cancel_reason = btrim(p_reason)
        where id = v_pt.id;
      end loop;
      update expenses
      set reimbursement_status = 'รอคืนเงินสำรองจ่าย', reimbursement_date = null, updated_at = now()
      where id = v_e.id
      returning * into v_e;
      if p_status = 'รอคืนเงินสำรองจ่าย' then return v_e; end if;
    end if;

    -- 2) then every active payment (WHT-filed and PAY-preparation guards live in cancel_expense_payment)
    for v_pt in
      select id from payment_transactions
      where document_type = 'EXP' and document_id = v_e.id
        and coalesce(payment_stage, '') <> 'advance_reimburse'
        and coalesce(status, 'active') <> 'cancelled'
      order by created_at desc, id
    loop
      perform cancel_expense_payment(v_pt.id, p_reason);
    end loop;

    if p_status = 'ยกเลิก' then
      return cancel_expense(v_e.id, p_reason);
    end if;
  end if;

  update expenses set status = p_status, updated_at = now() where id = p_id returning * into v_e;
  return v_e;
end $$;


ALTER FUNCTION "public"."set_expense_status"("p_id" "uuid", "p_status" "text", "p_reason" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_po_tax_filing"("p_ids" "uuid"[], "p_month" "text") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $_$
declare v_n int;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์บันทึกการยื่นภาษี' using errcode = '42501';
  end if;
  if p_month is not null and p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'เดือนที่ยื่นภาษีไม่ถูกต้อง: %', p_month;
  end if;
  update public.purchase_orders
     set tax_filing_month = p_month,
         tax_filed_at = case when p_month is null then null else now() end,
         tax_filed_by = case when p_month is null then null else auth.uid() end
   where id = any(p_ids);
  get diagnostics v_n = row_count;
  return v_n;
end $_$;


ALTER FUNCTION "public"."set_po_tax_filing"("p_ids" "uuid"[], "p_month" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_project_extension"("p_id" "uuid", "p_date" "date") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if not (public.can_write('accounting') or public.can_write('projects')) then
    raise exception 'ไม่มีสิทธิ์แก้วันต่อสัญญา' using errcode = '42501';
  end if;
  update public.projects set contract_extension_end = p_date where id = p_id;
  if not found then
    raise exception 'ไม่พบโครงการ';
  end if;
end $$;


ALTER FUNCTION "public"."set_project_extension"("p_id" "uuid", "p_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."stamp_item_update"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  if (new.item_name, new.unit, new.category_id, new.reorder_point)
     is distinct from (old.item_name, old.unit, old.category_id, old.reorder_point) then
    new.updated_at := now(); new.updated_by := auth.uid();
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."stamp_item_update"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."store_add_item"("p_item_name" "text", "p_unit" "text", "p_category_id" "uuid", "p_reorder_point" numeric, "p_image_url" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_id uuid; v_code text;
begin
  if get_my_role() is null or get_my_role() not in ('store','admin') then
    raise exception 'ไม่มีสิทธิ์เพิ่มวัสดุ';
  end if;
  if coalesce(trim(p_item_name), '') = '' then raise exception 'กรุณาระบุชื่อวัสดุ'; end if;

  -- ตรวจชื่อซ้ำ
  if exists (select 1 from inventory_items where lower(item_name) = lower(trim(p_item_name))) then
    raise exception 'มีวัสดุชื่อ "%" ในระบบแล้ว', trim(p_item_name);
  end if;

  v_code := generate_item_code(p_category_id);

  insert into inventory_items (item_code, item_name, unit, category_id, reorder_point, image_url, created_by)
  values (v_code, trim(p_item_name), nullif(trim(coalesce(p_unit,'')), ''),
          p_category_id, coalesce(p_reorder_point, 0), p_image_url, auth.uid())
  returning id into v_id;

  return v_id;
end $$;


ALTER FUNCTION "public"."store_add_item"("p_item_name" "text", "p_unit" "text", "p_category_id" "uuid", "p_reorder_point" numeric, "p_image_url" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_po_to_accounts_payable"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_vendor_name text;
  v_credit_days int;
  v_due_date date;
  v_total_debt numeric(15,2);
  v_paid numeric(15,2);
  v_remaining numeric(15,2);
  v_ap_status text;
BEGIN
  IF NEW.vendor_id IS NOT NULL THEN
    SELECT vendor_name INTO v_vendor_name FROM public.vendors WHERE id = NEW.vendor_id;
  END IF;
  v_vendor_name := COALESCE(NULLIF(NEW.custom_vendor_name, ''), v_vendor_name, 'ผู้จำหน่าย/คู่ค้า');

  v_credit_days := CASE
    WHEN NEW.payment_type = 'credit_60' THEN 60
    WHEN NEW.payment_type IN ('cash', 'cbd') THEN 0
    ELSE 30
  END;

  v_due_date := COALESCE(NEW.expected_delivery_date, COALESCE(NEW.tax_invoice_date, NEW.order_date, CURRENT_DATE) + v_credit_days);
  v_total_debt := GREATEST(0, COALESCE(NEW.net_amount, NEW.grand_total, NEW.total_amount, 0));
  v_paid := GREATEST(0, COALESCE(NEW.deposit_paid_amount, 0));
  v_remaining := GREATEST(0, v_total_debt - v_paid);

  v_ap_status := CASE
    WHEN NEW.status = 'cancelled' THEN 'cancelled'
    WHEN v_remaining <= 0.01 AND v_total_debt > 0 THEN 'paid'
    WHEN v_paid > 0 THEN 'partial'
    ELSE 'pending'
  END;

  IF EXISTS (SELECT 1 FROM public.accounts_payable WHERE po_id = NEW.id) THEN
    UPDATE public.accounts_payable
    SET
      vendor_id = NEW.vendor_id,
      vendor_name = v_vendor_name,
      invoice_no = COALESCE(NEW.vendor_tax_invoice_no, NEW.po_no),
      invoice_date = COALESCE(NEW.tax_invoice_date, NEW.order_date),
      due_date = v_due_date,
      credit_days = v_credit_days,
      total_debt = v_total_debt,
      paid_amount = GREATEST(paid_amount, v_paid),
      remaining_amount = GREATEST(0, v_total_debt - GREATEST(paid_amount, v_paid)),
      status = CASE
        WHEN NEW.status = 'cancelled' THEN 'cancelled'
        WHEN GREATEST(0, v_total_debt - GREATEST(paid_amount, v_paid)) <= 0.01 AND v_total_debt > 0 THEN 'paid'
        WHEN GREATEST(paid_amount, v_paid) > 0 THEN 'partial'
        ELSE 'pending'
      END,
      updated_at = now()
    WHERE po_id = NEW.id;
  ELSIF NEW.status <> 'cancelled' THEN
    INSERT INTO public.accounts_payable (
      ap_no, po_id, vendor_id, vendor_name, invoice_no, invoice_date, due_date,
      credit_days, total_debt, paid_amount, remaining_amount, status, payment_method, alert_level, updated_at
    ) VALUES (
      'AP-' || COALESCE(NEW.po_no, LEFT(NEW.id::text, 8)),
      NEW.id,
      NEW.vendor_id,
      v_vendor_name,
      COALESCE(NEW.vendor_tax_invoice_no, NEW.po_no),
      COALESCE(NEW.tax_invoice_date, NEW.order_date),
      v_due_date,
      v_credit_days,
      v_total_debt,
      v_paid,
      v_remaining,
      v_ap_status,
      COALESCE(NEW.payment_channel_requested, 'โอนเงิน'),
      'normal',
      now()
    );
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."sync_po_to_accounts_payable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."tax_records_wht_filed_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
declare
  -- columns that may change on a filed row; everything else is locked
  v_free text[] := array['status', 'filed_at', 'filed_by', 'updated_at', 'include_e_signature'];
begin
  if tg_op = 'DELETE' then
    if old.tax_type like 'WHT%' and old.status = 'ยื่นภาษีแล้ว' then
      raise exception 'ภาษีหัก ณ ที่จ่าย % ยื่นแล้ว ลบไม่ได้ (รีเซ็ตเป็น "รอยื่นภาษี" ก่อน)', old.document_no;
    end if;
    return old;
  end if;

  if new.tax_type not like 'WHT%' and old.tax_type not like 'WHT%' then
    return new;
  end if;

  if old.status = 'ยื่นภาษีแล้ว' then
    if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
      raise exception 'ภาษีหัก ณ ที่จ่าย % ยื่นแล้ว แก้ไขไม่ได้ (รีเซ็ตเป็น "รอยื่นภาษี" ก่อน)', old.document_no;
    end if;
    if new.status = 'ยื่นภาษีแล้ว' then
      new.filed_at := coalesce(new.filed_at, old.filed_at, now());
    elsif new.status = 'รอยื่นภาษี' then
      new.filed_at := null;
      new.filed_by := null;
    else
      raise exception 'ภาษีหัก ณ ที่จ่าย % ยื่นแล้ว เปลี่ยนเป็น "%" ไม่ได้ (รีเซ็ตเป็น "รอยื่นภาษี" ก่อน)', old.document_no, new.status;
    end if;
  elsif new.status = 'ยื่นภาษีแล้ว' then
    new.filed_at := coalesce(new.filed_at, now());
    new.filed_by := coalesce(new.filed_by, auth.uid());
  else
    new.filed_at := null;
    new.filed_by := null;
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."tax_records_wht_filed_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."tax_records_wht_filed_stamp"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  if new.tax_type like 'WHT%' and new.status = 'ยื่นภาษีแล้ว' then
    new.filed_at := coalesce(new.filed_at, now());
    new.filed_by := coalesce(new.filed_by, auth.uid());
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."tax_records_wht_filed_stamp"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."tax_records_wht_payee_fill"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $_$
declare
  v_name text;
  v_tax text;
  v_branch text;
  v_addr text;
  v_post text;
  v_row_tax text;
begin
  if new.tax_type not like 'WHT%' then
    return new;
  end if;
  -- on update, act only when the row is being marked filed
  if tg_op = 'UPDATE' and not (new.status = 'ยื่นภาษีแล้ว' and old.status is distinct from new.status) then
    return new;
  end if;

  select c.company_name, c.tax_id, c.branch_code, c.address, c.postal_code into v_name, v_tax, v_branch, v_addr, v_post
    from contacts c where c.id = new.contact_id;
  if not found then
    select v.vendor_name, v.tax_id, null, v.address into v_name, v_tax, v_branch, v_addr
      from vendors v where v.id = new.contact_id;
  end if;
  -- labor and retention rows only carry a name: use it only when exactly one contact has it
  -- shortcut: name matching; add a contact picker to those forms if names collide
  if v_name is null and new.contact_id is null and nullif(btrim(new.party_name), '') is not null
     and (select count(*) from contacts c where btrim(c.company_name) = btrim(new.party_name)) = 1 then
    select c.id, c.company_name, c.tax_id, c.branch_code, c.address, c.postal_code into new.contact_id, v_name, v_tax, v_branch, v_addr, v_post
      from contacts c where btrim(c.company_name) = btrim(new.party_name);
  end if;

  -- the postal code is its own column; skip it when the address already ends with one
  if nullif(btrim(v_addr), '') is not null and nullif(btrim(v_post), '') is not null and btrim(v_addr) !~ '\d{5}$' then
    v_addr := btrim(v_addr) || ' ' || btrim(v_post);
  end if;
  v_tax := regexp_replace(coalesce(v_tax, ''), '\D', '', 'g');
  if v_tax !~ '^\d{13}$' or v_tax ~ '^0+$' then
    v_tax := null;
  end if;

  -- digits only, as resolveWhtRow reads the row
  v_row_tax := regexp_replace(coalesce(new.recipient_tax_id, ''), '\D', '', 'g');
  if v_row_tax !~ '^\d{13}$' or v_row_tax ~ '^0+$' then
    v_row_tax := null;
  end if;

  new.recipient_name := coalesce(nullif(btrim(new.recipient_name), ''), nullif(btrim(v_name), ''), nullif(btrim(new.party_name), ''));
  -- a placeholder on the row ('-', zeros) gives way to the contact's real tax id
  new.recipient_tax_id := coalesce(v_row_tax, v_tax, nullif(btrim(new.recipient_tax_id), ''));
  new.recipient_branch := coalesce(nullif(btrim(new.recipient_branch), ''), nullif(btrim(v_branch), ''));
  new.recipient_address := coalesce(nullif(btrim(new.recipient_address), ''), nullif(btrim(v_addr), ''));

  if tg_op = 'UPDATE' then
    new.payer_snapshot := (select to_jsonb(p) - 'id' - 'updated_at' - 'updated_by' from company_profile p limit 1);
  end if;
  return new;
end $_$;


ALTER FUNCTION "public"."tax_records_wht_payee_fill"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."trg_account_role_validate"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
declare v_acc public.chart_of_accounts%rowtype;
begin
  select * into v_acc from public.chart_of_accounts where id = new.account_id;
  if not found or coalesce(v_acc.is_active, true) = false then
    raise exception 'บัญชีที่เลือกถูกปิดใช้งาน หรือไม่พบบัญชี (%)', new.role_key;
  end if;
  if v_acc.account_category is distinct from new.required_category then
    raise exception 'บัญชี % ต้องอยู่ในหมวด % (%)', v_acc.account_code, new.required_category, new.role_key;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;


ALTER FUNCTION "public"."trg_account_role_validate"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."trg_coa_protect_role_accounts"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  if coalesce(new.is_active, true) = false and coalesce(old.is_active, true) = true then
    if exists (select 1 from public.accounting_account_roles where account_id = new.id)
       or exists (select 1 from public.company_payment_accounts where account_id = new.id and is_active) then
      raise exception 'ปิดบัญชี % ไม่ได้: ถูกใช้เป็นบัญชีตั้งค่าระบบ (บทบาทบัญชี/บัญชีรับจ่ายเงิน)', new.account_code;
    end if;
  end if;
  if new.account_category is distinct from old.account_category then
    if exists (select 1 from public.accounting_account_roles where account_id = new.id and required_category <> new.account_category)
       or (new.account_category <> 'Asset'
           and exists (select 1 from public.company_payment_accounts where account_id = new.id and is_active)) then
      raise exception 'เปลี่ยนหมวดบัญชี % ไม่ได้: ถูกใช้เป็นบัญชีตั้งค่าระบบ', new.account_code;
    end if;
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."trg_coa_protect_role_accounts"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."trg_payment_account_validate"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
declare v_acc public.chart_of_accounts%rowtype;
begin
  select * into v_acc from public.chart_of_accounts where id = new.account_id;
  if not found or coalesce(v_acc.is_active, true) = false then
    raise exception 'บัญชีรับจ่ายเงินถูกปิดใช้งาน หรือไม่พบบัญชี';
  end if;
  if v_acc.account_category <> 'Asset' then
    raise exception 'บัญชี % ต้องอยู่ในหมวด Asset', v_acc.account_code;
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."trg_payment_account_validate"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."unpost_module_jvs"("p_prefix" "text") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_n int;
begin
  if not public.can_write('accounting') then
    raise exception 'ไม่มีสิทธิ์ลงบัญชี' using errcode = '42501';
  end if;
  if coalesce(p_prefix, '') !~ '^[A-Z_]+:.+' then
    raise exception 'source prefix ไม่ถูกต้อง: %', p_prefix;
  end if;
  if exists (
    select 1 from public.tax_records t join public.journal_entries j on j.id = t.journal_entry_id
     where j.source_key like p_prefix || '%' and t.status = 'ยื่นภาษีแล้ว'
  ) then
    raise exception 'มีรายการภาษีที่ยื่นแล้ว ยกเลิกหรือลงบัญชีใหม่ไม่ได้';
  end if;
  delete from public.tax_records t using public.journal_entries j
   where j.id = t.journal_entry_id and j.source_key like p_prefix || '%';
  delete from public.journal_entries where source_key like p_prefix || '%';
  get diagnostics v_n = row_count;
  return v_n;
end $$;


ALTER FUNCTION "public"."unpost_module_jvs"("p_prefix" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_expense"("p_id" "uuid", "p_header" "jsonb", "p_items" "jsonb") RETURNS "public"."expenses"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  h jsonb := coalesce(p_header, '{}'::jsonb);
  v_exp expenses%rowtype;
  v_date date;
  v_tax_type text := coalesce(nullif(h->>'tax_type', ''), 'vat_excluded');
  v_vat_rate numeric := coalesce(nullif(h->>'vat_rate', '')::numeric, 7);
  v_discount numeric := coalesce(nullif(h->>'discount_amount', '')::numeric, 0);
  v_wht_rate numeric := coalesce(nullif(h->>'wht_rate', '')::numeric, 0);
  v_po_total numeric;
  v_sub numeric; v_vat numeric; v_total numeric; v_wht numeric;
begin
  select * into v_exp from expenses where id = p_id for update;
  if not found then raise exception 'ไม่พบใบค่าใช้จ่าย'; end if;
  v_date := coalesce(nullif(h->>'expense_date', '')::date, v_exp.expense_date);
  perform expense_check_role(v_exp.po_id is not null);
  if v_exp.status = 'ยกเลิก' then raise exception 'ใบค่าใช้จ่ายถูกยกเลิกแล้ว'; end if;
  if v_exp.is_legacy then raise exception 'เอกสารค่าใช้จ่ายเดิมแก้ไขผ่านหน้านี้ไม่ได้'; end if;
  if h ? 'po_id' and nullif(h->>'po_id', '')::uuid is distinct from v_exp.po_id then
    raise exception 'เปลี่ยน PO ของใบค่าใช้จ่ายไม่ได้';
  end if;
  -- old ExpenseFormModal rows (not legacy, no linked AP JV): their client JV would stay live next to a new one
  if v_exp.po_id is null and v_exp.journal_entry_id is null then
    raise exception 'EXP นี้ยังไม่ได้ตั้งเจ้าหนี้ แก้ไขผ่านหน้านี้ไม่ได้';
  end if;
  if expense_has_active_payment(v_exp.id, v_exp.po_id) then
    raise exception 'มีการชำระเงินแล้ว ต้องยกเลิกการชำระเงินก่อนแก้ไข';
  end if;
  if exists (select 1 from tax_records where journal_entry_id = v_exp.journal_entry_id and status = 'ยื่นภาษีแล้ว') then
    raise exception 'ภาษีซื้อของเอกสารนี้ยื่นแล้ว แก้ไขไม่ได้';
  end if;
  perform expense_check_header(h);
  perform sales_doc_check_items(p_items);

  select t.subtotal, t.vat_amount, t.total_amount, t.wht_amount into v_sub, v_vat, v_total, v_wht
  from sales_doc_totals(p_items, v_tax_type, v_vat_rate, v_discount, v_wht_rate) t;
  -- vat-override-096
  select o.subtotal, o.vat_amount, o.total_amount, o.wht_amount into v_sub, v_vat, v_total, v_wht
  from expense_vat_override(h, v_tax_type, v_sub, v_vat, v_total, v_wht, v_wht_rate) o;
  if v_total <= 0 then raise exception 'ยอดค่าใช้จ่ายต้องมากกว่า 0'; end if;

  if v_exp.po_id is not null then
    -- PO-linked (spec decision 5): parties, lines and amounts are the PO's; only account / WHT / notes / files change
    if (h ? 'vendor_id' and nullif(h->>'vendor_id', '')::uuid is distinct from v_exp.vendor_id)
       or (h ? 'contact_id' and nullif(h->>'contact_id', '')::uuid is distinct from v_exp.contact_id)
       or (h ? 'project_id' and nullif(h->>'project_id', '')::uuid is distinct from v_exp.project_id)
       or (h ? 'quotation_id' and nullif(h->>'quotation_id', '')::uuid is distinct from v_exp.quotation_id) then
      raise exception 'เปลี่ยนผู้จำหน่าย/โปรเจค/ใบเสนอราคาของ EXP ที่ผูก PO ไม่ได้';
    end if;
    if v_sub <> v_exp.subtotal or v_vat <> v_exp.vat_amount or v_total <> v_exp.total_amount
       or exists (
         select 1
         from (select e.ord::int as line_no, btrim(e.val->>'item_name') as n, round((e.val->>'quantity')::numeric, 2) as q,
                      round(coalesce((e.val->>'unit_price')::numeric, 0), 2) as p,
                      coalesce((e.val->>'discount_percent')::numeric, 0) as d
               from jsonb_array_elements(p_items) with ordinality as e(val, ord)) x
         full join (select line_no, item_name as n, quantity as q, unit_price as p, discount_percent as d
                    from expense_items where expense_id = p_id) y using (line_no)
         where x.n is distinct from y.n or x.q is distinct from y.q or x.p is distinct from y.p or x.d is distinct from y.d) then
      raise exception 'รายการและยอดของ EXP ที่ผูก PO แก้ไม่ได้ (แก้ที่ PO)';
    end if;
    h := h || jsonb_build_object('vendor_id', v_exp.vendor_id, 'contact_id', v_exp.contact_id,
                                 'project_id', v_exp.project_id, 'quotation_id', v_exp.quotation_id);

    select round(coalesce(nullif(grand_total, 0), total_amount, 0), 2) into v_po_total
    from purchase_orders where id = v_exp.po_id;
    if abs(v_total - coalesce(v_po_total, 0)) > 0.01 then
      raise exception 'ยอดรวมค่าใช้จ่าย (%) ต้องเท่ากับยอด PO (%)', v_total, v_po_total;
    end if;
  end if;

  update expenses set
    expense_date = v_date,
    due_date = nullif(h->>'due_date', '')::date,
    vendor_id = nullif(h->>'vendor_id', '')::uuid,
    contact_id = nullif(h->>'contact_id', '')::uuid,
    project_id = nullif(h->>'project_id', '')::uuid,
    quotation_id = nullif(h->>'quotation_id', '')::uuid,
    reference_no = nullif(btrim(h->>'reference_no'), ''),
    tax_type = v_tax_type,
    vat_rate = case when v_tax_type = 'vat_exempt' then 0 else v_vat_rate end,
    discount_amount = v_discount,
    wht_rate = v_wht_rate,
    wht_form = nullif(h->>'wht_form', ''),
    vendor_tax_invoice_no = nullif(btrim(h->>'vendor_tax_invoice_no'), ''),
    tax_invoice_date = nullif(h->>'tax_invoice_date', '')::date,
    expense_category = coalesce(nullif(btrim(h->>'expense_category'), ''), 'งานก่อสร้างและดำเนินงาน'),
    description = coalesce(nullif(btrim(h->>'description'), ''), btrim(p_items->0->>'item_name')),
    internal_note = nullif(h->>'internal_note', ''),
    attachment_keys = case when jsonb_typeof(h->'attachment_keys') = 'array' then h->'attachment_keys' else '[]'::jsonb end,
    evidence_keys = case when jsonb_typeof(h->'evidence_keys') = 'array' then h->'evidence_keys' else '[]'::jsonb end,
    expense_kind = coalesce(nullif(h->>'expense_kind', ''), 'general'),
    subtotal = v_sub, vat_amount = v_vat, wht_amount = v_wht, total_amount = v_total,
    updated_at = now()
  where id = p_id;

  perform expense_save_items(p_id, p_items);

  if v_exp.journal_entry_id is not null then
    perform sales_billing_void_journal(v_exp.journal_entry_id, null);
    update expenses set journal_entry_id = null where id = p_id;
  end if;
  if v_exp.po_id is null then
    perform expense_post_journal(p_id);
  end if;

  select * into v_exp from expenses where id = p_id;
  return v_exp;
end;
$$;


ALTER FUNCTION "public"."update_expense"("p_id" "uuid", "p_header" "jsonb", "p_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_purchase_order"("p_po_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_po purchase_orders%rowtype; v_poi purchase_order_items%rowtype; v_item jsonb; v_old jsonb;
  v_keep uuid[] := '{}'; v_id uuid; v_name text; v_unit text; v_qty numeric; v_price numeric;
  v_total numeric(15,2); v_open int; v_any boolean;
begin
  if not public.can_write('purchasing') /* can-write-080 */ then raise exception 'ไม่มีสิทธิ์แก้ไขใบสั่งซื้อ'; end if;
  select * into v_po from purchase_orders where id = p_po_id for update;
  if not found then raise exception 'ไม่พบใบสั่งซื้อ'; end if;
  if v_po.status = 'cancelled' then raise exception 'ใบสั่งซื้อที่ยกเลิกแล้วแก้ไขไม่ได้'; end if;
  if p_vendor_id is null then raise exception 'กรุณาเลือกผู้ขาย'; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception 'ต้องมีรายการอย่างน้อย 1 รายการ'; end if;

  v_old := _po_snapshot(p_po_id);

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_name := trim(coalesce(v_item->>'item_name', ''));
    v_unit := nullif(trim(coalesce(v_item->>'unit', '')), '');
    v_qty := (v_item->>'quantity')::numeric;
    v_price := (v_item->>'unit_price')::numeric;
    if v_name = '' then raise exception 'ชื่อรายการห้ามว่าง'; end if;
    if v_qty is null or v_qty <= 0 then raise exception 'จำนวนต้องมากกว่า 0'; end if;
    if v_price is null or v_price < 0 then raise exception 'ราคาต่อหน่วยไม่ถูกต้อง'; end if;

    if (v_item->>'id') is not null then
      select * into v_poi from purchase_order_items where id = (v_item->>'id')::uuid and po_id = p_po_id for update;
      if not found then raise exception 'มีรายการที่ไม่อยู่ในใบสั่งซื้อนี้'; end if;
      if v_poi.qty_received > 0 then
        if v_name <> v_poi.item_name or v_unit is distinct from v_poi.unit or v_price <> v_poi.unit_price then
          raise exception 'รายการ "%" รับของแล้ว แก้ได้เฉพาะจำนวน', v_poi.item_name;
        end if;
        if v_qty < v_poi.qty_received then
          raise exception 'จำนวนของ "%" ต่ำกว่าที่รับแล้ว (%)', v_poi.item_name, v_poi.qty_received;
        end if;
      end if;
      update purchase_order_items set item_name = v_name, quantity = v_qty, unit = v_unit, unit_price = v_price
      where id = v_poi.id;
      v_id := v_poi.id;
    else
      insert into purchase_order_items (po_id, item_name, quantity, unit, unit_price)
      values (p_po_id, v_name, v_qty, v_unit, v_price) returning id into v_id;
    end if;
    v_keep := array_append(v_keep, v_id);
  end loop;

  if exists (select 1 from purchase_order_items where po_id = p_po_id and id <> all(v_keep) and qty_received > 0) then
    raise exception 'ลบรายการที่รับของแล้วไม่ได้';
  end if;
  delete from purchase_order_items where po_id = p_po_id and id <> all(v_keep);

  select coalesce(sum(round(quantity * unit_price, 2)), 0) into v_total from purchase_order_items where po_id = p_po_id;
  select count(*) filter (where qty_received < quantity), bool_or(qty_received > 0)
    into v_open, v_any from purchase_order_items where po_id = p_po_id;

  update purchase_orders set vendor_id = p_vendor_id, total_amount = v_total,
    status = case when not coalesce(v_any, false) then 'open' when v_open = 0 then 'received' else 'partial' end,
    updated_by = auth.uid(), updated_at = now()
  where id = p_po_id;

  insert into purchase_audit_log (doc_type, doc_id, doc_no, action, old_data, new_data)
  values ('PO', p_po_id, v_po.po_no, 'update', v_old, _po_snapshot(p_po_id));
end $$;


ALTER FUNCTION "public"."update_purchase_order"("p_po_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_purchase_requisition"("p_pr_id" "uuid", "p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_pr purchase_requisitions%rowtype; v_old jsonb; v_item jsonb; v_id uuid; v_keep uuid[] := '{}';
begin
  if not public.can_write('purchasing') /* can-write-080 */ then raise exception 'ไม่มีสิทธิ์แก้ไขใบขอซื้อ'; end if;
  select * into v_pr from purchase_requisitions where id = p_pr_id for update;
  if not found then raise exception 'ไม่พบใบขอซื้อ'; end if;
  if v_pr.status = 'cancelled' then raise exception 'ใบขอซื้อที่ยกเลิกแล้วแก้ไขไม่ได้'; end if;
  if v_pr.status = 'ordered' and p_project_id is distinct from v_pr.project_id then
    raise exception 'เปลี่ยนโครงการไม่ได้ เพราะออกใบสั่งซื้อแล้ว';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception 'ต้องมีรายการอย่างน้อย 1 รายการ'; end if;

  v_old := _pr_snapshot(p_pr_id);
  update purchase_requisitions set project_id = p_project_id, notes = p_notes,
    updated_by = auth.uid(), updated_at = now() where id = p_pr_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    if coalesce(trim(v_item->>'item_name'), '') = '' then raise exception 'ชื่อรายการห้ามว่าง'; end if;
    v_id := nullif(v_item->>'id', '')::uuid;
    if v_id is not null then
      update purchase_requisition_items
      set item_name = trim(v_item->>'item_name'), quantity = (v_item->>'quantity')::numeric,
          unit = nullif(trim(coalesce(v_item->>'unit','')), ''), estimated_price = coalesce((v_item->>'estimated_price')::numeric, 0)
      where id = v_id and pr_id = p_pr_id and not (id = any(v_keep));
      -- an id of another PR, a deleted line or a repeat is saved as a new line
      if not found then v_id := null; end if;
    end if;
    if v_id is null then
      insert into purchase_requisition_items (pr_id, item_name, quantity, unit, estimated_price)
      values (p_pr_id, trim(v_item->>'item_name'), (v_item->>'quantity')::numeric,
              nullif(trim(coalesce(v_item->>'unit','')), ''), coalesce((v_item->>'estimated_price')::numeric, 0))
      returning id into v_id;
    end if;
    v_keep := v_keep || v_id;
  end loop;

  update purchase_order_items set pr_item_id = null
    where pr_item_id in (select id from purchase_requisition_items where pr_id = p_pr_id and not (id = any(v_keep)));
  delete from purchase_requisition_items where pr_id = p_pr_id and not (id = any(v_keep));

  insert into purchase_audit_log (doc_type, doc_id, doc_no, action, old_data, new_data)
  values ('PR', p_pr_id, v_pr.pr_no, 'update', v_old, _pr_snapshot(p_pr_id));
end $$;


ALTER FUNCTION "public"."update_purchase_requisition"("p_pr_id" "uuid", "p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."void_payment_preparation"("p_id" "uuid", "p_reason" "text") RETURNS "public"."payment_preparations"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_p payment_preparations%rowtype;
  v_pt record;
  v_exp_items int;
  v_exp_voided int := 0;
  v_direct_items int;
  v_direct_voided int := 0;
begin
  if auth.uid() is not null and coalesce(get_my_role(), '') not in ('admin', 'accounting', 'management') then
    raise exception 'ไม่มีสิทธิ์ยกเลิกใบเตรียมจ่าย';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'กรุณาระบุเหตุผลการยกเลิก';
  end if;

  select * into v_p from payment_preparations where id = p_id for update;
  if not found then
    raise exception 'ไม่พบใบเตรียมจ่าย';
  end if;
  if v_p.status = 'ยกเลิก' then
    raise exception 'ใบเตรียมจ่าย % ถูกยกเลิกแล้ว', v_p.pay_no;
  end if;

  if v_p.status = 'โอนจ่ายแล้ว' then
    select count(distinct expense_id), count(*) filter (where expense_id is null)
    into v_exp_items, v_direct_items
    from payment_preparation_items where payment_preparation_id = v_p.id;

    if exists (
      select 1
      from payment_transactions pt
      join tax_records t on t.journal_entry_id = pt.journal_entry_id
      where coalesce(pt.status, 'active') <> 'cancelled'
        and t.status = 'ยื่นภาษีแล้ว'
        and ((pt.document_type = 'PAY' and pt.document_id = v_p.id)
             or (pt.document_type = 'EXP' and pt.slip_reference_no = v_p.pay_no
                 and pt.document_id in (select expense_id from payment_preparation_items
                                        where payment_preparation_id = v_p.id and expense_id is not null)))
    ) then
      raise exception 'ภาษีหัก ณ ที่จ่ายของใบเตรียมจ่าย % ยื่นแล้ว ยกเลิกไม่ได้', v_p.pay_no;
    end if;

    for v_pt in
      select id from payment_transactions
      where document_type = 'EXP' and slip_reference_no = v_p.pay_no
        and coalesce(status, 'active') <> 'cancelled'
        and document_id in (select expense_id from payment_preparation_items
                            where payment_preparation_id = v_p.id and expense_id is not null)
      order by created_at, id
    loop
      -- pay-prep-guard-099
      perform set_config('app.voiding_pay_prep', v_p.pay_no, true);
      perform cancel_expense_payment(v_pt.id, 'ยกเลิกใบเตรียมจ่าย ' || v_p.pay_no || ': ' || btrim(p_reason));
      v_exp_voided := v_exp_voided + 1;
    end loop;
    -- หนึ่ง EXP จ่ายได้หลาย PV จึงต้องไม่น้อยกว่าจำนวน EXP ที่ไม่ซ้ำ (ไม่ใช้ <> เหมือน 075)
    if v_exp_voided < v_exp_items then
      raise exception 'ข้อมูลการจ่ายของรายการ EXP ในใบ % ไม่ครบ (มี % EXP พบการจ่าย % รายการ) ตรวจสอบก่อนยกเลิก', v_p.pay_no, v_exp_items, v_exp_voided;
    end if;

    for v_pt in
      select id, journal_entry_id from payment_transactions
      where document_type = 'PAY' and document_id = v_p.id and coalesce(status, 'active') <> 'cancelled'
      for update
    loop
      if v_pt.journal_entry_id is null then
        raise exception 'การจ่ายของใบ % ไม่มีรายการบัญชี (JV) ผูกอยู่ ตรวจสอบก่อนยกเลิก', v_p.pay_no;
      end if;
      perform sales_billing_void_journal(v_pt.journal_entry_id, null);
      update payment_transactions
      set status = 'cancelled', cancelled_at = now(),
          cancel_reason = 'ยกเลิกใบเตรียมจ่าย ' || v_p.pay_no || ': ' || btrim(p_reason)
      where id = v_pt.id;
      v_direct_voided := v_direct_voided + 1;
    end loop;
    if (v_direct_items > 0) <> (v_direct_voided > 0) then
      raise exception 'ข้อมูลการจ่ายตรงของใบ % ไม่ครบ ตรวจสอบก่อนยกเลิก', v_p.pay_no;
    end if;
  end if;

  update payment_preparations
  set status = 'ยกเลิก', cancelled_at = now(), cancel_reason = btrim(p_reason), updated_at = now()
  where id = v_p.id
  returning * into v_p;

  return v_p;
end;
$$;


ALTER FUNCTION "public"."void_payment_preparation"("p_id" "uuid", "p_reason" "text") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."accounting_account_roles" (
    "role_key" "text" NOT NULL,
    "label" "text" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "required_category" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_by" "uuid",
    CONSTRAINT "accounting_account_roles_required_category_check" CHECK (("required_category" = ANY (ARRAY['Asset'::"text", 'Liability'::"text", 'Equity'::"text", 'Revenue'::"text", 'Expense'::"text"])))
);


ALTER TABLE "public"."accounting_account_roles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."accounts_payable" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "ap_no" "text" NOT NULL,
    "po_id" "uuid",
    "vendor_id" "uuid",
    "vendor_name" "text" NOT NULL,
    "invoice_no" "text",
    "invoice_date" "date",
    "due_date" "date" NOT NULL,
    "total_debt" numeric(15,2) DEFAULT 0 NOT NULL,
    "paid_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "remaining_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'pending'::"text",
    "payment_method" "text" DEFAULT 'โอนเงิน'::"text",
    "alert_level" "text" DEFAULT 'normal'::"text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "credit_days" integer DEFAULT 30,
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "po_no" "text"
);


ALTER TABLE "public"."accounts_payable" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."asset_categories" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "useful_life_years" numeric(6,2) DEFAULT 5 NOT NULL,
    "depreciation_rate" numeric(6,2) DEFAULT 20 NOT NULL,
    "asset_account_code" "text" DEFAULT '1520-01'::"text" NOT NULL,
    "depreciation_account_code" "text" DEFAULT '5240-01'::"text" NOT NULL,
    "accum_depr_account_code" "text" DEFAULT '1590-01'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "name_en" "text",
    "depreciate_enabled" boolean DEFAULT true
);


ALTER TABLE "public"."asset_categories" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."asset_depreciation_postings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "posting_no" "text" NOT NULL,
    "period_start" "date" NOT NULL,
    "period_end" "date" NOT NULL,
    "total_depreciation" numeric(15,2) DEFAULT 0 NOT NULL,
    "asset_count" integer DEFAULT 0 NOT NULL,
    "journal_entry_id" "uuid",
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"(),
    "status" "text" DEFAULT 'posted'::"text"
);


ALTER TABLE "public"."asset_depreciation_postings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."attendance_records" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "emp_id" "uuid",
    "emp_name" "text" NOT NULL,
    "work_date" "date" NOT NULL,
    "check_in_time" "text",
    "check_out_time" "text",
    "gps_location" "text",
    "ot_hours" numeric(5,2) DEFAULT 0,
    "status" "text" DEFAULT 'normal'::"text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "check_in_at" timestamp with time zone,
    "check_out_at" timestamp with time zone,
    "check_out_gps" "text",
    "photo_url" "text",
    "ot_status" "text" DEFAULT 'none'::"text" NOT NULL,
    "ot_approved_by" "text",
    "ot_approved_at" timestamp with time zone,
    "ot_reject_reason" "text"
);


ALTER TABLE "public"."attendance_records" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."boq_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "boq_id" "uuid" NOT NULL,
    "category" "text" DEFAULT 'แผงโซล่าเซลล์'::"text" NOT NULL,
    "item_code" "text",
    "item_name" "text" NOT NULL,
    "description" "text",
    "quantity" numeric(12,2) DEFAULT 1 NOT NULL,
    "unit" "text" DEFAULT 'ชุด'::"text",
    "material_unit_cost" numeric(15,2) DEFAULT 0,
    "labor_unit_cost" numeric(15,2) DEFAULT 0,
    "total_material_cost" numeric(15,2) DEFAULT 0,
    "total_labor_cost" numeric(15,2) DEFAULT 0,
    "total_amount" numeric(15,2) DEFAULT 0,
    "sort_order" integer DEFAULT 0,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."boq_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."boqs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "boq_no" "text" NOT NULL,
    "title" "text" NOT NULL,
    "project_id" "uuid",
    "customer_name" "text",
    "system_size_kwp" numeric(10,2) DEFAULT 0,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "total_material_cost" numeric(15,2) DEFAULT 0,
    "total_labor_cost" numeric(15,2) DEFAULT 0,
    "total_cost" numeric(15,2) DEFAULT 0,
    "markup_percent" numeric(5,2) DEFAULT 15.00,
    "markup_amount" numeric(15,2) DEFAULT 0,
    "grand_total" numeric(15,2) DEFAULT 0,
    "notes" "text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."boqs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."chart_of_accounts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "account_code" "text" NOT NULL,
    "account_name" "text",
    "account_type" "text",
    "account_name_th" "text",
    "account_name_en" "text",
    "account_category" "text",
    "is_system_default" boolean DEFAULT false,
    "is_active" boolean DEFAULT true
);


ALTER TABLE "public"."chart_of_accounts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."company_assets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "asset_code" "text" NOT NULL,
    "asset_name" "text" NOT NULL,
    "category" "text" NOT NULL,
    "serial_no" "text",
    "assigned_to" "text",
    "purchase_date" "date",
    "purchase_cost" numeric(15,2),
    "status" "text" DEFAULT 'in_use'::"text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "category_id" "uuid",
    "start_use_date" "date",
    "salvage_value" numeric(15,2) DEFAULT 1,
    "useful_life_years" numeric(6,2) DEFAULT 5,
    "depreciation_rate" numeric(6,2) DEFAULT 20,
    "brought_forward_depreciation" numeric(15,2) DEFAULT 0,
    "warranty_expiry_date" "date",
    "location" "text",
    "source_type" "text" DEFAULT 'opening_balance'::"text",
    "source_expense_id" "uuid",
    "asset_account_code" "text" DEFAULT '1520-01'::"text",
    "depreciation_account_code" "text" DEFAULT '5240-01'::"text",
    "accum_depr_account_code" "text" DEFAULT '1590-01'::"text",
    "description" "text",
    "quantity" numeric(15,2) DEFAULT 1,
    "unit" "text" DEFAULT 'เครื่อง'::"text",
    "depreciate_enabled" boolean DEFAULT true,
    "brought_forward_date" "date",
    "vendor_name" "text",
    "notes" "text",
    "image_url" "text",
    "attachments" "jsonb" DEFAULT '[]'::"jsonb"
);


ALTER TABLE "public"."company_assets" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."company_payment_accounts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "account_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "display_name" "text" NOT NULL,
    "bank_name" "text",
    "account_no" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "company_payment_accounts_kind_check" CHECK (("kind" = ANY (ARRAY['cash'::"text", 'bank'::"text"])))
);


ALTER TABLE "public"."company_payment_accounts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."company_profile" (
    "id" boolean DEFAULT true NOT NULL,
    "name" "text" DEFAULT ''::"text" NOT NULL,
    "tax_id" "text" DEFAULT ''::"text" NOT NULL,
    "branch_code" "text" DEFAULT '00000'::"text" NOT NULL,
    "address" "text" DEFAULT ''::"text" NOT NULL,
    "postcode" "text" DEFAULT ''::"text" NOT NULL,
    "phone" "text" DEFAULT ''::"text" NOT NULL,
    "signer_name" "text" DEFAULT ''::"text" NOT NULL,
    "signature_key" "text",
    "stamp_key" "text",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_by" "uuid" DEFAULT "auth"."uid"(),
    CONSTRAINT "company_profile_branch_code_check" CHECK (("branch_code" ~ '^\d{5}$'::"text")),
    CONSTRAINT "company_profile_id_check" CHECK ("id"),
    CONSTRAINT "company_profile_tax_id_check" CHECK ((("tax_id" = ''::"text") OR ("tax_id" ~ '^\d{13}$'::"text")))
);
ALTER TABLE ONLY "public"."company_profile" ALTER COLUMN "id" SET (pg_attver=16894678744);
ALTER TABLE ONLY "public"."company_profile" ALTER COLUMN "name" SET (pg_attver=16894678744);
ALTER TABLE ONLY "public"."company_profile" ALTER COLUMN "tax_id" SET (pg_attver=16894678744);
ALTER TABLE ONLY "public"."company_profile" ALTER COLUMN "branch_code" SET (pg_attver=16894678744);
ALTER TABLE ONLY "public"."company_profile" ALTER COLUMN "address" SET (pg_attver=16894678744);
ALTER TABLE ONLY "public"."company_profile" ALTER COLUMN "postcode" SET (pg_attver=16894678744);
ALTER TABLE ONLY "public"."company_profile" ALTER COLUMN "phone" SET (pg_attver=16894678744);
ALTER TABLE ONLY "public"."company_profile" ALTER COLUMN "signer_name" SET (pg_attver=16894678744);
ALTER TABLE ONLY "public"."company_profile" ALTER COLUMN "signature_key" SET (pg_attver=16894678744);
ALTER TABLE ONLY "public"."company_profile" ALTER COLUMN "stamp_key" SET (pg_attver=16894678744);
ALTER TABLE ONLY "public"."company_profile" ALTER COLUMN "updated_at" SET (pg_attver=16894678744);
ALTER TABLE ONLY "public"."company_profile" ALTER COLUMN "updated_by" SET (pg_attver=16894678744);


ALTER TABLE "public"."company_profile" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."contact_attachments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "contact_id" "uuid" NOT NULL,
    "file_name" "text" NOT NULL,
    "file_url" "text" NOT NULL,
    "file_type" "text" DEFAULT 'document'::"text",
    "file_size" "text",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."contact_attachments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."contact_bank_accounts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "contact_id" "uuid" NOT NULL,
    "bank_name" "text" NOT NULL,
    "account_name" "text" NOT NULL,
    "account_number" "text" NOT NULL,
    "branch_name" "text",
    "account_type" "text" DEFAULT 'savings'::"text",
    "qr_code_url" "text",
    "is_international" boolean DEFAULT false,
    "swift_code" "text",
    "bank_address" "text",
    "is_default" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."contact_bank_accounts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."contacts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "contact_code" "text" NOT NULL,
    "contact_type" "text" DEFAULT 'both'::"text" NOT NULL,
    "company_name" "text" NOT NULL,
    "branch_code" "text" DEFAULT '00000'::"text",
    "tax_id" "text",
    "contact_person" "text",
    "phone" "text",
    "email" "text",
    "address" "text",
    "is_active" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "bank_name" "text",
    "bank_account_no" "text",
    "bank_account_name" "text",
    "promptpay_no" "text",
    "entity_type" "text" DEFAULT 'corporate'::"text",
    "is_customer" boolean DEFAULT false,
    "is_vendor" boolean DEFAULT false,
    "business_name" "text",
    "branch_type" "text" DEFAULT 'head_office'::"text",
    "location_type" "text" DEFAULT 'thailand'::"text",
    "registered_address" "text",
    "postal_code" "text",
    "shipping_address" "text",
    "office_phone" "text",
    "fax" "text",
    "website" "text",
    "contact_person_name" "text",
    "contact_person_email" "text",
    "contact_person_mobile" "text",
    "credit_days" integer DEFAULT 30,
    "notes" "text",
    CONSTRAINT "contacts_contact_type_check" CHECK (("contact_type" = ANY (ARRAY['customer'::"text", 'vendor'::"text", 'both'::"text"])))
);


ALTER TABLE "public"."contacts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."credit_notes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "cn_no" "text" NOT NULL,
    "invoice_id" "uuid",
    "quotation_id" "uuid",
    "customer_id" "uuid",
    "contact_id" "uuid",
    "project_id" "uuid",
    "issue_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "mode" "text" DEFAULT 'goods'::"text" NOT NULL,
    "return_scope" "text" DEFAULT 'all'::"text" NOT NULL,
    "reason" "text",
    "refund_method" "text" DEFAULT 'ar'::"text" NOT NULL,
    "subtotal" numeric(15,2) DEFAULT 0 NOT NULL,
    "vat_rate" numeric(5,2) DEFAULT 7 NOT NULL,
    "vat_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "total_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "journal_entry_id" "uuid",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "tax_receipt_id" "uuid",
    "status" "text" DEFAULT 'ออกแล้ว'::"text" NOT NULL,
    "cancelled_at" timestamp with time zone,
    "cancel_reason" "text"
);


ALTER TABLE "public"."credit_notes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."customers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "customer_code" "text",
    "customer_name" "text" NOT NULL,
    "tax_id" "text",
    "branch_type" "text" DEFAULT 'head_office'::"text",
    "branch_no" "text" DEFAULT '00000'::"text",
    "address" "text",
    "postal_code" "text",
    "contact_person" "text",
    "phone" "text",
    "email" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "company_name" "text",
    "contact_name" "text"
);


ALTER TABLE "public"."customers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."daily_labor_lines" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "sheet_id" "uuid" NOT NULL,
    "seq" integer NOT NULL,
    "worker_name" "text" NOT NULL,
    "project_id" "uuid",
    "start_date" "date" NOT NULL,
    "end_date" "date" NOT NULL,
    "days" numeric(6,2),
    "daily_rate" numeric(15,2) NOT NULL,
    "amount" numeric(15,2) NOT NULL,
    "pay_via_lead" boolean DEFAULT false NOT NULL,
    "note" "text",
    CONSTRAINT "daily_labor_lines_check" CHECK (("end_date" >= "start_date")),
    CONSTRAINT "daily_labor_lines_daily_rate_check" CHECK (("daily_rate" > (0)::numeric))
);


ALTER TABLE "public"."daily_labor_lines" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."daily_labor_sheets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "title" "text" NOT NULL,
    "lead_name" "text",
    "lead_bank_name" "text",
    "lead_bank_account_no" "text",
    "notes" "text",
    "status" "text" DEFAULT 'ร่าง'::"text" NOT NULL,
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "wht_rate" numeric(5,2) DEFAULT 0 NOT NULL,
    "paid_date" "date",
    CONSTRAINT "daily_labor_sheets_status_check" CHECK (("status" = ANY (ARRAY['ร่าง'::"text", 'จ่ายแล้ว'::"text", 'ยกเลิก'::"text"]))),
    CONSTRAINT "daily_labor_sheets_wht_rate_check" CHECK (("wht_rate" = ANY (ARRAY[(0)::numeric, (1)::numeric, (3)::numeric])))
);


ALTER TABLE "public"."daily_labor_sheets" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."delivery_note_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."delivery_note_seq" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."delivery_notes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "dn_no" "text" DEFAULT ((('DN-'::"text" || "to_char"("now"(), 'YYMM'::"text")) || '-'::"text") || "lpad"(("nextval"('"public"."delivery_note_seq"'::"regclass"))::"text", 4, '0'::"text")) NOT NULL,
    "quotation_id" "uuid" NOT NULL,
    "project_id" "uuid",
    "delivery_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "customer_name" "text",
    "delivery_address" "text",
    "receiver_name" "text",
    "items" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "notes" "text",
    "status" "text" DEFAULT 'ออกแล้ว'::"text" NOT NULL,
    "cancel_reason" "text",
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "delivery_notes_items_check" CHECK (("jsonb_typeof"("items") = 'array'::"text")),
    CONSTRAINT "delivery_notes_status_check" CHECK (("status" = ANY (ARRAY['ออกแล้ว'::"text", 'ยกเลิก'::"text"])))
);


ALTER TABLE "public"."delivery_notes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."doc_sequences" (
    "prefix" "text" NOT NULL,
    "doc_year" integer NOT NULL,
    "last_no" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."doc_sequences" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."doc_sequences_monthly" (
    "prefix" "text" NOT NULL,
    "ym" "text" NOT NULL,
    "last_no" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."doc_sequences_monthly" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_documents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "emp_id" "uuid" NOT NULL,
    "doc_type" "text" DEFAULT 'general'::"text" NOT NULL,
    "doc_name" "text" NOT NULL,
    "file_url" "text" NOT NULL,
    "uploaded_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."employee_documents" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employee_history" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "emp_id" "uuid" NOT NULL,
    "change_type" "text" DEFAULT 'update'::"text" NOT NULL,
    "old_department" "text",
    "new_department" "text",
    "old_position" "text",
    "new_position" "text",
    "old_salary" numeric(14,2),
    "new_salary" numeric(14,2),
    "old_status" "text",
    "new_status" "text",
    "effective_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."employee_history" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."employees" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "emp_code" "text" NOT NULL,
    "full_name" "text" NOT NULL,
    "department" "text" NOT NULL,
    "position" "text" NOT NULL,
    "salary" numeric(15,2) DEFAULT 0,
    "phone" "text",
    "start_date" "date",
    "status" "text" DEFAULT 'active'::"text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "email" "text",
    "id_card_no" "text",
    "bank_name" "text",
    "bank_account_no" "text",
    "manager_id" "uuid",
    "profile_id" "uuid",
    "annual_leave_quota" numeric(4,1) DEFAULT 6 NOT NULL,
    "sick_leave_quota" numeric(4,1) DEFAULT 30 NOT NULL,
    "personal_leave_quota" numeric(4,1) DEFAULT 3 NOT NULL,
    "avatar_url" "text",
    "address" "text"
);
ALTER TABLE ONLY "public"."employees" ALTER COLUMN "address" SET (pg_attver=17381196128);


ALTER TABLE "public"."employees" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."expense_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "expense_id" "uuid" NOT NULL,
    "line_no" integer NOT NULL,
    "item_name" "text" NOT NULL,
    "quantity" numeric(12,2) DEFAULT 1 NOT NULL,
    "unit" "text",
    "unit_price" numeric(15,2) DEFAULT 0 NOT NULL,
    "discount_percent" numeric(5,2) DEFAULT 0 NOT NULL,
    "line_total" numeric(15,2) DEFAULT 0 NOT NULL,
    "account_code" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "expense_items_discount_percent_check" CHECK ((("discount_percent" >= (0)::numeric) AND ("discount_percent" <= (100)::numeric))),
    CONSTRAINT "expense_items_quantity_check" CHECK (("quantity" > (0)::numeric)),
    CONSTRAINT "expense_items_unit_price_check" CHECK (("unit_price" >= (0)::numeric))
);


ALTER TABLE "public"."expense_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."expense_payment_schedules" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "expense_id" "uuid" NOT NULL,
    "seq" integer NOT NULL,
    "due_date" "date" NOT NULL,
    "amount" numeric(15,2) NOT NULL,
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "expense_payment_schedules_amount_check" CHECK (("amount" > (0)::numeric))
);


ALTER TABLE "public"."expense_payment_schedules" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."expenses_with_payment" WITH ("security_invoker"='true') AS
 SELECT "e"."id",
    "e"."expense_no",
    "e"."vendor_id",
    "e"."contact_id",
    "e"."project_id",
    "e"."expense_date",
    "e"."due_date",
    "e"."expense_category",
    "e"."account_code",
    "e"."description",
    "e"."payment_method",
    "e"."subtotal",
    "e"."vat_rate",
    "e"."vat_amount",
    "e"."wht_rate",
    "e"."wht_amount",
    "e"."total_amount",
    "e"."vendor_tax_invoice_no",
    "e"."tax_invoice_date",
    "e"."is_asset",
    "e"."accounting_status",
    "e"."status",
    "e"."approved_by",
    "e"."approved_at",
    "e"."created_by",
    "e"."created_at",
    "e"."updated_at",
    "e"."payment_source",
    "e"."company_bank_account",
    "e"."advance_payer_type",
    "e"."advance_payer_name",
    "e"."reimbursement_status",
    "e"."reimbursement_date",
    "e"."reimbursement_payment_id",
    "e"."po_id",
    "e"."quotation_id",
    "e"."reference_no",
    "e"."tax_type",
    "e"."discount_amount",
    "e"."wht_form",
    "e"."attachment_keys",
    "e"."evidence_keys",
    "e"."internal_note",
    "e"."expense_kind",
    "e"."journal_entry_id",
    "e"."cancelled_at",
    "e"."cancel_reason",
    "e"."is_legacy",
    "p"."paid" AS "paid_amount",
    (
        CASE
            WHEN (("e"."status" = 'ยกเลิก'::"text") OR ("e"."is_legacy" AND ("e"."status" = ANY (ARRAY['จ่ายเงินแล้ว'::"text", 'รอคืนเงินสำรองจ่าย'::"text"])))) THEN (0)::numeric
            ELSE GREATEST((COALESCE("e"."total_amount", (0)::numeric) - "p"."paid"), (0)::numeric)
        END)::numeric(15,2) AS "remaining_amount",
        CASE
            WHEN ("e"."status" = 'ยกเลิก'::"text") THEN 'ยกเลิก'::"text"
            WHEN "e"."is_legacy" THEN
            CASE
                WHEN ("e"."status" = ANY (ARRAY['จ่ายเงินแล้ว'::"text", 'รอคืนเงินสำรองจ่าย'::"text"])) THEN 'ชำระเงินแล้ว'::"text"
                ELSE 'รอชำระเงิน'::"text"
            END
            WHEN ("p"."paid" <= (0)::numeric) THEN 'รอชำระเงิน'::"text"
            WHEN ("p"."paid" >= (COALESCE("e"."total_amount", (0)::numeric) - 0.005)) THEN 'ชำระเงินแล้ว'::"text"
            ELSE 'ชำระบางส่วน'::"text"
        END AS "pay_status"
   FROM ("public"."expenses" "e"
     CROSS JOIN LATERAL ( SELECT (COALESCE("sum"((COALESCE("pt"."amount_paid", (0)::numeric) + COALESCE("pt"."wht_amount", (0)::numeric))), (0)::numeric))::numeric(15,2) AS "paid"
           FROM "public"."payment_transactions" "pt"
          WHERE ((COALESCE("pt"."status", 'active'::"text") <> 'cancelled'::"text") AND ((("pt"."document_type" = 'EXP'::"text") AND ("pt"."document_id" = "e"."id")) OR (("e"."po_id" IS NOT NULL) AND ("pt"."document_id" = "e"."po_id") AND ("pt"."document_type" = ANY (ARRAY['PO'::"text", 'EXP'::"text"])))))) "p");


ALTER VIEW "public"."expenses_with_payment" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."fleet_card_expenses" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "slip_no" "text",
    "vehicle_plate" "text" NOT NULL,
    "driver_name" "text" NOT NULL,
    "project_id" "uuid",
    "transaction_date" "date" NOT NULL,
    "fuel_type" "text" DEFAULT 'ดีเซล B7'::"text",
    "liters" numeric(10,2),
    "amount" numeric(15,2) NOT NULL,
    "station_name" "text" DEFAULT 'ปตท. แก่งคอย'::"text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "card_holder" "text",
    "division" "text",
    "site_name" "text",
    "paid_date" "date",
    "vat_claim" boolean DEFAULT false NOT NULL,
    CONSTRAINT "fleet_card_expenses_division_check" CHECK ((("division" IS NULL) OR ("division" = ANY (ARRAY['โยธา'::"text", 'โซล่าเซลล์'::"text", 'ออฟฟิศ'::"text"]))))
);


ALTER TABLE "public"."fleet_card_expenses" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."fleet_vehicles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "plate" "text" NOT NULL,
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."fleet_vehicles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."goods_receipt_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "grn_id" "uuid" NOT NULL,
    "po_item_id" "uuid" NOT NULL,
    "qty_received" numeric(12,2) NOT NULL,
    "unit_cost" numeric(15,2) DEFAULT 0
);


ALTER TABLE "public"."goods_receipt_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."goods_receipts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "grn_no" "text" NOT NULL,
    "po_id" "uuid" NOT NULL,
    "received_date" "date" NOT NULL,
    "received_by" "uuid",
    "journal_entry_id" "uuid",
    "attachments" "jsonb" DEFAULT '[]'::"jsonb",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "accounting_status" "text" DEFAULT 'รอดำเนินการ'::"text"
);


ALTER TABLE "public"."goods_receipts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."hr_departments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "dept_code" "text" NOT NULL,
    "dept_name" "text" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."hr_departments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."internal_expense_categories" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "label" "text" NOT NULL,
    "account_code" "text" DEFAULT '5270-01'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."internal_expense_categories" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."inventory_item_code_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."inventory_item_code_seq" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."inventory_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "item_code" "text" DEFAULT ('ITM-'::"text" || "lpad"(("nextval"('"public"."inventory_item_code_seq"'::"regclass"))::"text", 5, '0'::"text")) NOT NULL,
    "item_name" "text" NOT NULL,
    "unit" "text",
    "reorder_point" numeric(12,2) DEFAULT 0,
    "category_id" "uuid",
    "qty_on_hand" numeric(12,2) DEFAULT 0 NOT NULL,
    "avg_unit_cost" numeric(15,2) DEFAULT 0 NOT NULL,
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_by" "uuid",
    "updated_at" timestamp with time zone,
    "image_url" "text"
);


ALTER TABLE "public"."inventory_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."inventory_stock" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "item_id" "uuid" NOT NULL,
    "project_id" "uuid",
    "qty_on_hand" numeric(12,2) DEFAULT 0 NOT NULL,
    "avg_unit_cost" numeric(15,2) DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."inventory_stock" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."item_categories" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "code_prefix" "text"
);


ALTER TABLE "public"."item_categories" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."journal_entries" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "entry_no" "text" NOT NULL,
    "entry_date" "date" NOT NULL,
    "description" "text",
    "project_id" "uuid",
    "source_module" "text" DEFAULT 'manual'::"text",
    "source_ref" "text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "accounting_status" "text" DEFAULT 'รอดำเนินการ'::"text",
    "reference_type" "text" DEFAULT 'MANUAL'::"text",
    "reference_id" "uuid",
    "approved_by" "uuid",
    "approved_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "source_key" "text",
    CONSTRAINT "journal_entries_reference_type_check" CHECK (("reference_type" = ANY (ARRAY['INV'::"text", 'RC'::"text", 'RI'::"text", 'EXP'::"text", 'PAY'::"text", 'MANUAL'::"text", 'ISS'::"text", 'ADJ'::"text", 'PAY_PAYROLL'::"text", 'CN'::"text"]))),
    CONSTRAINT "journal_entries_source_module_check" CHECK (("source_module" = ANY (ARRAY['manual'::"text", 'purchasing'::"text", 'store'::"text", 'hr'::"text"])))
);


ALTER TABLE "public"."journal_entries" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."journal_entry_lines" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "journal_entry_id" "uuid",
    "account_id" "uuid",
    "debit" numeric(15,2) DEFAULT 0,
    "credit" numeric(15,2) DEFAULT 0,
    "contact_id" "uuid",
    "line_description" "text",
    "line_desc" "text",
    CONSTRAINT "journal_entry_lines_one_side_positive" CHECK (((("debit" > (0)::numeric) AND ("credit" = (0)::numeric)) OR (("credit" > (0)::numeric) AND ("debit" = (0)::numeric))))
);


ALTER TABLE "public"."journal_entry_lines" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."journal_no_sequences" (
    "prefix" "text" NOT NULL,
    "ym" "text" NOT NULL,
    "last_no" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."journal_no_sequences" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."leave_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "emp_id" "uuid",
    "emp_name" "text" NOT NULL,
    "leave_type" "text" NOT NULL,
    "start_date" "date" NOT NULL,
    "end_date" "date" NOT NULL,
    "days" numeric(4,1) DEFAULT 1,
    "reason" "text",
    "status" "text" DEFAULT 'approved'::"text",
    "approver" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "manager_approved_by" "text",
    "manager_approved_at" timestamp with time zone,
    "approved_by" "text",
    "approved_at" timestamp with time zone,
    "reject_reason" "text",
    "attachment_url" "text"
);


ALTER TABLE "public"."leave_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payment_preparation_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "payment_preparation_id" "uuid" NOT NULL,
    "expense_id" "uuid",
    "seq" integer DEFAULT 1 NOT NULL,
    "description" "text" NOT NULL,
    "account_code" "text" DEFAULT '2110-01'::"text",
    "vendor_name" "text",
    "bank_name" "text",
    "bank_account_no" "text",
    "gross_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "wht_rate" numeric(5,2) DEFAULT 0 NOT NULL,
    "wht_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "net_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "quantity" numeric(15,2) DEFAULT 1 NOT NULL,
    "unit" "text",
    "unit_price" numeric(15,2) DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."payment_preparation_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payroll_entries" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "run_code" "text" NOT NULL,
    "pay_period_start" "date" NOT NULL,
    "pay_period_end" "date" NOT NULL,
    "pay_date" "date" NOT NULL,
    "emp_id" "uuid",
    "emp_name" "text",
    "department" "text",
    "project_id" "uuid",
    "base_salary" numeric(14,2) DEFAULT 0 NOT NULL,
    "ot_hours" numeric(8,2) DEFAULT 0 NOT NULL,
    "ot_rate" numeric(14,2) DEFAULT 0 NOT NULL,
    "ot_amount" numeric(14,2) GENERATED ALWAYS AS (("ot_hours" * "ot_rate")) STORED,
    "ssf_employee" numeric(14,2) DEFAULT 0 NOT NULL,
    "ssf_employer" numeric(14,2) DEFAULT 0 NOT NULL,
    "wht_amount" numeric(14,2) DEFAULT 0 NOT NULL,
    "net_pay" numeric(14,2) DEFAULT 0 NOT NULL,
    "gross_pay" numeric(14,2) DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "expense_id" "uuid",
    "journal_entry_id" "uuid",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "diligence_bonus" numeric(14,2) DEFAULT 0 NOT NULL,
    "commission" numeric(14,2) DEFAULT 0 NOT NULL,
    CONSTRAINT "payroll_entries_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'approved'::"text", 'paid'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."payroll_entries" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."policy_backup_080" (
    "tablename" "name",
    "policyname" "name",
    "permissive" "text",
    "roles" "name"[],
    "cmd" "text",
    "qual" "text" COLLATE "pg_catalog"."C",
    "with_check" "text" COLLATE "pg_catalog"."C"
);


ALTER TABLE "public"."policy_backup_080" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "full_name" "text" DEFAULT ''::"text" NOT NULL,
    "role" "text" DEFAULT 'store'::"text" NOT NULL,
    "is_active" boolean DEFAULT false NOT NULL,
    CONSTRAINT "profiles_role_check" CHECK (("role" = ANY (ARRAY['admin'::"text", 'accounting'::"text", 'purchasing'::"text", 'store'::"text", 'hr'::"text", 'management'::"text"])))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."project_budget_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "project_id" "uuid" NOT NULL,
    "category" "text" NOT NULL,
    "budgeted_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "item_code" "text",
    "item_name" "text",
    "quantity" numeric(12,2) DEFAULT 1,
    "unit" "text" DEFAULT 'รายการ'::"text",
    "unit_cost" numeric(15,2) DEFAULT 0,
    "actual_spent" numeric(15,2) DEFAULT 0,
    "po_ref" "text",
    CONSTRAINT "project_budget_items_budgeted_amount_check" CHECK (("budgeted_amount" >= (0)::numeric))
);


ALTER TABLE "public"."project_budget_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."projects" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "project_code" "text" NOT NULL,
    "project_name" "text" NOT NULL,
    "client_name" "text",
    "site_address" "text",
    "budget_total" numeric(15,2) DEFAULT 0,
    "start_date" "date",
    "end_date" "date",
    "status" "text" DEFAULT 'planning'::"text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "customer_name" "text",
    "contract_amount" numeric(15,2) DEFAULT 0,
    "contract_extension_end" "date",
    CONSTRAINT "projects_status_check" CHECK (("status" = ANY (ARRAY['planning'::"text", 'in_progress'::"text", 'on_hold'::"text", 'completed'::"text"])))
);


ALTER TABLE "public"."projects" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."purchase_orders" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "po_no" "text" NOT NULL,
    "pr_id" "uuid",
    "project_id" "uuid",
    "vendor_id" "uuid" NOT NULL,
    "order_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "total_amount" numeric(15,2) DEFAULT 0,
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_by" "uuid",
    "updated_at" timestamp with time zone,
    "buyer_name" "text",
    "payment_type" "text" DEFAULT 'credit_30'::"text",
    "payment_term_days" integer DEFAULT 30,
    "quotation_no" "text",
    "quotation_date" "date",
    "quotation_url" "text",
    "tax_type" "text" DEFAULT 'vat_included'::"text",
    "vat_rate" numeric(5,2) DEFAULT 7.00,
    "vat_amount" numeric(15,2) DEFAULT 0,
    "wht_rate" numeric(5,2) DEFAULT 0.00,
    "wht_amount" numeric(15,2) DEFAULT 0,
    "net_amount" numeric(15,2) DEFAULT 0,
    "deposit_type" "text" DEFAULT 'none'::"text",
    "deposit_percent" numeric(5,2) DEFAULT 0,
    "deposit_amount" numeric(15,2) DEFAULT 0,
    "remaining_amount" numeric(15,2) DEFAULT 0,
    "payment_channel_requested" "text" DEFAULT 'transfer'::"text",
    "payment_status" "text" DEFAULT 'รอชำระเงิน'::"text",
    "deposit_paid_amount" numeric(15,2) DEFAULT 0,
    "vendor_tax_invoice_no" "text",
    "tax_invoice_date" "date",
    "subtotal" numeric(15,2) DEFAULT 0,
    "expected_delivery_date" "date",
    "delivery_address" "text",
    "notes" "text",
    "customer_name" "text",
    "custom_project_name" "text",
    "custom_vendor_name" "text",
    "grand_total" numeric(15,2) DEFAULT 0,
    "has_deposit" boolean DEFAULT false,
    "quotation_id" "uuid",
    "sales_quotation_no" "text",
    "tax_filing_month" "text",
    "tax_filed_at" timestamp with time zone,
    "tax_filed_by" "uuid",
    CONSTRAINT "purchase_orders_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'partial'::"text", 'received'::"text", 'cancelled'::"text"]))),
    CONSTRAINT "purchase_orders_tax_filing_month_check" CHECK ((("tax_filing_month" IS NULL) OR ("tax_filing_month" ~ '^\d{4}-(0[1-9]|1[0-2])$'::"text")))
);


ALTER TABLE "public"."purchase_orders" OWNER TO "postgres";


COMMENT ON COLUMN "public"."purchase_orders"."expected_delivery_date" IS 'วันที่กำหนดส่งมอบสินค้า / วันครบกำหนดส่งของ';



COMMENT ON COLUMN "public"."purchase_orders"."delivery_address" IS 'สถานที่ส่งมอบสินค้าหรือที่อยู่หน้างาน';



COMMENT ON COLUMN "public"."purchase_orders"."notes" IS 'หมายเหตุใบสั่งซื้อ';



CREATE OR REPLACE VIEW "public"."project_purchasing_summary" AS
 SELECT "p"."id" AS "project_id",
    "p"."project_code",
    "p"."project_name",
    "count"(DISTINCT "po"."id") FILTER (WHERE ("po"."status" <> 'cancelled'::"text")) AS "active_po_count",
    COALESCE("sum"(COALESCE("po"."net_amount", "po"."grand_total", "po"."total_amount", (0)::numeric)) FILTER (WHERE ("po"."status" <> 'cancelled'::"text")), (0)::numeric) AS "total_po_amount",
    COALESCE("sum"(COALESCE("po"."deposit_paid_amount", (0)::numeric)) FILTER (WHERE ("po"."status" <> 'cancelled'::"text")), (0)::numeric) AS "total_po_paid"
   FROM ("public"."projects" "p"
     LEFT JOIN "public"."purchase_orders" "po" ON (("po"."project_id" = "p"."id")))
  GROUP BY "p"."id", "p"."project_code", "p"."project_name";


ALTER VIEW "public"."project_purchasing_summary" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."purchase_audit_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "doc_type" "text" NOT NULL,
    "doc_id" "uuid" NOT NULL,
    "doc_no" "text",
    "action" "text" NOT NULL,
    "reason" "text",
    "old_data" "jsonb",
    "new_data" "jsonb",
    "changed_by" "uuid" DEFAULT "auth"."uid"(),
    "changed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "purchase_audit_log_action_check" CHECK (("action" = ANY (ARRAY['update'::"text", 'cancel'::"text", 'delete'::"text"]))),
    CONSTRAINT "purchase_audit_log_doc_type_check" CHECK (("doc_type" = ANY (ARRAY['PR'::"text", 'PO'::"text"])))
);


ALTER TABLE "public"."purchase_audit_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."purchase_order_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "po_id" "uuid" NOT NULL,
    "item_id" "uuid",
    "item_name" "text" NOT NULL,
    "quantity" numeric(12,2) NOT NULL,
    "unit" "text",
    "unit_price" numeric(15,2) NOT NULL,
    "qty_received" numeric(12,2) DEFAULT 0 NOT NULL,
    "total_amount" numeric(15,2) DEFAULT 0,
    "pr_item_id" "uuid",
    CONSTRAINT "purchase_order_items_quantity_check" CHECK (("quantity" > (0)::numeric)),
    CONSTRAINT "purchase_order_items_unit_price_check" CHECK (("unit_price" >= (0)::numeric))
);


ALTER TABLE "public"."purchase_order_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."purchase_requisition_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "pr_id" "uuid" NOT NULL,
    "item_name" "text" NOT NULL,
    "quantity" numeric(12,2) NOT NULL,
    "unit" "text",
    "estimated_price" numeric(15,2) DEFAULT 0,
    CONSTRAINT "purchase_requisition_items_quantity_check" CHECK (("quantity" > (0)::numeric))
);


ALTER TABLE "public"."purchase_requisition_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."purchase_requisitions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "pr_no" "text" NOT NULL,
    "project_id" "uuid",
    "requested_by" "uuid",
    "request_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "notes" "text",
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_by" "uuid",
    "updated_at" timestamp with time zone,
    "customer_name" "text",
    "custom_project_name" "text",
    "suggested_vendor" "text",
    "quotation_id" "uuid",
    "sales_quotation_no" "text",
    CONSTRAINT "purchase_requisitions_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'ordered'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."purchase_requisitions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."quotation_installments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "quotation_id" "uuid" NOT NULL,
    "seq" integer NOT NULL,
    "label" "text",
    "amount_type" "text" NOT NULL,
    "amount_value" numeric(15,2) NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "quotation_installments_amount_type_check" CHECK (("amount_type" = ANY (ARRAY['percent'::"text", 'amount'::"text"])))
);


ALTER TABLE "public"."quotation_installments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."quotation_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "quotation_id" "uuid" NOT NULL,
    "item_id" "uuid",
    "item_name" "text" NOT NULL,
    "description" "text",
    "quantity" numeric(12,2) NOT NULL,
    "unit" "text",
    "unit_price" numeric(15,2) DEFAULT 0 NOT NULL,
    "discount_percent" numeric(5,2) DEFAULT 0,
    "total_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "base_cost" numeric(15,2) DEFAULT 0,
    "item_code" "text",
    CONSTRAINT "quotation_items_quantity_check" CHECK (("quantity" > (0)::numeric))
);


ALTER TABLE "public"."quotation_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."quotations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "quotation_no" "text" NOT NULL,
    "issue_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "validity_days" integer DEFAULT 30,
    "expiry_date" "date",
    "sales_person" "text",
    "currency" "text" DEFAULT 'THB'::"text",
    "customer_id" "uuid",
    "customer_name" "text" NOT NULL,
    "customer_address" "text",
    "customer_postal_code" "text",
    "customer_tax_id" "text",
    "customer_branch" "text" DEFAULT 'สำนักงานใหญ่'::"text",
    "project_id" "uuid",
    "ref_no" "text",
    "warehouse_name" "text" DEFAULT 'สโตร์หลัก'::"text",
    "subtotal" numeric(15,2) DEFAULT 0,
    "discount_amount" numeric(15,2) DEFAULT 0,
    "after_discount" numeric(15,2) DEFAULT 0,
    "vat_rate" numeric(5,2) DEFAULT 7.00,
    "vat_amount" numeric(15,2) DEFAULT 0,
    "wht_rate" numeric(5,2) DEFAULT 0.00,
    "wht_amount" numeric(15,2) DEFAULT 0,
    "grand_total" numeric(15,2) DEFAULT 0,
    "customer_notes" "text",
    "internal_notes" "text",
    "signature_url" "text",
    "attachment_url" "text",
    "status" "text" DEFAULT 'draft'::"text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "quotation_date" "date" DEFAULT CURRENT_DATE,
    "total_amount" numeric(15,2) DEFAULT 0,
    "notes" "text",
    "accounting_status" "text" DEFAULT 'รอดำเนินการ'::"text",
    "customer_po_no" "text",
    "customer_po_date" "date",
    "customer_po_file_url" "text",
    "customer_signer_name" "text",
    "valid_until" "date",
    "tax_type" "text" DEFAULT 'vat_excluded'::"text",
    "boq_id" "uuid",
    "type" "text" DEFAULT 'project'::"text" NOT NULL,
    "markup_percent" numeric(6,2) DEFAULT 0 NOT NULL,
    "discount_mode" "text" DEFAULT 'none'::"text" NOT NULL,
    "header_discount_type" "text" DEFAULT 'amount'::"text" NOT NULL,
    "header_discount_value" numeric(15,2) DEFAULT 0 NOT NULL,
    "total_cost" numeric(15,2) DEFAULT 0,
    "issued_by" "uuid",
    "issued_by_name" "text",
    "issued_at" timestamp with time zone,
    "payment_plan" "text" DEFAULT 'single'::"text" NOT NULL,
    "vat_point" "text" DEFAULT 'inv'::"text" NOT NULL,
    CONSTRAINT "quotations_discount_mode_check" CHECK (("discount_mode" = ANY (ARRAY['none'::"text", 'whole_bill'::"text", 'per_item'::"text"]))),
    CONSTRAINT "quotations_header_discount_type_check" CHECK (("header_discount_type" = ANY (ARRAY['amount'::"text", 'percent'::"text"]))),
    CONSTRAINT "quotations_header_discount_value_check" CHECK (("header_discount_value" >= (0)::numeric)),
    CONSTRAINT "quotations_markup_percent_check" CHECK (("markup_percent" >= (0)::numeric)),
    CONSTRAINT "quotations_payment_plan_check" CHECK (("payment_plan" = ANY (ARRAY['single'::"text", 'installments'::"text"]))),
    CONSTRAINT "quotations_type_check" CHECK (("type" = ANY (ARRAY['project'::"text", 'product'::"text"]))),
    CONSTRAINT "quotations_vat_point_check" CHECK (("vat_point" = ANY (ARRAY['bl'::"text", 'inv'::"text"])))
);


ALTER TABLE "public"."quotations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."retention_guarantees" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "retention_no" "text" NOT NULL,
    "contractor_name" "text" NOT NULL,
    "trade_type" "text" NOT NULL,
    "project_id" "uuid",
    "contract_amount" numeric(15,2) NOT NULL,
    "retention_rate" numeric(5,2) DEFAULT 5.00,
    "retention_amount" numeric(15,2) NOT NULL,
    "release_date" "date" NOT NULL,
    "status" "text" DEFAULT 'held'::"text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "customer_name" "text",
    "percentage" numeric(5,2) DEFAULT 5.00,
    "warranty_period_months" integer DEFAULT 12,
    "work_detail" "text",
    "vat_enabled" boolean DEFAULT false NOT NULL,
    "wht_enabled" boolean DEFAULT true NOT NULL,
    "vat_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "wht_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "total_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "bank_name" "text",
    "bank_account_no" "text",
    "notes" "text",
    "wht_form" "text",
    CONSTRAINT "retention_guarantees_wht_form_check" CHECK ((("wht_form" IS NULL) OR ("wht_form" = ANY (ARRAY['WHT_3'::"text", 'WHT_53'::"text"]))))
);


ALTER TABLE "public"."retention_guarantees" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."retention_payments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "retention_id" "uuid" NOT NULL,
    "kind" "text" DEFAULT 'work'::"text" NOT NULL,
    "pay_date" "date" NOT NULL,
    "amount" numeric(15,2) NOT NULL,
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "retention_payments_amount_check" CHECK (("amount" > (0)::numeric)),
    CONSTRAINT "retention_payments_kind_check" CHECK (("kind" = ANY (ARRAY['work'::"text", 'retention'::"text"])))
);


ALTER TABLE "public"."retention_payments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."sales_invoice_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "billing_id" "uuid" NOT NULL,
    "seq" integer NOT NULL,
    "item_id" "uuid",
    "item_code" "text",
    "item_name" "text" NOT NULL,
    "description" "text",
    "quantity" numeric(12,2) NOT NULL,
    "unit" "text",
    "unit_price" numeric(15,2) DEFAULT 0 NOT NULL,
    "discount_percent" numeric(5,2) DEFAULT 0 NOT NULL,
    "total_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "sales_invoice_items_discount_percent_check" CHECK ((("discount_percent" >= (0)::numeric) AND ("discount_percent" <= (100)::numeric))),
    CONSTRAINT "sales_invoice_items_quantity_check" CHECK (("quantity" > (0)::numeric)),
    CONSTRAINT "sales_invoice_items_unit_price_check" CHECK (("unit_price" >= (0)::numeric))
);


ALTER TABLE "public"."sales_invoice_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."site_staff" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "division" "text" DEFAULT 'โยธา'::"text" NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "site_staff_division_check" CHECK (("division" = ANY (ARRAY['โยธา'::"text", 'โซล่าเซลล์'::"text", 'ออฟฟิศ'::"text"])))
);


ALTER TABLE "public"."site_staff" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."staff_salaries" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "staff_id" "uuid" NOT NULL,
    "month" "text" NOT NULL,
    "amount" numeric(15,2) NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "staff_salaries_amount_check" CHECK (("amount" >= (0)::numeric)),
    CONSTRAINT "staff_salaries_month_check" CHECK (("month" ~ '^\d{4}-(0[1-9]|1[0-2])$'::"text"))
);


ALTER TABLE "public"."staff_salaries" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."staff_site_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "staff_id" "uuid" NOT NULL,
    "month" "text" NOT NULL,
    "project_id" "uuid",
    "days" numeric(5,1) NOT NULL,
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "staff_site_logs_days_check" CHECK ((("days" > (0)::numeric) AND ("days" <= (31)::numeric))),
    CONSTRAINT "staff_site_logs_month_check" CHECK (("month" ~ '^\d{4}-(0[1-9]|1[0-2])$'::"text"))
);


ALTER TABLE "public"."staff_site_logs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."stock_adjustments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "adj_no" "text" NOT NULL,
    "item_id" "uuid" NOT NULL,
    "source_project_id" "uuid",
    "qty_before" numeric(12,2) NOT NULL,
    "qty_after" numeric(12,2) NOT NULL,
    "unit_cost" numeric(15,2) NOT NULL,
    "reason" "text" NOT NULL,
    "journal_entry_id" "uuid",
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."stock_adjustments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."stock_issue_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "issue_id" "uuid" NOT NULL,
    "item_id" "uuid" NOT NULL,
    "quantity" numeric(12,2) NOT NULL,
    "unit_cost" numeric(15,2) NOT NULL,
    CONSTRAINT "stock_issue_items_quantity_check" CHECK (("quantity" > (0)::numeric))
);


ALTER TABLE "public"."stock_issue_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."stock_issues" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "issue_no" "text" NOT NULL,
    "project_id" "uuid",
    "issue_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "issued_by" "uuid",
    "journal_entry_id" "uuid",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "issue_target" "text" DEFAULT 'project'::"text",
    "issue_reason" "text" DEFAULT 'ตัดวัสดุไปใช้'::"text",
    "target_location" "text",
    "approval_status" "text" DEFAULT 'อนุมัติแล้ว'::"text" NOT NULL,
    "requested_by" "uuid",
    "approved_by" "uuid",
    "approved_at" timestamp with time zone,
    "reject_reason" "text",
    CONSTRAINT "stock_issues_approval_status_check" CHECK (("approval_status" = ANY (ARRAY['รออนุมัติ'::"text", 'อนุมัติแล้ว'::"text", 'ไม่อนุมัติ'::"text"])))
);


ALTER TABLE "public"."stock_issues" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."stock_lots" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "item_id" "uuid" NOT NULL,
    "source_project_id" "uuid",
    "grn_item_id" "uuid",
    "lot_type" "text" DEFAULT 'receipt'::"text",
    "received_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "qty_received" numeric(12,2) NOT NULL,
    "qty_remaining" numeric(12,2) NOT NULL,
    "unit_cost" numeric(15,2) NOT NULL,
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "stock_lots_lot_type_check" CHECK (("lot_type" = ANY (ARRAY['receipt'::"text", 'adjustment'::"text", 'migration'::"text"]))),
    CONSTRAINT "stock_lots_qty_received_check" CHECK (("qty_received" > (0)::numeric)),
    CONSTRAINT "stock_lots_qty_remaining_check" CHECK (("qty_remaining" >= (0)::numeric))
);


ALTER TABLE "public"."stock_lots" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tax_filings" (
    "form" "text" NOT NULL,
    "year" integer NOT NULL,
    "month" integer NOT NULL,
    "filed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "filed_by" "uuid" DEFAULT "auth"."uid"(),
    "total_gross" numeric(14,2),
    "total_wht" numeric(14,2),
    CONSTRAINT "tax_filings_check" CHECK ((("form" = 'WHT_1K'::"text") = ("month" = 0))),
    CONSTRAINT "tax_filings_form_check" CHECK (("form" = ANY (ARRAY['WHT_1'::"text", 'WHT_1K'::"text"]))),
    CONSTRAINT "tax_filings_month_check" CHECK ((("month" >= 0) AND ("month" <= 12)))
);
ALTER TABLE ONLY "public"."tax_filings" ALTER COLUMN "form" SET (pg_attver=17381244880);
ALTER TABLE ONLY "public"."tax_filings" ALTER COLUMN "year" SET (pg_attver=17381244880);
ALTER TABLE ONLY "public"."tax_filings" ALTER COLUMN "month" SET (pg_attver=17381244880);
ALTER TABLE ONLY "public"."tax_filings" ALTER COLUMN "filed_at" SET (pg_attver=17381244880);
ALTER TABLE ONLY "public"."tax_filings" ALTER COLUMN "filed_by" SET (pg_attver=17381244880);
ALTER TABLE ONLY "public"."tax_filings" ALTER COLUMN "total_gross" SET (pg_attver=17448304728);
ALTER TABLE ONLY "public"."tax_filings" ALTER COLUMN "total_wht" SET (pg_attver=17448310200);


ALTER TABLE "public"."tax_filings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tax_receipt_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tax_receipt_id" "uuid" NOT NULL,
    "seq" integer NOT NULL,
    "item_id" "uuid",
    "item_code" "text",
    "item_name" "text" NOT NULL,
    "description" "text",
    "quantity" numeric(12,2) NOT NULL,
    "unit" "text",
    "unit_price" numeric(15,2) DEFAULT 0 NOT NULL,
    "discount_percent" numeric(5,2) DEFAULT 0 NOT NULL,
    "total_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "tax_receipt_items_discount_percent_check" CHECK ((("discount_percent" >= (0)::numeric) AND ("discount_percent" <= (100)::numeric))),
    CONSTRAINT "tax_receipt_items_quantity_check" CHECK (("quantity" > (0)::numeric)),
    CONSTRAINT "tax_receipt_items_unit_price_check" CHECK (("unit_price" >= (0)::numeric))
);


ALTER TABLE "public"."tax_receipt_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tax_records" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tax_type" "text" NOT NULL,
    "tax_month" integer NOT NULL,
    "tax_year" integer NOT NULL,
    "document_date" "date" NOT NULL,
    "document_no" "text" NOT NULL,
    "vendor_tax_invoice_no" "text",
    "contact_id" "uuid",
    "project_id" "uuid",
    "base_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "vat_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "wht_rate" numeric(5,2) DEFAULT 0,
    "wht_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "status" "text" DEFAULT 'รอยื่นภาษี'::"text" NOT NULL,
    "journal_entry_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "income_type" "text" DEFAULT 'ค่าบริการ / จ้างทำของ'::"text",
    "income_description" "text",
    "include_e_signature" boolean DEFAULT true,
    "recipient_name" "text",
    "recipient_tax_id" "text",
    "recipient_address" "text",
    "source_expense_id" "uuid",
    "party_name" "text",
    "filed_at" timestamp with time zone,
    "filed_by" "uuid",
    "recipient_branch" "text",
    "wht_condition" smallint DEFAULT 1 NOT NULL,
    "payer_snapshot" "jsonb",
    "edit_note" "text",
    CONSTRAINT "tax_records_tax_month_check" CHECK ((("tax_month" >= 1) AND ("tax_month" <= 12))),
    CONSTRAINT "tax_records_tax_year_check" CHECK (("tax_year" >= 2000)),
    CONSTRAINT "tax_records_wht_condition_check" CHECK (("wht_condition" = ANY (ARRAY[1, 2, 3])))
);
ALTER TABLE ONLY "public"."tax_records" ALTER COLUMN "recipient_branch" SET (pg_attver=16944988248);
ALTER TABLE ONLY "public"."tax_records" ALTER COLUMN "wht_condition" SET (pg_attver=16944996744);
ALTER TABLE ONLY "public"."tax_records" ALTER COLUMN "payer_snapshot" SET (pg_attver=16945020872);
ALTER TABLE ONLY "public"."tax_records" ALTER COLUMN "edit_note" SET (pg_attver=17213423704);


ALTER TABLE "public"."tax_records" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."vendors" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "vendor_code" "text" NOT NULL,
    "vendor_name" "text" NOT NULL,
    "contact_person" "text",
    "phone" "text",
    "tax_id" "text",
    "address" "text",
    "bank_name" "text",
    "bank_account_no" "text",
    "bank_account_name" "text",
    "promptpay_no" "text",
    "email" "text",
    "contact_name" "text",
    "payment_terms" "text" DEFAULT 'credit_30'::"text",
    "notes" "text",
    "is_active" boolean DEFAULT true
);


ALTER TABLE "public"."vendors" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."view_general_ledger" AS
 SELECT "je"."id" AS "journal_entry_id",
    "je"."entry_no",
    "je"."entry_date",
    "je"."reference_type",
    "je"."reference_id",
    "je"."accounting_status",
    "je"."project_id",
    "p"."project_code",
    "p"."project_name",
    "coa"."account_code",
    COALESCE("coa"."account_name_th", "coa"."account_name") AS "account_name_th",
    COALESCE("coa"."account_category", "initcap"("coa"."account_type")) AS "account_category",
    "jel"."id" AS "line_id",
    "jel"."debit",
    "jel"."credit",
    COALESCE("jel"."line_description", "jel"."line_desc") AS "line_description",
    "c"."company_name" AS "contact_name"
   FROM (((("public"."journal_entries" "je"
     JOIN "public"."journal_entry_lines" "jel" ON (("jel"."journal_entry_id" = "je"."id")))
     JOIN "public"."chart_of_accounts" "coa" ON (("coa"."id" = "jel"."account_id")))
     LEFT JOIN "public"."projects" "p" ON (("p"."id" = "je"."project_id")))
     LEFT JOIN "public"."contacts" "c" ON (("c"."id" = "jel"."contact_id")));


ALTER VIEW "public"."view_general_ledger" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."view_trial_balance" AS
 SELECT "coa"."id" AS "account_id",
    "coa"."account_code",
    COALESCE("coa"."account_name_th", "coa"."account_name") AS "account_name_th",
    COALESCE("coa"."account_category", "initcap"("coa"."account_type")) AS "account_category",
    COALESCE("sum"("jel"."debit"), (0)::numeric) AS "total_debit",
    COALESCE("sum"("jel"."credit"), (0)::numeric) AS "total_credit",
        CASE
            WHEN (COALESCE("coa"."account_category", "initcap"("coa"."account_type")) = ANY (ARRAY['Asset'::"text", 'Expense'::"text"])) THEN COALESCE("sum"(("jel"."debit" - "jel"."credit")), (0)::numeric)
            ELSE COALESCE("sum"(("jel"."credit" - "jel"."debit")), (0)::numeric)
        END AS "net_balance"
   FROM (("public"."chart_of_accounts" "coa"
     LEFT JOIN "public"."journal_entry_lines" "jel" ON (("jel"."account_id" = "coa"."id")))
     LEFT JOIN "public"."journal_entries" "je" ON ((("je"."id" = "jel"."journal_entry_id") AND ("je"."accounting_status" = 'อนุมัติแล้ว'::"text"))))
  WHERE (COALESCE("coa"."is_active", true) = true)
  GROUP BY "coa"."id", "coa"."account_code", "coa"."account_name_th", "coa"."account_name", "coa"."account_category", "coa"."account_type"
  ORDER BY "coa"."account_code";


ALTER VIEW "public"."view_trial_balance" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."withholding_tax_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "wht_id" "uuid" NOT NULL,
    "line_no" integer DEFAULT 1 NOT NULL,
    "income_type_code" "text" NOT NULL,
    "income_type_name" "text" NOT NULL,
    "wht_rate" numeric(5,2) DEFAULT 0 NOT NULL,
    "amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "vat_type" "text" DEFAULT 'exclude'::"text" NOT NULL,
    "base_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "wht_line_amount" numeric(15,2) DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "withholding_tax_items_vat_type_check" CHECK (("vat_type" = ANY (ARRAY['exclude'::"text", 'include'::"text", 'none'::"text"])))
);


ALTER TABLE "public"."withholding_tax_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."withholding_taxes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "doc_no" "text" NOT NULL,
    "doc_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "vendor_id" "uuid",
    "vendor_name" "text" NOT NULL,
    "vendor_address" "text",
    "vendor_zip" "text",
    "vendor_tax_id" "text" NOT NULL,
    "vendor_branch" "text" DEFAULT '00000'::"text",
    "tax_form_type" "text" NOT NULL,
    "exempt_amount" numeric(15,2) DEFAULT 0.00 NOT NULL,
    "taxable_amount" numeric(15,2) DEFAULT 0.00 NOT NULL,
    "vat_amount" numeric(15,2) DEFAULT 0.00 NOT NULL,
    "grand_total" numeric(15,2) DEFAULT 0.00 NOT NULL,
    "wht_amount" numeric(15,2) DEFAULT 0.00 NOT NULL,
    "net_payable" numeric(15,2) DEFAULT 0.00 NOT NULL,
    "use_e_signature" boolean DEFAULT true NOT NULL,
    "public_note" "text",
    "internal_note" "text",
    "status" "text" DEFAULT 'completed'::"text" NOT NULL,
    "ref_expense_id" "uuid",
    "created_by" "uuid" DEFAULT "auth"."uid"(),
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "withholding_taxes_status_check" CHECK (("status" = ANY (ARRAY['completed'::"text", 'voided'::"text"]))),
    CONSTRAINT "withholding_taxes_tax_form_type_check" CHECK (("tax_form_type" = ANY (ARRAY['PND1'::"text", 'PND2'::"text", 'PND3'::"text", 'PND53'::"text"])))
);


ALTER TABLE "public"."withholding_taxes" OWNER TO "postgres";


ALTER TABLE ONLY "public"."accounting_account_roles"
    ADD CONSTRAINT "accounting_account_roles_pkey" PRIMARY KEY ("role_key");



ALTER TABLE ONLY "public"."accounts_payable"
    ADD CONSTRAINT "accounts_payable_ap_no_key" UNIQUE ("ap_no");



ALTER TABLE ONLY "public"."accounts_payable"
    ADD CONSTRAINT "accounts_payable_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."asset_categories"
    ADD CONSTRAINT "asset_categories_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."asset_depreciation_postings"
    ADD CONSTRAINT "asset_depreciation_postings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."attendance_records"
    ADD CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."boq_items"
    ADD CONSTRAINT "boq_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."boqs"
    ADD CONSTRAINT "boqs_boq_no_key" UNIQUE ("boq_no");



ALTER TABLE ONLY "public"."boqs"
    ADD CONSTRAINT "boqs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."chart_of_accounts"
    ADD CONSTRAINT "chart_of_accounts_account_code_key" UNIQUE ("account_code");



ALTER TABLE ONLY "public"."chart_of_accounts"
    ADD CONSTRAINT "chart_of_accounts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."company_assets"
    ADD CONSTRAINT "company_assets_asset_code_key" UNIQUE ("asset_code");



ALTER TABLE ONLY "public"."company_assets"
    ADD CONSTRAINT "company_assets_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."company_payment_accounts"
    ADD CONSTRAINT "company_payment_accounts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."company_profile"
    ADD CONSTRAINT "company_profile_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."contact_attachments"
    ADD CONSTRAINT "contact_attachments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."contact_bank_accounts"
    ADD CONSTRAINT "contact_bank_accounts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."contacts"
    ADD CONSTRAINT "contacts_contact_code_key" UNIQUE ("contact_code");



ALTER TABLE ONLY "public"."contacts"
    ADD CONSTRAINT "contacts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."credit_notes"
    ADD CONSTRAINT "credit_notes_cn_no_key" UNIQUE ("cn_no");



ALTER TABLE ONLY "public"."credit_notes"
    ADD CONSTRAINT "credit_notes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."customers"
    ADD CONSTRAINT "customers_customer_code_key" UNIQUE ("customer_code");



ALTER TABLE ONLY "public"."customers"
    ADD CONSTRAINT "customers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."daily_labor_lines"
    ADD CONSTRAINT "daily_labor_lines_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."daily_labor_sheets"
    ADD CONSTRAINT "daily_labor_sheets_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."delivery_notes"
    ADD CONSTRAINT "delivery_notes_dn_no_key" UNIQUE ("dn_no");



ALTER TABLE ONLY "public"."delivery_notes"
    ADD CONSTRAINT "delivery_notes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."doc_sequences_monthly"
    ADD CONSTRAINT "doc_sequences_monthly_pkey" PRIMARY KEY ("prefix", "ym");



ALTER TABLE ONLY "public"."doc_sequences"
    ADD CONSTRAINT "doc_sequences_pkey" PRIMARY KEY ("prefix", "doc_year");



ALTER TABLE ONLY "public"."employee_documents"
    ADD CONSTRAINT "employee_documents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employee_history"
    ADD CONSTRAINT "employee_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_emp_code_key" UNIQUE ("emp_code");



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."expense_items"
    ADD CONSTRAINT "expense_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."expense_payment_schedules"
    ADD CONSTRAINT "expense_payment_schedules_expense_id_seq_key" UNIQUE ("expense_id", "seq");



ALTER TABLE ONLY "public"."expense_payment_schedules"
    ADD CONSTRAINT "expense_payment_schedules_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."expenses"
    ADD CONSTRAINT "expenses_expense_no_key" UNIQUE ("expense_no");



ALTER TABLE ONLY "public"."expenses"
    ADD CONSTRAINT "expenses_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."fleet_card_expenses"
    ADD CONSTRAINT "fleet_card_expenses_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."fleet_card_expenses"
    ADD CONSTRAINT "fleet_card_expenses_slip_no_key" UNIQUE ("slip_no");



ALTER TABLE ONLY "public"."fleet_vehicles"
    ADD CONSTRAINT "fleet_vehicles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."fleet_vehicles"
    ADD CONSTRAINT "fleet_vehicles_plate_key" UNIQUE ("plate");



ALTER TABLE ONLY "public"."goods_receipt_items"
    ADD CONSTRAINT "goods_receipt_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."goods_receipts"
    ADD CONSTRAINT "goods_receipts_grn_no_key" UNIQUE ("grn_no");



ALTER TABLE ONLY "public"."goods_receipts"
    ADD CONSTRAINT "goods_receipts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."hr_departments"
    ADD CONSTRAINT "hr_departments_dept_code_key" UNIQUE ("dept_code");



ALTER TABLE ONLY "public"."hr_departments"
    ADD CONSTRAINT "hr_departments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."internal_expense_categories"
    ADD CONSTRAINT "internal_expense_categories_label_key" UNIQUE ("label");



ALTER TABLE ONLY "public"."internal_expense_categories"
    ADD CONSTRAINT "internal_expense_categories_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."inventory_items"
    ADD CONSTRAINT "inventory_items_item_code_key" UNIQUE ("item_code");



ALTER TABLE ONLY "public"."inventory_items"
    ADD CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."inventory_stock"
    ADD CONSTRAINT "inventory_stock_item_id_project_id_key" UNIQUE ("item_id", "project_id");



ALTER TABLE ONLY "public"."inventory_stock"
    ADD CONSTRAINT "inventory_stock_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."item_categories"
    ADD CONSTRAINT "item_categories_code_prefix_key" UNIQUE ("code_prefix");



ALTER TABLE ONLY "public"."item_categories"
    ADD CONSTRAINT "item_categories_name_key" UNIQUE ("name");



ALTER TABLE ONLY "public"."item_categories"
    ADD CONSTRAINT "item_categories_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."journal_entries"
    ADD CONSTRAINT "journal_entries_entry_no_key" UNIQUE ("entry_no");



ALTER TABLE ONLY "public"."journal_entries"
    ADD CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."journal_entry_lines"
    ADD CONSTRAINT "journal_entry_lines_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."journal_no_sequences"
    ADD CONSTRAINT "journal_no_sequences_pkey" PRIMARY KEY ("prefix", "ym");



ALTER TABLE ONLY "public"."leave_requests"
    ADD CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payment_preparation_items"
    ADD CONSTRAINT "payment_preparation_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payment_preparations"
    ADD CONSTRAINT "payment_preparations_pay_no_key" UNIQUE ("pay_no");



ALTER TABLE ONLY "public"."payment_preparations"
    ADD CONSTRAINT "payment_preparations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payment_transactions"
    ADD CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payment_transactions"
    ADD CONSTRAINT "payment_transactions_transaction_no_key" UNIQUE ("transaction_no");



ALTER TABLE ONLY "public"."payroll_entries"
    ADD CONSTRAINT "payroll_entries_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."project_budget_items"
    ADD CONSTRAINT "project_budget_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."projects"
    ADD CONSTRAINT "projects_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."projects"
    ADD CONSTRAINT "projects_project_code_key" UNIQUE ("project_code");



ALTER TABLE ONLY "public"."purchase_audit_log"
    ADD CONSTRAINT "purchase_audit_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."purchase_order_items"
    ADD CONSTRAINT "purchase_order_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."purchase_orders"
    ADD CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."purchase_orders"
    ADD CONSTRAINT "purchase_orders_po_no_key" UNIQUE ("po_no");



ALTER TABLE ONLY "public"."purchase_requisition_items"
    ADD CONSTRAINT "purchase_requisition_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."purchase_requisitions"
    ADD CONSTRAINT "purchase_requisitions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."purchase_requisitions"
    ADD CONSTRAINT "purchase_requisitions_pr_no_key" UNIQUE ("pr_no");



ALTER TABLE ONLY "public"."quotation_installments"
    ADD CONSTRAINT "quotation_installments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."quotation_installments"
    ADD CONSTRAINT "quotation_installments_quotation_id_seq_key" UNIQUE ("quotation_id", "seq");



ALTER TABLE ONLY "public"."quotation_items"
    ADD CONSTRAINT "quotation_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."quotations"
    ADD CONSTRAINT "quotations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."quotations"
    ADD CONSTRAINT "quotations_quotation_no_key" UNIQUE ("quotation_no");



ALTER TABLE "public"."quotations"
    ADD CONSTRAINT "quotations_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'sent'::"text", 'approved'::"text", 'rejected'::"text", 'expired'::"text", 'partial'::"text", 'cancelled'::"text"]))) NOT VALID;



ALTER TABLE ONLY "public"."retention_guarantees"
    ADD CONSTRAINT "retention_guarantees_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."retention_guarantees"
    ADD CONSTRAINT "retention_guarantees_retention_no_key" UNIQUE ("retention_no");



ALTER TABLE ONLY "public"."retention_payments"
    ADD CONSTRAINT "retention_payments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."sales_invoice_items"
    ADD CONSTRAINT "sales_invoice_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."sales_invoices"
    ADD CONSTRAINT "sales_invoices_invoice_no_key" UNIQUE ("invoice_no");



ALTER TABLE ONLY "public"."sales_invoices"
    ADD CONSTRAINT "sales_invoices_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."site_staff"
    ADD CONSTRAINT "site_staff_name_key" UNIQUE ("name");



ALTER TABLE ONLY "public"."site_staff"
    ADD CONSTRAINT "site_staff_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_salaries"
    ADD CONSTRAINT "staff_salaries_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."staff_salaries"
    ADD CONSTRAINT "staff_salaries_staff_id_month_key" UNIQUE ("staff_id", "month");



ALTER TABLE ONLY "public"."staff_site_logs"
    ADD CONSTRAINT "staff_site_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."stock_adjustments"
    ADD CONSTRAINT "stock_adjustments_adj_no_key" UNIQUE ("adj_no");



ALTER TABLE ONLY "public"."stock_adjustments"
    ADD CONSTRAINT "stock_adjustments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."stock_issue_items"
    ADD CONSTRAINT "stock_issue_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."stock_issues"
    ADD CONSTRAINT "stock_issues_issue_no_key" UNIQUE ("issue_no");



ALTER TABLE ONLY "public"."stock_issues"
    ADD CONSTRAINT "stock_issues_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."stock_lots"
    ADD CONSTRAINT "stock_lots_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tax_filings"
    ADD CONSTRAINT "tax_filings_pkey" PRIMARY KEY ("form", "year", "month");



ALTER TABLE ONLY "public"."tax_receipt_items"
    ADD CONSTRAINT "tax_receipt_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tax_receipts"
    ADD CONSTRAINT "tax_receipts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tax_receipts"
    ADD CONSTRAINT "tax_receipts_receipt_no_key" UNIQUE ("receipt_no");



ALTER TABLE ONLY "public"."tax_records"
    ADD CONSTRAINT "tax_records_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."vendors"
    ADD CONSTRAINT "vendors_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."vendors"
    ADD CONSTRAINT "vendors_vendor_code_key" UNIQUE ("vendor_code");



ALTER TABLE ONLY "public"."withholding_tax_items"
    ADD CONSTRAINT "withholding_tax_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."withholding_taxes"
    ADD CONSTRAINT "withholding_taxes_doc_no_key" UNIQUE ("doc_no");



ALTER TABLE ONLY "public"."withholding_taxes"
    ADD CONSTRAINT "withholding_taxes_pkey" PRIMARY KEY ("id");



CREATE INDEX "goods_receipts_po_id_idx" ON "public"."goods_receipts" USING "btree" ("po_id");



CREATE INDEX "idx_credit_notes_invoice_id" ON "public"."credit_notes" USING "btree" ("invoice_id");



CREATE INDEX "idx_credit_notes_issue_date" ON "public"."credit_notes" USING "btree" ("issue_date" DESC);



CREATE INDEX "idx_employee_history_emp_id" ON "public"."employee_history" USING "btree" ("emp_id", "created_at" DESC);



CREATE INDEX "idx_expense_items_expense" ON "public"."expense_items" USING "btree" ("expense_id", "line_no");



CREATE INDEX "idx_journal_entries_date" ON "public"."journal_entries" USING "btree" ("entry_date" DESC);



CREATE INDEX "idx_journal_entries_ref" ON "public"."journal_entries" USING "btree" ("reference_type", "reference_id");



CREATE INDEX "idx_journal_entries_status" ON "public"."journal_entries" USING "btree" ("accounting_status");



CREATE INDEX "idx_journal_lines_account" ON "public"."journal_entry_lines" USING "btree" ("account_id");



CREATE INDEX "idx_journal_lines_contact" ON "public"."journal_entry_lines" USING "btree" ("contact_id");



CREATE INDEX "idx_journal_lines_entry" ON "public"."journal_entry_lines" USING "btree" ("journal_entry_id");



CREATE INDEX "idx_pay_prep_items_parent" ON "public"."payment_preparation_items" USING "btree" ("payment_preparation_id");



CREATE INDEX "idx_purchase_orders_project_id" ON "public"."purchase_orders" USING "btree" ("project_id");



CREATE INDEX "idx_purchase_orders_quotation_id" ON "public"."purchase_orders" USING "btree" ("quotation_id");



CREATE INDEX "idx_purchase_orders_sales_quotation_no" ON "public"."purchase_orders" USING "btree" ("sales_quotation_no");



CREATE INDEX "idx_purchase_requisitions_project_id" ON "public"."purchase_requisitions" USING "btree" ("project_id");



CREATE INDEX "idx_purchase_requisitions_quotation_id" ON "public"."purchase_requisitions" USING "btree" ("quotation_id");



CREATE INDEX "idx_quotations_boq_id" ON "public"."quotations" USING "btree" ("boq_id");



CREATE INDEX "idx_quotations_project_id" ON "public"."quotations" USING "btree" ("project_id");



CREATE INDEX "idx_quotations_type" ON "public"."quotations" USING "btree" ("type");



CREATE INDEX "idx_sales_invoice_items_billing" ON "public"."sales_invoice_items" USING "btree" ("billing_id", "seq");



CREATE INDEX "idx_stock_issues_approval_status" ON "public"."stock_issues" USING "btree" ("approval_status");



CREATE INDEX "idx_tax_receipt_items_receipt" ON "public"."tax_receipt_items" USING "btree" ("tax_receipt_id", "seq");



CREATE INDEX "idx_tax_receipts_billing_active" ON "public"."tax_receipts" USING "btree" ("billing_id") WHERE ("status" <> 'ยกเลิก'::"text");



CREATE INDEX "idx_tax_receipts_issue_date" ON "public"."tax_receipts" USING "btree" ("issue_date" DESC);



CREATE INDEX "idx_tax_records_doc" ON "public"."tax_records" USING "btree" ("document_no");



CREATE INDEX "idx_tax_records_period" ON "public"."tax_records" USING "btree" ("tax_year", "tax_month", "tax_type");



CREATE INDEX "idx_tax_records_wht_filed_at" ON "public"."tax_records" USING "btree" ("filed_at") WHERE ("tax_type" ~~ 'WHT%'::"text");



CREATE INDEX "idx_wht_items_wht_id" ON "public"."withholding_tax_items" USING "btree" ("wht_id");



CREATE UNIQUE INDEX "inventory_items_name_unique" ON "public"."inventory_items" USING "btree" ("lower"("item_name"));



CREATE INDEX "ix_daily_labor_lines_project" ON "public"."daily_labor_lines" USING "btree" ("project_id");



CREATE INDEX "ix_daily_labor_lines_sheet" ON "public"."daily_labor_lines" USING "btree" ("sheet_id");



CREATE INDEX "ix_delivery_notes_quotation" ON "public"."delivery_notes" USING "btree" ("quotation_id");



CREATE INDEX "ix_expense_payment_schedules_due" ON "public"."expense_payment_schedules" USING "btree" ("due_date");



CREATE INDEX "ix_fleet_card_expenses_date" ON "public"."fleet_card_expenses" USING "btree" ("transaction_date");



CREATE INDEX "ix_purchase_orders_tax_filing_month" ON "public"."purchase_orders" USING "btree" ("tax_filing_month");



CREATE INDEX "ix_retention_payments_retention" ON "public"."retention_payments" USING "btree" ("retention_id");



CREATE INDEX "ix_staff_site_logs_month" ON "public"."staff_site_logs" USING "btree" ("month");



CREATE INDEX "ix_staff_site_logs_staff" ON "public"."staff_site_logs" USING "btree" ("staff_id");



CREATE INDEX "payroll_entries_emp_id_idx" ON "public"."payroll_entries" USING "btree" ("emp_id");



CREATE INDEX "payroll_entries_project_id_idx" ON "public"."payroll_entries" USING "btree" ("project_id");



CREATE INDEX "payroll_entries_run_code_idx" ON "public"."payroll_entries" USING "btree" ("run_code");



CREATE INDEX "payroll_entries_status_idx" ON "public"."payroll_entries" USING "btree" ("status");



CREATE INDEX "project_budget_items_project_id_idx" ON "public"."project_budget_items" USING "btree" ("project_id");



CREATE INDEX "purchase_audit_log_doc_id_changed_at_idx" ON "public"."purchase_audit_log" USING "btree" ("doc_id", "changed_at" DESC);



CREATE INDEX "purchase_order_items_po_id_idx" ON "public"."purchase_order_items" USING "btree" ("po_id");



CREATE INDEX "purchase_requisition_items_pr_id_idx" ON "public"."purchase_requisition_items" USING "btree" ("pr_id");



CREATE INDEX "stock_issue_items_issue_id_idx" ON "public"."stock_issue_items" USING "btree" ("issue_id");



CREATE INDEX "stock_lots_item_id_received_date_created_at_idx" ON "public"."stock_lots" USING "btree" ("item_id", "received_date", "created_at") WHERE ("qty_remaining" > (0)::numeric);



CREATE UNIQUE INDEX "ux_bl_active_installment" ON "public"."sales_invoices" USING "btree" ("quotation_id", "installment_seq") WHERE (("status" <> 'ยกเลิก'::"text") AND ("installment_seq" IS NOT NULL));



CREATE UNIQUE INDEX "ux_expense_active_po" ON "public"."expenses" USING "btree" ("po_id") WHERE (("po_id" IS NOT NULL) AND ("status" <> 'ยกเลิก'::"text"));



CREATE UNIQUE INDEX "ux_journal_entries_source_key" ON "public"."journal_entries" USING "btree" ("source_key") WHERE ("source_key" IS NOT NULL);



CREATE OR REPLACE TRIGGER "account_role_validate" BEFORE INSERT OR UPDATE ON "public"."accounting_account_roles" FOR EACH ROW EXECUTE FUNCTION "public"."trg_account_role_validate"();



CREATE OR REPLACE TRIGGER "coa_protect_role_accounts" BEFORE UPDATE OF "is_active", "account_category" ON "public"."chart_of_accounts" FOR EACH ROW EXECUTE FUNCTION "public"."trg_coa_protect_role_accounts"();



CREATE OR REPLACE TRIGGER "inventory_items_stamp" BEFORE UPDATE ON "public"."inventory_items" FOR EACH ROW EXECUTE FUNCTION "public"."stamp_item_update"();



CREATE OR REPLACE TRIGGER "payment_account_validate" BEFORE INSERT OR UPDATE ON "public"."company_payment_accounts" FOR EACH ROW WHEN ("new"."is_active") EXECUTE FUNCTION "public"."trg_payment_account_validate"();



CREATE OR REPLACE TRIGGER "trg_ap_cancelled_zero_balance" BEFORE INSERT OR UPDATE ON "public"."accounts_payable" FOR EACH ROW EXECUTE FUNCTION "public"."ap_cancelled_zero_balance"();



CREATE OR REPLACE TRIGGER "trg_credit_notes_cap_check" BEFORE INSERT OR UPDATE OF "total_amount", "status", "tax_receipt_id", "invoice_id" ON "public"."credit_notes" FOR EACH ROW EXECUTE FUNCTION "public"."credit_notes_cap_check"();



CREATE OR REPLACE TRIGGER "trg_expense_block_cancel_in_pay_prep" BEFORE UPDATE OF "status" ON "public"."expenses" FOR EACH ROW WHEN ((("new"."status" = 'ยกเลิก'::"text") AND ("old"."status" IS DISTINCT FROM 'ยกเลิก'::"text"))) EXECUTE FUNCTION "public"."expense_block_cancel_in_pay_prep"();



CREATE OR REPLACE TRIGGER "trg_expense_cancel_assets" AFTER UPDATE OF "status" ON "public"."expenses" FOR EACH ROW WHEN ((("new"."status" = 'ยกเลิก'::"text") AND ("old"."status" IS DISTINCT FROM 'ยกเลิก'::"text"))) EXECUTE FUNCTION "public"."dispose_assets_of_cancelled_expense"();



CREATE OR REPLACE TRIGGER "trg_expense_sync_accounting" AFTER UPDATE OF "accounting_status" ON "public"."journal_entries" FOR EACH ROW WHEN ((("new"."accounting_status" = ANY (ARRAY['รอดำเนินการ'::"text", 'อนุมัติแล้ว'::"text"])) AND ("old"."accounting_status" IS DISTINCT FROM "new"."accounting_status"))) EXECUTE FUNCTION "public"."expense_sync_accounting_status"();



CREATE OR REPLACE TRIGGER "trg_goods_receipt_items_accounting" AFTER INSERT OR DELETE OR UPDATE ON "public"."goods_receipt_items" FOR EACH ROW EXECUTE FUNCTION "public"."on_goods_receipt_items_accounting"();



CREATE OR REPLACE TRIGGER "trg_po_block_cancel_if_tax_filed" BEFORE UPDATE OF "status" ON "public"."purchase_orders" FOR EACH ROW EXECUTE FUNCTION "public"."po_block_cancel_if_tax_filed"();



CREATE OR REPLACE TRIGGER "trg_po_cancel_expense" AFTER UPDATE OF "status" ON "public"."purchase_orders" FOR EACH ROW WHEN ((("new"."status" = 'cancelled'::"text") AND ("old"."status" IS DISTINCT FROM 'cancelled'::"text"))) EXECUTE FUNCTION "public"."cancel_expense_of_cancelled_po"();



CREATE OR REPLACE TRIGGER "trg_po_cancel_reset_received_qty" AFTER UPDATE OF "status" ON "public"."purchase_orders" FOR EACH ROW EXECUTE FUNCTION "public"."po_cancel_reset_received_qty"();



CREATE OR REPLACE TRIGGER "trg_po_delete_expense" BEFORE DELETE ON "public"."purchase_orders" FOR EACH ROW EXECUTE FUNCTION "public"."cancel_expense_of_cancelled_po"();



CREATE OR REPLACE TRIGGER "trg_po_item_line_total" BEFORE INSERT OR UPDATE OF "quantity", "unit_price" ON "public"."purchase_order_items" FOR EACH ROW EXECUTE FUNCTION "public"."po_item_line_total"();



CREATE OR REPLACE TRIGGER "trg_po_lock_terms_after_receipt" BEFORE UPDATE OF "vendor_id", "tax_type", "vat_rate", "wht_rate" ON "public"."purchase_orders" FOR EACH ROW EXECUTE FUNCTION "public"."po_lock_terms_after_receipt"();



CREATE OR REPLACE TRIGGER "trg_prevent_approved_lines_mod" BEFORE DELETE OR UPDATE ON "public"."journal_entry_lines" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_modifying_approved_journal_lines"();



CREATE OR REPLACE TRIGGER "trg_sales_invoice_accounting" AFTER INSERT OR UPDATE OF "status" ON "public"."sales_invoices" FOR EACH ROW EXECUTE FUNCTION "public"."on_sales_invoice_status_change"();



CREATE OR REPLACE TRIGGER "trg_sync_po_to_ap" AFTER INSERT OR UPDATE ON "public"."purchase_orders" FOR EACH ROW EXECUTE FUNCTION "public"."sync_po_to_accounts_payable"();



CREATE OR REPLACE TRIGGER "trg_tax_records_wht_filed_guard" BEFORE DELETE OR UPDATE ON "public"."tax_records" FOR EACH ROW EXECUTE FUNCTION "public"."tax_records_wht_filed_guard"();



CREATE OR REPLACE TRIGGER "trg_tax_records_wht_filed_stamp" BEFORE INSERT ON "public"."tax_records" FOR EACH ROW EXECUTE FUNCTION "public"."tax_records_wht_filed_stamp"();



CREATE OR REPLACE TRIGGER "trg_tax_records_wht_payee_fill" BEFORE INSERT OR UPDATE ON "public"."tax_records" FOR EACH ROW EXECUTE FUNCTION "public"."tax_records_wht_payee_fill"();



CREATE OR REPLACE TRIGGER "trg_verify_journal_balance" BEFORE UPDATE OF "accounting_status" ON "public"."journal_entries" FOR EACH ROW EXECUTE FUNCTION "public"."check_journal_entry_balance"();



ALTER TABLE ONLY "public"."accounting_account_roles"
    ADD CONSTRAINT "accounting_account_roles_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."chart_of_accounts"("id");



ALTER TABLE ONLY "public"."accounts_payable"
    ADD CONSTRAINT "accounts_payable_po_id_fkey" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."accounts_payable"
    ADD CONSTRAINT "accounts_payable_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."attendance_records"
    ADD CONSTRAINT "attendance_records_emp_id_fkey" FOREIGN KEY ("emp_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."boq_items"
    ADD CONSTRAINT "boq_items_boq_id_fkey" FOREIGN KEY ("boq_id") REFERENCES "public"."boqs"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."boqs"
    ADD CONSTRAINT "boqs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."company_payment_accounts"
    ADD CONSTRAINT "company_payment_accounts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."chart_of_accounts"("id");



ALTER TABLE ONLY "public"."contact_attachments"
    ADD CONSTRAINT "contact_attachments_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."contact_bank_accounts"
    ADD CONSTRAINT "contact_bank_accounts_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."credit_notes"
    ADD CONSTRAINT "credit_notes_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."credit_notes"
    ADD CONSTRAINT "credit_notes_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."credit_notes"
    ADD CONSTRAINT "credit_notes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."credit_notes"
    ADD CONSTRAINT "credit_notes_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "public"."sales_invoices"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."credit_notes"
    ADD CONSTRAINT "credit_notes_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."credit_notes"
    ADD CONSTRAINT "credit_notes_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."credit_notes"
    ADD CONSTRAINT "credit_notes_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."credit_notes"
    ADD CONSTRAINT "credit_notes_tax_receipt_id_fkey" FOREIGN KEY ("tax_receipt_id") REFERENCES "public"."tax_receipts"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."daily_labor_lines"
    ADD CONSTRAINT "daily_labor_lines_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."daily_labor_lines"
    ADD CONSTRAINT "daily_labor_lines_sheet_id_fkey" FOREIGN KEY ("sheet_id") REFERENCES "public"."daily_labor_sheets"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."delivery_notes"
    ADD CONSTRAINT "delivery_notes_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."delivery_notes"
    ADD CONSTRAINT "delivery_notes_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."employee_documents"
    ADD CONSTRAINT "employee_documents_emp_id_fkey" FOREIGN KEY ("emp_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employee_documents"
    ADD CONSTRAINT "employee_documents_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employee_history"
    ADD CONSTRAINT "employee_history_emp_id_fkey" FOREIGN KEY ("emp_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_manager_id_fkey" FOREIGN KEY ("manager_id") REFERENCES "public"."employees"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."employees"
    ADD CONSTRAINT "employees_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."expense_items"
    ADD CONSTRAINT "expense_items_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."expense_payment_schedules"
    ADD CONSTRAINT "expense_payment_schedules_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."expenses"
    ADD CONSTRAINT "expenses_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."expenses"
    ADD CONSTRAINT "expenses_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."expenses"
    ADD CONSTRAINT "expenses_po_id_fkey" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."expenses"
    ADD CONSTRAINT "expenses_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."fleet_card_expenses"
    ADD CONSTRAINT "fleet_card_expenses_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."goods_receipt_items"
    ADD CONSTRAINT "goods_receipt_items_grn_id_fkey" FOREIGN KEY ("grn_id") REFERENCES "public"."goods_receipts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."goods_receipt_items"
    ADD CONSTRAINT "goods_receipt_items_po_item_id_fkey" FOREIGN KEY ("po_item_id") REFERENCES "public"."purchase_order_items"("id");



ALTER TABLE ONLY "public"."goods_receipts"
    ADD CONSTRAINT "goods_receipts_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id");



ALTER TABLE ONLY "public"."goods_receipts"
    ADD CONSTRAINT "goods_receipts_po_id_fkey" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id");



ALTER TABLE ONLY "public"."goods_receipts"
    ADD CONSTRAINT "goods_receipts_received_by_fkey" FOREIGN KEY ("received_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."inventory_items"
    ADD CONSTRAINT "inventory_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."item_categories"("id");



ALTER TABLE ONLY "public"."inventory_items"
    ADD CONSTRAINT "inventory_items_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."inventory_items"
    ADD CONSTRAINT "inventory_items_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."inventory_stock"
    ADD CONSTRAINT "inventory_stock_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."inventory_stock"
    ADD CONSTRAINT "inventory_stock_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."journal_entries"
    ADD CONSTRAINT "journal_entries_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."journal_entries"
    ADD CONSTRAINT "journal_entries_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id");



ALTER TABLE ONLY "public"."journal_entry_lines"
    ADD CONSTRAINT "journal_entry_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."chart_of_accounts"("id");



ALTER TABLE ONLY "public"."journal_entry_lines"
    ADD CONSTRAINT "journal_entry_lines_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."leave_requests"
    ADD CONSTRAINT "leave_requests_emp_id_fkey" FOREIGN KEY ("emp_id") REFERENCES "public"."employees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payment_preparation_items"
    ADD CONSTRAINT "payment_preparation_items_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."payment_preparation_items"
    ADD CONSTRAINT "payment_preparation_items_payment_preparation_id_fkey" FOREIGN KEY ("payment_preparation_id") REFERENCES "public"."payment_preparations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payment_transactions"
    ADD CONSTRAINT "payment_transactions_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."payment_transactions"
    ADD CONSTRAINT "payment_transactions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."payroll_entries"
    ADD CONSTRAINT "payroll_entries_emp_id_fkey" FOREIGN KEY ("emp_id") REFERENCES "public"."employees"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."payroll_entries"
    ADD CONSTRAINT "payroll_entries_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id");



ALTER TABLE ONLY "public"."payroll_entries"
    ADD CONSTRAINT "payroll_entries_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id");



ALTER TABLE ONLY "public"."payroll_entries"
    ADD CONSTRAINT "payroll_entries_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."project_budget_items"
    ADD CONSTRAINT "project_budget_items_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."purchase_audit_log"
    ADD CONSTRAINT "purchase_audit_log_changed_by_fkey" FOREIGN KEY ("changed_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."purchase_order_items"
    ADD CONSTRAINT "purchase_order_items_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id");



ALTER TABLE ONLY "public"."purchase_order_items"
    ADD CONSTRAINT "purchase_order_items_po_id_fkey" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."purchase_orders"
    ADD CONSTRAINT "purchase_orders_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."purchase_orders"
    ADD CONSTRAINT "purchase_orders_pr_id_fkey" FOREIGN KEY ("pr_id") REFERENCES "public"."purchase_requisitions"("id");



ALTER TABLE ONLY "public"."purchase_orders"
    ADD CONSTRAINT "purchase_orders_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."purchase_orders"
    ADD CONSTRAINT "purchase_orders_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."purchase_orders"
    ADD CONSTRAINT "purchase_orders_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."purchase_orders"
    ADD CONSTRAINT "purchase_orders_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id");



ALTER TABLE ONLY "public"."purchase_requisition_items"
    ADD CONSTRAINT "purchase_requisition_items_pr_id_fkey" FOREIGN KEY ("pr_id") REFERENCES "public"."purchase_requisitions"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."purchase_requisitions"
    ADD CONSTRAINT "purchase_requisitions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."purchase_requisitions"
    ADD CONSTRAINT "purchase_requisitions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."purchase_requisitions"
    ADD CONSTRAINT "purchase_requisitions_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."purchase_requisitions"
    ADD CONSTRAINT "purchase_requisitions_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."purchase_requisitions"
    ADD CONSTRAINT "purchase_requisitions_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."quotation_installments"
    ADD CONSTRAINT "quotation_installments_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."quotation_items"
    ADD CONSTRAINT "quotation_items_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id");



ALTER TABLE ONLY "public"."quotation_items"
    ADD CONSTRAINT "quotation_items_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."quotations"
    ADD CONSTRAINT "quotations_boq_id_fkey" FOREIGN KEY ("boq_id") REFERENCES "public"."boqs"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."quotations"
    ADD CONSTRAINT "quotations_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id");



ALTER TABLE ONLY "public"."quotations"
    ADD CONSTRAINT "quotations_issued_by_fkey" FOREIGN KEY ("issued_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."quotations"
    ADD CONSTRAINT "quotations_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id");



ALTER TABLE ONLY "public"."retention_guarantees"
    ADD CONSTRAINT "retention_guarantees_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."retention_payments"
    ADD CONSTRAINT "retention_payments_retention_id_fkey" FOREIGN KEY ("retention_id") REFERENCES "public"."retention_guarantees"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."sales_invoice_items"
    ADD CONSTRAINT "sales_invoice_items_billing_id_fkey" FOREIGN KEY ("billing_id") REFERENCES "public"."sales_invoices"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."sales_invoices"
    ADD CONSTRAINT "sales_invoices_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."sales_invoices"
    ADD CONSTRAINT "sales_invoices_installment_id_fkey" FOREIGN KEY ("installment_id") REFERENCES "public"."quotation_installments"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."sales_invoices"
    ADD CONSTRAINT "sales_invoices_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."staff_salaries"
    ADD CONSTRAINT "staff_salaries_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."site_staff"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."staff_site_logs"
    ADD CONSTRAINT "staff_site_logs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."staff_site_logs"
    ADD CONSTRAINT "staff_site_logs_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "public"."site_staff"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."stock_adjustments"
    ADD CONSTRAINT "stock_adjustments_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."stock_adjustments"
    ADD CONSTRAINT "stock_adjustments_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id");



ALTER TABLE ONLY "public"."stock_adjustments"
    ADD CONSTRAINT "stock_adjustments_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id");



ALTER TABLE ONLY "public"."stock_adjustments"
    ADD CONSTRAINT "stock_adjustments_source_project_id_fkey" FOREIGN KEY ("source_project_id") REFERENCES "public"."projects"("id");



ALTER TABLE ONLY "public"."stock_issue_items"
    ADD CONSTRAINT "stock_issue_items_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "public"."stock_issues"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."stock_issue_items"
    ADD CONSTRAINT "stock_issue_items_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id");



ALTER TABLE ONLY "public"."stock_issues"
    ADD CONSTRAINT "stock_issues_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."stock_issues"
    ADD CONSTRAINT "stock_issues_issued_by_fkey" FOREIGN KEY ("issued_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."stock_issues"
    ADD CONSTRAINT "stock_issues_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id");



ALTER TABLE ONLY "public"."stock_issues"
    ADD CONSTRAINT "stock_issues_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id");



ALTER TABLE ONLY "public"."stock_issues"
    ADD CONSTRAINT "stock_issues_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."stock_lots"
    ADD CONSTRAINT "stock_lots_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."stock_lots"
    ADD CONSTRAINT "stock_lots_grn_item_id_fkey" FOREIGN KEY ("grn_item_id") REFERENCES "public"."goods_receipt_items"("id");



ALTER TABLE ONLY "public"."stock_lots"
    ADD CONSTRAINT "stock_lots_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id");



ALTER TABLE ONLY "public"."stock_lots"
    ADD CONSTRAINT "stock_lots_source_project_id_fkey" FOREIGN KEY ("source_project_id") REFERENCES "public"."projects"("id");



ALTER TABLE ONLY "public"."tax_receipt_items"
    ADD CONSTRAINT "tax_receipt_items_tax_receipt_id_fkey" FOREIGN KEY ("tax_receipt_id") REFERENCES "public"."tax_receipts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."tax_receipts"
    ADD CONSTRAINT "tax_receipts_billing_id_fkey" FOREIGN KEY ("billing_id") REFERENCES "public"."sales_invoices"("id");



ALTER TABLE ONLY "public"."tax_receipts"
    ADD CONSTRAINT "tax_receipts_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."tax_receipts"
    ADD CONSTRAINT "tax_receipts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."tax_receipts"
    ADD CONSTRAINT "tax_receipts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."tax_receipts"
    ADD CONSTRAINT "tax_receipts_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."tax_receipts"
    ADD CONSTRAINT "tax_receipts_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."tax_receipts"
    ADD CONSTRAINT "tax_receipts_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."tax_records"
    ADD CONSTRAINT "tax_records_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."tax_records"
    ADD CONSTRAINT "tax_records_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."withholding_tax_items"
    ADD CONSTRAINT "withholding_tax_items_wht_id_fkey" FOREIGN KEY ("wht_id") REFERENCES "public"."withholding_taxes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."withholding_taxes"
    ADD CONSTRAINT "withholding_taxes_ref_expense_id_fkey" FOREIGN KEY ("ref_expense_id") REFERENCES "public"."expenses"("id") ON DELETE SET NULL;



ALTER TABLE "public"."accounting_account_roles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "accounting_account_roles_080_read" ON "public"."accounting_account_roles" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "accounting_account_roles_080_write" ON "public"."accounting_account_roles" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."accounts_payable" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "accounts_payable_080_read" ON "public"."accounts_payable" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "accounts_payable_080_write" ON "public"."accounts_payable" TO "authenticated" USING (( SELECT "public"."can_write"('shared'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('shared'::"text") AS "can_write"));



CREATE POLICY "admin_manage_profiles" ON "public"."profiles" USING (("public"."get_my_role"() = 'admin'::"text")) WITH CHECK (("public"."get_my_role"() = 'admin'::"text"));



CREATE POLICY "allow_all_inventory_stock" ON "public"."inventory_stock" USING (true) WITH CHECK (true);



ALTER TABLE "public"."asset_categories" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "asset_categories_080_read" ON "public"."asset_categories" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "asset_categories_080_write" ON "public"."asset_categories" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."asset_depreciation_postings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "asset_depreciation_postings_080_read" ON "public"."asset_depreciation_postings" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "asset_depreciation_postings_080_write" ON "public"."asset_depreciation_postings" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."attendance_records" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "attendance_records_080_read" ON "public"."attendance_records" FOR SELECT TO "authenticated" USING (( SELECT "public"."can_write"('hr'::"text") AS "can_write"));



CREATE POLICY "attendance_records_080_write" ON "public"."attendance_records" TO "authenticated" USING (( SELECT "public"."can_write"('hr'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('hr'::"text") AS "can_write"));



ALTER TABLE "public"."boq_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "boq_items_080_read" ON "public"."boq_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "boq_items_080_write" ON "public"."boq_items" TO "authenticated" USING (( SELECT "public"."can_write"('quotations'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('quotations'::"text") AS "can_write"));



ALTER TABLE "public"."boqs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "boqs_080_read" ON "public"."boqs" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "boqs_080_write" ON "public"."boqs" TO "authenticated" USING (( SELECT "public"."can_write"('quotations'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('quotations'::"text") AS "can_write"));



ALTER TABLE "public"."chart_of_accounts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "chart_of_accounts_080_read" ON "public"."chart_of_accounts" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "chart_of_accounts_080_write" ON "public"."chart_of_accounts" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."company_assets" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "company_assets_080_read" ON "public"."company_assets" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "company_assets_080_write" ON "public"."company_assets" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."company_payment_accounts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "company_payment_accounts_080_read" ON "public"."company_payment_accounts" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "company_payment_accounts_080_write" ON "public"."company_payment_accounts" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."company_profile" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "company_profile_insert" ON "public"."company_profile" FOR INSERT TO "authenticated" WITH CHECK ("public"."can_write"('accounting'::"text"));



CREATE POLICY "company_profile_read" ON "public"."company_profile" FOR SELECT TO "authenticated" USING (("public"."get_my_role"() IS NOT NULL));



CREATE POLICY "company_profile_update" ON "public"."company_profile" FOR UPDATE TO "authenticated" USING ("public"."can_write"('accounting'::"text")) WITH CHECK ("public"."can_write"('accounting'::"text"));



ALTER TABLE "public"."contact_attachments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "contact_attachments_080_read" ON "public"."contact_attachments" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "contact_attachments_080_write" ON "public"."contact_attachments" TO "authenticated" USING (( SELECT "public"."can_write"('shared'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('shared'::"text") AS "can_write"));



ALTER TABLE "public"."contact_bank_accounts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "contact_bank_accounts_080_read" ON "public"."contact_bank_accounts" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "contact_bank_accounts_080_write" ON "public"."contact_bank_accounts" TO "authenticated" USING (( SELECT "public"."can_write"('shared'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('shared'::"text") AS "can_write"));



ALTER TABLE "public"."contacts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "contacts_080_read" ON "public"."contacts" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "contacts_080_write" ON "public"."contacts" TO "authenticated" USING (( SELECT "public"."can_write"('shared'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('shared'::"text") AS "can_write"));



ALTER TABLE "public"."credit_notes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "credit_notes_080_read" ON "public"."credit_notes" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "credit_notes_080_write" ON "public"."credit_notes" TO "authenticated" USING (( SELECT "public"."can_write"('sales_docs'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('sales_docs'::"text") AS "can_write"));



ALTER TABLE "public"."customers" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "customers_080_read" ON "public"."customers" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "customers_080_write" ON "public"."customers" TO "authenticated" USING (( SELECT "public"."can_write"('shared'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('shared'::"text") AS "can_write"));



ALTER TABLE "public"."daily_labor_lines" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "daily_labor_lines_read" ON "public"."daily_labor_lines" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "daily_labor_lines_write" ON "public"."daily_labor_lines" TO "authenticated" USING (( SELECT "public"."can_write"('expenses'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('expenses'::"text") AS "can_write"));



ALTER TABLE "public"."daily_labor_sheets" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "daily_labor_sheets_read" ON "public"."daily_labor_sheets" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "daily_labor_sheets_write" ON "public"."daily_labor_sheets" TO "authenticated" USING (( SELECT "public"."can_write"('expenses'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('expenses'::"text") AS "can_write"));



ALTER TABLE "public"."delivery_notes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "delivery_notes_read" ON "public"."delivery_notes" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "delivery_notes_write" ON "public"."delivery_notes" TO "authenticated" USING (( SELECT "public"."can_write"('sales_docs'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('sales_docs'::"text") AS "can_write"));



ALTER TABLE "public"."doc_sequences" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "doc_sequences_allow_all" ON "public"."doc_sequences" USING (true) WITH CHECK (true);



ALTER TABLE "public"."doc_sequences_monthly" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."employee_documents" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employee_documents_hr" ON "public"."employee_documents" TO "authenticated" USING (( SELECT "public"."can_write"('hr'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('hr'::"text") AS "can_write"));



ALTER TABLE "public"."employee_history" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employee_history_hr" ON "public"."employee_history" TO "authenticated" USING (( SELECT "public"."can_write"('hr'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('hr'::"text") AS "can_write"));



ALTER TABLE "public"."employees" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "employees_080_read" ON "public"."employees" FOR SELECT TO "authenticated" USING (( SELECT "public"."can_write"('hr'::"text") AS "can_write"));



CREATE POLICY "employees_080_write" ON "public"."employees" TO "authenticated" USING (( SELECT "public"."can_write"('hr'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('hr'::"text") AS "can_write"));



ALTER TABLE "public"."expense_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "expense_items_080_store_read" ON "public"."expense_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") = 'store'::"text"));



CREATE POLICY "expense_items_purchasing_read" ON "public"."expense_items" FOR SELECT TO "authenticated" USING ((("public"."get_my_role"() = 'purchasing'::"text") AND (EXISTS ( SELECT 1
   FROM "public"."expenses" "e"
  WHERE (("e"."id" = "expense_items"."expense_id") AND ("e"."po_id" IS NOT NULL))))));



CREATE POLICY "expense_items_role_policy" ON "public"."expense_items" FOR SELECT TO "authenticated" USING (("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'accounting'::"text", 'management'::"text"])));



CREATE POLICY "expense_items_role_write" ON "public"."expense_items" TO "authenticated" USING (("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'accounting'::"text", 'management'::"text"]))) WITH CHECK (("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'accounting'::"text", 'management'::"text"])));



ALTER TABLE "public"."expense_payment_schedules" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "expense_payment_schedules_read" ON "public"."expense_payment_schedules" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "expense_payment_schedules_write" ON "public"."expense_payment_schedules" TO "authenticated" USING (( SELECT "public"."can_write"('expenses'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('expenses'::"text") AS "can_write"));



ALTER TABLE "public"."expenses" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "expenses_080_store_read" ON "public"."expenses" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") = 'store'::"text"));



CREATE POLICY "expenses_purchasing_read" ON "public"."expenses" FOR SELECT TO "authenticated" USING ((("public"."get_my_role"() = 'purchasing'::"text") AND ("po_id" IS NOT NULL)));



CREATE POLICY "expenses_role_policy" ON "public"."expenses" TO "authenticated" USING (("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'accounting'::"text", 'management'::"text"]))) WITH CHECK (("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'accounting'::"text", 'management'::"text"])));



ALTER TABLE "public"."fleet_card_expenses" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "fleet_card_expenses_allow_all" ON "public"."fleet_card_expenses" USING (true) WITH CHECK (true);



ALTER TABLE "public"."fleet_vehicles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "fleet_vehicles_read" ON "public"."fleet_vehicles" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "fleet_vehicles_write" ON "public"."fleet_vehicles" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."goods_receipt_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "goods_receipt_items_080_read" ON "public"."goods_receipt_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "goods_receipt_items_080_write" ON "public"."goods_receipt_items" TO "authenticated" USING (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write"));



ALTER TABLE "public"."goods_receipts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "goods_receipts_080_read" ON "public"."goods_receipts" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "goods_receipts_080_write" ON "public"."goods_receipts" TO "authenticated" USING (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write"));



ALTER TABLE "public"."hr_departments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "hr_departments_hr" ON "public"."hr_departments" TO "authenticated" USING (( SELECT "public"."can_write"('hr'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('hr'::"text") AS "can_write"));



ALTER TABLE "public"."internal_expense_categories" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "internal_expense_categories_080_read" ON "public"."internal_expense_categories" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "internal_expense_categories_080_write" ON "public"."internal_expense_categories" TO "authenticated" USING (( SELECT "public"."can_write"('expenses'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('expenses'::"text") AS "can_write"));



ALTER TABLE "public"."inventory_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "inventory_items_080_read" ON "public"."inventory_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "inventory_items_080_write" ON "public"."inventory_items" TO "authenticated" USING (( SELECT "public"."can_write"('shared'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('shared'::"text") AS "can_write"));



ALTER TABLE "public"."inventory_stock" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "inventory_stock_allow_all" ON "public"."inventory_stock" USING (true) WITH CHECK (true);



ALTER TABLE "public"."item_categories" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "item_categories_080_read" ON "public"."item_categories" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "item_categories_080_write" ON "public"."item_categories" TO "authenticated" USING (( SELECT "public"."can_write"('stock_master'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('stock_master'::"text") AS "can_write"));



ALTER TABLE "public"."journal_entries" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "journal_entries_080_read" ON "public"."journal_entries" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "journal_entries_080_write" ON "public"."journal_entries" TO "authenticated" USING (( SELECT "public"."can_write"('shared'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('shared'::"text") AS "can_write"));



ALTER TABLE "public"."journal_entry_lines" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "journal_entry_lines_080_read" ON "public"."journal_entry_lines" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "journal_entry_lines_080_write" ON "public"."journal_entry_lines" TO "authenticated" USING (( SELECT "public"."can_write"('shared'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('shared'::"text") AS "can_write"));



ALTER TABLE "public"."journal_no_sequences" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."leave_requests" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "leave_requests_080_read" ON "public"."leave_requests" FOR SELECT TO "authenticated" USING (( SELECT "public"."can_write"('hr'::"text") AS "can_write"));



CREATE POLICY "leave_requests_080_write" ON "public"."leave_requests" TO "authenticated" USING (( SELECT "public"."can_write"('hr'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('hr'::"text") AS "can_write"));



ALTER TABLE "public"."payment_preparation_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "payment_preparation_items_080_read" ON "public"."payment_preparation_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "payment_preparation_items_080_write" ON "public"."payment_preparation_items" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."payment_preparations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "payment_preparations_080_read" ON "public"."payment_preparations" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "payment_preparations_080_write" ON "public"."payment_preparations" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."payment_transactions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "payment_transactions_080_read" ON "public"."payment_transactions" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "payment_transactions_080_write" ON "public"."payment_transactions" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."payroll_entries" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "payroll_entries_080_read" ON "public"."payroll_entries" FOR SELECT TO "authenticated" USING (( SELECT "public"."can_write"('hr'::"text") AS "can_write"));



CREATE POLICY "payroll_entries_080_write" ON "public"."payroll_entries" TO "authenticated" USING (( SELECT "public"."can_write"('hr'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('hr'::"text") AS "can_write"));



ALTER TABLE "public"."policy_backup_080" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."project_budget_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "project_budget_items_080_read" ON "public"."project_budget_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "project_budget_items_080_write" ON "public"."project_budget_items" TO "authenticated" USING (( SELECT "public"."can_write"('projects'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('projects'::"text") AS "can_write"));



ALTER TABLE "public"."projects" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "projects_080_read" ON "public"."projects" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "projects_080_write" ON "public"."projects" TO "authenticated" USING (( SELECT "public"."can_write"('projects'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('projects'::"text") AS "can_write"));



ALTER TABLE "public"."purchase_audit_log" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "purchase_audit_log_allow_all" ON "public"."purchase_audit_log" USING (true) WITH CHECK (true);



ALTER TABLE "public"."purchase_order_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "purchase_order_items_080_read" ON "public"."purchase_order_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "purchase_order_items_080_write" ON "public"."purchase_order_items" TO "authenticated" USING (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write"));



ALTER TABLE "public"."purchase_orders" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "purchase_orders_080_read" ON "public"."purchase_orders" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "purchase_orders_080_write" ON "public"."purchase_orders" TO "authenticated" USING (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write"));



ALTER TABLE "public"."purchase_requisition_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "purchase_requisition_items_080_read" ON "public"."purchase_requisition_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "purchase_requisition_items_080_write" ON "public"."purchase_requisition_items" TO "authenticated" USING (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write"));



ALTER TABLE "public"."purchase_requisitions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "purchase_requisitions_080_read" ON "public"."purchase_requisitions" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "purchase_requisitions_080_write" ON "public"."purchase_requisitions" TO "authenticated" USING (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write"));



ALTER TABLE "public"."quotation_installments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "quotation_installments_080_read" ON "public"."quotation_installments" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "quotation_installments_080_write" ON "public"."quotation_installments" TO "authenticated" USING (( SELECT "public"."can_write"('quotations'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('quotations'::"text") AS "can_write"));



ALTER TABLE "public"."quotation_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "quotation_items_080_read" ON "public"."quotation_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "quotation_items_080_write" ON "public"."quotation_items" TO "authenticated" USING (( SELECT "public"."can_write"('quotations'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('quotations'::"text") AS "can_write"));



ALTER TABLE "public"."quotations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "quotations_080_read" ON "public"."quotations" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "quotations_080_write" ON "public"."quotations" TO "authenticated" USING (( SELECT "public"."can_write"('quotations'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('quotations'::"text") AS "can_write"));



CREATE POLICY "read_audit" ON "public"."purchase_audit_log" FOR SELECT USING (("public"."get_my_role"() = ANY (ARRAY['admin'::"text", 'purchasing'::"text", 'store'::"text", 'management'::"text", 'accounting'::"text"])));



CREATE POLICY "read_fleet" ON "public"."fleet_card_expenses" FOR SELECT USING (true);



CREATE POLICY "read_own_profile" ON "public"."profiles" FOR SELECT USING ((("id" = "auth"."uid"()) OR ("public"."get_my_role"() = 'admin'::"text")));



CREATE POLICY "read_profile_names" ON "public"."profiles" FOR SELECT USING (("public"."get_my_role"() IS NOT NULL));



CREATE POLICY "read_retention" ON "public"."retention_guarantees" FOR SELECT USING (true);



ALTER TABLE "public"."retention_guarantees" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "retention_guarantees_allow_all" ON "public"."retention_guarantees" USING (true) WITH CHECK (true);



ALTER TABLE "public"."retention_payments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "retention_payments_read" ON "public"."retention_payments" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "retention_payments_write" ON "public"."retention_payments" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."sales_invoice_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "sales_invoice_items_080_read" ON "public"."sales_invoice_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "sales_invoice_items_080_write" ON "public"."sales_invoice_items" TO "authenticated" USING (( SELECT "public"."can_write"('sales_docs'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('sales_docs'::"text") AS "can_write"));



ALTER TABLE "public"."sales_invoices" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "sales_invoices_080_read" ON "public"."sales_invoices" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "sales_invoices_080_write" ON "public"."sales_invoices" TO "authenticated" USING (( SELECT "public"."can_write"('sales_docs'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('sales_docs'::"text") AS "can_write"));



ALTER TABLE "public"."site_staff" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "site_staff_read" ON "public"."site_staff" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "site_staff_write" ON "public"."site_staff" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."staff_salaries" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "staff_salaries_all" ON "public"."staff_salaries" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."staff_site_logs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "staff_site_logs_read" ON "public"."staff_site_logs" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "staff_site_logs_write" ON "public"."staff_site_logs" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."stock_adjustments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "stock_adjustments_080_read" ON "public"."stock_adjustments" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "stock_adjustments_080_write" ON "public"."stock_adjustments" TO "authenticated" USING (( SELECT "public"."can_write"('shared'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('shared'::"text") AS "can_write"));



ALTER TABLE "public"."stock_issue_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "stock_issue_items_080_read" ON "public"."stock_issue_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "stock_issue_items_080_write" ON "public"."stock_issue_items" TO "authenticated" USING (( SELECT "public"."can_write"('stock_issue'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('stock_issue'::"text") AS "can_write"));



ALTER TABLE "public"."stock_issues" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "stock_issues_080_read" ON "public"."stock_issues" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "stock_issues_080_write" ON "public"."stock_issues" TO "authenticated" USING (( SELECT "public"."can_write"('stock_issue'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('stock_issue'::"text") AS "can_write"));



ALTER TABLE "public"."stock_lots" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "stock_lots_080_read" ON "public"."stock_lots" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "stock_lots_080_write" ON "public"."stock_lots" TO "authenticated" USING (( SELECT "public"."can_write"('shared'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('shared'::"text") AS "can_write"));



ALTER TABLE "public"."tax_filings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "tax_filings_delete" ON "public"."tax_filings" FOR DELETE TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



CREATE POLICY "tax_filings_insert" ON "public"."tax_filings" FOR INSERT TO "authenticated" WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



CREATE POLICY "tax_filings_read" ON "public"."tax_filings" FOR SELECT TO "authenticated" USING ((( SELECT "public"."can_write"('accounting'::"text") AS "can_write") OR ( SELECT "public"."can_write"('hr'::"text") AS "can_write")));



ALTER TABLE "public"."tax_receipt_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "tax_receipt_items_080_read" ON "public"."tax_receipt_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "tax_receipt_items_080_write" ON "public"."tax_receipt_items" TO "authenticated" USING (( SELECT "public"."can_write"('sales_docs'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('sales_docs'::"text") AS "can_write"));



ALTER TABLE "public"."tax_receipts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "tax_receipts_080_read" ON "public"."tax_receipts" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "tax_receipts_080_write" ON "public"."tax_receipts" TO "authenticated" USING (( SELECT "public"."can_write"('sales_docs'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('sales_docs'::"text") AS "can_write"));



ALTER TABLE "public"."tax_records" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "tax_records_080_read" ON "public"."tax_records" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "tax_records_080_write" ON "public"."tax_records" TO "authenticated" USING (( SELECT "public"."can_write"('shared'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('shared'::"text") AS "can_write"));



ALTER TABLE "public"."vendors" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "vendors_080_read" ON "public"."vendors" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "vendors_080_write" ON "public"."vendors" TO "authenticated" USING (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('purchasing'::"text") AS "can_write"));



ALTER TABLE "public"."withholding_tax_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "withholding_tax_items_080_read" ON "public"."withholding_tax_items" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "withholding_tax_items_080_write" ON "public"."withholding_tax_items" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



ALTER TABLE "public"."withholding_taxes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "withholding_taxes_080_read" ON "public"."withholding_taxes" FOR SELECT TO "authenticated" USING ((( SELECT "public"."get_my_role"() AS "get_my_role") IS NOT NULL));



CREATE POLICY "withholding_taxes_080_write" ON "public"."withholding_taxes" TO "authenticated" USING (( SELECT "public"."can_write"('accounting'::"text") AS "can_write")) WITH CHECK (( SELECT "public"."can_write"('accounting'::"text") AS "can_write"));



CREATE POLICY "write_fleet" ON "public"."fleet_card_expenses" USING (true) WITH CHECK (true);



CREATE POLICY "write_retention" ON "public"."retention_guarantees" USING (true) WITH CHECK (true);





ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";


REVOKE USAGE ON SCHEMA "public" FROM PUBLIC;
GRANT ALL ON SCHEMA "public" TO PUBLIC;
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



















































































































































































































































GRANT ALL ON FUNCTION "public"."_consume_lots"("p_item_id" "uuid", "p_qty" numeric, "p_filter_source" boolean, "p_source" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."_consume_lots"("p_item_id" "uuid", "p_qty" numeric, "p_filter_source" boolean, "p_source" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_consume_lots"("p_item_id" "uuid", "p_qty" numeric, "p_filter_source" boolean, "p_source" "uuid") TO "anon";



REVOKE ALL ON FUNCTION "public"."_finalize_stock_issue_posting"("p_issue_id" "uuid") FROM PUBLIC;



GRANT ALL ON FUNCTION "public"."_po_snapshot"("p_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."_po_snapshot"("p_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_po_snapshot"("p_id" "uuid") TO "anon";



GRANT ALL ON FUNCTION "public"."_pr_snapshot"("p_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."_pr_snapshot"("p_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."_pr_snapshot"("p_id" "uuid") TO "anon";



GRANT ALL ON FUNCTION "public"."acct_role"("p_role" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."acct_role"("p_role" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."acct_role"("p_role" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."acct_role_code"("p_role" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."acct_role_code"("p_role" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."acct_role_code"("p_role" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."adjust_stock"("p_item_id" "uuid", "p_source_project_id" "uuid", "p_new_qty" numeric, "p_unit_cost" numeric, "p_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."adjust_stock"("p_item_id" "uuid", "p_source_project_id" "uuid", "p_new_qty" numeric, "p_unit_cost" numeric, "p_reason" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."adjust_stock"("p_item_id" "uuid", "p_source_project_id" "uuid", "p_new_qty" numeric, "p_unit_cost" numeric, "p_reason" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."ap_cancelled_zero_balance"() TO "anon";
GRANT ALL ON FUNCTION "public"."ap_cancelled_zero_balance"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."ap_cancelled_zero_balance"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."approve_stock_issue"("p_issue_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."approve_stock_issue"("p_issue_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."approve_stock_issue"("p_issue_id" "uuid") TO "service_role";



GRANT ALL ON TABLE "public"."sales_invoices" TO "anon";
GRANT ALL ON TABLE "public"."sales_invoices" TO "authenticated";
GRANT ALL ON TABLE "public"."sales_invoices" TO "service_role";



REVOKE ALL ON FUNCTION "public"."backfill_sales_invoice_items"("p_billing_id" "uuid", "p_items" "jsonb", "p_quotation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."backfill_sales_invoice_items"("p_billing_id" "uuid", "p_items" "jsonb", "p_quotation_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."can_write"("p_module" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_write"("p_module" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_write"("p_module" "text") TO "service_role";



GRANT ALL ON TABLE "public"."expenses" TO "anon";
GRANT ALL ON TABLE "public"."expenses" TO "authenticated";
GRANT ALL ON TABLE "public"."expenses" TO "service_role";



REVOKE ALL ON FUNCTION "public"."cancel_expense"("p_id" "uuid", "p_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_expense"("p_id" "uuid", "p_reason" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cancel_expense_of_cancelled_po"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."cancel_expense_payment"("p_payment_id" "uuid", "p_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_expense_payment"("p_payment_id" "uuid", "p_reason" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."cancel_po_payment"("p_payment_id" "uuid", "p_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_po_payment"("p_payment_id" "uuid", "p_reason" "text") TO "authenticated";



GRANT ALL ON FUNCTION "public"."cancel_purchase_order"("p_po_id" "uuid", "p_reason" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."cancel_purchase_order"("p_po_id" "uuid", "p_reason" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."cancel_purchase_order"("p_po_id" "uuid", "p_reason" "text") TO "anon";



REVOKE ALL ON FUNCTION "public"."cancel_sales_document"("p_doc_type" "text", "p_doc_id" "uuid", "p_reason" "text", "p_preview" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_sales_document"("p_doc_type" "text", "p_doc_id" "uuid", "p_reason" "text", "p_preview" boolean) TO "authenticated";



GRANT ALL ON FUNCTION "public"."check_journal_entry_balance"() TO "anon";
GRANT ALL ON FUNCTION "public"."check_journal_entry_balance"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."check_journal_entry_balance"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."clear_mock_store_data"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."clear_mock_store_data"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."clear_mock_store_data"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."confirm_goods_receipt"("p_po_id" "uuid", "p_items" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."confirm_goods_receipt"("p_po_id" "uuid", "p_items" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."confirm_goods_receipt"("p_po_id" "uuid", "p_items" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."confirm_stock_issue"("p_project_id" "uuid", "p_items" "jsonb", "p_notes" "text", "p_issue_target" "text", "p_issue_reason" "text", "p_target_location" "text", "p_require_approval" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."confirm_stock_issue"("p_project_id" "uuid", "p_items" "jsonb", "p_notes" "text", "p_issue_target" "text", "p_issue_reason" "text", "p_target_location" "text", "p_require_approval" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."confirm_stock_issue"("p_project_id" "uuid", "p_items" "jsonb", "p_notes" "text", "p_issue_target" "text", "p_issue_reason" "text", "p_target_location" "text", "p_require_approval" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."consume_stock_lots_fifo"("p_item_id" "uuid", "p_qty" numeric) TO "anon";
GRANT ALL ON FUNCTION "public"."consume_stock_lots_fifo"("p_item_id" "uuid", "p_qty" numeric) TO "authenticated";
GRANT ALL ON FUNCTION "public"."consume_stock_lots_fifo"("p_item_id" "uuid", "p_qty" numeric) TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_billing_note"("p_header" "jsonb", "p_items" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_billing_note"("p_header" "jsonb", "p_items" "jsonb") TO "authenticated";



GRANT ALL ON TABLE "public"."tax_receipts" TO "anon";
GRANT ALL ON TABLE "public"."tax_receipts" TO "authenticated";
GRANT ALL ON TABLE "public"."tax_receipts" TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_cash_tax_receipt"("p_header" "jsonb", "p_items" "jsonb", "p_receive_account_code" "text", "p_wht_rate" numeric, "p_slip_keys" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_cash_tax_receipt"("p_header" "jsonb", "p_items" "jsonb", "p_receive_account_code" "text", "p_wht_rate" numeric, "p_slip_keys" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."create_expense"("p_header" "jsonb", "p_items" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_expense"("p_header" "jsonb", "p_items" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."create_purchase_order"("p_pr_id" "uuid", "p_project_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_purchase_order"("p_pr_id" "uuid", "p_project_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_purchase_order"("p_pr_id" "uuid", "p_project_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_purchase_requisition"("p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_purchase_requisition"("p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_purchase_requisition"("p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_tax_receipt"("p_billing_id" "uuid", "p_issue_date" "date", "p_received_date" "date", "p_receive_account_code" "text", "p_wht_rate" numeric, "p_slip_keys" "jsonb", "p_notes" "text", "p_amount" numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_tax_receipt"("p_billing_id" "uuid", "p_issue_date" "date", "p_received_date" "date", "p_receive_account_code" "text", "p_wht_rate" numeric, "p_slip_keys" "jsonb", "p_notes" "text", "p_amount" numeric) TO "authenticated";



GRANT ALL ON FUNCTION "public"."credit_notes_cap_check"() TO "anon";
GRANT ALL ON FUNCTION "public"."credit_notes_cap_check"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."credit_notes_cap_check"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."delete_inventory_item_cascade"("p_item_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_inventory_item_cascade"("p_item_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."delete_inventory_item_cascade"("p_item_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."delete_purchase_order"("p_po_id" "uuid", "p_reason" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."delete_purchase_order"("p_po_id" "uuid", "p_reason" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."delete_purchase_order"("p_po_id" "uuid", "p_reason" "text") TO "anon";



GRANT ALL ON FUNCTION "public"."delete_purchase_requisition"("p_pr_id" "uuid", "p_reason" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."delete_purchase_requisition"("p_pr_id" "uuid", "p_reason" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."delete_purchase_requisition"("p_pr_id" "uuid", "p_reason" "text") TO "anon";



REVOKE ALL ON FUNCTION "public"."dispose_assets_of_cancelled_expense"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."expense_block_cancel_in_pay_prep"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."expense_block_cancel_in_pay_prep"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."expense_check_header"("h" "jsonb") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."expense_check_role"("p_has_po" boolean) FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."expense_has_active_payment"("p_expense_id" "uuid", "p_po_id" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."expense_post_journal"("p_expense_id" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."expense_save_items"("p_expense_id" "uuid", "p_items" "jsonb") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."expense_sync_accounting_status"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."expense_sync_accounting_status"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."expense_vat_override"("h" "jsonb", "p_tax_type" "text", "p_sub" numeric, "p_vat" numeric, "p_total" numeric, "p_wht" numeric, "p_wht_rate" numeric, OUT "subtotal" numeric, OUT "vat_amount" numeric, OUT "total_amount" numeric, OUT "wht_amount" numeric) FROM PUBLIC;



GRANT ALL ON FUNCTION "public"."generate_doc_no"("p_prefix" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."generate_doc_no"("p_prefix" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_doc_no"("p_prefix" "text") TO "anon";



GRANT ALL ON FUNCTION "public"."generate_item_code"("p_category_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."generate_item_code"("p_category_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_item_code"("p_category_id" "uuid") TO "anon";



GRANT ALL ON FUNCTION "public"."generate_journal_entry_no"("p_date" "date", "p_prefix" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."generate_journal_entry_no"("p_date" "date", "p_prefix" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_journal_entry_no"("p_date" "date", "p_prefix" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_my_role"() TO "anon";
GRANT ALL ON FUNCTION "public"."get_my_role"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_my_role"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."module_write_roles"("p_module" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."module_write_roles"("p_module" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."module_write_roles"("p_module" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."next_doc_no"("p_prefix" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."next_doc_no"("p_prefix" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."next_doc_no"("p_prefix" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."next_monthly_doc_no"("p_prefix" "text", "p_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."next_monthly_doc_no"("p_prefix" "text", "p_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."next_monthly_doc_no"("p_prefix" "text", "p_date" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."on_goods_receipt_items_accounting"() TO "anon";
GRANT ALL ON FUNCTION "public"."on_goods_receipt_items_accounting"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."on_goods_receipt_items_accounting"() TO "service_role";



GRANT ALL ON FUNCTION "public"."on_sales_invoice_status_change"() TO "anon";
GRANT ALL ON FUNCTION "public"."on_sales_invoice_status_change"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."on_sales_invoice_status_change"() TO "service_role";



GRANT ALL ON TABLE "public"."payment_transactions" TO "anon";
GRANT ALL ON TABLE "public"."payment_transactions" TO "authenticated";
GRANT ALL ON TABLE "public"."payment_transactions" TO "service_role";



REVOKE ALL ON FUNCTION "public"."pay_expense"("p_expense_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_method" "text", "p_payment_account_id" "uuid", "p_reference" "text", "p_notes" "text", "p_slip_keys" "jsonb", "p_advance_payer" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."pay_expense"("p_expense_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_method" "text", "p_payment_account_id" "uuid", "p_reference" "text", "p_notes" "text", "p_slip_keys" "jsonb", "p_advance_payer" "text") TO "authenticated";



GRANT ALL ON TABLE "public"."payment_preparations" TO "anon";
GRANT ALL ON TABLE "public"."payment_preparations" TO "authenticated";
GRANT ALL ON TABLE "public"."payment_preparations" TO "service_role";



REVOKE ALL ON FUNCTION "public"."pay_payment_preparation"("p_id" "uuid", "p_pay_date" "date", "p_payment_account_id" "uuid", "p_wht_form" "text", "p_slip_keys" "jsonb", "p_approver" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."pay_payment_preparation"("p_id" "uuid", "p_pay_date" "date", "p_payment_account_id" "uuid", "p_wht_form" "text", "p_slip_keys" "jsonb", "p_approver" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."pay_po_ap"("p_doc_type" "text", "p_doc_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_expected_paid" numeric, "p_payload" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."pay_po_ap"("p_doc_type" "text", "p_doc_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_expected_paid" numeric, "p_payload" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pay_po_ap"("p_doc_type" "text", "p_doc_id" "uuid", "p_amount" numeric, "p_pay_date" "date", "p_expected_paid" numeric, "p_payload" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."payroll_tax_rows"("p_year" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."payroll_tax_rows"("p_year" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."payroll_tax_rows"("p_year" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."po_block_cancel_if_tax_filed"() TO "anon";
GRANT ALL ON FUNCTION "public"."po_block_cancel_if_tax_filed"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."po_block_cancel_if_tax_filed"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."po_cancel_reset_received_qty"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."po_cancel_reset_received_qty"() TO "service_role";



GRANT ALL ON FUNCTION "public"."po_item_line_total"() TO "anon";
GRANT ALL ON FUNCTION "public"."po_item_line_total"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."po_item_line_total"() TO "service_role";



GRANT ALL ON FUNCTION "public"."po_lock_terms_after_receipt"() TO "anon";
GRANT ALL ON FUNCTION "public"."po_lock_terms_after_receipt"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."po_lock_terms_after_receipt"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."post_goods_receipt_accounting_and_ap"("p_grn_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."post_goods_receipt_accounting_and_ap"("p_grn_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."post_goods_receipt_accounting_and_ap"("p_grn_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."post_module_jvs"("p_prefix" "text", "p_entries" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."post_module_jvs"("p_prefix" "text", "p_entries" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."post_module_jvs"("p_prefix" "text", "p_entries" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."prevent_modifying_approved_journal_lines"() TO "anon";
GRANT ALL ON FUNCTION "public"."prevent_modifying_approved_journal_lines"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_modifying_approved_journal_lines"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."reject_stock_issue"("p_issue_id" "uuid", "p_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reject_stock_issue"("p_issue_id" "uuid", "p_reason" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."reject_stock_issue"("p_issue_id" "uuid", "p_reason" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."resolve_po_effective_tax"("p_po_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."resolve_po_effective_tax"("p_po_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."resolve_po_effective_tax"("p_po_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."sales_billing_account_id"("p_code" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."sales_billing_void_journal"("p_jv_id" "uuid", "p_doc_no" "text") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."sales_doc_check_items"("p_items" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sales_doc_check_items"("p_items" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sales_doc_check_items"("p_items" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."sales_doc_line_total"("p_item" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sales_doc_line_total"("p_item" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sales_doc_line_total"("p_item" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."sales_doc_num"("p_val" "text", "p_label" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sales_doc_num"("p_val" "text", "p_label" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sales_doc_num"("p_val" "text", "p_label" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."sales_doc_summary"("p_doc_type" "text", "p_search" "text", "p_date_from" "date", "p_date_to" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sales_doc_summary"("p_doc_type" "text", "p_search" "text", "p_date_from" "date", "p_date_to" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sales_doc_summary"("p_doc_type" "text", "p_search" "text", "p_date_from" "date", "p_date_to" "date") TO "service_role";



REVOKE ALL ON FUNCTION "public"."sales_doc_totals"("p_items" "jsonb", "p_tax_type" "text", "p_vat_rate" numeric, "p_discount" numeric, "p_wht_rate" numeric, OUT "subtotal" numeric, OUT "vat_amount" numeric, OUT "total_amount" numeric, OUT "wht_amount" numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sales_doc_totals"("p_items" "jsonb", "p_tax_type" "text", "p_vat_rate" numeric, "p_discount" numeric, "p_wht_rate" numeric, OUT "subtotal" numeric, OUT "vat_amount" numeric, OUT "total_amount" numeric, OUT "wht_amount" numeric) TO "authenticated";
GRANT ALL ON FUNCTION "public"."sales_doc_totals"("p_items" "jsonb", "p_tax_type" "text", "p_vat_rate" numeric, "p_discount" numeric, "p_wht_rate" numeric, OUT "subtotal" numeric, OUT "vat_amount" numeric, OUT "total_amount" numeric, OUT "wht_amount" numeric) TO "service_role";



REVOKE ALL ON FUNCTION "public"."save_purchase_order"("p_po_id" "uuid", "p_pr_id" "uuid", "p_project_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb", "p_extra" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."save_purchase_order"("p_po_id" "uuid", "p_pr_id" "uuid", "p_project_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb", "p_extra" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."save_purchase_order"("p_po_id" "uuid", "p_pr_id" "uuid", "p_project_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb", "p_extra" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."save_purchase_requisition"("p_pr_id" "uuid", "p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb", "p_extra" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."save_purchase_requisition"("p_pr_id" "uuid", "p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb", "p_extra" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."save_purchase_requisition"("p_pr_id" "uuid", "p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb", "p_extra" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_expense_status"("p_id" "uuid", "p_status" "text", "p_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_expense_status"("p_id" "uuid", "p_status" "text", "p_reason" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."set_po_tax_filing"("p_ids" "uuid"[], "p_month" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_po_tax_filing"("p_ids" "uuid"[], "p_month" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."set_po_tax_filing"("p_ids" "uuid"[], "p_month" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_po_tax_filing"("p_ids" "uuid"[], "p_month" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_project_extension"("p_id" "uuid", "p_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_project_extension"("p_id" "uuid", "p_date" "date") TO "anon";
GRANT ALL ON FUNCTION "public"."set_project_extension"("p_id" "uuid", "p_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_project_extension"("p_id" "uuid", "p_date" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."stamp_item_update"() TO "anon";
GRANT ALL ON FUNCTION "public"."stamp_item_update"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."stamp_item_update"() TO "service_role";



GRANT ALL ON FUNCTION "public"."store_add_item"("p_item_name" "text", "p_unit" "text", "p_category_id" "uuid", "p_reorder_point" numeric, "p_image_url" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."store_add_item"("p_item_name" "text", "p_unit" "text", "p_category_id" "uuid", "p_reorder_point" numeric, "p_image_url" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."store_add_item"("p_item_name" "text", "p_unit" "text", "p_category_id" "uuid", "p_reorder_point" numeric, "p_image_url" "text") TO "anon";



GRANT ALL ON FUNCTION "public"."sync_po_to_accounts_payable"() TO "anon";
GRANT ALL ON FUNCTION "public"."sync_po_to_accounts_payable"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."sync_po_to_accounts_payable"() TO "service_role";



GRANT ALL ON FUNCTION "public"."tax_records_wht_filed_guard"() TO "anon";
GRANT ALL ON FUNCTION "public"."tax_records_wht_filed_guard"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."tax_records_wht_filed_guard"() TO "service_role";



GRANT ALL ON FUNCTION "public"."tax_records_wht_filed_stamp"() TO "anon";
GRANT ALL ON FUNCTION "public"."tax_records_wht_filed_stamp"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."tax_records_wht_filed_stamp"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."tax_records_wht_payee_fill"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."tax_records_wht_payee_fill"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."tax_records_wht_payee_fill"() TO "service_role";



GRANT ALL ON FUNCTION "public"."trg_account_role_validate"() TO "anon";
GRANT ALL ON FUNCTION "public"."trg_account_role_validate"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."trg_account_role_validate"() TO "service_role";



GRANT ALL ON FUNCTION "public"."trg_coa_protect_role_accounts"() TO "anon";
GRANT ALL ON FUNCTION "public"."trg_coa_protect_role_accounts"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."trg_coa_protect_role_accounts"() TO "service_role";



GRANT ALL ON FUNCTION "public"."trg_payment_account_validate"() TO "anon";
GRANT ALL ON FUNCTION "public"."trg_payment_account_validate"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."trg_payment_account_validate"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."unpost_module_jvs"("p_prefix" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."unpost_module_jvs"("p_prefix" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."unpost_module_jvs"("p_prefix" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."update_expense"("p_id" "uuid", "p_header" "jsonb", "p_items" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_expense"("p_id" "uuid", "p_header" "jsonb", "p_items" "jsonb") TO "authenticated";



GRANT ALL ON FUNCTION "public"."update_purchase_order"("p_po_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_purchase_order"("p_po_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."update_purchase_order"("p_po_id" "uuid", "p_vendor_id" "uuid", "p_items" "jsonb") TO "anon";



GRANT ALL ON FUNCTION "public"."update_purchase_requisition"("p_pr_id" "uuid", "p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_purchase_requisition"("p_pr_id" "uuid", "p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."update_purchase_requisition"("p_pr_id" "uuid", "p_project_id" "uuid", "p_notes" "text", "p_items" "jsonb") TO "anon";



REVOKE ALL ON FUNCTION "public"."void_payment_preparation"("p_id" "uuid", "p_reason" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."void_payment_preparation"("p_id" "uuid", "p_reason" "text") TO "authenticated";


















GRANT ALL ON TABLE "public"."accounting_account_roles" TO "anon";
GRANT ALL ON TABLE "public"."accounting_account_roles" TO "authenticated";
GRANT ALL ON TABLE "public"."accounting_account_roles" TO "service_role";



GRANT ALL ON TABLE "public"."accounts_payable" TO "anon";
GRANT ALL ON TABLE "public"."accounts_payable" TO "authenticated";
GRANT ALL ON TABLE "public"."accounts_payable" TO "service_role";



GRANT ALL ON TABLE "public"."asset_categories" TO "anon";
GRANT ALL ON TABLE "public"."asset_categories" TO "authenticated";
GRANT ALL ON TABLE "public"."asset_categories" TO "service_role";



GRANT ALL ON TABLE "public"."asset_depreciation_postings" TO "anon";
GRANT ALL ON TABLE "public"."asset_depreciation_postings" TO "authenticated";
GRANT ALL ON TABLE "public"."asset_depreciation_postings" TO "service_role";



GRANT ALL ON TABLE "public"."attendance_records" TO "anon";
GRANT ALL ON TABLE "public"."attendance_records" TO "authenticated";
GRANT ALL ON TABLE "public"."attendance_records" TO "service_role";



GRANT ALL ON TABLE "public"."boq_items" TO "anon";
GRANT ALL ON TABLE "public"."boq_items" TO "authenticated";
GRANT ALL ON TABLE "public"."boq_items" TO "service_role";



GRANT ALL ON TABLE "public"."boqs" TO "anon";
GRANT ALL ON TABLE "public"."boqs" TO "authenticated";
GRANT ALL ON TABLE "public"."boqs" TO "service_role";



GRANT ALL ON TABLE "public"."chart_of_accounts" TO "anon";
GRANT ALL ON TABLE "public"."chart_of_accounts" TO "authenticated";
GRANT ALL ON TABLE "public"."chart_of_accounts" TO "service_role";



GRANT ALL ON TABLE "public"."company_assets" TO "anon";
GRANT ALL ON TABLE "public"."company_assets" TO "authenticated";
GRANT ALL ON TABLE "public"."company_assets" TO "service_role";



GRANT ALL ON TABLE "public"."company_payment_accounts" TO "anon";
GRANT ALL ON TABLE "public"."company_payment_accounts" TO "authenticated";
GRANT ALL ON TABLE "public"."company_payment_accounts" TO "service_role";



GRANT ALL ON TABLE "public"."company_profile" TO "service_role";
GRANT SELECT,INSERT,UPDATE ON TABLE "public"."company_profile" TO "authenticated";



GRANT ALL ON TABLE "public"."contact_attachments" TO "anon";
GRANT ALL ON TABLE "public"."contact_attachments" TO "authenticated";
GRANT ALL ON TABLE "public"."contact_attachments" TO "service_role";



GRANT ALL ON TABLE "public"."contact_bank_accounts" TO "anon";
GRANT ALL ON TABLE "public"."contact_bank_accounts" TO "authenticated";
GRANT ALL ON TABLE "public"."contact_bank_accounts" TO "service_role";



GRANT ALL ON TABLE "public"."contacts" TO "anon";
GRANT ALL ON TABLE "public"."contacts" TO "authenticated";
GRANT ALL ON TABLE "public"."contacts" TO "service_role";



GRANT ALL ON TABLE "public"."credit_notes" TO "anon";
GRANT ALL ON TABLE "public"."credit_notes" TO "authenticated";
GRANT ALL ON TABLE "public"."credit_notes" TO "service_role";



GRANT ALL ON TABLE "public"."customers" TO "anon";
GRANT ALL ON TABLE "public"."customers" TO "authenticated";
GRANT ALL ON TABLE "public"."customers" TO "service_role";



GRANT ALL ON TABLE "public"."daily_labor_lines" TO "anon";
GRANT ALL ON TABLE "public"."daily_labor_lines" TO "authenticated";
GRANT ALL ON TABLE "public"."daily_labor_lines" TO "service_role";



GRANT ALL ON TABLE "public"."daily_labor_sheets" TO "anon";
GRANT ALL ON TABLE "public"."daily_labor_sheets" TO "authenticated";
GRANT ALL ON TABLE "public"."daily_labor_sheets" TO "service_role";



GRANT ALL ON SEQUENCE "public"."delivery_note_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."delivery_note_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."delivery_note_seq" TO "service_role";



GRANT ALL ON TABLE "public"."delivery_notes" TO "anon";
GRANT ALL ON TABLE "public"."delivery_notes" TO "authenticated";
GRANT ALL ON TABLE "public"."delivery_notes" TO "service_role";



GRANT ALL ON TABLE "public"."doc_sequences" TO "anon";
GRANT ALL ON TABLE "public"."doc_sequences" TO "authenticated";
GRANT ALL ON TABLE "public"."doc_sequences" TO "service_role";



GRANT ALL ON TABLE "public"."doc_sequences_monthly" TO "anon";
GRANT ALL ON TABLE "public"."doc_sequences_monthly" TO "authenticated";
GRANT ALL ON TABLE "public"."doc_sequences_monthly" TO "service_role";



GRANT ALL ON TABLE "public"."employee_documents" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_documents" TO "service_role";



GRANT ALL ON TABLE "public"."employee_history" TO "authenticated";
GRANT ALL ON TABLE "public"."employee_history" TO "service_role";



GRANT ALL ON TABLE "public"."employees" TO "anon";
GRANT ALL ON TABLE "public"."employees" TO "authenticated";
GRANT ALL ON TABLE "public"."employees" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN,UPDATE ON TABLE "public"."expense_items" TO "authenticated";
GRANT ALL ON TABLE "public"."expense_items" TO "service_role";



GRANT ALL ON TABLE "public"."expense_payment_schedules" TO "anon";
GRANT ALL ON TABLE "public"."expense_payment_schedules" TO "authenticated";
GRANT ALL ON TABLE "public"."expense_payment_schedules" TO "service_role";



GRANT ALL ON TABLE "public"."expenses_with_payment" TO "authenticated";
GRANT ALL ON TABLE "public"."expenses_with_payment" TO "service_role";



GRANT ALL ON TABLE "public"."fleet_card_expenses" TO "anon";
GRANT ALL ON TABLE "public"."fleet_card_expenses" TO "authenticated";
GRANT ALL ON TABLE "public"."fleet_card_expenses" TO "service_role";



GRANT ALL ON TABLE "public"."fleet_vehicles" TO "anon";
GRANT ALL ON TABLE "public"."fleet_vehicles" TO "authenticated";
GRANT ALL ON TABLE "public"."fleet_vehicles" TO "service_role";



GRANT ALL ON TABLE "public"."goods_receipt_items" TO "anon";
GRANT ALL ON TABLE "public"."goods_receipt_items" TO "authenticated";
GRANT ALL ON TABLE "public"."goods_receipt_items" TO "service_role";
GRANT ALL ON TABLE "public"."goods_receipt_items" TO PUBLIC;



GRANT ALL ON TABLE "public"."goods_receipts" TO "anon";
GRANT ALL ON TABLE "public"."goods_receipts" TO "authenticated";
GRANT ALL ON TABLE "public"."goods_receipts" TO "service_role";
GRANT ALL ON TABLE "public"."goods_receipts" TO PUBLIC;



GRANT ALL ON TABLE "public"."hr_departments" TO "authenticated";
GRANT ALL ON TABLE "public"."hr_departments" TO "service_role";



GRANT ALL ON TABLE "public"."internal_expense_categories" TO "anon";
GRANT ALL ON TABLE "public"."internal_expense_categories" TO "authenticated";
GRANT ALL ON TABLE "public"."internal_expense_categories" TO "service_role";



GRANT ALL ON SEQUENCE "public"."inventory_item_code_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."inventory_item_code_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."inventory_item_code_seq" TO "service_role";
GRANT ALL ON SEQUENCE "public"."inventory_item_code_seq" TO PUBLIC;



GRANT ALL ON TABLE "public"."inventory_items" TO "anon";
GRANT ALL ON TABLE "public"."inventory_items" TO "authenticated";
GRANT ALL ON TABLE "public"."inventory_items" TO "service_role";
GRANT ALL ON TABLE "public"."inventory_items" TO PUBLIC;



GRANT INSERT("item_name"),UPDATE("item_name") ON TABLE "public"."inventory_items" TO "authenticated";



GRANT INSERT("unit"),UPDATE("unit") ON TABLE "public"."inventory_items" TO "authenticated";



GRANT INSERT("reorder_point"),UPDATE("reorder_point") ON TABLE "public"."inventory_items" TO "authenticated";



GRANT INSERT("category_id"),UPDATE("category_id") ON TABLE "public"."inventory_items" TO "authenticated";



GRANT UPDATE("image_url") ON TABLE "public"."inventory_items" TO "authenticated";



GRANT ALL ON TABLE "public"."inventory_stock" TO "anon";
GRANT ALL ON TABLE "public"."inventory_stock" TO "authenticated";
GRANT ALL ON TABLE "public"."inventory_stock" TO "service_role";
GRANT ALL ON TABLE "public"."inventory_stock" TO PUBLIC;



GRANT ALL ON TABLE "public"."item_categories" TO "anon";
GRANT ALL ON TABLE "public"."item_categories" TO "authenticated";
GRANT ALL ON TABLE "public"."item_categories" TO "service_role";
GRANT ALL ON TABLE "public"."item_categories" TO PUBLIC;



GRANT ALL ON TABLE "public"."journal_entries" TO "anon";
GRANT ALL ON TABLE "public"."journal_entries" TO "authenticated";
GRANT ALL ON TABLE "public"."journal_entries" TO "service_role";



GRANT ALL ON TABLE "public"."journal_entry_lines" TO "anon";
GRANT ALL ON TABLE "public"."journal_entry_lines" TO "authenticated";
GRANT ALL ON TABLE "public"."journal_entry_lines" TO "service_role";



GRANT ALL ON TABLE "public"."journal_no_sequences" TO "anon";
GRANT ALL ON TABLE "public"."journal_no_sequences" TO "authenticated";
GRANT ALL ON TABLE "public"."journal_no_sequences" TO "service_role";



GRANT ALL ON TABLE "public"."leave_requests" TO "anon";
GRANT ALL ON TABLE "public"."leave_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."leave_requests" TO "service_role";



GRANT ALL ON TABLE "public"."payment_preparation_items" TO "anon";
GRANT ALL ON TABLE "public"."payment_preparation_items" TO "authenticated";
GRANT ALL ON TABLE "public"."payment_preparation_items" TO "service_role";



GRANT ALL ON TABLE "public"."payroll_entries" TO "anon";
GRANT ALL ON TABLE "public"."payroll_entries" TO "authenticated";
GRANT ALL ON TABLE "public"."payroll_entries" TO "service_role";



GRANT ALL ON TABLE "public"."policy_backup_080" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."project_budget_items" TO "anon";
GRANT ALL ON TABLE "public"."project_budget_items" TO "authenticated";
GRANT ALL ON TABLE "public"."project_budget_items" TO "service_role";



GRANT ALL ON TABLE "public"."projects" TO "anon";
GRANT ALL ON TABLE "public"."projects" TO "authenticated";
GRANT ALL ON TABLE "public"."projects" TO "service_role";



GRANT ALL ON TABLE "public"."purchase_orders" TO "anon";
GRANT ALL ON TABLE "public"."purchase_orders" TO "authenticated";
GRANT ALL ON TABLE "public"."purchase_orders" TO "service_role";
GRANT ALL ON TABLE "public"."purchase_orders" TO PUBLIC;



GRANT ALL ON TABLE "public"."project_purchasing_summary" TO "anon";
GRANT ALL ON TABLE "public"."project_purchasing_summary" TO "authenticated";
GRANT ALL ON TABLE "public"."project_purchasing_summary" TO "service_role";



GRANT ALL ON TABLE "public"."purchase_audit_log" TO "anon";
GRANT ALL ON TABLE "public"."purchase_audit_log" TO "authenticated";
GRANT ALL ON TABLE "public"."purchase_audit_log" TO "service_role";



GRANT ALL ON TABLE "public"."purchase_order_items" TO "anon";
GRANT ALL ON TABLE "public"."purchase_order_items" TO "authenticated";
GRANT ALL ON TABLE "public"."purchase_order_items" TO "service_role";
GRANT ALL ON TABLE "public"."purchase_order_items" TO PUBLIC;



GRANT ALL ON TABLE "public"."purchase_requisition_items" TO "anon";
GRANT ALL ON TABLE "public"."purchase_requisition_items" TO "authenticated";
GRANT ALL ON TABLE "public"."purchase_requisition_items" TO "service_role";
GRANT ALL ON TABLE "public"."purchase_requisition_items" TO PUBLIC;



GRANT ALL ON TABLE "public"."purchase_requisitions" TO "anon";
GRANT ALL ON TABLE "public"."purchase_requisitions" TO "authenticated";
GRANT ALL ON TABLE "public"."purchase_requisitions" TO "service_role";
GRANT ALL ON TABLE "public"."purchase_requisitions" TO PUBLIC;



GRANT ALL ON TABLE "public"."quotation_installments" TO "anon";
GRANT ALL ON TABLE "public"."quotation_installments" TO "authenticated";
GRANT ALL ON TABLE "public"."quotation_installments" TO "service_role";



GRANT ALL ON TABLE "public"."quotation_items" TO "anon";
GRANT ALL ON TABLE "public"."quotation_items" TO "authenticated";
GRANT ALL ON TABLE "public"."quotation_items" TO "service_role";



GRANT ALL ON TABLE "public"."quotations" TO "anon";
GRANT ALL ON TABLE "public"."quotations" TO "authenticated";
GRANT ALL ON TABLE "public"."quotations" TO "service_role";



GRANT ALL ON TABLE "public"."retention_guarantees" TO "anon";
GRANT ALL ON TABLE "public"."retention_guarantees" TO "authenticated";
GRANT ALL ON TABLE "public"."retention_guarantees" TO "service_role";



GRANT ALL ON TABLE "public"."retention_payments" TO "anon";
GRANT ALL ON TABLE "public"."retention_payments" TO "authenticated";
GRANT ALL ON TABLE "public"."retention_payments" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."sales_invoice_items" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."sales_invoice_items" TO "authenticated";
GRANT ALL ON TABLE "public"."sales_invoice_items" TO "service_role";



GRANT ALL ON TABLE "public"."site_staff" TO "anon";
GRANT ALL ON TABLE "public"."site_staff" TO "authenticated";
GRANT ALL ON TABLE "public"."site_staff" TO "service_role";



GRANT ALL ON TABLE "public"."staff_salaries" TO "anon";
GRANT ALL ON TABLE "public"."staff_salaries" TO "authenticated";
GRANT ALL ON TABLE "public"."staff_salaries" TO "service_role";



GRANT ALL ON TABLE "public"."staff_site_logs" TO "anon";
GRANT ALL ON TABLE "public"."staff_site_logs" TO "authenticated";
GRANT ALL ON TABLE "public"."staff_site_logs" TO "service_role";



GRANT ALL ON TABLE "public"."stock_adjustments" TO "anon";
GRANT ALL ON TABLE "public"."stock_adjustments" TO "authenticated";
GRANT ALL ON TABLE "public"."stock_adjustments" TO "service_role";
GRANT ALL ON TABLE "public"."stock_adjustments" TO PUBLIC;



GRANT ALL ON TABLE "public"."stock_issue_items" TO "anon";
GRANT ALL ON TABLE "public"."stock_issue_items" TO "authenticated";
GRANT ALL ON TABLE "public"."stock_issue_items" TO "service_role";
GRANT ALL ON TABLE "public"."stock_issue_items" TO PUBLIC;



GRANT ALL ON TABLE "public"."stock_issues" TO "anon";
GRANT ALL ON TABLE "public"."stock_issues" TO "authenticated";
GRANT ALL ON TABLE "public"."stock_issues" TO "service_role";
GRANT ALL ON TABLE "public"."stock_issues" TO PUBLIC;



GRANT ALL ON TABLE "public"."stock_lots" TO "anon";
GRANT ALL ON TABLE "public"."stock_lots" TO "authenticated";
GRANT ALL ON TABLE "public"."stock_lots" TO "service_role";
GRANT ALL ON TABLE "public"."stock_lots" TO PUBLIC;



GRANT ALL ON TABLE "public"."tax_filings" TO "authenticated";
GRANT ALL ON TABLE "public"."tax_filings" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."tax_receipt_items" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE "public"."tax_receipt_items" TO "authenticated";
GRANT ALL ON TABLE "public"."tax_receipt_items" TO "service_role";



GRANT ALL ON TABLE "public"."tax_records" TO "anon";
GRANT ALL ON TABLE "public"."tax_records" TO "authenticated";
GRANT ALL ON TABLE "public"."tax_records" TO "service_role";



GRANT ALL ON TABLE "public"."vendors" TO "anon";
GRANT ALL ON TABLE "public"."vendors" TO "authenticated";
GRANT ALL ON TABLE "public"."vendors" TO "service_role";



GRANT ALL ON TABLE "public"."view_general_ledger" TO "anon";
GRANT ALL ON TABLE "public"."view_general_ledger" TO "authenticated";
GRANT ALL ON TABLE "public"."view_general_ledger" TO "service_role";



GRANT ALL ON TABLE "public"."view_trial_balance" TO "anon";
GRANT ALL ON TABLE "public"."view_trial_balance" TO "authenticated";
GRANT ALL ON TABLE "public"."view_trial_balance" TO "service_role";



GRANT ALL ON TABLE "public"."withholding_tax_items" TO "anon";
GRANT ALL ON TABLE "public"."withholding_tax_items" TO "authenticated";
GRANT ALL ON TABLE "public"."withholding_tax_items" TO "service_role";



GRANT ALL ON TABLE "public"."withholding_taxes" TO "anon";
GRANT ALL ON TABLE "public"."withholding_taxes" TO "authenticated";
GRANT ALL ON TABLE "public"."withholding_taxes" TO "service_role";









ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";




























