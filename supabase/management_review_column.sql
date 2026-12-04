-- Run once in the Supabase SQL editor, BEFORE deploying.
--
-- The grading pipeline's save names this column, so without it every
-- consultation whose Clinical Management comes back Fail or Clear Fail
-- fails to save — the whole grading write, not just this feature.
--
-- WHAT IT HOLDS. For a failed Clinical Management, the expected-management
-- items the candidate did not do, each with anything they said that relates
-- to it. It asserts nothing about whether what they did was adequate; the
-- table on the report asks a human to decide.
--
--   [{"expected": "...", "taken": "..."}]
--
-- Null on every other row. It cannot affect a grade: the grade is settled
-- and written in the same statement, and nothing reads this back.

alter table station_recordings
  add column if not exists management_review jsonb;

-- Check:
--   select count(*) from station_recordings where management_review is not null;
