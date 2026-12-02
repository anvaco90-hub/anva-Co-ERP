-- Harden RLS policies: replace wide-open USING (true) policies with authenticated role checks
-- Uses existing public.get_my_role() helper (checks auth.uid() & profiles.is_active = true)

-- 1. Accounting & Financial Tables (admin, accounting, management)
DROP POLICY IF EXISTS journal_entries_allow_all ON public.journal_entries;
DROP POLICY IF EXISTS write_journal ON public.journal_entries;
DROP POLICY IF EXISTS read_journal ON public.journal_entries;
DROP POLICY IF EXISTS journal_entries_auth_read ON public.journal_entries;
DROP POLICY IF EXISTS journal_entries_auth_write ON public.journal_entries;
CREATE POLICY journal_entries_auth_read ON public.journal_entries
  FOR SELECT TO authenticated
  USING (public.get_my_role() IN ('admin', 'accounting', 'management', 'purchasing', 'store'));
CREATE POLICY journal_entries_auth_write ON public.journal_entries
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'accounting', 'management', 'purchasing', 'store'))
  WITH CHECK (public.get_my_role() IN ('admin', 'accounting', 'management', 'purchasing', 'store'));

DROP POLICY IF EXISTS accounts_payable_allow_all ON public.accounts_payable;
DROP POLICY IF EXISTS accounts_payable_role_policy ON public.accounts_payable;
CREATE POLICY accounts_payable_role_policy ON public.accounts_payable
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'accounting', 'management', 'purchasing'))
  WITH CHECK (public.get_my_role() IN ('admin', 'accounting', 'management', 'purchasing'));

DROP POLICY IF EXISTS allow_all_payment_transactions ON public.payment_transactions;
DROP POLICY IF EXISTS payment_transactions_role_policy ON public.payment_transactions;
CREATE POLICY payment_transactions_role_policy ON public.payment_transactions
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'accounting', 'management'))
  WITH CHECK (public.get_my_role() IN ('admin', 'accounting', 'management'));

DROP POLICY IF EXISTS expenses_allow_all ON public.expenses;
DROP POLICY IF EXISTS expenses_role_policy ON public.expenses;
CREATE POLICY expenses_role_policy ON public.expenses
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'accounting', 'management'))
  WITH CHECK (public.get_my_role() IN ('admin', 'accounting', 'management'));

DROP POLICY IF EXISTS credit_notes_allow_all ON public.credit_notes;
DROP POLICY IF EXISTS credit_notes_role_policy ON public.credit_notes;
CREATE POLICY credit_notes_role_policy ON public.credit_notes
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'accounting', 'management'))
  WITH CHECK (public.get_my_role() IN ('admin', 'accounting', 'management'));

-- 2. Sales & Purchasing Tables (authenticated roles only)
DROP POLICY IF EXISTS allow_all_quotations ON public.quotations;
DROP POLICY IF EXISTS quotations_role_policy ON public.quotations;
CREATE POLICY quotations_role_policy ON public.quotations
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'management', 'accounting', 'purchasing', 'store'))
  WITH CHECK (public.get_my_role() IN ('admin', 'management', 'accounting', 'purchasing', 'store'));

DROP POLICY IF EXISTS allow_all_purchase_orders ON public.purchase_orders;
DROP POLICY IF EXISTS purchase_orders_role_policy ON public.purchase_orders;
CREATE POLICY purchase_orders_role_policy ON public.purchase_orders
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'management', 'accounting', 'purchasing', 'store'))
  WITH CHECK (public.get_my_role() IN ('admin', 'management', 'accounting', 'purchasing', 'store'));

DROP POLICY IF EXISTS allow_all_purchase_requisitions ON public.purchase_requisitions;
DROP POLICY IF EXISTS purchase_requisitions_role_policy ON public.purchase_requisitions;
CREATE POLICY purchase_requisitions_role_policy ON public.purchase_requisitions
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'management', 'accounting', 'purchasing', 'store'))
  WITH CHECK (public.get_my_role() IN ('admin', 'management', 'accounting', 'purchasing', 'store'));

-- 3. Store & Inventory Tables
DROP POLICY IF EXISTS allow_all_inventory_items ON public.inventory_items;
DROP POLICY IF EXISTS inventory_items_role_policy ON public.inventory_items;
CREATE POLICY inventory_items_role_policy ON public.inventory_items
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'management', 'accounting', 'purchasing', 'store'))
  WITH CHECK (public.get_my_role() IN ('admin', 'management', 'purchasing', 'store'));

-- 4. HR Tables (admin, hr, management)
DROP POLICY IF EXISTS employees_allow_all ON public.employees;
DROP POLICY IF EXISTS employees_role_policy ON public.employees;
CREATE POLICY employees_role_policy ON public.employees
  FOR ALL TO authenticated
  USING (public.get_my_role() IN ('admin', 'hr', 'management'))
  WITH CHECK (public.get_my_role() IN ('admin', 'hr', 'management'));
