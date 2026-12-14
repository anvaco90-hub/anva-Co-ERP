-- ============================================================
-- Migration 045: payroll_entries — Payroll → GL/Expenses Integration
-- สร้างตาราง payroll_entries เพื่อบันทึกรอบจ่ายเงินเดือน/OT
-- พร้อมเชื่อม expenses และ journal_entries อัตโนมัติ
-- ============================================================

-- ── 1. COA accounts สำหรับเงินเดือน (ถ้ายังไม่มี) ──────────────────────────
insert into chart_of_accounts (account_code, account_name_th, account_name_en, account_category, is_system_default, is_active)
values
  ('5200-01', 'ค่าใช้จ่ายเงินเดือนพนักงาน',     'Employee Salary Expense',   'expenses', true, true),
  ('5200-02', 'ค่าล่วงเวลา (OT) พนักงาน',       'Overtime Expense',          'expenses', true, true),
  ('2130-01', 'เงินเดือนค้างจ่าย (Accrued Payroll)', 'Accrued Payroll Payable', 'liabilities', true, true),
  ('2140-01', 'ประกันสังคมค้างจ่าย',             'SSF Payable',               'liabilities', true, true)
on conflict (account_code) do nothing;

-- ── 2. ตาราง payroll_entries (รอบจ่ายเงินเดือน) ───────────────────────────

-- ── 3. extend journal_entries.reference_type ──────────────────────────────
alter table journal_entries
  drop constraint if exists journal_entries_reference_type_check;

alter table journal_entries
  add constraint journal_entries_reference_type_check
  check (reference_type in (
    'INV','RC','RI','EXP','PAY','MANUAL','ISS','ADJ','PAY_PAYROLL'
  ));

-- ── 4. RLS ──────────────────────────────────────────────────────────────────
alter table payroll_entries enable row level security;

drop policy if exists "payroll_entries_all" on payroll_entries;
create policy "payroll_entries_all" on payroll_entries
  for all using (auth.role() = 'authenticated');

-- ── 5. index ────────────────────────────────────────────────────────────────
create index if not exists payroll_entries_emp_id_idx    on payroll_entries(emp_id);
create index if not exists payroll_entries_project_id_idx on payroll_entries(project_id);
create index if not exists payroll_entries_status_idx    on payroll_entries(status);
create index if not exists payroll_entries_run_code_idx  on payroll_entries(run_code);

