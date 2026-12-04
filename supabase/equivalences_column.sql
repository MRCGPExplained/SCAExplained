-- Run once in the Supabase SQL editor, before deploying the equivalence layer.
--
-- Without it the grading pipeline's save fails on every consultation whose
-- Clinical Management came back Fail or Clear Fail, because the update names
-- a column that is not there. That is the whole grading write, not just this
-- feature — so this goes in first, not after.
--
-- WHAT IT HOLDS. For a failed Clinical Management, the expected-management
-- items the candidate reached by a different route: the item, the line they
-- said instead, and one sentence on what it serves. Null on every other row.
--
--   [{"expected": "...", "did": "...", "serves": "..."}]
--
-- It does not and cannot affect a grade. The grade is settled and saved in
-- the same statement that writes this; nothing reads it back. It exists to be
-- shown on the report and weighed by whoever reviews it.

alter table station_recordings
  add column if not exists equivalences jsonb;

-- Check:
--   select count(*) from station_recordings where equivalences is not null;
