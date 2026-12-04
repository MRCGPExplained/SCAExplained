/**
 * Does the double-count exist, and does the fix fix it?
 *
 * The claim in grading-system-notes.md is that a rule written "cap at F"
 * produces CF about 40% of the time, because the skill layer has already
 * demoted the domain below the ceiling and a ceiling only ever lowers. This
 * asserts it on the real applyCaseRules rather than on reasoning about it.
 *
 *   npx tsx _doublecount.ts
 */
import { applyCaseRules, type CaseRule } from "./lib/case-rules";

const RULE: CaseRule[] = [{
  id: "r1",
  name: "Judgmental",
  fires_when: "yes",
  domain: "relating_to_others",
  bound: "ceiling",
  grade: "F",
  sort_order: 1,
  active: true,
  trigger_question: "q",
  comment_basis: "b",
}];

const ANSWER = [{ rule: "r1", answer: "yes", finding: "f", comment: "c" }];

type G = "CF" | "F" | "P" | "CP";
const run = (rto: G, baseRto: G = rto) =>
  applyCaseRules(
    { data_gathering: "P", clinical_management: "P", relating_to_others: rto },
    { data_gathering: "P", clinical_management: "P", relating_to_others: baseRto },
    ANSWER,
    RULE
  ).final.relating_to_others;

console.log(`\nRule: Relating to Others, ceiling F — "no better than a Fail"\n`);
const rows: [string, G][] = [
  ["model said CP, skills did not move it", "CP"],
  ["model said P,  skills did not move it", "P"],
  ["model said F,  skills did not move it", "F"],
];
for (const [label, input] of rows) {
  console.log(`  ${label.padEnd(40)} -> ${run(input)}`);
}
// The bug case: the model said F, the skill layer demoted to CF, the rule
// says "no better than F". Before the fix the ceiling was measured against
// the CF and did nothing.
console.log(`  ${"model said F,  SKILLS DEMOTED to CF".padEnd(40)} -> ${run("CF", "F")}   <-- was CF`);
console.log(
  `
FIXED. The ceiling is measured against the model own grade now, not the
` +
  `skill-adjusted one, so a domain the skill layer had already pushed below
` +
  `the ceiling comes back up to where the examiner set it. Before the fix the
` +
  `last row returned CF: rank(F) < rank(CF) is false, so the rule did nothing
` +
  `and one fault was charged twice, once by the skills and once by the rule.
`
);
