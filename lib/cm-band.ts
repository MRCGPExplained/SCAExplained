/**
 * The Clinical Management band, decided by rule rather than by judgement.
 *
 * WHY THIS EXISTS. The band used to be awarded by a model pass that was
 * given the item states and asked to weigh them. Measured on 5 Dec 2026,
 * that pass is deterministic where the answer is obvious and a weighted
 * coin exactly where it is not:
 *
 *   everything done           8 runs   CP x8        deterministic
 *   nothing done              8 runs   CF x8        deterministic
 *   everything partly done   12 runs   P  x12       deterministic
 *   only safety-net missed   12 runs   P  x12       deterministic
 *   only the exam missed     12 runs   F  x12       deterministic
 *   THE REAL STATION 139     20 runs   P x14, F x6  70/30 SPLIT
 *
 * The item states underneath were identical on all six full-chain runs, so
 * the instability is entirely in the weighing, and it lands on exactly the
 * borderline cases where a candidate is most likely to contest the grade.
 * A candidate re-grading the same consultation could get a different
 * result, which is not a thing an exam product can ship.
 *
 * Counting items instead is the other obvious answer and it is worse: it
 * treats "safety-net in one line" and "recognise the safeguarding risk" as
 * the same weight, which no GP examiner would.
 *
 * SO THE WEIGHTING IS AUTHORED. Two items per station are marked essential
 * — the one or two things the station is really testing. The model still
 * decides what the candidate DID; it no longer decides what that is worth.
 * That division is the point: item extraction is the part the model is
 * reliable at (6 runs, 6 items, zero drift) and weighing is the part it is
 * not.
 *
 * ── THE LADDER ────────────────────────────────────────────────────────
 *
 * START, from the essentials:
 *   at least one fully DONE, or both at least PARTLY ........ Pass
 *   otherwise (one missed and neither delivered) ............ Fail
 *
 * THEN MOVE ONE STEP, on weighted coverage of ALL items
 * (done 1, partly 0.5, not done 0):
 *   >= 80% .................................................. up one
 *   45% to 79% .............................................. stay
 *   below 45% ............................................... down one
 *
 * EXCEPT: to step UP, neither essential may be missed and at least one
 * must be fully done. So the reachable bands are:
 *
 *   both done, or one done + one partly ........... F / P / CP
 *   one done + one missed, or both partly ......... F / P
 *   one partly + one missed, or both missed ....... CF / F
 *
 * ── WHY THIS SHAPE AND NOT THE TWO EARLIER ONES ───────────────────────
 *
 * Draft 1 was a list of OR'd conditions — two for Clear Pass, three for
 * Pass, two for Fail, two for Clear Fail. Enumerating it found two
 * uncovered regions (zero essentials fully done, at least one touched,
 * coverage at or above 50% — no rule fired at all), two rules that could
 * never fire because a looser rule of the same band subsumed them, and a
 * case where improving a candidate's performance moved them from Fail to
 * undefined. On the real station 139 profile, 3 of the 15 possible
 * essential pairs returned no band and not one returned a Fail.
 *
 * Draft 2 made the essentials a CEILING and took the worse of that and a
 * coverage band. Total and monotonic, but coverage turned out to be the
 * binding constraint in 6 of 10 calibration profiles — so the grade was
 * still mostly about breadth, which is the thing authoring essentials was
 * supposed to fix.
 *
 * Draft 3, this one, makes the essentials the STARTING POINT and lets
 * coverage move it a single step. The essentials now lead and coverage
 * modulates, which is the intended emphasis.
 *
 * The first cut of draft 3 started both-done AND one-done-one-partly at
 * Clear Pass. That handed out Clear Pass on 5 of 11 calibration profiles,
 * including the real station 139 — a consultation three of five examiners
 * failed — and let a candidate who missed an essential outright reach
 * Clear Pass on coverage alone. Starting at Pass and making Clear Pass
 * something coverage has to earn fixes both, and collapses the start table
 * to a single sentence.
 *
 * MONOTONIC AND TOTAL, still. Every (start, step) pair lands on a band, so
 * there are no gaps. Improving any item raises coverage weakly and can
 * only raise the start, so no candidate is ever punished for doing more —
 * including at the no-step-up rule, since the only way to trip it is to
 * have an essential NOT DONE, and fixing that item removes the block.
 *
 * THE THRESHOLDS ARE DELIBERATELY FEW AND FAR APART. An earlier draft used
 * 30/40/50/60/70. At the marksheet sizes this product actually has — 4 to
 * 14 items, mode 8 — two of those landed on the SAME item count on 121 of
 * 246 stations, and at n=8 Pass and Clear Pass asked for exactly the same
 * thing. Two thresholds with half-point scoring cannot collide.
 *
 * ── WHERE THIS DISAGREES WITH THE OLD MODEL BAND ──────────────────────
 *
 * Four of twelve calibration profiles, all on purpose:
 *
 *   miss one essential outright, do everything else ... P here, F from the
 *     model. Brandon's call: essentials set the ceiling, not the floor.
 *   miss one NON-essential, do everything else ....... CP here, P from the
 *     model, on three profiles. The consequence of essentials leading.
 *
 * Everything else agrees with the model on the profiles where the model is
 * certain, including the one it is not: station 139's real recording comes
 * out Pass here, and Pass 14 times in 20 there.
 */

export type ItemState = "done" | "partial" | "not_done";
export type CmBand = "CP" | "P" | "F" | "CF";

/**
 * The management items that actually get graded, in grading order.
 *
 * ONE definition, used by everything that numbers items: the chain that
 * scores them, the hash that keys them, and the admin tickboxes that mark
 * two of them essential. Essential criteria are stored as positions in this
 * list, so if any two of those three disagreed about which item is number
 * three, the band would quietly grade against the wrong item.
 *
 * They disagreed until 5 Dec 2026. The chain dropped items of three
 * characters or fewer and the admin numbering did not, so a marksheet
 * containing a line like "ECG" — exactly three — would have shifted every
 * index after it by one. No station in the bank has one today; that is luck
 * rather than a guarantee, and the kind of luck that runs out during a
 * content edit rather than during a code change.
 *
 * This module is the right home because it is pure: no crypto, no fetch, so
 * the client-side admin form can import it as happily as the server can.
 */
export function gradedItems(management: string[]): string[] {
  return management.map((s) => s.trim()).filter((s) => s.length > 3);
}

/** Worst to best. Index order is load-bearing — `shift` depends on it. */
const ORDER: CmBand[] = ["CF", "F", "P", "CP"];

const shift = (band: CmBand, steps: number): CmBand =>
  ORDER[Math.max(0, Math.min(ORDER.length - 1, ORDER.indexOf(band) + steps))];

const WEIGHT: Record<ItemState, number> = { done: 1, partial: 0.5, not_done: 0 };

const STEP_UP_AT = 0.8;
const STEP_DOWN_BELOW = 0.45;

export interface BandInput {
  index: number;
  state: ItemState;
  text: string;
}

export interface RuleBand {
  band: CmBand;
  reason: string;
  /** Where the essentials put it before coverage moved it. */
  start: CmBand;
  /** -1, 0 or +1. */
  step: number;
  /** 0 to 1, weighted. */
  coverage: number;
  /** True when a step up was earned on coverage but withheld because an
   *  essential was missed outright. */
  stepUpBlocked: boolean;
}

/**
 * Trim an item down to something quotable.
 *
 * NEVER spliced into a verb phrase. Marksheet items are written as
 * instructions about the patient — "For safety, she should refrain from
 * driving…" — so "You covered for safety, she should refrain…" is the
 * sentence you get if you try, which is what the first version of this did.
 * Every caller below sets the quoted item off after a dash or a colon, as
 * an appositive, where the original wording survives contact with English.
 *
 * Kept at its original case for the same reason.
 */
function short(text: string): string {
  /*
    The leading label is KEPT.

    This used to discard anything before a ": " in the first 24 characters,
    on the reasoning that "Safety-net: advise the patient…" reads better
    without it. That was a rule written for one example. Station 67 is a
    nine-symptom review whose items are labelled by complaint — "Knee pain:
    Likely mechanical or linked to osteoarthritis…" and "Back pain: Likely
    mechanical in nature…" — and stripping the label leaves two quotes that
    are nearly the same words and name no body part, in the one sentence
    whose job is to tell the candidate WHICH item they missed.

    The example that motivated the strip can no longer reach this function
    anyway: safety netting may not be an essential criterion, and short() is
    only ever called on an essential.
  */
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length <= 72) return t;
  const cut = t.lastIndexOf(" ", 72);
  return `${t.slice(0, cut > 40 ? cut : 72).trimEnd()}…`;
}

/**
 * One or two sentences naming what decided the band.
 *
 * This replaces the sentence the model used to write alongside its band.
 * The model's version was better prose, but it was explaining a verdict
 * that came out 70/30 on the very case it was explaining. This one cannot
 * disagree with the band, because the band is computed from the two facts
 * it reports.
 */
function composeReason(
  essentials: BandInput[],
  items: BandInput[],
  step: number,
  coverage: number,
  stepUpBlocked: boolean
): string {
  const pct = Math.round(coverage * 100);
  const missed = essentials.filter((e) => e.state === "not_done");
  const partial = essentials.filter((e) => e.state === "partial");
  const done = essentials.filter((e) => e.state === "done");

  const TURNS_ON = "the two items this case turns on";
  /* A truncated quote already ends in an ellipsis; a full stop after it
     reads as four dots. */
  const stop = (quoted: string) => (quoted.endsWith("…") ? "" : ".");

  // Sentence one: what the essentials did. Any quoted item is set off after
  // a dash — see short() for why it can never go anywhere else.
  let first: string;
  if (done.length === 2) {
    first = `You covered both items this case turns on.`;
  } else if (done.length === 1 && partial.length === 1) {
    const q = short(partial[0].text);
    first = `You covered one of ${TURNS_ON}; the other was only partly addressed — ${q}${stop(q)}`;
  } else if (done.length === 1) {
    const q = short(missed[0].text);
    first = `You covered one of ${TURNS_ON}, but the other was not addressed at all — ${q}${stop(q)}`;
  } else if (partial.length === 2) {
    first = `Neither of ${TURNS_ON} was fully addressed.`;
  } else if (partial.length === 1) {
    const q = short(missed[0].text);
    first = `Neither of ${TURNS_ON} was fully addressed, and one was not covered at all — ${q}${stop(q)}`;
  } else {
    first = `Neither of ${TURNS_ON} was addressed.`;
  }

  /*
    Sentence two: what coverage then did to that.

    Every branch says "the plan as a whole", and means it. Two of them used
    to say "the rest of the plan", which was false twice over: pct is
    coverage of ALL the items, essentials included, and in the
    stepUpBlocked branch it is dragged down by the very item the sentence
    before has just said was missed. Reporting a rest-of-plan figure
    instead would be worse, not better — the number quoted here has to be
    the number that actually moved the grade.
  */
  if (stepUpBlocked) {
    return `${first} Coverage of the plan as a whole was strong at ${pct}%, but that cannot stand in for an item the case turns on.`;
  }
  if (step > 0) {
    return `${first} The plan as a whole was carried through too, at ${pct}% coverage, which lifts the grade.`;
  }
  if (step < 0) {
    return `${first} The plan as a whole reached only ${pct}% coverage, which brings the grade down.`;
  }
  return `${first} Coverage of the plan as a whole was ${pct}%.`;
}

/**
 * Decide the band from the item states and the station's essential items.
 *
 * Returns null when the station has not had exactly two essentials marked,
 * which is every station until an author marks them. The caller falls back
 * to the model band pass in that case, so this rolls out one station at a
 * time and an unmarked station behaves exactly as it does today.
 *
 * Exactly two, not "two or more": the start rule reads "at least one of the
 * two", and there is no honest way to extend that to three without deciding
 * what three essentials mean, which nobody has. Guessing would be worse
 * than falling back.
 */
export function bandFromEssentials(
  items: BandInput[],
  essentialIndices: number[] | null | undefined
): RuleBand | null {
  if (!items.length) return null;

  const wanted = [...new Set(essentialIndices ?? [])];
  if (wanted.length !== 2) return null;

  const essentials = wanted
    .map((idx) => items.find((i) => i.index === idx))
    .filter((i): i is BandInput => !!i);
  if (essentials.length !== 2) return null;

  const coverage =
    items.reduce((sum, i) => sum + WEIGHT[i.state], 0) / items.length;

  /*
    Pass territory means you engaged with both items the case turns on, or
    you fully delivered at least one of them. Only failing to do either —
    an item missed outright with nothing else nailed — starts below.

    Both-partly starting at Pass is the later of two readings. It began as
    Fail, on the view that "fully done" is the bar. Two things argued it
    across: it is inconsistent with one-nailed-one-missed starting at Pass,
    since addressing both items incompletely is not obviously worse than
    ignoring one entirely; and it was the single calibration profile where
    this module disagreed with the model band pass on a case the model is
    certain about — every item half-done comes back Pass 12 times from 12.
  */
  const anyDone = essentials.some((e) => e.state === "done");
  const anyMissed = essentials.some((e) => e.state === "not_done");
  const start: CmBand = anyDone || !anyMissed ? "P" : "F";

  const earned = coverage >= STEP_UP_AT ? 1 : coverage >= STEP_DOWN_BELOW ? 0 : -1;

  /*
    Climbing ABOVE where the essentials put you takes both of them: neither
    missed, and at least one delivered in full.

    Two holes this closes, and they are different. Without the "neither
    missed" half, a candidate who skipped one of the two items the case
    turns on reaches Clear Pass on coverage alone — the opposite of what
    marking an item essential is for. Without the "at least one in full"
    half, two half-done essentials plus a thorough rest reaches Clear Pass,
    which reads as excellent work on a consultation that never finished
    either thing that mattered.

    Note this only ever blocks an UPWARD step, so it can never make a
    candidate worse off for doing more, and the downward step is never
    withheld.
  */
  const canStepUp = anyDone && !anyMissed;
  const stepUpBlocked = earned > 0 && !canStepUp;
  const step = stepUpBlocked ? 0 : earned;

  return {
    band: shift(start, step),
    reason: composeReason(essentials, items, step, coverage, stepUpBlocked),
    start,
    step,
    coverage,
    stepUpBlocked,
  };
}
