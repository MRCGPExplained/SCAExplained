-- BACKUP THE GRADING SETTINGS BEFORE CHANGING THEM.
--
-- Everything that decides a grade lives in one of four places. Three of them
-- are database rows with no migration file and no git history, so if they are
-- edited and the change turns out worse there is nothing to go back to. That
-- is what this is for.
--
--   1. site_settings        the two prompts, the model, the thresholds
--   2. grading_skills       the 13 skill questions and their wording
--   3. station_case_rules   the per-station rulings, applied last in code
--   4. stations.marking_notes_*   the per-case criteria the model grades from
--
-- Only the fourth is arguably content rather than settings, and it is included
-- because loosening the marksheet is most likely to mean rewriting exactly
-- those three columns.
--
-- HOW TO USE IT
--
-- Run the SELECT below in the Supabase SQL editor, then export the result and
-- keep the file. Each row comes back as a ready-to-run UPDATE or INSERT, so
-- restoring is pasting them back rather than reconstructing anything by hand.
--
-- Date the export. "the settings as we have them now" is only useful if you
-- can tell which now.

-- ─────────────────────────────────────────────────────────────────────────
-- 1. Everything, as restore statements
-- ─────────────────────────────────────────────────────────────────────────
select 'site_settings' as source, 1 as ord,
       format(
         'insert into site_settings (key, value) values (%L, %L) on conflict (key) do update set value = excluded.value;',
         key, value
       ) as restore_sql
from site_settings
where key in (
  'ai_grading_prompt', 'skill_prompt', 'grading_model',
  'skill_threshold_up', 'skill_threshold_down', 'skill_min_assessable',
  'skill_framework_version', 'skill_cap_rto', 'skill_grading_enabled'
)

union all

-- grading_skills: the question wording is the thing that moves grades, so the
-- whole row goes rather than a summary of it.
select 'grading_skills', 2,
       format(
         'insert into grading_skills select * from jsonb_populate_record(null::grading_skills, %L::jsonb) on conflict (id) do update set %s;',
         to_jsonb(g.*),
         'question = excluded.question, active = excluded.active'
       )
from grading_skills g

union all

select 'station_case_rules', 3,
       format(
         'insert into station_case_rules select * from jsonb_populate_record(null::station_case_rules, %L::jsonb) on conflict (id) do nothing;',
         to_jsonb(r.*)
       )
from station_case_rules r

union all

-- The per-case criteria. Only published, unarchived stations, and only where
-- there is something to lose.
select 'stations.marking_notes', 4,
       format(
         'update stations set marking_notes_data_gathering = %L, marking_notes_clinical_management = %L, marking_notes_relating_to_others = %L, management = %L where number = %s;',
         marking_notes_data_gathering, marking_notes_clinical_management,
         marking_notes_relating_to_others, management, number
       )
from stations
where published and not archived
  and (marking_notes_clinical_management is not null or management is not null)

order by ord;

-- ─────────────────────────────────────────────────────────────────────────
-- 2. A one-line fingerprint, to check later that a restore actually restored
-- ─────────────────────────────────────────────────────────────────────────
-- select
--   (select md5(string_agg(key || value, '|' order by key)) from site_settings) as settings_md5,
--   (select md5(string_agg(id::text || question, '|' order by id)) from grading_skills) as skills_md5,
--   (select count(*) from grading_skills where active) as active_skills,
--   (select count(*) from station_case_rules where active) as active_rules;
