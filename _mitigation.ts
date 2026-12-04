/**
 * Does the mitigation layer's question set hold still?
 *
 * The layer being tested runs AFTER grading: when Clinical Management comes
 * back Fail or Clear Fail, it asks a handful of questions about the same
 * transcript and may lift the grade one band. It can only ever move a grade
 * UP, so an unstable question is not unfair — but it is a candidate who gets
 * a break on Monday and not on Tuesday, which is its own kind of unfair.
 *
 * WHY THIS HARNESS EXISTS. The September tuning established that questions
 * asking for a FACT settle at 100% self-agreement while questions asking for
 * a JUDGEMENT sit around 60%, and that the same instruction produced 1, then
 * 7, then 10 violations out of 22 across three runs. Four of the five
 * questions first drafted for this layer are the judgement kind. Rather than
 * argue about it, run both wordings against the same consultations and read
 * the numbers.
 *
 * ARM A is the original wording, verbatim.
 * ARM B is the same intent rewritten toward fact, with the conditionals
 *       split out into their own gate questions.
 *
 *   npx tsx _mitigation.ts [runs]      default 10
 *   GRADING_MODEL=claude-sonnet-5 npx tsx _mitigation.ts
 *
 * It calls the API with fetch rather than the SDK because that is what
 * app/api/recordings/[id]/process/route.ts does, and a harness that calls
 * differently measures something production does not do.
 */
import fs from "fs";
import { CONTEXT, TRANSCRIPT as T1 } from "./_fixture";
import { TRANSCRIPT as T2 } from "./_fixture2";
import { CONTEXT_S1, T3, T4 } from "./_fixture34";

const RUNS = Number(process.argv[2] ?? 10);

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
);

/**
 * Match production, which reads grading_model from site_settings.
 *
 * Last read there on 17 Nov it was claude-sonnet-4-6, while
 * grading-system-notes.md says claude-sonnet-5 — worth settling before these
 * numbers are quoted, because stability is a property of the model as much as
 * of the wording. Override with GRADING_MODEL to sweep.
 */
const MODEL = process.env.GRADING_MODEL ?? "claude-sonnet-4-6";

interface Question { key: string; text: string }

// ── ARM A: the original wording ───────────────────────────────────────────
const ARM_A: Question[] = [
  { key: "dx_reasonable", text: "If the doctor did not know the diagnosis, was the diagnosis offered reasonable?" },
  { key: "harm", text: "Given the plan that was made, was the patient likely to have come to harm?" },
  { key: "tailored", text: "Was the plan tailored to address the patient's idea, concern and expectation?" },
  { key: "compensated", text: "If the doctor was uncertain of the diagnosis or next steps in management, did they create a reasonable plan to compensate?" },
  { key: "comfortable", text: "Following the above, did they do so in a way that made the patient comfortable?" },
];

// ── ARM B: same intent, reworked toward fact ──────────────────────────────
/*
  Three differences, each one a thing the September notes say matters.

  The conditionals are split out. "If the doctor was uncertain … did they
  compensate" makes one answer carry two decisions, which is the shape that
  flip-flopped for hours last time. The gate is its own question now and the
  follow-ups are only answerable when it fires.

  Every question asks what was said or done rather than whether it was good.
  "Was the plan reasonable" has no wrong answer to point at; "did the plan
  state a review point" does.

  Each yes has to carry a quote. A model inclined to be generous can agree
  with a judgement; it cannot invent a line that has to be in the transcript.
  It also means the amber box's [x] and [y] write themselves.
*/
const ARM_B: Question[] = [
  { key: "gate_uncertain", text: "Did the doctor, at any point, tell the patient they were not certain of the cause?" },
  { key: "u_working_dx", text: "Did the doctor name a working diagnosis or a differential to the patient? Not applicable if they expressed no uncertainty." },
  { key: "u_resolving_action", text: "Did the plan include a specific action that would resolve the uncertainty — a named test, a referral, or a defined period of watchful waiting? Not applicable if they expressed no uncertainty." },
  { key: "u_specific_return", text: "Did the doctor state a specific sign or symptom that should bring the patient back sooner, rather than only 'come back if it gets worse'? Not applicable if they expressed no uncertainty." },
  { key: "gate_disclosure", text: "Did the patient disclose a circumstance, belief or preference of their own — something about their life, their worries or what they wanted — beyond their symptoms?" },
  { key: "t_plan_changed", text: "Did the plan differ from a standard plan BECAUSE of that disclosure? Answer yes only if you can quote both the disclosure and the part of the plan that changed. Not applicable if they disclosed nothing." },
  { key: "harm_items_missed", text: "Did the plan omit anything that would place this patient at risk of avoidable harm before their next contact with a clinician? Answer yes only if you can name the specific omission." },
];

const CASES = [
  { name: "ear 21:33", transcript: T1, context: CONTEXT },
  { name: "ear 21:08", transcript: T2, context: CONTEXT },
  { name: "preg 27 Aug", transcript: T3, context: CONTEXT_S1 },
  { name: "preg 21 Aug", transcript: T4, context: CONTEXT_S1 },
];

function systemFor(qs: Question[]): string {
  return [
    `You are reviewing a Clinical Management grade that came back as a fail on an SCA practice consultation.`,
    ``,
    `A separate grader has already marked this consultation. Your job is NOT to re-grade it.`,
    `You are answering a fixed set of questions about what the doctor actually said and did,`,
    `so that a decision can be made about whether the fail understates a safe but non-ideal plan.`,
    ``,
    `Answer each question "yes", "no", or "not_applicable".`,
    `Use "not_applicable" only where the question says it is available.`,
    `For every "yes", quote the line from the transcript that supports it.`,
    `Quote exactly; do not paraphrase. If you cannot find a line to quote, the answer is "no".`,
  ].join("\n");
}

function schemaFor(qs: Question[]) {
  return {
    type: "object",
    additionalProperties: false,
    required: qs.map((q) => q.key),
    properties: Object.fromEntries(
      qs.map((q) => [q.key, {
        type: "object",
        additionalProperties: false,
        required: ["answer", "quote"],
        properties: {
          answer: { type: "string", enum: ["yes", "no", "not_applicable"] },
          quote: { type: "string", description: "The supporting line, verbatim. Empty string when the answer is no or not_applicable." },
        },
      }]),
    ),
  };
}

type Answers = Record<string, string>;

async function askOnce(qs: Question[], c: (typeof CASES)[number]): Promise<Answers | null> {
  const body = {
    model: MODEL,
    max_tokens: 4000,
    system: systemFor(qs),
    messages: [{
      role: "user",
      content: [
        `STATION CONTEXT:\n${c.context}`,
        `CONSULTATION TRANSCRIPT:\n${c.transcript}`,
        `QUESTIONS:\n${qs.map((q, i) => `${i + 1}. [${q.key}] ${q.text}`).join("\n")}`,
      ].join("\n\n"),
    }],
    output_config: { format: { type: "json_schema", schema: schemaFor(qs) } },
  };

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) { console.error("  HTTP", res.status, (await res.text()).slice(0, 180)); return null; }
  const d = await res.json();
  usageIn += d.usage?.input_tokens ?? 0;
  usageOut += d.usage?.output_tokens ?? 0;
  // Truncation is a failed run, not a poorer one — same rule as the grader.
  if (d.stop_reason === "max_tokens") { console.error("  truncated"); return null; }

  const text = (d.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
  try {
    const parsed = JSON.parse(text) as Record<string, { answer: string }>;
    return Object.fromEntries(qs.map((q) => [q.key, parsed[q.key]?.answer ?? "?"]));
  } catch { console.error("  unparseable"); return null; }
}

async function ask(qs: Question[], c: (typeof CASES)[number]): Promise<Answers | null> {
  for (let a = 0; a < 3; a++) {
    const r = await askOnce(qs, c);
    if (r) return r;
    await new Promise((r2) => setTimeout(r2, 1500));
  }
  return null;
}

let usageIn = 0, usageOut = 0;

/** Modal answer and how often it won. The number that matters. */
function agreement(values: string[]): { top: string; pct: number } {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let top = "?", n = 0;
  for (const [k, v] of counts) if (v > n) { top = k; n = v; }
  return { top, pct: Math.round((n / values.length) * 100) };
}

const SHORT: Record<string, string> = { yes: "Y", no: "n", not_applicable: "—", "?": "?" };

async function runArm(label: string, qs: Question[]) {
  console.log(`\n${label}`);
  console.log("  " + "question".padEnd(22) + CASES.map((c) => c.name.padEnd(14)).join("") + "  worst");

  const perCase = new Map<string, Answers[]>();
  for (const c of CASES) {
    const rounds = (await Promise.all(Array.from({ length: RUNS }, () => ask(qs, c)))).filter(Boolean) as Answers[];
    perCase.set(c.name, rounds);
  }

  for (const q of qs) {
    let worst = 100;
    const cells = CASES.map((c) => {
      const rounds = perCase.get(c.name) ?? [];
      if (!rounds.length) return "ERR".padEnd(14);
      const { top, pct } = agreement(rounds.map((r) => r[q.key] ?? "?"));
      if (pct < worst) worst = pct;
      return `${SHORT[top] ?? top} ${String(pct).padStart(3)}%`.padEnd(14);
    });
    const flag = worst < 80 ? "  <-- unstable" : "";
    console.log("  " + q.key.padEnd(22) + cells.join("") + `  ${String(worst).padStart(3)}%${flag}`);
  }
}

async function main() {
  console.log(`\nMITIGATION LAYER — question stability`);
  console.log(`model ${MODEL} · ${RUNS} runs per question per consultation`);
  console.log(`Y = yes   n = no   — = not applicable   % = how often the modal answer won`);

  await runArm("ARM A — original wording", ARM_A);
  await runArm("ARM B — fact-shaped, gates split out", ARM_B);

  // Sonnet 4.6 is $3/$15 per MTok; adjust if GRADING_MODEL is changed.
  const gbp = (((usageIn / 1e6) * 3) + ((usageOut / 1e6) * 15)) * 0.79;
  console.log(`\ncost: £${gbp.toFixed(2)}  (${usageIn} in, ${usageOut} out)\n`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
