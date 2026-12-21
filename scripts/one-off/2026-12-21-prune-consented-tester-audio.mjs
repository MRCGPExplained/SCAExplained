#!/usr/bin/env node
/**
 * ONE-OFF. 21 December 2026. Not part of the retention policy.
 *
 * Supabase storage hit its 1 GB limit. lib/audio-retention.ts was working
 * exactly as designed and freeing nothing: its policy keeps a candidate's
 * audio until 90 days after their ACCESS ends, and every tester's access is
 * still live, so all 62 November-and-older recordings were held. The policy
 * is the blocker, not a bug — which is why this is a script and not a change
 * to that module. Nothing here relaxes the promise for anybody else.
 *
 * What makes this legitimate is consent: the testers were asked and agreed to
 * their recordings' audio going early. That is a fact about these specific
 * people, so this names a specific, closed set of rows and cannot grow into a
 * general rule. Run once, then delete this file.
 *
 * DELETES AUDIO ONLY. The transcript, the AI grades and comments, the
 * examiner's marks and written feedback all stay, so every report still reads
 * in full. Same as the retention module — this is a scope override, not a
 * different kind of deletion.
 *
 * THE BOUNDARY IS THE BITRATE CHANGE, NOT A CALENDAR MONTH.
 *
 * 0a97c4c set AUDIO_BITS_PER_SECOND to 48000 on 17 Nov 2026. Measured across
 * the recordings still in the bucket, that worked and then some: 127.3 kbps a
 * side before it, 40.8 after — Opus VBR running under its own target on
 * speech. 11 MB a side became 3.5 MB for the same twelve minutes.
 *
 * So the bucket is not evenly distributed and deleting by month would not
 * have known that. 47 recordings from before the change hold 989 MB; the 57
 * made since hold 365 MB. Cutting at the change frees 929 MB from 42 rows —
 * 106 MB less than cutting at 1 December would have — and in exchange leaves
 * 14 of the November examiner backlog alive, because those were recorded
 * after the fix and are small enough not to be worth taking.
 *
 * DELIBERATELY NOT INCLUDED:
 *   - anything recorded on or after 17 Nov. The whole December backlog and
 *     the late-November part of the examiner queue keep their audio and stay
 *     markable. They are 365 MB between them; the problem is not there.
 *   - status 'reviewing' (2 recordings, 46 MB) — an examiner is mid-review and
 *     may want to listen again before sending. 5% of the problem; not worth it.
 *   - status 'transcribed' (2, 0.8 MB) — not yet AI graded. No space in it.
 *   - status 'failed' (1, 13 MB) — HAS NO TRANSCRIPT. Its audio is the only
 *     record that consultation ever happened. The transcript guard below
 *     enforces this independently of the status list.
 *   - status 'discarded' (6) — audio already gone.
 *
 * ORDERING IS NOT A STYLE CHOICE. Storage first, then the row stamp. The other
 * way round puts audio_deleted_at on rows whose files are still in the bucket,
 * and that stamp is exactly what excludes a row from every future sweep — the
 * files would be orphaned beyond the reach of the only code that removes them.
 * See the warning at the top of lib/audio-retention.ts.
 *
 * Usage (the --env-file flag matters: plain node does not read .env.local):
 *
 *   vercel env pull .env.local
 *   node --env-file=.env.local scripts/one-off/2026-12-21-prune-consented-tester-audio.mjs
 *   node --env-file=.env.local scripts/one-off/2026-12-21-prune-consented-tester-audio.mjs --confirm
 *
 * The first run is a dry run whatever you pass; only --confirm deletes.
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 */
import { createClient } from "@supabase/supabase-js";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// The commit that set 48 kbps. Everything before it is ~3x the size per
// minute, which is why the cut is here and not at a month boundary.
const BEFORE = "2026-11-17";
const STATUSES = ["sent", "pending_examiner"];
const BUCKET = "consultation-recordings";
const PATHS_PER_CALL = 100; // same batch size as lib/audio-retention.ts

/*
  The count agreed with the user, and a hard stop if reality has moved.

  Measured at 42 before this was written: 15 already sent, 27 that have sat
  waiting for an examiner. If a tester records something new, an examiner
  marks one of the 27, or a status changes between then and the run, the set
  this script would delete is no longer the set that was agreed to. For a
  deletion with no undo, stopping to be re-read is the right response to that
  — not quietly deleting a different number of things.
*/
const EXPECTED = 42;

const confirm = process.argv.includes("--confirm");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  console.error("Run `vercel env pull .env.local`, then re-run with those loaded.");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });

const { data: rows, error } = await db
  .from("station_recordings")
  .select(
    "id, status, created_at, station_number, station_title, " +
      "doctor_audio_path, patient_audio_path, examiner_voice_note_path"
  )
  .is("audio_deleted_at", null)
  .lt("created_at", BEFORE)
  .in("status", STATUSES)
  // The guard that matters most, and it is independent of the status list:
  // audio is never the last copy of a consultation. A row with no transcript
  // keeps its audio whatever its status says.
  .not("transcript_formatted", "is", null)
  .or("doctor_audio_path.not.is.null,patient_audio_path.not.is.null")
  .order("created_at", { ascending: true });

if (error) {
  console.error("Read failed, nothing deleted:", error.message);
  process.exit(1);
}

const paths = rows.flatMap((r) =>
  [r.doctor_audio_path, r.patient_audio_path, r.examiner_voice_note_path].filter(Boolean)
);

const byStatus = rows.reduce((a, r) => ({ ...a, [r.status]: (a[r.status] ?? 0) + 1 }), {});

console.log(`\nRecordings matched : ${rows.length}`);
console.log(`Audio files        : ${paths.length}`);
for (const [s, n] of Object.entries(byStatus)) console.log(`  ${s.padEnd(18)} ${n}`);
console.log(`\nKept for every one of them: transcript, AI grades and comments,`);
console.log(`examiner marks and written feedback. Audio only is removed.\n`);

if (rows.length !== EXPECTED) {
  console.error(`STOPPING. Expected ${EXPECTED} recordings, found ${rows.length}.`);
  console.error(`Something changed since this was scoped. Re-read the list before running.`);
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const manifest = join(here, `manifest-${confirm ? "deleted" : "dryrun"}.json`);
writeFileSync(
  manifest,
  JSON.stringify(
    { at: new Date().toISOString(), confirmed: confirm, before: BEFORE, statuses: STATUSES, rows, paths },
    null,
    2
  )
);
console.log(`Manifest written: ${manifest}`);

if (!confirm) {
  console.log(`\nDRY RUN — nothing deleted. Re-run with --confirm to delete.\n`);
  process.exit(0);
}

// ── Storage first ──────────────────────────────────────────────────────────
for (let i = 0; i < paths.length; i += PATHS_PER_CALL) {
  const batch = paths.slice(i, i + PATHS_PER_CALL);
  const { error: storageError } = await db.storage.from(BUCKET).remove(batch);
  if (storageError) {
    console.error(
      `\nStorage delete failed on paths ${i + 1}-${i + batch.length} of ${paths.length}.\n` +
        `NO ROWS WERE STAMPED, so nothing is orphaned — earlier batches are gone from the\n` +
        `bucket but their rows still name them, and re-running converges (removing a path\n` +
        `that is already absent is not an error).\n` +
        storageError.message
    );
    process.exit(1);
  }
  console.log(`  removed ${i + batch.length}/${paths.length} files`);
}

// ── Then the rows ──────────────────────────────────────────────────────────
const { error: stampError } = await db
  .from("station_recordings")
  .update({
    doctor_audio_path: null,
    patient_audio_path: null,
    examiner_voice_note_path: null,
    audio_deleted_at: new Date().toISOString(),
  })
  .in(
    "id",
    rows.map((r) => r.id)
  );

if (stampError) {
  console.error(
    `\nFiles are deleted but the rows still name them: ${stampError.message}\n` +
      `Re-run this script — the paths are already gone, so the storage pass is a no-op\n` +
      `and it will finish the stamping.`
  );
  process.exit(1);
}

console.log(`\nDone. ${rows.length} recordings, ${paths.length} files.`);
console.log(`Check what is left:`);
console.log(`  select pg_size_pretty(sum((metadata->>'size')::bigint)) from storage.objects;\n`);
