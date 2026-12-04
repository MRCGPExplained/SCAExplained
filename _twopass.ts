/**
 * Two passes. Did they do it, then — only for the ones they did not — is
 * there something else that accomplishes a similar thing?
 *
 * The single-pass version asked "did they take a different route?" about
 * every item, and the model answered yes for items the doctor had simply
 * done: "offer a face-to-face appointment" matched to "would you be able to
 * come into the practice for a face to face appointment". Splitting it
 * removes that by construction. Pass B never sees an item pass A said was
 * done, so it cannot mislabel one as an alternative.
 *
 *   npx tsx _twopass.ts [howMany]    default 5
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
    await new Promise((r) => setTimeout(r, 1200));
  }
  return null;
}

// ── Pass A ────────────────────────────────────────────────────────────────
const A_SYSTEM = [
  "Did the doctor do this item of expected management? Yes or no.",
  "",
  "You are not grading and not judging quality. Only whether it happened.",
  'Doing part of it is "no" — pass B exists for that.',
  'For "yes", quote the line. If you cannot quote it, the answer is "no".',
].join("\n");

const A_SCHEMA = {
  type: "object", additionalProperties: false, required: ["done", "quote"],
  properties: { done: { type: "boolean" }, quote: { type: "string" } },
};

// ── Pass B — only on the items pass A said no to ─────────────────────────
const B_SYSTEM = [
  "An item of expected management was NOT done. Did the doctor do something",
  "ELSE that accomplishes a similar thing for this patient?",
  "",
  "THE GRADER'S WRITTEN REASON FOR THE GRADE IS BELOW THE TRANSCRIPT.",
  "If the grader has already criticised what the doctor did here — called it",
  "wrong, inaccurate, harmful, insufficient, or a shortfall — answer no.",
  "You are not here to argue with the grade. You are here to notice something",
  "the grader did not mention.",
  "",
  'Answer "yes" only when all of these hold:',
  "  - what they did is a DIFFERENT action, not a partial attempt at this item",
  "  - you can quote it from the transcript",
  "  - it accomplishes something close to what this item is for",
  "",
  "A partial attempt at the same item is not something else. Neither is a line",
  "that happens to be about the same topic. If there is no genuine match, say",
  "no — most of the time there will not be one.",
].join("\n");

const B_SCHEMA = {
  type: "object", additionalProperties: false, required: ["similar", "quote", "accomplishes"],
  properties: {
    similar: { type: "boolean" },
    quote: { type: "string" },
    accomplishes: { type: "string", description: "One sentence. Empty if not similar." },
  },
};

/**
 * The model confesses in the justification. Refuse the output when it does.
 *
 * Every bad match so far has narrated its own doubt while granting the
 * point: "partially addresses the same goal", "though the specific
 * lie-down-and-raise-legs component was not mentioned", "at one month
 * rather than the expected 2-4 weeks". The prompt already forbids partials
 * and is ignored, because an instruction is a tendency. This is not an
 * instruction — it is a filter in code over what came back, which is the
 * only kind of rule that always holds.
 */
const HEDGES = [
  /partial/i, /though/i, /although/i, /however/i,
  /not mention/i, /without mention/i, /was not /i, /did not /i,
  /falls short/i, /some of/i, /rather than/i, /only /i,
];
function hedged(s: string): string | null {
  for (const h of HEDGES) if (h.test(s)) return String(h);
  return null;
}

interface Row { station_number: number; station_title: string; cm: string; cm_comment: string | null; transcript_formatted: string; management: string[]; ctx: string }

function wrap(s: string, w: number, ind: string) {
  const o: string[] = []; let c = "";
  for (const x of s.split(/\s+/)) { if ((c + " " + x).trim().length > w) { o.push(c.trim()); c = x; } else c += " " + x; }
  if (c.trim()) o.push(c.trim());
  return o.map((l) => ind + l).join("\n");
}

async function main() {
  const limit = Number(process.argv[2] ?? 5);
  const rows = (await sql(`
    select r.station_number, r.station_title, r.ai_clinical_management as cm,
           r.ai_comment_clinical_management as cm_comment,
           r.transcript_formatted, s.management,
      concat_ws(chr(10), 'Station: ' || s.title,
        'Patient concerns: ' || coalesce(s.ice_concerns,''),
        'Patient expectations: ' || coalesce(s.ice_expectations,''),
        'Expected management: ' || array_to_string(s.management, '; ')) as ctx
    from station_recordings r join stations s on s.number = r.station_number
    where r.ai_clinical_management in ('F','CF') and r.transcript_formatted is not null
      and s.management is not null
    order by r.created_at desc limit ${limit}`)) as Row[];

  console.log(`\nTWO PASSES — done? then, for the ones not done, anything similar?\nmodel ${MODEL}\n`);
  let totalNotDone = 0, totalSimilar = 0, totalRejected = 0;

  for (const r of rows) {
    const criteria = managementCriteria(r.management);
    const base = `STATION CONTEXT:\n${r.ctx}\n\nTRANSCRIPT:\n${r.transcript_formatted}\n\nEXPECTED MANAGEMENT ITEM:\n`;
    // Pass B sees what the grader already said, so it cannot propose an
    // alternative for something the grade has specifically called a fault.
    const graded = `\n\nTHE GRADER WROTE:\n${r.cm_comment ?? "(no comment recorded)"}`;

    const passA = await Promise.all(criteria.map((c) => call(A_SYSTEM, base + c, A_SCHEMA)));
    const notDone = criteria.filter((_, i) => !passA[i]?.done);
    totalNotDone += notDone.length;

    const passB = await Promise.all(notDone.map((c) => call(B_SYSTEM, base + c + graded, B_SCHEMA)));
    const claimed = notDone
      .map((c, i) => ({ c, b: passB[i] }))
      .filter((x) => x.b?.similar && x.b?.quote?.trim());
    const matches = claimed.filter((x) => !hedged(x.b.accomplishes ?? ""));
    const rejected = claimed.filter((x) => hedged(x.b.accomplishes ?? ""));
    totalSimilar += matches.length;
    totalRejected += rejected.length;

    console.log("=".repeat(74));
    console.log(`Station ${r.station_number} — ${r.station_title}   [CM ${r.cm}]`);
    console.log(`  ${criteria.length - notDone.length} of ${criteria.length} done · ${notDone.length} not done · ${matches.length} with something similar\n`);

    for (const m of matches) {
      console.log("  THE MARKSHEET EXPECTED");
      console.log(wrap(m.c, 68, "    "));
      console.log("  YOU DID");
      console.log(wrap(`"${m.b.quote}"`, 68, "    "));
      if (m.b.accomplishes) { console.log("  WHICH ACCOMPLISHES"); console.log(wrap(m.b.accomplishes, 68, "    ")); }
      console.log("");
    }

    for (const x of rejected) {
      console.log();
      console.log();
    }
    if (rejected.length) console.log("");

    const forReview = notDone.filter((c) => !matches.some((m) => m.c === c));
    if (forReview.length) {
      console.log(`  FOR THE REVIEWER — not done, nothing similar found:`);
      for (const c of forReview) console.log(wrap("- " + c, 68, "    "));
      console.log("");
    }
  }

  console.log("=".repeat(74));
  console.log(`\n  ${totalSimilar} genuine matches across ${totalNotDone} items that were not done.\n`);
}
main().catch((e) => { console.error("ERROR:", (e as Error).message); process.exit(1); });
