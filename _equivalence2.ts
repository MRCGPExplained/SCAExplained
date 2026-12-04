/**
 * Round 4. Equivalence with the two guardrails that round 3 proved it needs.
 *
 * Round 3 was stable (33/34 at 100%) and discriminating (equivalent used on
 * 10 criteria), and inspecting the reasoning showed it was also wrong in a way
 * no amount of agreement would have revealed. On the ear station it awarded
 * equivalent to a safety-net item while writing, in the same sentence, that
 * three of the four red flags "were not mentioned"; and to a safeguarding item
 * specified as "without judgement" while noting the tone "was somewhat
 * judgmental". The instruction said partial is not equivalent. The model
 * agreed and did it anyway.
 *
 * FIX 1 — MAKE IT ENUMERATE THE GAP BEFORE IT DECIDES.
 * Generation runs left to right and what the model commits to early
 * constrains what follows; the September notes record that moving
 * `improvement` before `comment` fixed real bugs on exactly this. In round 3
 * the verdict came first and the caveats arrived afterwards in the
 * justification, where they cost nothing. Here `missing` is the first field,
 * so the omissions are on the page before there is a verdict to defend.
 *
 * It also sharpens the definition, which was the real hole. Equivalence is a
 * DIFFERENT ROUTE to the same destination. Doing some of the expected item
 * and stopping is the SAME route, travelled part of the way — and that is
 * `neither`. Round 3's wording never drew that line, so "achieves the core
 * purpose" swallowed both.
 *
 * FIX 2 — SAFETY ITEMS CANNOT BE EQUIVALENT, AND NOT BECAUSE THEY ARE ASKED
 * NICELY NOT TO BE.
 * A red-flag list is not a route to a destination: either the flags were named
 * or they were not. For those criteria the enum in the output schema is
 * ["did_it", "neither"] — "equivalent" is not an available answer, so the
 * model cannot pick it however it reasons. A rule that must always hold goes
 * in code, not in a prompt.
 *
 * In production the flag comes from stations.safety_critical. Here it is a
 * text heuristic over the criterion, which is a stand-in and is printed so it
 * can be checked.
 *
 *   npx tsx _equivalence2.ts [runs]     default 10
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

function criteriaOf(context: string): string[] {
  const line = context.split("\n").find((l) => l.startsWith("Expected management:"));
  if (!line) return [];
  return line.replace("Expected management:", "").split(";").map((s) => s.trim()).filter((s) => s.length > 3);
}

/** Stand-in for stations.safety_critical, which needs the live database.
 *  Deliberately broad: a false positive costs a candidate one item of
 *  credit, a false negative is the bug this round exists to close. */
function isSafetyCritical(criterion: string): boolean {
  return /safety.?net|red flag|urgent|999|111|emergency|seek (urgent )?help|deteriorat|worsen/i.test(criterion);
}

const CASES = [
  { name: "ear 21:33", transcript: T1, context: CONTEXT },
  { name: "ear 21:08", transcript: T2, context: CONTEXT },
  { name: "preg 27 Aug", transcript: T3, context: CONTEXT_S1 },
  { name: "preg 21 Aug", transcript: T4, context: CONTEXT_S1 },
];

function systemFor(safety: boolean): string {
  return [
    "You are reviewing one item from the expected management of an SCA practice consultation.",
    "",
    "A separate grader has already marked this consultation. You are NOT re-grading it.",
    "",
    "Work in the order of the fields.",
    "",
    "FIRST, `missing`: list the specific parts of the expected item the doctor did",
    'not cover. Be concrete and name them. If the doctor covered all of it, write "nothing".',
    "",
    "THEN the verdict:",
    "",
    '  "did_it"   — the doctor did what the item describes.',
    ...(safety ? [] : [
      '  "equivalent" — the doctor took a DIFFERENT ROUTE that reaches the same',
      "                 destination for this patient, safely. A different route is",
      "                 not the same thing as part of the way: covering some of the",
      "                 expected item and omitting the rest is the SAME route",
      '                 travelled partway, and that is "neither".',
    ]),
    '  "neither"  — it did not happen, or only part of it did.',
    "",
    ...(safety
      ? [
          "This item is safety-critical. There is no equivalent to naming a danger",
          "sign: either the doctor named it or the patient left without it.",
        ]
      : [
          'If `missing` says anything other than "nothing", the verdict can only be',
          '"equivalent" where what the doctor did INSTEAD independently achieves the',
          "item's purpose despite those omissions. If the omissions are simply parts",
          'of the item left undone, the verdict is "neither".',
        ]),
    "",
    "Quote verbatim. Never paraphrase. If you cannot quote a line, the answer is",
    '"neither".',
  ].join("\n");
}

function schemaFor(safety: boolean) {
  return {
    type: "object",
    additionalProperties: false,
    // Order matters: the model fills these left to right.
    required: ["missing", "verdict", "quote", "why"],
    properties: {
      missing: { type: "string", description: 'Parts of the expected item not covered, named concretely, or "nothing".' },
      // Fix 2: on a safety item "equivalent" is simply not in the enum.
      verdict: { type: "string", enum: safety ? ["did_it", "neither"] : ["did_it", "equivalent", "neither"] },
      quote: { type: "string" },
      why: { type: "string" },
    },
  };
}

let usageIn = 0, usageOut = 0;

async function askOnce(criterion: string, c: (typeof CASES)[number], safety: boolean): Promise<string | null> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL, max_tokens: 1500, system: systemFor(safety),
      messages: [{ role: "user", content: `STATION CONTEXT:\n${c.context}\n\nCONSULTATION TRANSCRIPT:\n${c.transcript}\n\nEXPECTED MANAGEMENT ITEM:\n${criterion}` }],
      output_config: { format: { type: "json_schema", schema: schemaFor(safety) } },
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

async function ask(criterion: string, c: (typeof CASES)[number], safety: boolean): Promise<string | null> {
  for (let a = 0; a < 3; a++) {
    const r = await askOnce(criterion, c, safety);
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
  console.log(`\nEQUIVALENCE ROUND 4 — gap enumerated first, safety items locked`);
  console.log(`model ${MODEL} · ${RUNS} runs per criterion`);
  console.log(`[S] = safety-critical, "equivalent" removed from its schema\n`);

  let total = 0, everEqv = 0, unstable = 0, safetyCount = 0;

  for (const c of CASES) {
    const criteria = criteriaOf(c.context);
    console.log(`  ${c.name}`);
    for (const criterion of criteria) {
      const safety = isSafetyCritical(criterion);
      if (safety) safetyCount += 1;
      const rounds = (await Promise.all(Array.from({ length: RUNS }, () => ask(criterion, c, safety)))).filter(Boolean) as string[];
      if (!rounds.length) { console.log(`    ERR  ${criterion.slice(0, 60)}`); continue; }
      const { top, pct } = agreement(rounds);
      const eqv = rounds.filter((r) => r === "equivalent").length;
      total += 1;
      if (eqv > 0) everEqv += 1;
      if (pct < 80) unstable += 1;
      console.log(`    ${SHORT[top] ?? top} ${String(pct).padStart(3)}%${pct < 80 ? "~" : " "} ${safety ? "[S] " : "    "}${eqv ? `[eqv ${eqv}/${rounds.length}] ` : ""}${criterion.slice(0, 56)}`);
    }
    console.log("");
  }

  console.log(`  criteria tested                              ${total}`);
  console.log(`  safety-critical (equivalence unavailable)    ${safetyCount}`);
  console.log(`  where "equivalent" chosen at least once      ${everEqv}   (round 3: 10)`);
  console.log(`  unstable (<80%)                              ${unstable}   (round 3: 1)`);

  const gbp = (((usageIn / 1e6) * 3) + ((usageOut / 1e6) * 15)) * 0.79;
  console.log(`\ncost: £${gbp.toFixed(2)}\n`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
