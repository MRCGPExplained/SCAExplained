/**
 * Where the candidate took a different route to the same place.
 *
 * The marksheet describes one good way to manage a case. A candidate who
 * manages it a different but safe way currently reads as a list of
 * omissions, because nothing in the pipeline can tell "did not do this" from
 * "did something else that got there". This finds the second kind and says
 * so on the report.
 *
 * IT DOES NOT CHANGE THE GRADE. That is the whole design, and it is what
 * makes it safe to ship. Three rounds of measurement went into a version
 * that lifted a grade one band, and every problem they found was downstream
 * of the lift: a wrong equivalence would have handed somebody a pass, so the
 * judgement had to be good enough to trust unsupervised, and it is not. As
 * a note for a human to weigh, a wrong one costs a reviewer ten seconds.
 * The same question, measured the same way, is fine for this and was not
 * fine for that.
 *
 * SAFETY-CRITICAL ITEMS ARE NEVER ASKED ABOUT. Not refused, not locked in
 * the schema — never put in front of the model. Round 3 awarded equivalence
 * to a safety-net item while writing, in the same sentence, that three of
 * the four red flags "were not mentioned". On a report that teaches, that
 * is worse than silence: it tells a candidate who missed drowsiness and
 * reduced wet nappies in a four-year-old that they safety-netted well
 * enough. There is no different route to naming a danger sign.
 *
 * Excluding is also the fail-safe direction. If the test below is too broad
 * and drops an ordinary criterion, the cost is one missing line in a box.
 *
 * Measured in `_equivalence.ts` over 34 criteria and four consultations at
 * 10 runs each: 33 of 34 at 100% self-agreement, equivalence found on 10
 * criteria, of which 3 were safety items and are now excluded.
 */

export interface Equivalence {
  /** The expected-management item, verbatim from the station. */
  expected: string;
  /** What the doctor did instead, quoted from the transcript. */
  did: string;
  /** One sentence on what purpose it serves. */
  serves: string;
}

/** One call per criterion. Asking several at once measurably destabilises
 *  the answers — the same question scored 80% batched and 100% alone. */
const MAX_TOKENS = 1500;

/**
 * The expected-management items the grader marks against.
 *
 * stations.management is a text[]. The measurement harness read these out of
 * the joined station context and split on ";", which is the same list by a
 * worse route; this takes the column.
 */
export function managementCriteria(management: string[] | null): string[] {
  return (management ?? []).map((s) => s.trim()).filter((s) => s.length > 3);
}

/**
 * Is this criterion about keeping the patient safe?
 *
 * A stand-in until stations.safety_critical is populated per criterion
 * rather than per station. Deliberately broad, because the two errors are
 * not symmetrical: over-matching drops a line from a box, under-matching
 * puts a reassuring note under a missed red flag.
 */
export function isSafetyCritical(criterion: string): boolean {
  return /safety.?net|red flag|urgent|999|111|emergency|seek (urgent )?help|deteriorat|worsen|admit|ambulance/i.test(
    criterion
  );
}

const SYSTEM = [
  "You are reading one item from the expected management of a GP consultation,",
  "and deciding whether the doctor reached the same place by a different route.",
  "",
  "You are NOT grading. A separate grader has already marked this consultation",
  "and your answer will not change its grade. What you write is shown to the",
  "candidate and to the GP who may review it, as something to weigh.",
  "",
  'Answer "yes" only when all three are true:',
  "  - the doctor did NOT do what the item describes",
  "  - they did something else, which you can quote from the transcript",
  "  - that something else achieves this item's purpose for this patient",
  "",
  "Doing part of the item is not a different route. It is the same route,",
  'travelled part of the way, and the answer is "no".',
  "",
  "Quote verbatim. Never paraphrase a quote. If you cannot quote the line",
  'where they did the alternative, the answer is "no".',
].join("\n");

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["equivalent", "quote", "serves"],
  properties: {
    equivalent: { type: "boolean" },
    quote: { type: "string", description: "Verbatim line from the transcript. Empty when not equivalent." },
    serves: { type: "string", description: "One sentence on the purpose it serves. Empty when not equivalent." },
  },
};

async function askOne(
  apiKey: string,
  model: string,
  criterion: string,
  stationContext: string,
  transcript: string
): Promise<Equivalence | null> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model,
      max_tokens: MAX_TOKENS,
      system: SYSTEM,
      messages: [{
        role: "user",
        content: `STATION CONTEXT:\n${stationContext}\n\nCONSULTATION TRANSCRIPT:\n${transcript}\n\nEXPECTED MANAGEMENT ITEM:\n${criterion}`,
      }],
      output_config: { format: { type: "json_schema", schema: SCHEMA } },
    }),
  });

  if (!res.ok) {
    console.error("[equivalence] HTTP", res.status, (await res.text()).slice(0, 160));
    return null;
  }
  const d = await res.json();
  if (d.stop_reason === "max_tokens") return null;

  const text = (d.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
  try {
    const parsed = JSON.parse(text) as { equivalent: boolean; quote: string; serves: string };
    // A yes with nothing to point at is not a yes. The prompt says so; this
    // is the half that does not depend on the model having listened.
    if (!parsed.equivalent || !parsed.quote?.trim()) return null;
    return { expected: criterion, did: parsed.quote.trim(), serves: (parsed.serves ?? "").trim() };
  } catch {
    return null;
  }
}

/**
 * Every different route this consultation took, for the report.
 *
 * Returns an empty array rather than throwing on any failure. This runs
 * after the grade is already decided and saved-ready; a broken call here
 * must cost the candidate a box, never a report.
 */
export async function findEquivalences(args: {
  apiKey: string;
  model: string;
  management: string[] | null;
  stationContext: string;
  transcript: string;
}): Promise<Equivalence[]> {
  const criteria = managementCriteria(args.management).filter((c) => !isSafetyCritical(c));
  if (!criteria.length) return [];

  const results = await Promise.all(
    criteria.map((c) =>
      askOne(args.apiKey, args.model, c, args.stationContext, args.transcript).catch(() => null)
    )
  );

  return results.filter((r): r is Equivalence => r !== null);
}
