/**
 * The three plans, defined once.
 *
 * These numbers appear in at least four places that must agree: the pricing
 * page, the Stripe line item, the webhook that grants what was paid for, and
 * the dialogs that tell someone what they have left. They have drifted before
 * — the case count was 250+ in the hero, 256 in a card and 246 in the
 * database — so there is one table and everything reads it.
 *
 * PRICED AGAINST MEASURED COST. The measurements have moved three times and
 * the third move was a correction to how they were read, not to the data.
 *
 * THE WHOLE DISTRIBUTION, from consultation_costs on 19 Nov 2026, n=58:
 *
 *   mean £0.1082   median £0.1170   p90 £0.1197   p95 £0.1304   max £0.2340
 *
 * THOSE LEDGER FIGURES UNDERSTATE CLAUDE BY 3x, and every number below is
 * corrected for it. pricing_config carries ONE set of Claude rates with no
 * model on them - $1/$5 per Mtok, which is Haiku 4.5 - while grading runs
 * on Sonnet 4.6 at $3/$15, because site_settings.grading_model overrides
 * the GRADING_MODEL constant in the route. Measured on claude_usage, 5 Dec
 * 2026: 87 Sonnet calls logged $1.6887 against a true $5.0662. The 34 Haiku
 * calls (examiner actions, pinned to Haiku) are costed correctly.
 *
 * THE LEDGER ALSO MISSES THE BREAKDOWN CHAIN ENTIRELY, which is the larger
 * of the two errors and was found on 5 Dec 2026 while checking the first.
 * Grouping claude_usage by call_type returns grading, retry, overall_comment
 * and grammar_check - and nothing else. The per-item Clinical Management
 * breakdown in lib/cm-items.ts makes NINE more Sonnet calls per grading and
 * records none of them, because computeCmItemStates calls the API directly
 * instead of going through the helper that writes the ledger row.
 *
 * Measured, not estimated, by wrapping fetch around one real run of station
 * 139 and reading usage off each response:
 *
 *   cold (split generated)  9 calls  4,706 cache write  23,530 read  £0.0429
 *   warm (split reused)     9 calls      0 cache write  28,236 read  £0.0302
 *
 * Warm is the steady state - the marksheet split is content-hash cached on
 * stations.management_split, so it is generated once per station ever and
 * reused for every candidate after. Cold happens 246 times in the product's
 * life. So the chain is £0.0302 a grading, and the prompt caching is doing
 * its job: 28k of the 32k input tokens are read at £0.30/Mtok rather than
 * written, which is what keeps nine calls under 3p.
 *
 * BOTH CORRECTIONS TOGETHER: the real per-consultation Claude figure is
 * £0.0770, not the £0.0156 the ledger says - a factor of 4.9, of which 3x
 * is the model rate and the rest is the chain. The corrected distribution:
 *
 *   mean £0.1696   p95 £0.1918
 *
 * Claude is a near-fixed cost per grading - the job is the same size every
 * time and the variance is in audio length - so the correction is a flat
 * +£0.0614 at both ends rather than a scaling.
 *
 * THE CHAIN IS WORTH ITS 3p and that is a decision, not a default. Those
 * nine calls are what decides the Clinical Management band, write the
 * per-item breakdown the candidate opens, and produce the ordered comment;
 * for 244 of 246 stations no skill adjustment or case rule touches the
 * result, so the chain's band IS the grade. Cutting it would cut the
 * feature. What is NOT acceptable is that it stays invisible: /admin/
 * economics under-reports every consultation by 3p until the chain writes
 * ledger rows like everything else does.
 *
 * FIXING IT IS A PRICING VERSION, NOT A CODE CHANGE: set the four Claude
 * rates to 3 / 15 / 3.75 / 0.30 in /admin/economics, which inserts a new
 * row and retires the old one so historical consultation_costs keep the
 * rates they were charged at. The Haiku calls then read 3x high, which is
 * $0.17 of error against $3.38 the other way, and the only real fix for
 * that is per-model rates, which needs a column this project cannot add.
 *
 * USE p95, NOT max. Exactly ONE row of 58 is above £0.20 and two above
 * £0.15, so the max is a 1.7% outlier. Every "worst case" in this file used
 * to apply £0.2340 to all 246 cases, which is not a scenario any candidate
 * can produce - it is a stress bound, and reading it as a forecast talked us
 * into treating healthy plans as marginal. p95 is the honest pessimistic
 * figure.
 *
 * WHERE THE MONEY GOES, per consultation: Claude £0.0770, Deepgram £0.0739,
 * Daily £0.0191. THAT ORDER IS NEW. Every earlier version of this file said
 * transcription was the dominant cost and the AI grading was the cheap step
 * - 53% against 4.7p. With both corrections applied, Claude is 45% and the
 * single largest line item, ahead of Deepgram's 43%.
 *
 * It does not change what needs capping, though, which is the point worth
 * keeping: recording and transcribing alone, with nothing graded, is still
 * £0.0930, and that is the part no plan caps. An allowance on gradings now
 * bounds a slightly larger share of the bill than we thought and still
 * leaves the uncapped half open.
 *
 * A GP REVIEW COSTS £20 AND IS FIXED AT £20. Brandon settled this on
 * 5 Dec 2026 after the question was put directly: an earlier version of this
 * file stress-tested the top-up ladder at £28 on the theory that a hired
 * reviewer would cost more than a founder accepts. That theory is retired.
 * Three figures still get confused, so all three:
 *
 *   £0   what a review costs in cash right now. Brandon and his cofounder
 *        are the first two reviewers and they are not paying themselves.
 *   £20  the rate, and what every number below is built on: £200 of
 *        Intensive's £325 is ten of these. Pricing on £0 would be pricing
 *        on founder time being free, so the margins already assume a paid
 *        reviewer and nothing here has to be rebuilt when one starts.
 *   £4   a guess in pricing_config from before anyone knew, and the one
 *        value in that table that was never measured.
 *
 * pricing_config is DELIBERATELY LEFT AT £4 for now: consultation_costs
 * pins a pricing_version_id per row, so moving it to £20 would start
 * charging the ledger for cash that is not going out. The 13 reviews on it
 * today are founders reviewing testers. Move it when a paid reviewer starts,
 * and the versioning will cost the ones before and after correctly.
 *
 * EVERY TIER IS JUDGED ON ITS OWN MARGIN, NOT AGAINST THE TIER BELOW IT.
 * That is a deliberate decision and it was argued out, so here is the
 * argument. Priced incrementally, Intensive looks bad: once Premium is £170
 * with unlimited AI and the same bank, the only thing £155 of extra price
 * buys is ten reviews costing £200, so the STEP loses £45 a sale. Three
 * separate reviews called that fatal.
 *
 * It is not, because the step is not a thing anybody buys. Intensive's buyer
 * wants a GP to listen to their consultation; unlimited AI does not serve
 * that need, so an Intensive sale is overwhelmingly new revenue rather than
 * a Premium sale given up. And ten reviews at £20 IS the product - the
 * payout is what is being sold, not a cost to be squeezed. Judge the tier on
 * whether it clears its own costs with the reviewers paid, which it does.
 *
 * WHAT THE THREE TIERS CLEAR, AT BOTH THE LIKELY AND THE PROMISED LOAD.
 * Stripe is 1.5% + £0.20. Two columns, because they answer different
 * questions and an earlier version of this file only had the first:
 *
 *   "bank once" is grading all 246 cases, which is what a candidate who
 *   works through the product really spends. Starter's column is 150, its
 *   allowance, because that is where it stops.
 *
 *   "at the cap" is FAIR_USE_RECORDINGS, 600 recordings in 122 days - what
 *   the plan actually promises and the most anyone can take. Starter is
 *   cheaper there than the others because its 150-grading cap bites: 600
 *   recordings at £0.0930 plus 150 gradings at £0.0770.
 *
 * All four cost columns use the CORRECTED Claude figure - both corrections,
 * the 3x rate and the unbilled chain. Priced off the raw ledger they read
 * about 55% fatter, which is what the first version of this table did.
 *
 *              price  Stripe  payout   bank once        at the cap
 *   Starter      £90   £1.55      £0  £63.0/£59.7     £21.1/£ 8.0
 *   Premium     £170   £2.75      £0  £125.5/£120.1    £65.5/£52.2
 *   Intensive   £325   £5.08    £200   £78.2/£72.7     £18.2/£ 4.8
 *
 * (mean / p95 in each column. Starter's p95 at the cap holds Claude flat
 * and varies only the audio, for the reason given above.)
 *
 * STARTER IS THE THIN ONE, which reverses what this file used to say. At
 * £8.0 it has the least slack of the three at full fair use, and the only
 * thing keeping it positive is the 150-grading cap - recording is uncapped
 * per plan and is 86% of Starter's cost at the ceiling. The tier that looks
 * safest on the bank-once column is the most exposed on the other.
 *
 * HOW MUCH SLACK THE CAP ACTUALLY BUYS, since £8.0 invites the question:
 * Starter crosses zero at about 670 recordings on p95 audio and 827 on mean
 * audio. FAIR_USE_RECORDINGS is 600, so the cap is carrying 70 recordings of
 * safety margin at the pessimistic end. It is doing real work and it is not
 * doing much more than it needs to.
 *
 * INTENSIVE BREAKS EVEN AT £27.82 A REVIEW on the bank-once column and
 * £20.48 at the cap on p95 audio. That second figure is the tightest number
 * in the business: 48p of headroom on the £20 rate, at the load the card
 * promises and the audio length of the worst 5% of consultations. The £295
 * version of this tier was NEGATIVE there once both corrections are applied
 * - about minus £25 - so the rise to £325 is what makes the promise payable
 * at all, not merely more comfortable.
 *
 * WHAT THAT 48p MEANS IN PRACTICE, before it reads as a crisis: it is the
 * margin on a customer who takes all 600 recordings, has them all run long,
 * and uses all ten reviews. No account has come close - the two measured
 * managed 37 and 35 - and the mean-audio figure at the same full load is
 * £1.82 a review of headroom, nine times as much. The honest statement is
 * that Intensive is solvent at the promised ceiling rather than profitable
 * at it, and that the whole buffer now sits in behaviour rather than in
 * price. If that stops being comfortable the lever is FAIR_USE_RECORDINGS,
 * not the £20 rate and not the £325.
 *
 * THE ONE THING NOT IN THAT TABLE, OR IN ANY LEDGER: fixed costs. Vercel Pro
 * $20/mo plus Supabase Pro $25/mo is about £35.55 a month, £142.20 per
 * 4-month cohort. consultation_costs is a record of metered provider charges
 * and allocating rent into it would turn a measurement into a model, so it
 * stays out - but it means /admin/economics reports GROSS margin. Two paying
 * customers a cohort covers the whole infrastructure bill. Below that,
 * overhead is the dominant cost of the business and the per-customer margins
 * above are not what is kept.
 *
 * THE REAL CEILING IS WHAT PEOPLE DO, NOT WHAT THE CARD PROMISES. Nobody is
 * made to use 600 recordings, and the two accounts measured so far managed
 * 37 and 35 over five weeks - and both are testers, not candidates. There is
 * no candidate usage data at all yet, and no sale has been taken, so the
 * "at the cap" column is a solvency check rather than a forecast.
 */
export type PlanKey = "starter" | "premium" | "intensive";

export interface Plan {
  key: PlanKey;
  name: string;
  /** Pence, because that is what Stripe wants and rounding twice is how
   *  a price ends up a penny out from the one advertised. */
  pricePence: number;
  /**
   * AI gradings granted.
   *
   * Recording and transcribing stay free. This used to say they were 5% of
   * the bill, then 75%; they are 55%. Deepgram £0.0739 and Daily £0.0191
   * against £0.0770 of Claude once the model rate and the unbilled breakdown
   * chain are corrected for - so the free steps are still the majority, but
   * the metered one is no longer the cheap afterthought this comment was
   * written to describe.
   *
   * THE HOLE THAT LEAVES is that an allowance does not bound the bill. Record
   * and transcribe 1,500 consultations, grade 350, and this number is honoured
   * while the unmetered 1,500 cost about £142. Four of the 31 recordings were
   * transcribed and never graded, so it is not hypothetical, only small so
   * far. Nothing here fixes it: closing it means metering transcription or
   * capping recordings, both of which change what the product promises.
   */
  aiGradings: number;
  /**
   * GP reviews granted. The scarce one: twenty minutes of a person.
   *
   * THIS IS THE PRODUCT, not an overhead. Reviews are contracted work paid
   * out at £20 each and the founders are the first two reviewers, so every
   * one of these sold is £20 of contracted work created. Maximising them is
   * the point; the margin on the rest is secondary.
   *
   * It is also the real capacity ceiling. Ten reviews is 3.3 hours of a
   * person per customer, so two reviewers at five hours a week each cap the
   * business near fifty Intensive customers a cohort. That is a recruiting
   * problem rather than a pricing one, which is the honest place for it.
   */
  gpReviews: number;
  months: number;
  /** Shown on the card, in order. */
  features: string[];
}

/**
 * What "unlimited" actually means, as a number.
 *
 * 600 consultations in any four months. The cards say unlimited because for
 * every real candidate it is - 600 is 4.9 a day every day for 122 days, and
 * 1.5x the heaviest user we think exists - but a promise with no number
 * behind it is a promise that cannot be priced.
 *
 * THE REAL CEILING IS ON RECORDING, NOT GRADING, and lives in
 * checkCaseBankAccess in app/case-bank/actions.ts, which counts
 * station_recordings in a rolling 122-day window. That is where the money
 * is: Deepgram and Daily are 9.3p of every consultation and run on every
 * take, while the Claude grading is 7.7p and only runs when asked. That gap
 * has narrowed a lot - it was stated here as 9.3p against 1.6p, before the
 * model rate and the breakdown chain were corrected - but it has not closed,
 * and the direction of the argument is unchanged: a cap on gradings bounds
 * the step that sometimes runs and leaves the step that always runs open.
 * Capping recordings also makes a grading cap redundant, since nothing can
 * be graded that was not recorded.
 *
 * THIS CONSTANT IS THE SAME NUMBER, used as the plan's ai_allowance so the
 * two can never disagree. It is deliberately a real integer rather than a
 * sentinel: ai_allowance is integer NOT NULL and DDL is refused here, so
 * "truly uncapped" would have meant a magic 1,000,000 and a branch at the
 * checkout line item, the ai_gradings metadata round-trip, add_ai_allowance,
 * the credits endpoint and the grading gate. A real number keeps all of
 * those identical and keeps the remaining-credits display honest rather than
 * reading "999,851 left".
 *
 * WHAT IT COSTS IF ANYONE REACHES IT: £64.92 at the measured mean, £78.24 at
 * p95. Inside all three tiers, Starter included.
 */
export const FAIR_USE_AI = 600;

export const PLANS: Record<PlanKey, Plan> = {
  starter: {
    key: "starter",
    name: "Starter",
    pricePence: 9000,
    aiGradings: 150,
    gpReviews: 0,
    months: 4,
    features: [
      "240+ realistic SCA stations",
      "Unlimited recording and transcription",
      "150 AI-graded consultations",
      "4 months access",
    ],
  },
  premium: {
    key: "premium",
    name: "Premium",
    pricePence: 17000,
    aiGradings: FAIR_USE_AI,
    gpReviews: 0,
    months: 4,
    features: [
      "240+ realistic SCA stations",
      "Unlimited recording and transcription",
      "Unlimited AI-graded consultations",
      "4 months access",
    ],
  },
  /*
    £325 = £200 of contracted review work (10 x £20) + £125 to the business,
    before Stripe takes £5.08 and before any AI. That leaves £119.92, and
    grading the whole bank costs £41.72, so the tier clears £78.20 with its
    reviewers fully paid - and £18.16 if someone takes the full 600, falling
    to £4.84 if that someone's audio runs at p95 throughout.

    THOSE TWO COST FIGURES WERE £26.62 AND £55.00 HERE until 5 Dec 2026,
    because they were priced off the raw ledger mean of £0.1082. The ledger
    was understating Claude twice over - 3x on the model rate, plus a
    breakdown chain it never billed at all - and the corrected consultation
    is £0.1696. See the header for both measurements. Nothing about the tier
    changed; what it costs to serve was simply never known until now.

    UP FROM £295, on 5 Dec 2026. Not to match ClinicTalk, which was the
    original reason for £295 and is the wrong comparison: they sell AI only,
    so the tier they compete with is Premium at £170, not this one. The
    reason is that £295 was UNDERWATER at the fair-use cap - minus £11.84 at
    mean audio and minus £25.16 at p95, on the load its own card promises.
    This said "cleared £12.13" when only the model rate had been corrected;
    the unbilled chain took it the rest of the way past zero. And
    that this is a capacity-rationed product. Ten reviews is 3.3 hours of a
    person, so two reviewers at five hours a week cap the business near
    fifty Intensive customers a cohort. A product you cannot make more of
    should be rationed by price.

    TEN, DOWN FROM TWELVE. Twelve left £50.38 for AI and margin and broke on
    a heavy user. Ten leaves £119.92 and does not. The two reviews bought
    £40 of headroom and three and a half hours of a person back.

    Read the header on why this tier is judged standalone and not against
    Premium below it.
  */
  intensive: {
    key: "intensive",
    name: "Intensive",
    pricePence: 32500,
    aiGradings: FAIR_USE_AI,
    gpReviews: 10,
    months: 4,
    features: [
      "240+ realistic SCA stations",
      "Unlimited recording and transcription",
      "Unlimited AI-graded consultations",
      "10 consultations reviewed by a GP",
      "4 months access",
    ],
  },
};

export const PLAN_ORDER: PlanKey[] = ["starter", "premium", "intensive"];

export function isPlanKey(value: string): value is PlanKey {
  return value === "starter" || value === "premium" || value === "intensive";
}

/** "£90" — whole pounds, since every plan is priced in them. */
/**
 * The one-line sell under the plan name.
 *
 * Generated rather than typed, because the last hand-written set said
 * "enough recordings" for the thing every card calls unlimited, and the set
 * before that promised twenty GP reviews on all three. Any number in here
 * now comes from the same fields the bullets and the Stripe line item read,
 * so a blurb cannot claim an allowance the plan does not grant.
 */
export function planBlurb(plan: Plan): string {
  if (plan.key === "starter") {
    return `Starter pack to identify strengths and weaknesses. Access to all 240+ cases and ${plan.aiGradings} instant AI reviews.`;
  }
  // Premium and Intensive both carry FAIR_USE_AI, so neither can print a
  // count here without contradicting the "unlimited" on its own card.
  if (plan.gpReviews === 0) {
    // Not "on their own", which read as the lesser option rather than a
    // different one. This tier is the whole syllabus, not the solo version
    // of the one above it.
    return "Access to the entire case bank with unlimited AI reviews, for registrars who want full coverage of the syllabus.";
  }
  const reviews = `${plan.gpReviews} GP review${plan.gpReviews === 1 ? "" : "s"}`;
  const tail =
    plan.key === "intensive"
      ? `, for GP registrars seeking tailored feedback and support`
      : "";
  // "Enough to cover the bank" understated this the moment the tier went
  // unlimited, and understating is still contradicting the card.
  return `Access to the entire case bank with unlimited AI reviews. Includes ${reviews}${tail}.`;
}

export function planPrice(plan: Plan): string {
  return `£${Math.round(plan.pricePence / 100)}`;
}
