/**
 * Did the grader miss things the candidate actually did?
 *
 * The equivalence work assumed the problem was alternatives going
 * uncredited. Checking it on real failures suggested something worse: on
 * station 139 the doctor offered the face-to-face, did a lying and standing
 * blood pressure and ordered ECG, FBC, U+Es and TFTs — most of the expected
 * management — and Clinical Management still came back Fail.
 *
 * So this asks nothing about equivalence. For every expected item, safety
 * ones included, it asks the plainest possible question — did they do this —
 * and puts the answer next to the grade and next to the grader's own written
 * reason. If coverage is high on consultations that failed, the fault is in
 * the grading step and an equivalence layer would have papered over it.
 */
import fs from "fs";
import { sql } from "./_sql";
import { managementCriteria } from "./lib/management-review";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
);
const MODEL = process.env.GRADING_MODEL ?? "claude-sonnet-4-6";

const SYSTEM = [
  "You are checking one item of expected management against a consultation",
  "transcript. You are NOT grading and NOT judging quality.",
  "",
  "One question: did the doctor do this?",
  "",
  '  "yes"    — they did it. Quote the line.',
  '  "partly" — they did some of it. Quote what they did and name what is missing.',
  '  "no"     — it does not appear in the transcript.',
  "",
  "Quote verbatim. Judge only whether it happened, not whether it was done well.",
].join("\n");

const SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["did", "quote"],
  properties: {
    did: { type: "string", enum: ["yes", "partly", "no"] },
    quote: { type: "string" },
  },
};

async function ask(criterion: string, ctx: string, transcript: string): Promise<string> {
  for (let a = 0; a < 3; a++) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: MODEL, max_tokens: 1200, system: SYSTEM,
        messages: [{ role: "user", content: `STATION CONTEXT:\n${ctx}\n\nTRANSCRIPT:\n${transcript}\n\nEXPECTED MANAGEMENT ITEM:\n${criterion}` }],
        output_config: { format: { type: "json_schema", schema: SCHEMA } },
      }),
    });
    if (res.ok) {
      const d = await res.json();
      const t = (d.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
      try { return (JSON.parse(t) as { did: string }).did; } catch { /* retry */ }
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  return "err";
}

interface Row {
  station_number: number; station_title: string; cm: string;
  cm_comment: string | null; transcript_formatted: string; management: string[]; ctx: string;
}

async function main() {
  const rows = (await sql(`
    select r.station_number, r.station_title,
           r.ai_clinical_management as cm,
           r.ai_comment_clinical_management as cm_comment,
           r.transcript_formatted, s.management,
      concat_ws(chr(10), 'Station: ' || s.title,
        'Patient concerns: ' || coalesce(s.ice_concerns,''),
        'Patient expectations: ' || coalesce(s.ice_expectations,''),
        'Expected management: ' || array_to_string(s.management, '; ')) as ctx
    from station_recordings r join stations s on s.number = r.station_number
    where r.ai_clinical_management in ('F','CF') and r.transcript_formatted is not null
      and s.management is not null
    order by r.created_at desc limit 5`)) as Row[];

  console.log(`\nWAS IT ACTUALLY DONE? — expected management vs the grade\nmodel ${MODEL}\n`);

  for (const r of rows) {
    const criteria = managementCriteria(r.management);
    const verdicts = await Promise.all(criteria.map((c) => ask(c, r.ctx, r.transcript_formatted)));
    const yes = verdicts.filter((v) => v === "yes").length;
    const partly = verdicts.filter((v) => v === "partly").length;
    const no = verdicts.filter((v) => v === "no").length;
    const pct = Math.round(((yes + partly * 0.5) / criteria.length) * 100);

    console.log("=".repeat(74));
    console.log(`Station ${r.station_number} — ${r.station_title}`);
    console.log(`  GRADE: ${r.cm}`);
    console.log(`  DONE:  ${yes} yes · ${partly} partly · ${no} no   of ${criteria.length}   = ${pct}% coverage`);
    console.log(`  GRADER SAID:`);
    const c = (r.cm_comment ?? "(none)").replace(/\s+/g, " ");
    for (let i = 0; i < c.length && i < 600; i += 72) console.log("    " + c.slice(i, i + 72));
    console.log("");
  }
}
main().catch((e) => { console.error("ERROR:", (e as Error).message); process.exit(1); });
