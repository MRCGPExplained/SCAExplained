/**
 * Top-ups, for when a plan's allowance runs out before the exam does.
 *
 * A top-up buys units, never time. Extending access by the pack would turn
 * the cheapest one into a renewal, and an account that can be kept alive
 * indefinitely for £25 is an account worth handing to someone else. Only a
 * live plan can be topped up.
 *
 * Two rules decide every number here.
 *
 * First, a top-up may never be cheaper per unit than a plan, or the
 * rational move is to buy the cheapest plan and top up forever. Starter is
 * the peg: £90 for 150 gradings is £0.60 each, so no AI top-up goes below
 * that. The peg has moved twice - £0.75 at £90 for 120, £0.533 at £80 for
 * 150, £0.60 at £90 for 150 - and the rule has not changed once.
 *
 * Second, nothing above £35 of AI. Premium at £170 grants unlimited AI AND
 * four more months, and a repeat purchase stacks both, so any top-up
 * approaching £170 is a purchase nobody should make. Starter plus the
 * largest AI pack is £125, which leaves real daylight before upgrading
 * becomes the better buy. The £85 and £160 packs were deleted rather than
 * repriced: there is no price for 200 gradings that beats £170 for unlimited.
 *
 * Third, cost is not the binding constraint, and pretending otherwise is how
 * the old prices happened. A grading is £0.0770 of Claude; a whole
 * consultation is £0.1696 at the mean and £0.1918 at p95, both corrected -
 * see lib/plans.ts for the 3x model-rate error and the unbilled breakdown
 * chain behind those. This comment used to price against "£0.32 and £0.63
 * across the five that have run" - a four-fold spread on a sample of five,
 * and about four times too high even after both corrections.
 *
 * AI steps down with volume because it is cheap and scales without limit, so
 * selling more is pure upside. GP steps down too, for the different reason
 * set out below.
 */
export type TopUpKind = "ai" | "gp";
export type TopUpKey = "ai25" | "ai50" | "gp1" | "gp5" | "gp10" | "gp20";

export interface TopUp {
  key: TopUpKey;
  kind: TopUpKind;
  units: number;
  /** Pence, because that is what Stripe takes. */
  pricePence: number;
  label: string;
  detail: string;
}

export const TOPUPS: Record<TopUpKey, TopUp> = {
  /*
    Two rungs, and both exist only for Starter. Premium and Intensive carry
    unlimited AI, so nobody on those can use these at all.

    Costed at the FULL consultation, £0.1696 at the mean and £0.1918 at p95.
    Full consultation is the conservative read: a grading bought here is
    usually a recording that would not otherwise have happened, so it drags
    transcription with it. Marginal Claude alone would be £0.0770.

      25 at £20  £0.80 each  Stripe £0.50  margin £15.26 mean, £14.70 p95
      50 at £35  £0.70 each  Stripe £0.73  margin £25.79 mean, £24.68 p95

    Both clear Starter's £0.60 a grading - tighter than it was at the £80
    Starter, and still clear - and both sit far below the £170 that buys
    unlimited plus four more months, which is the ceiling the second rule in
    the header is protecting.
  */
  ai25: { key: "ai25", kind: "ai", units: 25, pricePence: 2000, label: "25 AI reviews", detail: "£0.80 each" },
  ai50: { key: "ai50", kind: "ai", units: 50, pricePence: 3500, label: "50 AI reviews", detail: "£0.70 each" },

  /*
    £30 / £28 / £26 / £24 a review, set 5 Dec 2026.

    THE £28 STRESS TEST IS RETIRED. An earlier ladder (£32/£31/£30/£29) was
    built so every rung still cleared a reviewer paid £28, on the theory that
    £20 is what a founder accepts rather than what a hire will cost. Asked
    directly, Brandon fixed the rate at £20, so the ladder is priced against
    £20 and the headroom that used to absorb a rate rise has been given back
    to the customer as a lower price.

    THE AI A REVIEW DRAGS WITH IT IS NOT WHY THIS LADDER ROSE, and the
    question was asked, so here is the measurement rather than the intuition.
    A GP review fires two Claude calls of its own, both pinned to Haiku and
    both costed correctly in the ledger: overall_comment at £0.00206 and
    grammar_check at £0.00051 over 34 measured calls. That is 0.26p against
    a £20 payout - four thousandths of the cost of the review. Nothing in the
    GP path touches the Sonnet grading chain, which is what actually costs
    money. If a review's AI ever justifies a price, it will not be these.

    WHAT DID JUSTIFY IT is the two holes the previous £28/£26/£24/£22 ladder
    accepted: gp20 cleared £1.66 a review, and twenty reviews a la carte came
    in £120 under two Intensives. Both are addressed below.

      pack  price  per review  margin at £20   breakeven
      gp1    £30     £30.00        £ 9.35        £29.35
      gp5   £140     £28.00        £37.69        £27.54
      gp10  £260     £26.00        £55.87        £25.59
      gp20  £480     £24.00        £72.55        £23.63

    gp20 now clears £3.63 a review, up from £1.66 - still the thinnest rung,
    and no longer one re-review from zero. Every breakeven sits above £20 by
    at least £3.63, so the whole ladder survives a reviewer costing £23.

    IT STEPS DOWN WITH VOLUME, which is worth explaining rather than
    assuming. The argument against is that a GP review is twenty minutes of
    the one thing there is no more of, so discounting the big pack uses
    price to encourage the behaviour that exhausts capacity. The argument
    for is that a reviewer is paid PER REVIEW, so capacity is bought rather
    than fixed: more demand funds more reviewers instead of draining a pool.
    Two examiners is still two examiners, so the risk has moved from the
    price list to the recruiting, which is the honest place for it.

    THE TEST THAT PROTECTS THE PLAN is not £325 divided by ten. £325 is a
    bundle and what it includes beyond the reviews is not worth nothing. The
    test is whether the plan is the cheapest route to its OWN review count,
    and the comparison is against the cheapest LIVE plan, because a top-up
    needs one - that is Starter at £90, not Premium.

      1  review   Starter + gp1            £120   top-ups win, correctly -
                                                  one review is not £325
      5  reviews  Starter + gp5            £230   top-ups win by £95
      7  reviews  Starter + gp5 + 2xgp1    £290   top-ups win by £35
      8  reviews  Starter + gp5 + 3xgp1    £320   top-ups win by £5
      9  reviews  Starter + gp5 + 4xgp1    £350   INTENSIVE wins by £25
      10 reviews  Starter + gp10           £350   INTENSIVE wins by £25
      20 reviews  Starter + gp20           £570   top-ups win by £80 against
                                                  two Intensives, lose by £15
                                                  against Intensive + gp10

    THE CROSSOVER IS STILL NINE, but it is no longer a photo finish: eight
    reviews a la carte beats the plan by £5 and nine loses to it by £25,
    where the old ladder made that gap £21 and £7. The plan wins the moment
    it can, and by enough to be visible.

    TWENTY REVIEWS IS THE REMAINING SOFT SPOT and it is now soft rather than
    broken. Against two Intensives, £570 undercuts £650 - but two Intensives
    also carry eight months and twice the AI, so that is not the route anyone
    takes. Against the route they do take, one Intensive topped up with gp10,
    £570 sits £15 ABOVE £585, so the plan is already the cheaper path to
    twenty reviews for anyone who wants reviews at all. gp20 at £570 would
    close the two-Intensive gap outright, and dropping gp20 would protect the
    scarce thing - GP hours - instead of discounting it. Neither is needed
    while nobody has bought anything.
  */
  gp1:  { key: "gp1",  kind: "gp", units: 1,  pricePence: 3000,  label: "1 GP review",   detail: "£30.00" },
  gp5:  { key: "gp5",  kind: "gp", units: 5,  pricePence: 14000, label: "5 GP reviews",  detail: "£28.00 each" },
  gp10: { key: "gp10", kind: "gp", units: 10, pricePence: 26000, label: "10 GP reviews", detail: "£26.00 each" },
  gp20: { key: "gp20", kind: "gp", units: 20, pricePence: 48000, label: "20 GP reviews", detail: "£24.00 each" },
};

export const AI_TOPUPS: TopUpKey[] = ["ai25", "ai50"];
export const GP_TOPUPS: TopUpKey[] = ["gp1", "gp5", "gp10", "gp20"];

export function isTopUpKey(value: string): value is TopUpKey {
  return value in TOPUPS;
}

export function topUpPrice(t: TopUp): string {
  return `£${Math.round(t.pricePence / 100)}`;
}
