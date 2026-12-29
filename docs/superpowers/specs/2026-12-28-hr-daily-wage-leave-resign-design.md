# HR: OT rate, daily-wage staff, leave types, resignation

Date: 2026-12-28. Status: rules confirmed by the owner in chat. Migration: 229.
Replaces the line "No new OT multipliers; 1.5x stays" in `2026-12-25-payroll-pay-types-design.md`.

## Rules confirmed by the owner

1. OT per hour = salary / 30 / 8 x 2, on every day. 30,000 a month gives 250 baht an hour.
2. Staff may be paid by the day. Pay = days worked x daily rate. The system counts the days from attendance and HR can edit the number before paying.
3. Leave quotas are days per calendar year: sick 30, personal 3, annual 6, wedding / graduation 7.
4. Sick leave over 30 days is allowed. The excess days are deducted from pay.
5. Resignation: one request a year. After approval the person is inactive from the effective date.

## Decisions made while building

- Leave days are one company rule for everyone (`LEAVE_QUOTAS` in `hrUtils.js`), changed after the owner asked for the fixed numbers. Stored per-employee quotas had drifted (0, 7), so the app no longer reads or edits the `*_leave_quota` columns.
- One day of pay is salary / 30 everywhere. The absence deduction moves from / 26 to / 30.
- `employees.salary` holds the rate: per month, or per day for `employment_type = 'daily'`.
- Daily staff have no absence or sick deduction: a day not worked is not paid.
- A date that is both absent and over-quota sick is deducted once. Over-quota dates are found by walking approved sick leave in date order, so a leave across two pay periods is split between them.
- Daily staff may be paid several times a month. Social security and tax are worked out on the month so far, minus what was already deducted.
- A resignation is a `leave_requests` row (`leave_type = 'resign'`, `days = 0`), so it uses the existing approval screen. It does not count as leave.
- A trigger sets `employees.resign_date` when the request is approved. Clearing the date in the employee form cancels it.
- Someone who left can still be chosen for the pay period that contains their last days.
- The new options stay hidden until migration 229 has run, so the app is safe on each database during rollout.

## Not covered

- No automatic pro-rating of the last month's salary. HR types the amount.
- Sick leave approved after its pay period was paid is not deducted later.
- Paid leave and public holidays of daily staff are not added to the day count. HR edits the number.

## Approaches considered

- Separate `daily_rate` column: rejected. It needs its own change history and two sources for one figure.
- Separate resignation table and screen: rejected. The approval flow already exists.
- Scheduled job to set inactive on the date: rejected. The app can work it out from `resign_date`.
