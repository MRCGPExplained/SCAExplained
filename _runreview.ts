/**
 * Run the shipping management-review module against one consultation and
 * write the result, exactly as the grading pipeline would.
 *
 * The pipeline only builds this during a grading run, so a consultation
 * graded before the column existed has a null there for ever. This
 * backfills a single row so the table can be seen rendering with real data
 * — which nothing has done yet.
 *
 *   npx tsx _runreview.ts <recording-id> [--write]
 *
 * Without --write it prints and changes nothing.
 */
import fs from "fs";
import { sql } from "./_sql";
import { buildManagementReview, managementCriteria, isSafetyCritical } from "./lib/management-review";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
);
const MODEL = process.env.GRADING_MODEL ?? "claude-sonnet-4-6";

interface Row {
  id: string; station_number: number; station_title: string; cm: string;
  sent: string | null; transcript_formatted: string; management: string[]; ctx: string;
}

async function main() {
  const id = process.argv[2];
  const write = process.argv.includes("--write");
  if (!id) { console.error("usage: npx tsx _runreview.ts <recording-id> [--write]"); process.exit(1); }

  const rows = (await sql(`
    select r.id, r.station_number, r.station_title,
           r.ai_clinical_management as cm,
           r.sent_to_candidate_at as sent,
           r.transcript_formatted, s.management,
      concat_ws(chr(10), 'Station: ' || s.title,
        'Reason for consultation: ' || coalesce(s.reason_for_consultation,''),
        'Patient concerns: ' || coalesce(s.ice_concerns,''),
        'Patient expectations: ' || coalesce(s.ice_expectations,''),
        'Expected management: ' || array_to_string(s.management, '; '),
        'Examiner notes (clinical management): ' || coalesce(s.marking_notes_clinical_management,'')) as ctx
    from station_recordings r join stations s on s.number = r.station_number
    where r.id = '${id.replace(/'/g, "''")}'`)) as Row[];

  if (!Array.isArray(rows) || !rows.length) { console.error("no such recording"); process.exit(1); }
  const r = rows[0];

  console.log(`\nStation ${r.station_number} — ${r.station_title}`);
  console.log(`CM ${r.cm}   ·   sent to candidate: ${r.sent ?? "no"}`);
  if (r.cm !== "F" && r.cm !== "CF") { console.log("\nCM did not fail — the pipeline would not build a table here.\n"); return; }

  const all = managementCriteria(r.management);
  console.log(`${all.length} expected items, ${all.filter(isSafetyCritical).length} excluded as safety-critical\n`);

  const review = await buildManagementReview({
    apiKey: env.ANTHROPIC_API_KEY, model: MODEL,
    management: r.management, stationContext: r.ctx, transcript: r.transcript_formatted,
  });

  if (!review.length) { console.log("No rows. Nothing related to any item that was not done.\n"); return; }

  for (const row of review) {
    console.log("  EXPECTED: " + row.expected);
    console.log("  TAKEN:    \"" + row.taken + "\"\n");
  }
  console.log(`${review.length} rows.\n`);

  if (!write) { console.log("(dry run — pass --write to save)\n"); return; }

  const json = JSON.stringify(review).replace(/'/g, "''");
  await sql(`update station_recordings set management_review = '${json}'::jsonb where id = '${id.replace(/'/g, "''")}'`);
  console.log("written.\n");
}
main().catch((e) => { console.error("ERROR:", (e as Error).message); process.exit(1); });
