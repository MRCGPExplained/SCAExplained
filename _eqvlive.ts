/**
 * The shipping equivalence layer, against real failing consultations.
 *
 * Everything before this ran against the four September fixtures, two of
 * which were not failures. This pulls consultations whose Clinical Management
 * actually came back F or CF and runs lib/equivalence.ts — the module the
 * pipeline calls, not a copy of it — so what prints is what the amber box
 * would say.
 *
 *   npx tsx _eqvlive.ts [howMany]        default 6, newest first
 *   npx tsx _eqvlive.ts --station 139
 */
import fs from "fs";
import { sql } from "./_sql";
import { findEquivalences, managementCriteria, isSafetyCritical } from "./lib/equivalence";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
);

const MODEL = process.env.GRADING_MODEL ?? "claude-sonnet-4-6";

interface Row {
  id: string;
  station_number: number;
  station_title: string;
  cm: string;
  transcript_formatted: string;
  management: string[] | null;
  ctx: string;
}

function wrap(s: string, width: number, indent: string): string {
  const out: string[] = [];
  let cur = "";
  for (const w of s.split(/\s+/)) {
    if ((cur + " " + w).trim().length > width) { out.push(cur.trim()); cur = w; } else cur += " " + w;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.map((l) => indent + l).join("\n");
}

async function main() {
  const stationArg = process.argv.indexOf("--station");
  const where =
    stationArg > -1
      ? `and r.station_number = ${Number(process.argv[stationArg + 1])}`
      : "";
  const limit = stationArg > -1 ? 3 : Number(process.argv[2] ?? 6);

  // The station context the grader itself is given, rebuilt here so the
  // equivalence question sees exactly what the grade was formed against.
  const rows = (await sql(`
    select r.id, r.station_number, r.station_title,
           r.ai_clinical_management as cm,
           r.transcript_formatted,
           s.management,
           concat_ws(chr(10),
             'Station: ' || s.title,
             'Reason for consultation: ' || coalesce(s.reason_for_consultation,''),
             'Patient ideas: ' || coalesce(s.ice_ideas,''),
             'Patient concerns: ' || coalesce(s.ice_concerns,''),
             'Patient expectations: ' || coalesce(s.ice_expectations,''),
             'Expected management: ' || array_to_string(s.management, '; '),
             'Examiner notes (clinical management): ' || coalesce(s.marking_notes_clinical_management,'')
           ) as ctx
    from station_recordings r
    join stations s on s.number = r.station_number
    where r.ai_clinical_management in ('F','CF')
      and r.transcript_formatted is not null
      and s.management is not null
      ${where}
    order by r.created_at desc
    limit ${limit}
  `)) as Row[];

  if (!Array.isArray(rows) || !rows.length) { console.log("no matching consultations"); return; }

  console.log(`\nTHE AMBER BOX, ON REAL FAILING CONSULTATIONS`);
  console.log(`model ${MODEL} · ${rows.length} consultations\n`);

  let withBox = 0;

  for (const r of rows) {
    const all = managementCriteria(r.management);
    const safety = all.filter(isSafetyCritical);
    const asked = all.length - safety.length;

    const found = await findEquivalences({
      apiKey: env.ANTHROPIC_API_KEY,
      model: MODEL,
      management: r.management,
      stationContext: r.ctx,
      transcript: r.transcript_formatted,
    });

    console.log("=".repeat(76));
    console.log(`Station ${r.station_number} — ${r.station_title}`);
    console.log(`CM: ${r.cm}   ·   ${all.length} expected items, ${asked} asked about, ${safety.length} excluded as safety-critical`);
    console.log(`${r.id}`);

    if (!found.length) {
      console.log(`\n  No box. Nothing was done by a different route.\n`);
      continue;
    }
    withBox += 1;
    console.log(`\n  BOX — "${found.length} thing${found.length === 1 ? "" : "s"} approached differently"\n`);
    for (const e of found) {
      console.log("  EXPECTED");
      console.log(wrap(e.expected, 70, "    "));
      console.log("  WHAT YOU DID");
      console.log(wrap(`"${e.did}"`, 70, "    "));
      if (e.serves) { console.log("  SERVES"); console.log(wrap(e.serves, 70, "    ")); }
      console.log("");
    }
  }

  console.log("=".repeat(76));
  console.log(`\n  ${withBox} of ${rows.length} failing consultations would show a box.\n`);
}

main().catch((e) => { console.error("ERROR:", (e as Error).message); process.exit(1); });
