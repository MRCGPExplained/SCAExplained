-- Essential criteria: which management items a station really turns on.
--
-- RUN THIS BY HAND in the Supabase SQL editor. Nothing in the repo records
-- whether it has been run, so check the column exists before relying on it:
--
--   select column_name from information_schema.columns
--   where table_name = 'stations' and column_name = 'essential_items';
--
-- WHAT IT IS. Two 1-based indices into stations.management, naming the items
-- the station is really testing. lib/cm-band.ts uses them to set the starting
-- point for the Clinical Management band, which weighted coverage of the whole
-- plan then moves one step up or down. A station with anything other than
-- exactly two falls back to the model band pass, so this rolls out one station
-- at a time and an empty column changes nothing.
--
-- WHY INDICES AND NOT A PARALLEL BOOLEAN ARRAY. Both drift if the marksheet
-- is reordered. Indices at least fail loudly - an index past the end of
-- management simply does not resolve and the station falls back - where a
-- boolean array that has gone out of step silently marks the wrong item. The
-- authoring UI rewrites the indices whenever the management list changes, so
-- the drift window is a hand-edit of the column.

alter table stations
  add column if not exists essential_items integer[];

comment on column stations.essential_items is
  'Up to two 1-based indices into management: the items this station turns on. Exactly two activates the rule-based Clinical Management band in lib/cm-band.ts; anything else falls back to the model band pass.';

-- The marksheet those indices were ticked against, as splitHash(management).
--
-- Indices are positions. Insert, delete, reorder or reword a management item
-- and they point at something the author never chose, and the band would go on
-- being computed against it. Binding the ticks to the exact wording lets
-- computeCmItemStates notice the drift and fall back to the model band pass -
-- the behaviour of every unmarked station - instead of grading the wrong two
-- items. The station edit page shows the author a banner saying so.
--
-- Strict on purpose: a typo fix releases the ticks too. Re-ticking two boxes
-- costs nothing and this is the one mechanism carrying authored judgement.
alter table stations
  add column if not exists essential_items_hash text;

comment on column stations.essential_items_hash is
  'splitHash(management) at the moment essential_items was ticked. A mismatch at grading time releases the essentials and the band falls back to the model pass.';

-- Station 139, "Syncopal Episode In Young Adult".
--
-- Item 1, the face-to-face appointment with cardiovascular and neurological
-- examination. Hannah declined A&E after a two-minute collapse with myoclonic
-- jerking, so getting her physically assessed IS the dilemma - everything
-- else in the plan is downstream of it. It is also the only single omission
-- the band pass fails the whole station on, 12 runs out of 12, and the
-- examiner panel's weighting judge independently called it the spine of the
-- case alongside the arrhythmia screen.
--
-- Item 5, not driving until a cause is excluded. Brandon's call, and the
-- right one: it is the item that speaks to what she actually rang up to ask,
-- which is whether she can get on with her life.
--
-- NOT item 6, safety-netting. Deliberate. It is one line in nearly every
-- marksheet in the bank, and omitting it alone - everything else done - is a
-- deterministic Pass from the band pass today, 12 runs out of 12. Making a
-- single line essential everywhere would make every station turn on the same
-- item, which is the opposite of authoring the weighting.
--
-- NOT item 2, the investigations. The closest rival, and the reason it loses
-- is arithmetic: with ECG and driving as the pair, the real recorded
-- consultation has both essentials fully done, which permits a step up, and
-- 83% coverage takes it there — a Clear Pass on a consultation three of five
-- examiners failed. Item 1 is only partly done on that same consultation,
-- which blocks the step up and correctly holds it to a Pass.
-- The hash is splitHash() of station 139's management list as it stands on
-- 5 Dec 2026, computed by the application and pasted here because SQL cannot
-- reproduce it. If the marksheet has been edited since, this will not match,
-- the essentials will be ignored, and the station edit page will say so -
-- which is the mechanism working, not a mistake. Re-tick the two boxes on the
-- station and save, and the application writes the correct hash itself.
update stations
   set essential_items = array[1, 5],
       essential_items_hash = '8f9bbffbd04cca2fe136dee74108ee9b'
 where number = 139;

-- Check it landed, that both indices resolve to real items, and that the hash
-- still matches the marksheet. live = true means grading will use these.
select number,
       essential_items,
       array_length(management, 1) as items,
       essential_items_hash = '8f9bbffbd04cca2fe136dee74108ee9b' as live,
       management[essential_items[1]] as essential_1,
       management[essential_items[2]] as essential_2
from stations
where essential_items is not null;
