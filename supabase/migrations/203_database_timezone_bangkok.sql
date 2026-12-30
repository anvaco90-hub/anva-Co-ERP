-- 203: the database clock runs in UTC, so current_date is still yesterday until 07:00 Thai time: a stock issue approved at
-- 06:30 on 1 January was dated 31 December (wrong month, wrong year, or a locked period).
-- This makes Asia/Bangkok the default for every NEW connection. Stored timestamptz values do not change, only how they are
-- shown (+07:00 in place of +00:00). Code that already says "at time zone 'Asia/Bangkok'" is unaffected.
-- After running: Settings > General > Restart project, or old pooled connections keep UTC.
-- Check (new SQL Editor tab): show timezone;  -> Asia/Bangkok
-- Rollback: alter database postgres reset timezone;  then restart.
alter database postgres set timezone to 'Asia/Bangkok';
