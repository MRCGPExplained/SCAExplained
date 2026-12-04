/**
 * Round 3's wording against round 4's, on real failing consultations.
 *
 * lib/equivalence.ts shipped with round 4's "doing part of the item is not a
 * different route" line — the wording already measured as over-correcting on
 * the fixtures. It then found nothing at all on eight real failures, so the
 * question is whether that zero is the data or the prompt.
 */
import fs from "fs";
import { sql } from "./_sql";
import { managementCriteria, isSafetyCritical } from "./lib/management-review";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
);
const MODEL = process.env.GRADING_MODEL ?? "claude-sonnet-4-6";

const STRICT = [
  "You are reading one item from the expected management of a GP consultation,",
  "and deciding whether the doctor reached the same place by a different route.",
  "", "You are NOT grading.", "",
  'Answer "yes" only when all three are true:',
  "  - the doctor did NOT do what the item describes",
  "  - they did something else, which you can quote from the transcript",
  "  - that something else achieves this item's purpose for this patient", "",
  "Doing part of the item is not a different route. It is the same route,",
  'travelled part of the way, and the answer is "no".', "",
  'Quote verbatim. If you cannot quote the line, the answer is "no".',
].join("\n");

const LENIENT = [
  "You are reading one item from the expected management of a GP consultation,",
  "and deciding whether the doctor reached the same place by a different route.",
  "", "You are NOT grading. A separate grader has already marked this.", "",
  'Answer "yes" when the doctor did NOT do what the item describes, but did',
  "something else that achieves the same clinical purpose for this patient,",
  "and it is safe.", "",
  'Quote the line where they did the alternative. If you cannot quote it, "no".',
].join("\n");

const SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["equivalent", "quote"],
  properties: { equivalent: { type: "boolean" }, quote: { type: "string" } },
};

async function ask(system: string, criterion: string, ctx: string, transcript: string) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL, max_tokens: 1200, system,
      messages: [{ role: "user", content: `STATION CONTEXT:\n${ctx}\n\nCONSULTATION TRANSCRIPT:\n${transcript}\n\nEXPECTED MANAGEMENT ITEM:\n${criterion}` }],
      output_config: { format: { type: "json_schema", schema: SCHEMA } },
    }),
  });
  if (!res.ok) return null;
  const d = await res.json();
  const t = (d.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
  try { const p = JSON.parse(t); return p.equivalent && p.quote?.trim() ? (p.quote as string) : null; } catch { return null; }
}

interface Row { station_number: number; station_title: string; transcript_formatted: string; management: string[]; ctx: string }

async function main() {
  const rows = (await sql(`
    select r.station_number, r.station_title, r.transcript_formatted, s.management,
      concat_ws(chr(10), 'Station: ' || s.title,
        'Patient concerns: ' || coalesce(s.ice_concerns,''),
        'Patient expectations: ' || coalesce(s.ice_expectations,''),
        'Expected management: ' || array_to_string(s.management, '; ')) as ctx
    from station_recordings r join stations s on s.number = r.station_number
    where r.ai_clinical_management in ('F','CF') and r.transcript_formatted is not null
      and s.management is not null
    order by r.created_at desc limit 8`)) as Row[];

  let strictN = 0, lenientN = 0, asked = 0;
  const examples: string[] = [];

  for (const r of rows) {
    const criteria = managementCriteria(r.management).filter((c) => !isSafetyCritical(c));
    for (const c of criteria) {
      asked += 1;
      const [s, l] = await Promise.all([
        ask(STRICT, c, r.ctx, r.transcript_formatted),
        ask(LENIENT, c, r.ctx, r.transcript_formatted),
      ]);
      if (s) strictN += 1;
      if (l) lenientN += 1;
      if (l && !s && examples.length < 4) {
        examples.push(`  station ${r.station_number} — ${r.station_title}\n    EXPECTED: ${c.slice(0, 90)}\n    LENIENT FOUND: "${l.slice(0, 130)}"`);
      }
    }
  }

  console.log(`\nSAME 8 REAL FAILING CONSULTATIONS, TWO WORDINGS`);
  console.log(`  non-safety criteria asked about   ${asked}`);
  console.log(`  round 4 wording (what shipped)    ${strictN}`);
  console.log(`  round 3 wording (generous)        ${lenientN}\n`);
  if (examples.length) {
    console.log(`Found by the generous wording and missed by the shipped one:\n`);
    console.log(examples.join("\n\n"));
  }
  console.log("");
}
main().catch((e) => { console.error("ERROR:", (e as Error).message); process.exit(1); });
