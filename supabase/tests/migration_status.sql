-- Read-only (audit H4): which migrations this database has. One SELECT, changes nothing.
-- Run in the SQL Editor of each project (dev first) and send the result back.
-- result = false in section 1 means that file has not run there. 199 rows: true = stop and ask.
with fn(mig, name) as (values
  ('158','document_links'), ('159','enforce_delete_policy'), ('160','cancel_purchase_requisition'),
  ('162','cancel_stock_issue'), ('163','cancel_asset_depreciation_posting'), ('165','set_period_lock'),
  ('168','reimburse_expense_advance'), ('170','post_credit_note'), ('177','receive_stock_direct'),
  ('178','adjust_stock_by'), ('184','quotation_billing_total'), ('185','sales_doc_rpc_only'),
  ('187','enforce_period_lock_lines'), ('188','save_daily_labor_sheet'), ('190','approve_payment_preparation'),
  ('191','log_employee_history'), ('193','save_boq'), ('195','void_journal_and_approve'),
  ('200','save_quotation'), ('202','inventory_items_direct_write'), ('205','dispose_asset'), ('207','company_assets_posted_figures_guard')
), tb(mig, name) as (values ('157','audit_log'), ('165','accounting_period_locks'), ('175','stock_issue_lot_usage'), ('201','vat_carry_forwards')
), co(mig, tbl, col) as (values
  ('161','inventory_items','is_active'), ('196','purchase_orders','budget_category'), ('197','projects','contract_quotation_id')
), jv as (
  select j.id, j.accounting_status, count(l.id) as lines, coalesce(sum(l.debit),0) as dr, coalesce(sum(l.credit),0) as cr
  from public.journal_entries j left join public.journal_entry_lines l on l.journal_entry_id = j.id
  group by j.id, j.accounting_status
)
select '1 migration' as section, mig || ' ' || name as item,
       exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = fn.name)::text as result from fn
union all select '1 migration', mig || ' ' || name, (to_regclass('public.' || name) is not null)::text from tb
union all select '1 migration', mig || ' ' || tbl || '.' || col,
       exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = tbl and c.column_name = col)::text from co
union all select '1 migration', '169 payroll_entries_no_overlap', exists (select 1 from pg_constraint where conname = 'payroll_entries_no_overlap')::text
union all select '1 migration', '181 approve_stock_issue', exists (select 1 from pg_proc where proname = 'approve_stock_issue' and prosrc like '%p9-181-approve%')::text
union all select '1 migration', '192 adjust_stock closed', (not exists (
       select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'adjust_stock'
         and has_function_privilege('authenticated', p.oid, 'EXECUTE')))::text
union all select '1 migration', '199 still needed in ' || p.proname, (p.prosrc like '%jv-reversal-approve-170%')::text from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname in ('cancel_sales_document', 'cancel_purchase_order')
union all select '1 migration', '198 account 5260-01', exists (select 1 from public.chart_of_accounts where account_code = '5260-01')::text
union all select '1 migration', '209 create_ap_opening', exists (select 1 from pg_proc where proname = 'create_ap_opening')::text
union all select '1 migration', '210 billing note JV auto-approve', exists (select 1 from pg_proc where proname = 'on_sales_invoice_status_change' and prosrc like '%bl-jv-approve-201%')::text
union all select '1 migration', '211 lock_stocked_item_cost', exists (select 1 from pg_trigger where tgname = 'trg_lock_stocked_item_cost' and not tgisinternal)::text
union all select '1 migration', '212 cancel_payroll_run', exists (select 1 from pg_proc where proname = 'cancel_payroll_run')::text
union all select '1 migration', '213 save_quotation', exists (select 1 from pg_proc where proname = 'save_quotation_with_items')::text
union all select '1 migration', '214 post_asset_depreciation', exists (select 1 from pg_proc where proname = 'post_asset_depreciation')::text
union all select '1 migration', '215 stock and money rpc only', (select count(*) = 6 from pg_trigger where tgname = 'trg_rpc_only_writes' and not tgisinternal)::text
union all select '1 migration', '216 inactive account lockdown', (to_regprocedure('public.assert_active_user()') is not null)::text
union all select '1 migration', '217 depreciation by account', (to_regprocedure('public.post_asset_depreciation(date, date, jsonb, uuid[])') is not null)::text
union all select '1 migration', '203 timezone Bangkok', (current_setting('timezone') = 'Asia/Bangkok')::text
union all select '1 migration', '204 office supplies account', exists (select 1 from pg_proc where proname = '_finalize_stock_issue_posting' and prosrc like '%office-account-204%')::text
union all select '1 migration', '206 disposal with invoice', exists (select 1 from pg_proc where proname = 'dispose_asset' and prosrc like '%invoice-206%')::text
union all select '1 migration', '208 asset guard fixes', exists (select 1 from pg_proc where proname = 'company_assets_posted_figures_guard' and prosrc like '%old.disposal_journal_entry_id is not null%')::text
union all select '1 migration', '218 stock value leftover', (select count(*) = 6 from pg_proc where prosrc like '%stock-value-218%')::text
union all select '1 migration', '219 cancel and numbering fixes', (select count(*) = 5 from pg_proc where prosrc like '%cancel-fixes-219%')::text
union all select '1 migration', '220 closed data guards', (select count(*) = 7 from pg_trigger where tgname = 'trg_closed_data_guard')::text
union all select '1 migration', '221 replace_site_logs', (to_regprocedure('public.replace_site_logs(text, jsonb)') is not null)::text
union all select '1 migration', '222 stock lot costing', (to_regclass('public.stock_lot_moves') is not null)::text
union all select '1 migration', '223 stock balance at a date', (to_regprocedure('public.stock_balance_at(date)') is not null)::text
union all select '1 migration', '224 item on received purchase lines', (select count(*) = 1 from pg_proc where prosrc like '%po-item-224%')::text
union all select '1 migration', '225 last purchase price', (select count(*) = 1 from pg_proc where prosrc like '%last-price-225%')::text
union all select '1 migration', '226 WHT document numbers', exists (select 1 from pg_trigger where tgname = 'trg_wht_doc_no' and not tgisinternal)::text
union all select '1 migration', '227 payroll pay types', (to_regprocedure('public.cancel_payroll_run(text, date, text, text)') is not null)::text
union all select '1 migration', '228 company name spelling', (not exists (select 1 from public.company_profile where name like '%แอนวา%'))::text
union all select '1 migration', '229 PO payment slips', exists (select 1 from pg_proc where proname = 'pay_po_ap' and prosrc like '%po-slip-229%')::text
union all select '1 migration', '230 reimbursement slip reference', exists (select 1 from pg_proc where proname = 'reimburse_expense_advance' and prosrc like '%reimburse-slip-230%')::text
union all select '1 migration', '231 cancel together with blockers', exists (select 1 from pg_proc where proname = 'cancel_with_blockers')::text
union all select '1 migration', '232 PO keeps item_id', (select count(*) = 2 from pg_proc where proname in ('create_purchase_order', 'update_purchase_order') and prosrc like '%po-item-232%')::text
union all select '1 migration', '233 PR keeps item_id', (select count(*) = 2 from pg_proc where proname in ('create_purchase_requisition', 'update_purchase_requisition') and prosrc like '%pr-item-233%')::text
union all select '1 migration', '234 daily wage, leave types, resignation', exists (select 1 from pg_trigger where tgname = 'trg_apply_resignation' and not tgisinternal)::text
union all select '1 migration', '235 trial balance', (to_regprocedure('public.trial_balance(date, date)') is not null)::text
union all select '1 migration', '236 year-end close', (to_regprocedure('public.close_fiscal_year(integer)') is not null)::text
union all select '1 migration', '237 income statement', (to_regprocedure('public.income_statement(date, date)') is not null)::text
union all select '1 migration', '238 attendance, instalments, cancelled journals', (to_regprocedure('public.replace_quotation_installments(uuid, text, text, jsonb)') is not null)::text
union all select '1 migration', '239 payroll salary deduction', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'payroll_entries' and column_name = 'salary_deduction')::text
union all select '1 migration', '240 daily labor by the hour', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'daily_labor_lines' and column_name = 'pay_unit')::text
union all select '1 migration', '241 statements for accounting only', (select count(*) = 3 from pg_proc where prosrc like '%statements-241%')::text
union all select '1 migration', '242 expense tax filing', (to_regprocedure('public.set_input_vat_filing(uuid[], uuid[], text)') is not null)::text
union all select '1 migration', '243 filed month guard', (select count(*) = 2 from pg_trigger where tgname = 'trg_tax_filing_month_guard' and not tgisinternal)::text
union all select '1 migration', '244 borrow and return', (to_regprocedure('public.save_stock_loan(uuid, jsonb, jsonb)') is not null)::text
union all select '1 migration', '245 receive borrowed goods', (to_regprocedure('public.receive_stock_loan(uuid, date)') is not null)::text
union all select '1 migration', '246 borrow new items', (select prosrc like '%v_code%' from pg_proc where oid = to_regprocedure('public.save_stock_loan(uuid, jsonb, jsonb)'))::text
union all select '1 migration', '247 loan daily rent', (select prosrc like '%v_code%' and prosrc like '%v_rate%' from pg_proc where oid = to_regprocedure('public.save_stock_loan(uuid, jsonb, jsonb)'))::text
union all select '1 migration', '248 uncategorised item code', (select count(*) = 2 from pg_proc where oid in (to_regprocedure('public.confirm_goods_receipt(uuid, jsonb)'), to_regprocedure('public.save_stock_loan(uuid, jsonb, jsonb)')) and prosrc like '%item-code-248%')::text
union all select '1 migration', '249 no random MAT- codes left (also true when there were none)', (not exists (select 1 from public.inventory_items i left join public.item_categories c on c.id = i.category_id where i.item_code ~ '^MAT-[0-9]{7}$' and (c.id is null or nullif(btrim(c.code_prefix), '') is not null)))::text
union all select '1 migration', '250 return cap', (select count(*) = 2 from pg_proc where oid in (to_regprocedure('public.adjust_stock_by(uuid, uuid, numeric, numeric, text)'), to_regprocedure('public.cancel_stock_issue(uuid, text)')) and prosrc like '%return-cap-250%')::text
union all select '1 migration', '251 site log order', (select count(*) = 1 from pg_proc where oid = to_regprocedure('public.replace_site_logs(text, jsonb)') and prosrc like '%site-log-order-251%')::text
union all select '2 view', c.relname, coalesce(array_to_string(c.reloptions, ','), 'no security_invoker')
       from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
union all select '3 anon', 'tables or views anon can read', count(*)::text from pg_class c
       where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','p') and has_table_privilege('anon', c.oid, 'SELECT')
union all select '3 anon', 'definer functions anon can run', count(*)::text from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.prosecdef and has_function_privilege('anon', p.oid, 'EXECUTE')
         and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
         and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
union all select '3 signed-in', p.proname, 'authenticated can run: ' || has_function_privilege('authenticated', p.oid, 'EXECUTE')::text from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname in ('next_doc_no','generate_doc_no','generate_item_code','next_monthly_doc_no','generate_journal_entry_no','_po_snapshot','_pr_snapshot','document_links')
union all select '4 policy', tablename || '.' || policyname, 'always true' from pg_policies
       where schemaname = 'public' and (qual = 'true' or with_check = 'true')
union all select '5 data', 'approved JV not balanced', count(*)::text from jv where accounting_status = 'อนุมัติแล้ว' and round(dr, 2) <> round(cr, 2)
union all select '5 data', 'JV without lines', count(*)::text from jv where lines = 0
union all select '5 data', 'pending JV', count(*)::text from jv where accounting_status = 'รอดำเนินการ'
union all select '5 data', 'duplicate attendance (emp, day)', count(*)::text from (
       select 1 from public.attendance_records group by emp_id, work_date having count(*) > 1) d
union all select '5 data', 'items where stock <> sum of lots', count(*)::text from public.inventory_items i
       where coalesce(i.qty_on_hand, 0) <> coalesce((select sum(s.qty_remaining) from public.stock_lots s where s.item_id = i.id), 0)
union all select '5 data', 'AR opening balances', count(*)::text from public.sales_invoices where is_opening_balance
union all select '5 data', 'AP opening balances', count(*)::text from public.accounts_payable where ap_no like 'AP-OB-%'
union all select '6 volume', 'journal entries', count(*)::text from public.journal_entries
union all select '6 volume', 'quotations', count(*)::text from public.quotations
union all select '6 volume', 'sign-in accounts without an active profile', count(*)::text from auth.users u
       where not exists (select 1 from public.profiles p where p.id = u.id and p.is_active)
order by 1, 2;
