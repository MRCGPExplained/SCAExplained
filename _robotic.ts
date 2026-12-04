/**
 * Robotic. The model reports; the human judges.
 *
 * Five rounds all failed at one step: deciding whether what the doctor did
 * "accomplishes a similar thing". It credited partials while narrating that
 * they were partials, matched topical adjacency, and on one consultation
 * defended driving advice the grader had called harmful.
 *
 * So that step is gone. Pass A asks whether each item was done. Pass B, only
 * for the ones that were not, asks the narrower question: did the doctor say
 * or do ANYTHING relating to this, and quote it. No judgement about whether
 * it is good enough — the table is handed to a human with a note saying
 * plainly that the AI is poor at this and they should decide.
 *
 * The residual judgement is relevance, which is weaker than equivalence and
 * costs a reviewer two seconds when it is wrong rather than telling a
 * candidate something false about their own consultation.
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

async function call(system: string, user: string, schema: object) {
  for (let a = 0; a < 3; a++) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, max_tokens: 1200, system,
        messages: [{ role: "user", content: user }],
        output_config: { format: { type: "json_schema", schema } } }),
    });
    if (res.ok) {
      const d = await res.json();
      const t = (d.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
      try { return JSON.parse(t); } catch { /* retry */ }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return null;
}

const A_SYSTEM = [
  "Did the doctor do this item of expected management? Yes or no.",
  "You are not grading and not judging quality. Only whether it happened.",
  'Doing part of it is "no". For "yes", quote the line.',
].join("\n");
const A_SCHEMA = {
  type: "object", additionalProperties: false, required: ["done", "quote"],
  properties: { done: { type: "boolean" }, quote: { type: "string" } },
};

/*
  Pass B asks only what was said, never whether it was good enough. The
  instruction says so twice because the previous five versions were asked
  not to judge and judged anyway.
*/
const B_SYSTEM = [
  "This item of expected management was not done.",
  "",
  "Did the doctor say or do anything in the consultation that relates to it?",
  "Quote it, verbatim.",
  "",
  "DO NOT decide whether what they did was good enough, equivalent, or",
  "acceptable. That is not your job and you are not good at it. A human will",
  "decide. You are only finding the line, if there is one.",
  "",
  "The quote must be about the same subject as this item. A line that is",
  "merely nearby in the consultation does not count. If nothing in the",
  'transcript relates to this item, answer "no" — that will usually be the',
  "case.",
].join("\n");
const B_SCHEMA = {
  type: "object", additionalProperties: false, required: ["relates", "quote"],
  properties: { relates: { type: "boolean" }, quote: { type: "string" } },
};

interface Row { station_number: number; station_title: string; cm: string; transcript_formatted: string; management: string[]; ctx: string }

function cell(s: string, w: number) {
  const out: string[] = []; let c = "";
  for (const x of s.split(/\s+/)) { if ((c + " " + x).trim().length > w) { out.push(c.trim()); c = x; } else c += " " + x; }
  if (c.trim()) out.push(c.trim());
  return out;
}

async function main() {
  const limit = Number(process.argv[2] ?? 5);
  const rows = (await sql(`
    select r.station_number, r.station_title, r.ai_clinical_management as cm,
           r.transcript_formatted, s.management,
      concat_ws(chr(10), 'Station: ' || s.title,
        'Patient concerns: ' || coalesce(s.ice_concerns,''),
        'Expected management: ' || array_to_string(s.management, '; ')) as ctx
    from station_recordings r join stations s on s.number = r.station_number
    where r.ai_clinical_management in ('F','CF') and r.transcript_formatted is not null
      and s.management is not null
    order by r.created_at desc limit ${limit}`)) as Row[];

  let notDoneAll = 0, rowsAll = 0;

  for (const r of rows) {
    const criteria = managementCriteria(r.management);
    const base = `STATION CONTEXT:\n${r.ctx}\n\nTRANSCRIPT:\n${r.transcript_formatted}\n\nEXPECTED MANAGEMENT ITEM:\n`;
    const passA = await Promise.all(criteria.map((c) => call(A_SYSTEM, base + c, A_SCHEMA)));
    const notDone = criteria.filter((_, i) => !passA[i]?.done);
    notDoneAll += notDone.length;

    const passB = await Promise.all(notDone.map((c) => call(B_SYSTEM, base + c, B_SCHEMA)));
    const table = notDone.map((c, i) => ({ c, b: passB[i] })).filter((x) => x.b?.relates && x.b?.quote?.trim());
    rowsAll += table.length;

    console.log("\n" + "=".repeat(78));
    console.log(`Station ${r.station_number} — ${r.station_title}   [CM ${r.cm}]`);
    console.log(`${criteria.length - notDone.length}/${criteria.length} done · ${notDone.length} not done · ${table.length} rows in the table`);
    if (!table.length) { console.log("\n  (no table)"); continue; }

    console.log("\n  EXPECTED ACTION                      | ACTION TAKEN");
    console.log("  " + "-".repeat(36) + "-+-" + "-".repeat(36));
    for (const t of table) {
      const L = cell(t.c, 36), R = cell(`"${t.b.quote}"`, 36);
      for (let i = 0; i < Math.max(L.length, R.length); i++) {
        console.log("  " + (L[i] ?? "").padEnd(36) + " | " + (R[i] ?? ""));
      }
      console.log("  " + " ".repeat(36) + " | ");
    }
    console.log(`
  AI can struggle to tell when a candidate has taken an alternative route
  that is acceptable. The above are instances a human reviewer or examiner
  would consider to see if they were appropriate. Please consider these.
  If you would like further detail, consider submitting to a GP for review.`);
  }

  console.log("\n" + "=".repeat(78));
  console.log(`\n  ${rowsAll} table rows across ${notDoneAll} items not done, ${rows.length} consultations.\n`);
}
main().catch((e) => { console.error("ERROR:", (e as Error).message); process.exit(1); });
