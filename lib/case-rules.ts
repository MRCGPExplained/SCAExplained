/**
 * Case-specific grading rules — the last and most authoritative layer.
 *
 * Three parts, each handled by whatever is actually reliable at it. The model
 * answers the trigger, because only a model can read "did the doctor defer
 * antibiotics until after examination" off a transcript. Code applies the
 * effect, because a prompt cannot be trusted with a consequence: asked to
 * answer not_assessable below eleven minutes, the model wrote "which is under
 * 11 minutes" and answered good anyway. A layer described as authoritative
 * cannot run on the least reliable mechanism in the system.
 *
 * Runs after the skill modulation, so it overrides both the model's own grade
 * and anything the skills did to it.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { GRADE_ORDER, type DomainKey, type Grade } from "./skill-framework";

export type RuleBound = "ceiling" | "floor";
export type YesNo = "yes" | "no";

export interface CaseRule {
  id: string;
  name: string;
  trigger_question: string;
  fires_when: YesNo;
  domain: DomainKey;
  bound: RuleBound;
  grade: Grade;
  comment_basis: string;
  sort_order: number;
  active: boolean;
}

/** One answer from the model, keyed by the rule's id. */
export interface CaseRuleAnswer {
  rule: string;
  /**
   * What the transcript shows, written before the answer.
   *
   * Not decoration. A check once answered "yes" while its own comment read "you
   * prescribed amoxicillin without making it conditional on a face-to-face
   * examination" — the reasoning said no and the answer said yes, and a
   * clinical management grade was capped at Fail on the strength of it. The
   * model writes left to right, so making it state the fact first means a
   * contradicting answer has to be written directly underneath a sentence that
   * refutes it.
   */
  finding?: string;
  answer: string;
  /** Written only when the answer fires the rule; replaces the domain comment. */
  comment?: string;
}

export interface FiredRule {
  id: string;
  name: string;
  domain: DomainKey;
  bound: RuleBound;
  grade: Grade;
  /** The domain grade before this layer touched it. */
  before: Grade | null;
  after: Grade | null;
  /** True for the rule that actually set the final grade for its domain. */
  decisive: boolean;
  /** Kept so an examiner can see what a forced grade was actually based on. */
  finding?: string;
}

/**
 * One check as answered, whether or not it fired.
 *
 * Kept because the system used to explain its Fails and say nothing about its
 * non-Fails: a rule that quietly stopped firing would look exactly like a rule
 * that had nothing to fire on. "Why did this not fire" is at least as important
 * a question as "why did it", and it was unanswerable.
 */
export interface CheckedRule {
  id: string;
  name: string;
  domain: DomainKey;
  /** Absent when the model returned nothing for this rule at all. */
  answer?: string;
  finding?: string;
  fired: boolean;
}

export interface CaseRulesOutcome {
  final: Record<DomainKey, Grade | null>;
  /** Replacement domain comments, from the rule that decided each domain. */
  comments: Partial<Record<DomainKey, string>>;
  fired: FiredRule[];
  /** Every rule considered, so a non-firing answer is still on the record. */
  checked: CheckedRule[];
}

const DOMAINS: DomainKey[] = ["data_gathering", "clinical_management", "relating_to_others"];

export const DOMAIN_LABEL: Record<DomainKey, string> = {
  data_gathering: "Data Gathering",
  clinical_management: "Clinical Management",
  relating_to_others: "Relating to Others",
};

export async function loadCaseRules(
  admin: SupabaseClient,
  stationId: string
): Promise<CaseRule[]> {
  const { data } = await admin
    .from("station_case_rules")
    .select("id, name, trigger_question, fires_when, domain, bound, grade, comment_basis, sort_order, active")
    .eq("station_id", stationId)
    .eq("active", true)
    .order("sort_order", { ascending: true })
    .returns<CaseRule[]>();
  return data ?? [];
}

function rank(grade: Grade): number {
  return GRADE_ORDER.indexOf(grade);
}

/**
 * Applies every rule the model fired.
 *
 * Floors are applied before ceilings, so a ceiling always wins a contradiction:
 * if a station has both on one domain the conservative reading is the safe one,
 * and the admin panel flags the pairing as an authoring mistake rather than
 * silently resolving it here.
 *
 * Among ceilings the lowest wins and among floors the highest, which is what
 * "worst wins" means once both directions exist.
 */
/**
 * @param grades   the skill-adjusted grades — what a domain with no rule keeps
 * @param baseline the model's own grades, before the skill layer — what a
 *                 rule is measured against
 *
 * TWO INPUTS BECAUSE OF THE DOUBLE COUNT. A ceiling only ever lowers, and it
 * used to be applied to the skill-adjusted grade, so a domain the skill layer
 * had already pushed BELOW the ceiling came out below it: the model said F,
 * the skills demoted to CF, the rule said "no better than F", and
 * rank(F) < rank(CF) is false so nothing happened. The examiner wrote "cap at
 * F" and the candidate got a Clear Fail, in about 40% of runs on the stations
 * that carry rules.
 *
 * It is a double count rather than bad luck: the behaviour that fires a rule
 * is the same behaviour its domain's skills score, so one fault is charged
 * twice — once statistically, once by the examiner's ruling.
 *
 * So a rule is now measured against the BASELINE. The call site has always
 * said this layer is "authoritative rather than another nudge" and that the
 * examiner "outranks both the model's own grade and the skill modulation";
 * applying it on top of the skill modulation let that modulation survive
 * underneath. On a domain where a rule fires, the examiner's ruling is the
 * answer. Domains with no rule are untouched and keep their adjustment.
 *
 * Only ceilings change behaviour. Floors raise, so reaching them from the
 * baseline or from a demoted grade lands in the same place.
 */
export function applyCaseRules(
  grades: Record<DomainKey, Grade | null>,
  baseline: Record<DomainKey, Grade | null>,
  answers: CaseRuleAnswer[],
  rules: CaseRule[]
): CaseRulesOutcome {
  const byId = new Map(answers.map((a) => [a.rule, a]));

  const final = { ...grades };
  const comments: Partial<Record<DomainKey, string>> = {};
  const fired: FiredRule[] = [];

  // Recorded for every rule up front, so a rule that answered the other way, or
  // that the model skipped entirely, still leaves a trace.
  const checked: CheckedRule[] = rules.map((r) => {
    const a = byId.get(r.id);
    const answer = a?.answer?.trim().toLowerCase();
    return {
      id: r.id,
      name: r.name,
      domain: r.domain,
      ...(answer ? { answer } : {}),
      ...(a?.finding?.trim() ? { finding: a.finding.trim() } : {}),
      fired: answer === r.fires_when,
    };
  });

  for (const domain of DOMAINS) {
    // The model's grade, not the skill-adjusted one. See the note above:
    // measuring a ceiling against a grade the skill layer already lowered is
    // what charged one fault twice.
    const before = baseline[domain] ?? grades[domain];

    // Fires only on an exact match. A missing answer, a hedge, or anything the
    // model phrased its own way fires nothing: a rule that can force a fail
    // must never act on ambiguity.
    const hits = rules
      .filter((r) => r.domain === domain)
      .map((r) => ({ rule: r, answer: byId.get(r.id) }))
      .filter(({ rule, answer }) => answer?.answer?.trim().toLowerCase() === rule.fires_when);

    if (!hits.length || before === null) continue;

    let grade = before;

    const floors = hits.filter(({ rule }) => rule.bound === "floor");
    if (floors.length) {
      const highest = floors.reduce((a, b) => (rank(a.rule.grade) >= rank(b.rule.grade) ? a : b));
      if (rank(highest.rule.grade) > rank(grade)) grade = highest.rule.grade;
    }

    const ceilings = hits.filter(({ rule }) => rule.bound === "ceiling");
    if (ceilings.length) {
      const lowest = ceilings.reduce((a, b) => (rank(a.rule.grade) <= rank(b.rule.grade) ? a : b));
      if (rank(lowest.rule.grade) < rank(grade)) grade = lowest.rule.grade;
    }

    final[domain] = grade;

    // The comment comes from whichever rule actually set the grade, so the text
    // and the number agree. Rules that fired without moving anything are still
    // recorded, just not quoted at the candidate.
    const decisive =
      hits.find(({ rule }) => rule.grade === grade && rule.bound === "ceiling") ??
      hits.find(({ rule }) => rule.grade === grade && rule.bound === "floor") ??
      hits[0];

    const replacement = decisive.answer?.comment?.trim();
    if (replacement) comments[domain] = replacement;

    for (const { rule, answer } of hits) {
      const finding = answer?.finding?.trim();
      fired.push({
        id: rule.id,
        name: rule.name,
        domain,
        bound: rule.bound,
        grade: rule.grade,
        before,
        after: grade,
        decisive: rule.id === decisive.rule.id,
        ...(finding ? { finding } : {}),
      });
    }
  }

  return { final, comments, fired, checked };
}

/** The case-rules half of the grading prompt. */
export function buildCaseRulesPrompt(rules: CaseRule[]): string {
  const list = rules
    .map((r) =>
      [
        `- ${r.id}`,
        `  Question: ${r.trigger_question}`,
        `  If this fires, base the replacement ${DOMAIN_LABEL[r.domain]} comment on: ${r.comment_basis}`,
      ].join("\n")
    )
    .join("\n\n");

  return `
CASE-SPECIFIC CHECKS

These are written by the examiner who set this station. Answer each one yes or
no from the transcript, exactly as asked, and nothing more: what happens to the
grade as a result is decided elsewhere and is not your concern.

For each one, write the finding first: a single sentence saying what the
transcript actually shows about it. Then answer, and make the answer follow from
what you just wrote. If your finding describes the thing not happening, the
answer is no. Do not write a finding that points one way and an answer that
points the other; these checks decide grades, and a contradiction between them
is how a candidate ends up failed for something they did.

Answer only from what the transcript shows. If it does not show enough to
answer, answer no rather than guessing, because these checks carry weight and a
guess is worse than a miss.

${list}

For any check you answer in a way that matters, also write a replacement
comment for its domain, using the basis given above. Three to four sentences,
addressed to the candidate as "you", leading with the point the check makes and
keeping anything else about that domain that is still true.

Where the basis says what the SCA expects, tell the candidate that: it is the
examiner's own knowledge of the exam and is the most useful thing you can pass
on. Never make a claim about what the SCA expects that the basis does not make.
Never quote the transcript, here as anywhere.
`.trim();
}

/**
 * Asks for the rest of the report to be brought into line with a fired rule.
 *
 * Needed because a contradiction cannot be found in code. A quote is string
 * matching and a missing improvement is a null check, but "this comment praises
 * what that comment condemns" is a judgement, and only a model can make it.
 * What code does know, exactly, is when a rule fired — so the call is made only
 * on those runs, and the transcript is not re-sent because the question is
 * about the report, not the consultation.
 */
export function buildAlignmentPrompt(
  fired: FiredRule[],
  rules: CaseRule[],
  texts: Record<string, string>
): string {
  const byId = new Map(rules.map((r) => [r.id, r]));
  const positions = fired
    .map((f) => {
      const rule = byId.get(f.id);
      return `- ${DOMAIN_LABEL[f.domain]}: ${rule?.comment_basis ?? f.name}`;
    })
    .join("\n\n");

  const items = Object.entries(texts)
    .map(([key, text]) => `${key}\n${text}`)
    .join("\n\n");

  return `An examiner's ruling has been applied to this report. These are the positions now taken:

${positions}

Below is the rest of the report, written before that ruling was applied. Some of it may praise or endorse the very thing the ruling marks as wrong.

Rewrite only what contradicts the ruling. Leave anything consistent with it exactly as it is, word for word. Do not soften a criticism that still stands, do not restate the ruling in every entry, and change as little as possible: this is a correction pass, not a rewrite.

Keep each entry's length, its "you" address, and its rating. Never quote the transcript.

${items}

Respond ONLY with valid JSON, no markdown, mapping every key you changed to its new text. Omit keys you left unchanged.
{ "key": "rewritten text" }`;
}

/** The case-rules half of the JSON contract. */
export function buildCaseRulesOutputContract(rules: CaseRule[]): string {
  const ids = rules.map((r) => `"${r.id}"`).join(", ");
  // finding sits above answer deliberately: written first, it is what the
  // answer then has to agree with.
  return `  "case_checks": [
    {
      "rule": "one of: ${ids}",
      "finding": "One sentence on what the transcript actually shows about this check. Write this BEFORE deciding the answer, and make the answer follow from it.",
      "answer": "yes | no",
      "comment": "Replacement comment for this check's domain. Required whenever your answer is the one the check is looking for, empty otherwise."
    }
  ]`;
}
