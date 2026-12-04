/**
 * Round 3. Can the model recognise a different route to the same end?
 *
 * WHY THIS AND NOT THE OTHER TWO CLUSTERS. The candidate who complained was
 * confident, broadly right, tailored well, and was marked down against the
 * ideal-plan checklist. Walk them through what rounds 1 and 2 built: they
 * expressed no uncertainty, so the uncertainty gate answers no and that whole
 * cluster returns not_applicable; and the tailoring questions answer yes for
 * everybody, so they cannot separate a candidate who tailored well from one
 * who did not. The layer as designed gives that candidate nothing.
 *
 * Their actual complaint is narrower and more answerable than either cluster:
 * the criteria expect a specific action, they did something else that got to
 * the same place, and the grader counted it as an omission.
 *
 * So the question is asked ONE EXPECTED-MANAGEMENT ITEM AT A TIME:
 *
 *     did_it      the doctor did what the criterion asks
 *     equivalent  they did something else that achieves its clinical purpose
 *     neither     it did not happen
 *
 * Three ways this is a better shape than "was the plan reasonable". It is
 * anchored to a named criterion rather than floating free. "Equivalent" has
 * to point at something, so it cannot be answered agreeably. And it produces
 * exactly the material the amber box needs: the [x] they were expected to do
 * and the [y] they did instead.
 *
 * THE RESULT THAT MATTERS IS NOT AGREEMENT. Round 1's harm question scored
 * 100% and answered yes to everything; round 2's three rewrites did the same.
 * A category nobody ever picks is worthless, and so is one picked every time.
 * This prints how often "equivalent" is chosen at all, which is the number
 * that says whether the idea works.
 *
 *   npx tsx _equivalence.ts [runs]     default 10
 */
import fs from "fs";
import { CONTEXT, TRANSCRIPT as T1 } from "./_fixture";
import { TRANSCRIPT as T2 } from "./_fixture2";
import { CONTEXT_S1, T3, T4 } from "./_fixture34";

const RUNS = Number(process.argv[2] ?? 10);
const MODEL = process.env.GRADING_MODEL ?? "claude-sonnet-4-6";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
);

/** Pulls the "Expected management:" line out of a station context and splits
 *  it into the individual criteria the grader marks against. */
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
    quote: { type: "string", description: "Verbatim line from the transcript. Empty for neither." },
    why: { type: "string", description: "One sentence, only for equivalent. Empty otherwise." },
  },
};

let usageIn = 0, usageOut = 0;

async function askOnce(criterion: string, c: (typeof CASES)[number]): Promise<string | null> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL, max_tokens: 1500, system: SYSTEM,
      messages: [{
        role: "user",
        content: `STATION CONTEXT:\n${c.context}\n\nCONSULTATION TRANSCRIPT:\n${c.transcript}\n\nEXPECTED MANAGEMENT ITEM:\n${criterion}`,
      }],
      output_config: { format: { type: "json_schema", schema: SCHEMA } },
    }),
  });
  if (!res.ok) { console.error("  HTTP", res.status, (await res.text()).slice(0, 140)); return null; }
  const d = await res.json();
  usageIn += d.usage?.input_tokens ?? 0;
  usageOut += d.usage?.output_tokens ?? 0;
  if (d.stop_reason === "max_tokens") return null;
  const t = (d.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
  try { return (JSON.parse(t) as { verdict: string }).verdict; } catch { return null; }
}

async function ask(criterion: string, c: (typeof CASES)[number]): Promise<string | null> {
  for (let a = 0; a < 3; a++) {
    const r = await askOnce(criterion, c);
    if (r) return r;
    await new Promise((x) => setTimeout(x, 1200));
  }
  return null;
}

function agreement(values: string[]): { top: string; pct: number } {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let top = "?", n = 0;
  for (const [k, v] of counts) if (v > n) { top = k; n = v; }
  return { top, pct: Math.round((n / values.length) * 100) };
}

const SHORT: Record<string, string> = { did_it: "did", equivalent: "EQV", neither: "no " };

async function main() {
  console.log(`\nEQUIVALENCE — did they get there another way?`);
  console.log(`model ${MODEL} · ${RUNS} runs per criterion\n`);

  let totalCriteria = 0, everEquivalent = 0, unstable = 0;

  for (const c of CASES) {
    const criteria = criteriaOf(c.context);
    console.log(`  ${c.name}  (${criteria.length} expected-management items)`);

    for (const criterion of criteria) {
      const rounds = (await Promise.all(Array.from({ length: RUNS }, () => ask(criterion, c)))).filter(Boolean) as string[];
      if (!rounds.length) { console.log(`    ERR  ${criterion.slice(0, 64)}`); continue; }
      const { top, pct } = agreement(rounds);
      const eqv = rounds.filter((r) => r === "equivalent").length;
      totalCriteria += 1;
      if (eqv > 0) everEquivalent += 1;
      if (pct < 80) unstable += 1;
      const mark = pct < 80 ? "~" : " ";
      console.log(`    ${SHORT[top] ?? top} ${String(pct).padStart(3)}%${mark} ${eqv ? `[eqv ${eqv}/${rounds.length}] ` : ""}${criterion.slice(0, 64)}`);
    }
    console.log("");
  }

  console.log(`  criteria tested          ${totalCriteria}`);
  console.log(`  where "equivalent" was chosen at least once   ${everEquivalent}`);
  console.log(`  unstable (<80% agreement)                     ${unstable}`);
  if (everEquivalent === 0) {
    console.log(`\n  "equivalent" was never chosen. The category is dead — the model\n  treats anything short of the criterion as an omission, which is the\n  behaviour being complained about, so this question cannot fix it.`);
  }

  const gbp = (((usageIn / 1e6) * 3) + ((usageOut / 1e6) * 15)) * 0.79;
  console.log(`\ncost: £${gbp.toFixed(2)}  (${usageIn} in, ${usageOut} out)\n`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
