-- Read-only check: what the app needs that this database is missing. Changes nothing.
-- Paste into the SQL Editor and Run. Every row returned = one missing object.
--   need = 'before 102': must already exist (older migrations); combined_102_120.sql fails without it.
--   need = '102-120'   : created by combined_102_120.sql.
with want(kind, name, need) as (values
  -- base tables the new migrations build on
  ('table', 'projects', 'before 102'), ('table', 'quotations', 'before 102'), ('table', 'quotation_items', 'before 102'),
  ('table', 'quotation_installments', 'before 102'), ('table', 'sales_invoices', 'before 102'), ('table', 'tax_receipts', 'before 102'),
  ('table', 'tax_records', 'before 102'), ('table', 'expenses', 'before 102'), ('table', 'purchase_orders', 'before 102'),
  ('table', 'chart_of_accounts', 'before 102'), ('table', 'journal_entries', 'before 102'), ('table', 'journal_entry_lines', 'before 102'),
  ('table', 'fleet_card_expenses', 'before 102'), ('table', 'retention_guarantees', 'before 102'), ('table', 'accounts_payable', 'before 102'),
  ('function', 'can_write', 'before 102'), ('function', 'get_my_role', 'before 102'), ('function', 'generate_journal_entry_no', 'before 102'),
  ('function', 'cancel_sales_document', 'before 102'),
  -- created by 102-120
  ('table', 'expense_payment_schedules', '102-120'), ('table', 'daily_labor_sheets', '102-120'), ('table', 'daily_labor_lines', '102-120'),
  ('table', 'fleet_vehicles', '102-120'), ('table', 'retention_payments', '102-120'), ('table', 'site_staff', '102-120'),
  ('table', 'staff_site_logs', '102-120'), ('table', 'delivery_notes', '102-120'), ('table', 'staff_salaries', '102-120'),
  ('function', 'set_po_tax_filing', '102-120'), ('function', 'set_project_extension', '102-120'),
  ('function', 'post_module_jvs', '102-120'), ('function', 'unpost_module_jvs', '102-120'),
  ('column', 'expenses.pay_reminder', '102-120'), ('column', 'expenses.contractor_trade', '102-120'),
  ('column', 'expenses.billing_date', '102-120'), ('column', 'purchase_orders.tax_filing_month', '102-120'),
  ('column', 'projects.contract_extension_end', '102-120'), ('column', 'journal_entries.source_key', '102-120'),
  ('column', 'tax_records.party_name', '102-120'), ('column', 'fleet_card_expenses.vat_claim', '102-120'),
  ('column', 'retention_guarantees.wht_form', '102-120'), ('column', 'daily_labor_sheets.wht_rate', '102-120'),
  ('column', 'daily_labor_sheets.paid_date', '102-120')
)
select w.need, w.kind, w.name
from want w
where not case w.kind
  when 'table' then exists (select 1 from information_schema.tables t where t.table_schema = 'public' and t.table_name = w.name)
  when 'function' then exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = w.name)
  else exists (select 1 from information_schema.columns c where c.table_schema = 'public'
                and c.table_name = split_part(w.name, '.', 1) and c.column_name = split_part(w.name, '.', 2))
end
union all
select 'create_tax_receipt', 'signature', 'no p_amount version (run 103)'
where not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = 'create_tax_receipt'
                    and pg_get_function_identity_arguments(p.oid) like '%p_amount%')
order by 1, 2, 3;
