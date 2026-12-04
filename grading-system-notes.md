# AI grading — state and findings

Written 6 September 2026 at the end of a long tuning session. Point a new chat
at this file.

## Current state

- **Model**: `claude-sonnet-5` (`grading_model` in `site_settings`). Was Haiku 4.5.
  ~£0.152 per grading vs Haiku's £0.016. Consultation total ~£0.24.
- **`GRADING_MAX_TOKENS` = 20000.** Sonnet writes ~10,350 output tokens, Haiku
  ~3,000. This ceiling has been too low three times; truncation is a failed
  grading, not a poorer one. Output is billed per token generated, so headroom
  is free.
- **Skill framework version 21.** 13 active skills, 10 in Relating to Others,
  1 in Data Gathering (History Structure), 2 feedback-only.
- **Thresholds**: promote 80%, demote 51%, minimum 4 answerable, RTO ceiling on.
- **Case rules**: 2 on station 3 (Ear Discharge) — Deferred Antibiotics and
  Judgmental. Both stable at 6/6 and 10/10.
- **Single session per user** enforced in code at every sign-in, plus a live
  session check when a consultation starts.

## Three grading layers, in order

1. Model grades the three domains from the station criteria.
2. Skill adjustment — a percentage count moves a domain by at most one band.
3. Case rules — the examiner's per-station ruling, applied last, in code.

## What actually works, learned the hard way

**Prompt instructions are a tendency, not a control.** The same instruction
produced 1, then 7, then 10 violations out of 22 across three runs. Anything
that must always happen belongs in code.

**Questions that ask for a fact stabilise. Questions that ask for a judgement
do not.** "Was a prescription issued" went to 6/6 after "was it conditional"
had flip-flopped for hours. The same move fixed the pacing cutoff.

**Name the wrong reading inside the question.** Every trigger that misfired did
so because two honest readings existed and nothing chose between them. The
repair was never more instruction; it was excluding the reading you don't want.

**Field order in the schema is load-bearing.** Generation runs left to right, so
what the model commits to early constrains what follows. Moving `improvement`
before `comment`, and case checks before everything, both fixed real bugs.

**Writing the comment is part of reaching the judgement.** A ratings-only pass
gives systematically different answers from a full grading — Explanation Quality
inverted from 5/5 good to 5/5 needs improvement on that difference alone. Do not
split grading into a cheap ratings pass and a separate writing pass.

## Measured agreement (10 runs each, two ear discharge consultations)

| | Haiku | Sonnet |
|---|---|---|
| History Structure | 60% / 90% | **100% / 100%** |
| skills unanimous | frequent 60% splits | 16 of 26, none below 70% |
| final grades | 9/10 and ~5/5 | 8/10 and 6/4 |

Sonnet is markedly more consistent per skill and writes better comments. It is
**not** more stable on the final grade — that was already stable on both.

## Considered and rejected

- **Majority voting per skill** — at a 1-in-3 error rate best-of-3 only reaches
  1-in-4, and it converges on the model's mode, which on the contested case was
  the wrong answer.
- **Cheap ratings-only votes** — measures a different distribution (see above).
- **Splitting skills across two models** — same problem, plus it leaves the
  cheap model deciding the domain grades, which are what determine pass/fail.
- **Re-grading only near the pass boundary** — rejected because the *feedback*
  matters at every score, not just near the line.

## Known and accepted

- **Case rule double-counting.** A fired rule drags its domain's skills negative,
  and the skill count then demotes the domain *below* the ceiling the rule set.
  "Cap at F" produces CF in ~40% of runs. Fix would be to apply the rule to the
  pre-skill grade. Deliberately left.
- **History Structure** runs at 50–90% self-agreement on Haiku, 100% on Sonnet.
  It is the only Data Gathering question and the domain needs 4 to move a grade,
  so it cannot affect a score.

## Open items

- `INTERNAL_API_KEY` is **unset in production**, so `/api/recordings/[id]/process`
  accepts unauthenticated POSTs. The route guard is written as
  `if (expectedKey && ...)`, so an unset key disables it entirely.
- Supabase dashboard, Authentication → Sessions: turn on **Single session per
  user** and drop **access token expiry** from 3600 to 300.
- Provisional banner on AI-only reports (currently only shown after submission).
- Station-specific skill notes: `stations.skill_notes` exists and the pipeline
  reads it, but there is no UI. Probably not needed.
- A simulation harness — re-grade stored recordings N times, compare per-question
  agreement, diff two prompt versions. Worth building once there are ~20–30
  graded consultations; the corpus is about five today.

## Scratch files (untracked, repo root)

`_fixture*.ts`, `_report.ts`, `_hs.ts`, `_sonnet.ts`, `_vote.ts`, `_full.ts`,
`_one.ts`, `_arch.ts` — throwaway harnesses that produced every number above.
They read `ANTHROPIC_API_KEY` from `.env.local` and have transcripts pasted in,
because there are no Supabase credentials locally. Keep them until the real
harness exists; delete freely otherwise.

## Mitigation layer — question stability (4 Dec 2026)

A fourth layer, proposed by Brandon: when Clinical Management comes back Fail
or Clear Fail, ask a few questions and lift the grade one band if the plan was
safe but non-ideal. It can only ever move a grade UP.

Measured with `_mitigation.ts`, 10 runs per question per consultation, the same
four transcripts as the September work, on `claude-sonnet-4-6`. £1.23.

| question | worst agreement |
|---|---|
| **Arm A — original wording** | |
| dx_reasonable | 100% |
| harm | **70%** |
| tailored | 80% |
| compensated | 80% |
| comfortable | 80% |
| **Arm B — fact-shaped, conditionals split out** | |
| gate_uncertain | 100% |
| u_working_dx | 100% |
| u_resolving_action | 100% |
| u_specific_return | 100% |
| gate_disclosure | 100% |
| t_plan_changed | **70%** |
| harm_items_missed | 100% |

**Splitting the conditional out works, and is the clearest result here.** All
four uncertainty questions and both gates hold at 100% on every consultation,
against 80–100% for the bundled "if the doctor was uncertain … did they
compensate". On the one consultation where `gate_uncertain` answered no, the
three follow-ups returned not_applicable 10 times out of 10. The September
finding holds: one question, one decision.

**The fact-shaped tailoring question is WORSE than the original.** 70% against
80%. The rewrite asked whether the plan "differed from a standard plan because
of" the disclosure, which makes the model imagine a counterfactual plan and
compare against it — harder and more variable than the vaguer question it
replaced. Being more specific is not the same as being more factual. Needs a
third wording that asks which element of the plan references the disclosure,
with no imagined comparison.

**THE HARM GATE IS BROKEN IN BOTH ARMS, AND THIS IS THE FINDING THAT MATTERS.**
Arm A's version is unstable at 70% — on the gate whose whole job is "if yes,
the fail stands". Arm B's version is perfectly stable at 100% and answers YES
ON ALL FOUR CONSULTATIONS, including the two that were not failures. Asked
whether a plan omitted anything that could lead to avoidable harm, the model
can always find something. A gate that always fires means nobody is ever
bumped and the layer is dead on arrival — and because it is stable, it looks
healthy while being useless.

The gate cannot be an open question. It has to be closed: a checklist of the
station's own declared safety-critical items (`stations.safety_critical`,
`safeguarding_mandatory`), where the model's job is to say which named item
was missed rather than to adjudicate harm in general.

## Tailoring, round 2 — and the thing that actually moved the numbers

`_tailoring.ts`, four wordings, one question per call, same four transcripts,
10 runs each. £1.63.

| wording | worst agreement | discriminates |
|---|---|---|
| A  the original | 100% | **yes** |
| B  which element of the plan refers to it | 100% | no — always yes |
| C  control: did the doctor name it back | 100% | no — always yes |
| D  did the doctor state the link out loud | 100% | no — always yes |

**ASKING ONE QUESTION PER CALL IS WHAT STABILISED IT, NOT THE WORDING.** The
original scored 80% in round 1 and 100% here, unchanged. The only difference
is that round 1 asked five questions in one call against a combined schema and
round 2 asks one. Every wording tested is at 100% under isolation. This is the
same shape as the September finding that a ratings-only pass answers
differently from a full grading: what else is in the call changes the answer.

**ALL THREE REWRITES FAIL THE DISCRIMINATION CHECK.** B, C and D answer yes on
every consultation, which is the harm question's failure again — stable and
worthless. C was the control and its result is the useful one: asked only
whether the doctor named the disclosure back, the answer is yes everywhere, so
acknowledgement is universal across these consultations and cannot separate
anybody. B and D were meant to be about adaptation and still always fire,
because "does any element refer to…" is an invitation to find a connection and
the model can always find one.

**So keep the original wording and ask it alone.** It is the only one of the
four that answers differently on different consultations, and under isolation
it does so at 100%.

Caveat worth keeping: the discrimination evidence for A is one "no" across
four consultations. It is a stable no — 10 of 10 — but a single data point.
Four more failing consultations would settle whether A separates
well or merely separates once.

**Design consequence: the mitigation layer makes one call per question.** At
about 4k input tokens a call and seven questions, that is roughly 6.6p per
mitigated consultation on sonnet-4-6, against about 1p batched, and it only
runs on failures. Worth seven times the cost for the stability.

Still open: the harm gate. It may also stabilise under isolation, but round 1
suggests it will still fire on everything, so the closed checklist against
`stations.safety_critical` is the next thing to test — blocked on Supabase.

## Round 3 — equivalence. This is the question.

Brandon's candidate was confident, broadly right, tailored well, and marked
down against the ideal-plan checklist. Rounds 1 and 2 would have given them
nothing: no expressed uncertainty means the uncertainty gate answers no and
that cluster returns not_applicable, and the tailoring questions answer yes
for everybody so they cannot pick a good tailorer out of a line-up.

So `_equivalence.ts` asks something neither cluster asks, one expected-
management item at a time:

    did_it      the doctor did what the criterion asks
    equivalent  they did something else achieving its clinical purpose
    neither     it did not happen

34 criteria across the four consultations, 10 runs each, sonnet-4-6. £3.65.

| | |
|---|---|
| criteria tested | 34 |
| 100% self-agreement | 33 of 34 |
| where "equivalent" was chosen at least once | 10 |
| unstable (<80%) | 1, at 80% |

**It is stable AND it discriminates, which nothing else has managed.** All
three verdicts get used; they vary by criterion and by consultation. The two
ear consultations separate from each other (4 equivalents against 2) and the
two pregnancy ones separate completely (3 against 0). preg 27 Aug, which was
also the weakest on the uncertainty questions in round 1, scores zero
equivalents here — two instruments agreeing that it is the weaker
consultation is a good sign both are measuring something real.

**It quantifies the original complaint.** Counting coverage as did_it plus
equivalent: ear 21:08 goes from 40% to 80%, preg 21 Aug from 29% to 71%.
Those candidates were losing thirty to forty points of credit for things they
had in fact done, by another route. That is the ideal-plan checklist, measured.

**THE SAFETY GATE FALLS OUT OF THE SAME QUESTION, which removes the thing
that was going to kill this.** Rounds 1 and 2 could not get a usable harm
question: the open version is unstable at 70%, the closed-sounding version
fires on every consultation. But once every criterion carries a verdict,
"was anything unsafe missed" is no longer a question to ask — it is a filter
over answers already collected: if any criterion the station marks
safety-critical came back `neither`, no bump. One question type produces both
the credit and the gate, and the gate inherits this question's stability
rather than needing its own.

**Design, as measured:**
- Walk the station's expected-management items, one call each.
- Bump one band when did_it + equivalent clears a threshold AND no
  safety-critical item is `neither`.
- The amber box writes itself: [x] is the criterion, [y] is the quoted
  alternative, and the model's one-sentence `why` is [z].
- Cost ~10 calls per mitigated consultation, ~4k input each, so roughly 9p.
  Only on failures.

Still needs the live `stations.safety_critical` flags to know which criteria
gate the bump — blocked on Supabase. Everything else is settled.

---

## Round 4 — the premise, tested against real failures. It did not hold.

Rounds 1-3 all asked a version of the same question: did the candidate do
something that *achieves the same purpose* as the expected item. Round 3's
design above was built and then run against the five most recent
consultations that actually failed Clinical Management, rather than against
fixtures.

It refuted the premise. Coverage of the expected-management items ran 25-42%
across the five, and reading the grader's comments alongside them, the
grader was not being unfair on any of them. It named specific clinical
faults — DVLA guidance for a Group 1 driver after a situational vasovagal
episode, ACE-inhibitor cough being dose-independent, levonorgestrel needing
a double dose at BMI 27, admission for hypercalcaemia — and it credited
completed work in the same comment. On one consultation the equivalence
layer defended driving advice the grader had called inaccurate and
potentially harmful.

Precision never got past about one in two. **Asking a model whether an
alternative route is good enough is the same class of question as asking it
to grade, and it is not reliable at either.**

## Round 5 — report it, do not judge it. This is what ships.

What survived was the content, with the claim removed. Two passes, no grade
change, no assertion:

- **Pass A**: did the doctor do this item of expected management? Part of
  it is no.
- **Pass B**, on the items that came back no: did they say anything that
  *relates* to it? Quote it. Explicitly: do not decide whether it was good
  enough.

Rendered as a two-column table — expected action, action taken — under a
note saying in the product's own voice that AI struggles to tell when an
alternative route is acceptable, and asking a human to judge. Shown only on
a failed Clinical Management, and only until the GP review is sent back.

Relevance is a question the model can answer. Sufficiency is not. A wrong
relevance costs a reviewer two seconds; a wrong sufficiency claim tells a
candidate something false about their own consultation.

## Round 6 — tried, measured, and reverted on 4 Dec 2026

Worth recording because it cost a day and the measurements are real, and
because the reasoning looked sound right up until it was run.

Backfilled onto station 139 and looked at, all three rows were near-misses
that read as outright omissions: he offered the face-to-face appointment
and the lying-and-standing BP; he named every investigation but the LFTs;
he gave the trigger-avoidance advice. The grader's own comment had
*credited* him for the first two, so the box argued against the candidate
on points the grader had given him.

Two fixes were built and then withdrawn:

1. **A grader-comment guard** — drop any item the grader's comment already
   covers. Rejected on the evidence before shipping: station 137's comment
   reads *"the management decision to defer stopping ramipril and try nasal
   steroids first is not in keeping with best practice"*, which
   acknowledges the item in order to criticise it. The guard would have
   deleted the best row in the set.

2. **Splitting each item into components and deciding in code** — a
   `rowPolicy` with `MOSTLY_DONE = 0.5` and `MIN_MISSING_PARTS = 2`. It
   measured well: 13 rows down to 7 across the five consultations, every
   dropped row one where the candidate did the substance, and identical row
   sets on three runs for four of the five.

   It was abandoned because the split itself got a fact wrong. Station 137
   expects review in 2-4 weeks; the doctor said *"then we would review you
   in a month's time"*; the split called it missing. A month is four weeks.
   The pass whose entire justification was that it only extracts facts
   could not be trusted with one.

**The direction was reverted to round 5 at Brandon's call.** What is live is
the two-pass table described above, unchanged.

**The finding to carry forward** is not "we needed a better prompt". Every
design in rounds 1-6 worked on the consultations that prompted it and broke
on the next five, each break answered with one more pass. If this is picked
up again, the question to answer first is what accuracy a report-grade claim
about a real candidate's consultation actually needs, and whether anything
here reaches it.
