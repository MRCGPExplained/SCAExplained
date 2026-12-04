/**
 * Tailoring, round 2. Four wordings, head to head.
 *
 * Round 1 (_mitigation.ts) found the fact-shaped rewrite WORSE than the
 * original — 70% against 80%. The rewrite asked whether the plan "differed
 * from a standard plan because of" what the patient disclosed, which makes
 * the model imagine a counterfactual plan and compare against it. Being more
 * specific is not the same as being more factual. None of the wordings below
 * ask for a comparison with a plan that did not happen.
 *
 * IT ALSO MEASURES WHETHER A QUESTION DISCRIMINATES, which round 1 taught the
 * hard way: the harm question scored 100% agreement and answered yes on all
 * four consultations, so it was perfectly stable and completely useless. A
 * question that gives the same answer every time cannot move a grade, and
 * agreement alone will not tell you — it looks like the healthiest row on the
 * table. Stability and discrimination are two separate checks and this prints
 * both.
 *
 * C IS THE CONTROL. It asks only whether the doctor named the disclosure
 * back, which is acknowledgement rather than adaptation — the thing that is
 * easy to see. If C is stable and B and D are not, the instability is in
 * asking about adaptation at all, not in how the question is phrased, and no
 * further rewording will fix it.
 *
 *   npx tsx _tailoring.ts [runs]      default 10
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

const WORDINGS = [
  {
    key: "A_original",
    label: "A  original (80% in round 1)",
    text: "Was the plan tailored to address the patient's idea, concern and expectation?",
  },
  {
    key: "B_element",
    label: "B  which element refers to it",
    text: "Does any element of the plan — what was arranged, when it was arranged for, how it would happen, or who would do it — refer to something the patient said about their circumstances, beliefs or preferences? Quote that element of the plan.",
  },
  {
    key: "C_named_back",
    label: "C  control: named back only",
    text: "Did the doctor repeat back, or name out loud, something the patient had said about their circumstances, beliefs or preferences?",
  },
  {
    key: "D_stated_link",
    label: "D  doctor states the link",
    text: "Did the doctor say out loud that some part of the plan was being done because of something the patient had told them about their life, their worries or what they wanted? Quote the sentence where the doctor makes that link.",
  },
] as const;

const CASES = [
  { name: "ear 21:33", transcript: T1, context: CONTEXT },
  { name: "ear 21:08", transcript: T2, context: CONTEXT },
  { name: "preg 27 Aug", transcript: T3, context: CONTEXT_S1 },
  { name: "preg 21 Aug", transcript: T4, context: CONTEXT_S1 },
];

const SYSTEM = [
  "You are reviewing a Clinical Management grade that came back as a fail on an SCA practice consultation.",
  "",
  "A separate grader has already marked this consultation. Your job is NOT to re-grade it.",
  "You are answering one question about what the doctor actually said and did.",
  "",
  'Answer "yes" or "no".',
  'For a "yes", quote the line from the transcript that supports it, exactly, without paraphrasing.',
  'If you cannot find a line to quote, the answer is "no".',
].join("\n");

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["answer", "quote"],
  properties: {
    answer: { type: "string", enum: ["yes", "no"] },
    quote: { type: "string", description: "The supporting line, verbatim. Empty when the answer is no." },
  },
};

let usageIn = 0, usageOut = 0;

async function askOnce(text: string, c: (typeof CASES)[number]): Promise<string | null> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 2000,
      system: SYSTEM,
      messages: [{
        role: "user",
        content: `STATION CONTEXT:\n${c.context}\n\nCONSULTATION TRANSCRIPT:\n${c.transcript}\n\nQUESTION:\n${text}`,
      }],
      output_config: { format: { type: "json_schema", schema: SCHEMA } },
    }),
  });
  if (!res.ok) { console.error("  HTTP", res.status, (await res.text()).slice(0, 160)); return null; }
  const d = await res.json();
  usageIn += d.usage?.input_tokens ?? 0;
  usageOut += d.usage?.output_tokens ?? 0;
  if (d.stop_reason === "max_tokens") return null;
  const t = (d.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
  try { return (JSON.parse(t) as { answer: string }).answer; } catch { return null; }
}

async function ask(text: string, c: (typeof CASES)[number]): Promise<string | null> {
  for (let a = 0; a < 3; a++) {
    const r = await askOnce(text, c);
    if (r) return r;
    await new Promise((x) => setTimeout(x, 1500));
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

async function main() {
  console.log(`\nTAILORING — round 2, four wordings`);
  console.log(`model ${MODEL} · ${RUNS} runs per wording per consultation`);
  console.log(`Y = yes   n = no   % = how often the modal answer won\n`);
  console.log("  " + "wording".padEnd(30) + CASES.map((c) => c.name.padEnd(12)).join("") + " worst  discriminates");

  for (const w of WORDINGS) {
    const cells: string[] = [];
    const modes: string[] = [];
    let worst = 100;

    for (const c of CASES) {
      const rounds = (await Promise.all(Array.from({ length: RUNS }, () => ask(w.text, c)))).filter(Boolean) as string[];
      if (!rounds.length) { cells.push("ERR".padEnd(12)); modes.push("?"); continue; }
      const { top, pct } = agreement(rounds);
      if (pct < worst) worst = pct;
      modes.push(top);
      cells.push(`${top === "yes" ? "Y" : "n"} ${String(pct).padStart(3)}%`.padEnd(12));
    }

    // The round-1 lesson: a question that answers the same way on every
    // consultation is stable and worthless. Flag it next to the agreement.
    const varies = new Set(modes).size > 1;
    const flag = !varies ? "NO — always " + (modes[0] === "yes" ? "yes" : "no") : worst < 80 ? "yes, but unstable" : "yes";
    console.log("  " + w.label.padEnd(30) + cells.join("") + `${String(worst).padStart(4)}%  ${flag}`);
  }

  const gbp = (((usageIn / 1e6) * 3) + ((usageOut / 1e6) * 15)) * 0.79;
  console.log(`\ncost: £${gbp.toFixed(2)}  (${usageIn} in, ${usageOut} out)\n`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
