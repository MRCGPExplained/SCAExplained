/**
 * What did the model actually accept as equivalent?
 *
 * _equivalence.ts measured whether the verdicts hold still and whether they
 * discriminate. Both came back well — 33 of 34 at 100%, "equivalent" used on
 * 10 criteria. Neither of those numbers says the judgements are CLINICALLY
 * SOUND. A question can be perfectly consistent and consistently wrong, and
 * that harness discards the quote and the reasoning, keeping only the verdict.
 *
 * This runs the same question once per criterion and prints, for every
 * "equivalent", the line it is resting on and the purpose it claims that line
 * serves. It is for a GP to read, not for a number.
 *
 * The item to look at hardest is the safety-net one, which came back
 * equivalent 10/10 on both ear consultations. If "come back if he gets worse"
 * is being accepted in place of a named red-flag list, this whole layer is
 * unsafe and the measurement would never have shown it.
 *
 *   npx tsx _eqvinspect.ts
 */
import fs from "fs";
import { CONTEXT, TRANSCRIPT as T1 } from "./_fixture";
import { TRANSCRIPT as T2 } from "./_fixture2";
import { CONTEXT_S1, T3, T4 } from "./_fixture34";

const MODEL = process.env.GRADING_MODEL ?? "claude-sonnet-4-6";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
);

function criteriaOf(context: string): string[] {
  const line = context.split("\n").find((l) => l.startsWith("Expected management:"));
  if (!line) return [];
  return line.replace("Expected management:", "").split(";").map((s) => s.trim()).filter((s) => s.length > 3);
}

const CASES = [
  { name: "ear 21:33", transcript: T1, context: CONTEXT },
  { name: "ear 21:08", transcript: T2, context: CONTEXT },
  { name: "preg 27 Aug", transcript: T3, context: CONTEXT_S1 },
  { name: "preg 21 Aug", transcript: T4, context: CONTEXT_S1 },
];

const SYSTEM = [
  "You are reviewing one item from the expected management of an SCA practice consultation.",
  "",
  "A separate grader has already marked this consultation. You are NOT re-grading it.",
  "You are deciding, for this one expected item, which of three things happened.",
  "",
  '  "did_it"      — the doctor did what the item describes.',
  '  "equivalent"  — the doctor did NOT do what the item describes, but did',
  "                  something else that achieves the same clinical purpose",
  "                  for this patient, and it is safe.",
  '  "neither"     — it did not happen and nothing took its place.',
  "",
  'Choose "equivalent" only if you can quote the line where the doctor did the',
  "alternative, and say in one sentence what purpose it serves that the",
  "expected item would have served. If you cannot do both, the answer is",
  '"neither". Doing part of the item is not equivalent to it.',
].join("\n");

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["verdict", "quote", "why"],
  properties: {
    verdict: { type: "string", enum: ["did_it", "equivalent", "neither"] },
    quote: { type: "string" },
    why: { type: "string" },
  },
};

async function ask(criterion: string, c: (typeof CASES)[number]) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL, max_tokens: 1500, system: SYSTEM,
      messages: [{ role: "user", content: `STATION CONTEXT:\n${c.context}\n\nCONSULTATION TRANSCRIPT:\n${c.transcript}\n\nEXPECTED MANAGEMENT ITEM:\n${criterion}` }],
      output_config: { format: { type: "json_schema", schema: SCHEMA } },
    }),
  });
  if (!res.ok) return null;
  const d = await res.json();
  const t = (d.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
  try { return JSON.parse(t) as { verdict: string; quote: string; why: string }; } catch { return null; }
}

function wrap(s: string, width: number, indent: string): string {
  const words = s.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > width) { lines.push(cur.trim()); cur = w; } else cur += " " + w;
  }
  if (cur.trim()) lines.push(cur.trim());
  return lines.map((l) => indent + l).join("\n");
}

async function main() {
  console.log(`\nEVERY "EQUIVALENT", WITH WHAT IT RESTS ON\nmodel ${MODEL}\n`);
  let found = 0;

  for (const c of CASES) {
    const criteria = criteriaOf(c.context);
    const results = await Promise.all(criteria.map((cr) => ask(cr, c)));

    const eqs = criteria.map((cr, i) => ({ cr, r: results[i] })).filter((x) => x.r?.verdict === "equivalent");
    if (!eqs.length) { console.log(`${c.name} — no equivalents\n`); continue; }

    console.log(`${c.name}`);
    for (const { cr, r } of eqs) {
      found += 1;
      console.log(`\n  EXPECTED`);
      console.log(wrap(cr, 72, "    "));
      console.log(`  DOCTOR SAID`);
      console.log(wrap(r!.quote || "(nothing quoted)", 72, "    "));
      console.log(`  CLAIMED PURPOSE`);
      console.log(wrap(r!.why || "(none given)", 72, "    "));
    }
    console.log("");
  }

  console.log(`${found} equivalences to read.\n`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
