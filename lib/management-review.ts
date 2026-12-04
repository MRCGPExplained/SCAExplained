/**
 * Expected action, action taken — for a human to judge.
 *
 * When Clinical Management fails, this lists the expected-management items
 * the candidate did not do, alongside anything they said that relates to
 * each one. It makes no claim that what they did was good enough. That
 * judgement belongs to a reviewer, and the table says so.
 *
 * WHY IT CLAIMS NOTHING, which is the whole design. Five earlier versions
 * asked the model whether what the candidate did "achieves the same purpose"
 * or was "an acceptable alternative". Measured against real failing
 * consultations it credited partials while narrating that they were
 * partials, matched lines that were merely nearby, and on one consultation
 * defended driving advice the grader had called inaccurate and potentially
 * harmful. Precision never got past about one in two.
 *
 * The same content, reported rather than asserted, is useful. The driving
 * row now reads "expected: a Group 1 driver need not notify the DVLA /
 * taken: 'before you commence work, we should do the test'" and a reviewer
 * sees in three seconds that the DVLA was never mentioned. What was
 * dangerous as a claim is informative as a row.
 *
 * SO PASS B ASKS ONLY WHETHER A LINE RELATES, not whether it suffices.
 * Relevance is a question the model can answer; sufficiency is not. When
 * relevance is wrong it costs a reviewer two seconds, where a wrong
 * sufficiency claim told a candidate something false about their own
 * consultation.
 *
 * PASS A'S STRICTNESS IS LOAD-BEARING, not an accident. An item is "not
 * done" if any of it is missing, which marks near-misses as not done — and
 * those produce the most useful rows. "Expected ECG, FBC, U+Es, LFTs, TFTs"
 * against a candidate who ordered all but the LFTs is exactly what a human
 * should be looking at.
 */

export interface ReviewRow {
  /** The expected-management item, verbatim from the station. */
  expected: string;
  /** What the candidate said that relates to it, quoted. */
  taken: string;
}

/** The expected-management items the grader marks against. */
export function managementCriteria(management: string[] | null): string[] {
  return (management ?? []).map((s) => s.trim()).filter((s) => s.length > 3);
}

/**
 * Safety-critical items are left out of the table.
 *
 * Kept from the earlier design and worth re-examining now that the table
 * asserts nothing: a reviewer arguably most needs to see what a candidate
 * said in place of a red-flag list. It stays excluded for now because
 * reversing a safety decision on reasoning rather than measurement is how
 * the first four rounds went wrong.
 *
 * Deliberately broad. Over-matching costs one row; under-matching puts a
 * missed danger sign in a table headed "consider whether this was
 * appropriate".
 */
export function isSafetyCritical(criterion: string): boolean {
  return /safety.?net|red flag|urgent|999|111|emergency|seek (urgent )?help|deteriorat|worsen|admit|ambulance/i.test(
    criterion
  );
}

const A_SYSTEM = [
  "Did the doctor do this item of expected management? Yes or no.",
  "You are not grading and not judging quality. Only whether it happened.",
  'Doing part of it is "no". For "yes", quote the line.',
].join("\n");

const A_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["done", "quote"],
  properties: { done: { type: "boolean" }, quote: { type: "string" } },
};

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
  'transcript relates to this item, answer "no" — that will often be the case.',
].join("\n");

const B_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["relates", "quote"],
  properties: { relates: { type: "boolean" }, quote: { type: "string" } },
};

async function call(
  apiKey: string,
  model: string,
  system: string,
  user: string,
  schema: object
): Promise<Record<string, unknown> | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model,
        max_tokens: 1200,
        system,
        messages: [{ role: "user", content: user }],
        output_config: { format: { type: "json_schema", schema } },
      }),
    });
    if (res.ok) {
      const d = await res.json();
      if (d.stop_reason !== "max_tokens") {
        const t = (d.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("");
        try { return JSON.parse(t); } catch { /* fall through to retry */ }
      }
    } else {
      console.error("[management-review] HTTP", res.status);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return null;
}

/**
 * The table, or an empty array.
 *
 * Never throws. This runs after the grade is settled and saved-ready, so a
 * failure here must cost the candidate a table and never a report.
 */
export async function buildManagementReview(args: {
  apiKey: string;
  model: string;
  management: string[] | null;
  stationContext: string;
  transcript: string;
}): Promise<ReviewRow[]> {
  const criteria = managementCriteria(args.management).filter((c) => !isSafetyCritical(c));
  if (!criteria.length) return [];

  const base = `STATION CONTEXT:\n${args.stationContext}\n\nTRANSCRIPT:\n${args.transcript}\n\nEXPECTED MANAGEMENT ITEM:\n`;

  const passA = await Promise.all(
    criteria.map((c) => call(args.apiKey, args.model, A_SYSTEM, base + c, A_SCHEMA).catch(() => null))
  );
  const notDone = criteria.filter((_, i) => !passA[i]?.done);
  if (!notDone.length) return [];

  const passB = await Promise.all(
    notDone.map((c) => call(args.apiKey, args.model, B_SYSTEM, base + c, B_SCHEMA).catch(() => null))
  );

  return notDone
    .map((expected, i) => ({ expected, b: passB[i] }))
    .filter((x) => x.b?.relates === true && typeof x.b?.quote === "string" && (x.b.quote as string).trim())
    .map((x) => ({ expected: x.expected, taken: (x.b!.quote as string).trim() }));
}
