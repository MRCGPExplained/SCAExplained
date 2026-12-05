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
 * the old prices happened. A grading is £0.0156 of Claude; a whole
 * consultation is £0.1082 at the mean and £0.1304 at p95 over 58 measured
 * rows. This comment used to price against "£0.32 and £0.63 across the five
 * that have run" - a four-fold spread on a sample of five, and about five
 * times too high.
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

    Costed at the FULL consultation, £0.1394 at the mean and £0.1616 at p95
    - see lib/plans.ts on why those are higher than the raw ledger says, and
    on the 3x Claude correction behind it. Full consultation is the
    conservative read: a grading bought here is usually a recording that
    would not otherwise have happened, so it drags transcription with it.
    Marginal Claude alone would be £0.0468.

      25 at £20  £0.80 each  Stripe £0.50  margin £16.01 mean, £15.46 p95
      50 at £35  £0.70 each  Stripe £0.73  margin £27.30 mean, £26.19 p95

    Both clear Starter's £0.60 a grading - tighter than it was at the £80
    Starter, and still clear - and both sit far below the £170 that buys
    unlimited plus four more months, which is the ceiling the second rule in
    the header is protecting.
  */
  ai25: { key: "ai25", kind: "ai", units: 25, pricePence: 2000, label: "25 AI reviews", detail: "£0.80 each" },
  ai50: { key: "ai50", kind: "ai", units: 50, pricePence: 3500, label: "50 AI reviews", detail: "£0.70 each" },

  /*
    £28 / £26 / £24 / £22 a review, set 5 Dec 2026.

    THE £28 STRESS TEST IS RETIRED. The previous ladder (£32/£31/£30/£29)
    was built so every rung still cleared a reviewer paid £28, on the theory
    that £20 is what a founder accepts rather than what a hire will cost.
    Asked directly, Brandon fixed the rate at £20. So the ladder is priced
    against £20 and the headroom that used to absorb a rate rise has been
    given back to the customer as a lower price.

    WHAT THAT COSTS, SAID PLAINLY: if the rate ever does move, these break
    before anything else does. Breakevens are £27.38, £25.57, £23.62 and
    £21.66, so gp20 is underwater the moment a reviewer costs £22. That is a
    deliberate trade for a cheaper, rounder ladder, not an oversight.

      pack  price  per review  margin at £20   breakeven
      gp1    £28     £28.00        £ 7.38        £27.38
      gp5   £130     £26.00        £27.85        £25.57
      gp10  £240     £24.00        £36.20        £23.62
      gp20  £440     £22.00        £33.20        £21.66

    gp20 clears £1.66 a review. One re-review or one refund erases the pack.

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

      1  review   Starter + gp1            £118   top-ups win, correctly -
                                                  one review is not £325
      5  reviews  Starter + gp5            £220   top-ups win by £105
      7  reviews  Starter + gp5 + 2xgp1    £276   top-ups win by £49
      8  reviews  Starter + gp5 + 3xgp1    £304   top-ups win by £21
      9  reviews  Starter + gp5 + 4xgp1    £332   INTENSIVE wins by £7
      10 reviews  Starter + gp10           £330   INTENSIVE wins by £5
      20 reviews  Starter + gp20           £530   top-ups win by £120

    TWO HOLES, BOTH ACCEPTED. The crossover is NINE, up from seven: the
    plan rose £30 while Starter rose £10 and the ladder got cheaper, so
    three price moves all pushed the same way. And twenty reviews is £120
    cheaper a la carte than two Intensives, reversing a gap the previous
    ladder had set at £70 the other way.

    Neither was priced away, because the fix for both is a dearer gp20 and
    the simpler ladder was judged worth more. Note the price list is not the
    whole comparison: two Intensives also carry eight months and twice the
    AI, so £650 buys considerably more than £530 does. If the funnel ever
    needs tightening, gp20 at £570 puts Intensive back ahead at twenty, and
    dropping gp20 altogether protects the scarce thing - GP hours - instead
    of discounting it.
  */
  gp1:  { key: "gp1",  kind: "gp", units: 1,  pricePence: 2800,  label: "1 GP review",   detail: "£28.00" },
  gp5:  { key: "gp5",  kind: "gp", units: 5,  pricePence: 13000, label: "5 GP reviews",  detail: "£26.00 each" },
  gp10: { key: "gp10", kind: "gp", units: 10, pricePence: 24000, label: "10 GP reviews", detail: "£24.00 each" },
  gp20: { key: "gp20", kind: "gp", units: 20, pricePence: 44000, label: "20 GP reviews", detail: "£22.00 each" },
};

export const AI_TOPUPS: TopUpKey[] = ["ai25", "ai50"];
export const GP_TOPUPS: TopUpKey[] = ["gp1", "gp5", "gp10", "gp20"];

export function isTopUpKey(value: string): value is TopUpKey {
  return value in TOPUPS;
}

export function topUpPrice(t: TopUp): string {
  return `£${Math.round(t.pricePence / 100)}`;
}
