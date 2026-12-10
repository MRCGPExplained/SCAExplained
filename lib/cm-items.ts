/*
  Clinical Management, item by item.

  Two layers, and the split between them is the whole point.

  The first layer asks only questions of fact: for each part of each expected
  management item, did the doctor say it? Those are find-the-line questions,
  and find-the-line questions are stable — measured at 96-100% agreement
  across repeats. The second layer takes the resulting DONE / PARTIAL / NOT
  DONE states and awards the band.

  The second layer never sees the transcript. Not "is told not to use it" —
  is not given it. On station 139 the live grader marked a candidate down for
  driving advice that the station's own marksheet asks for, because it knew
  what DVLA guidance says and the marksheet did not. A pass that has only the
  item states cannot do that: it does not know what was said about driving,
  only that the item was done. The constraint is structural because an
  instruction would not hold — the live prompt already says the case details
  are "NOT a checklist to tick off" and it ticks them off anyway.

  Judgement is kept in the second layer rather than replaced by arithmetic
  because the items are not equal. Missing safety netting in a syncope case
  is not the same as missing LFTs, and a percentage cannot tell them apart.
  The arithmetic is computed anyway and stored alongside, so the two can be
  compared on real traffic rather than argued about.
*/

import { createHash } from "crypto";

/* Defined in lib/cm-band.ts, which is the pure module and has no
   dependency on this one, and re-exported here so the many existing
   importers do not have to move. */
export type { ItemState, CmBand } from "@/lib/cm-band";
import { bandFromEssentials, gradedItems, type ItemState, type CmBand } from "@/lib/cm-band";

/*
  One part of one item, with the candidate's own words where they were found.

  The quote was always being returned — the check schema has required it from
  the start, since "if you cannot quote it, the answer is no" is what keeps
  the check honest — and it was always being thrown away, counted and
  discarded. Keeping it costs nothing and is what lets a green circle be
  audited rather than believed, and what lets the comment pass below say what
  the candidate actually said instead of only which box was ticked.
*/
export interface CmPart {
  text: string;
  done: boolean;
  quote: string;
}

export interface CmItem {
  index: number;
  text: string;
  state: ItemState;
  doneParts: number;
  totalParts: number;
  isSafetyNetting: boolean;
  parts: CmPart[];
}

export interface CmItemStates {
  items: CmItem[];
  band: CmBand;
  reason: string;
  comment: string;
  pct: number;
  model: string;
  computedAt: string;
  /* Present only when the band was decided by rule rather than by the model
     pass. Optional because every grading written before essential criteria
     existed has none, and those rows are still read by the report. */
  /** Where the essentials started it, before coverage moved it. */
  start?: CmBand;
  /** -1, 0 or +1: what coverage did to the starting band. */
  step?: number;
  /** Weighted coverage, 0 to 1: done 1, partly 0.5, not done 0. */
  coverage?: number;
  /** A step up was earned on coverage and withheld because an essential
   *  was missed outright. */
  stepUpBlocked?: boolean;
  /** 1-based indices of the items that were essential when this was graded,
   *  so a later edit to the station does not rewrite history. */
  essentialItems?: number[];
}

const SPLIT_SYSTEM = [
  "Split each numbered item of expected management into its parts.",
  "",
  "This is a REMOTE consultation, by telephone or video. The candidate cannot",
  "examine the patient, take blood, or perform a scan. The only things they",
  "can do are say things and arrange things.",
  "",
  "So a part is ONE thing the candidate must SAY, during this consultation,",
  "for it to count. If something would happen afterwards — at an appointment,",
  "in a laboratory, in a clinic — it is not a part of its own.",
  "",
  "Worked example. 'Arrange a face-to-face review to examine the abdomen,",
  "check observations and assess hydration' is TWO parts:",
  "  1) Arrange a face-to-face review",
  "  2) Say what would be examined at it",
  "It is not four. The examination happens at the review, and the candidate",
  "cannot do it on a call. What they can be judged on is arranging it and",
  "saying what it is for.",
  "",
  "DO split out things the candidate must name out loud and could name",
  "separately: individual investigations, distinct pieces of advice, distinct",
  "symptoms to safety-net on, a specific time frame.",
  "",
  "Do not invent parts that are not in the text. Keep each part short and",
  "checkable against a transcript. Return the parts for every item, in order.",
  "",
  "Also mark an item as isSafetyNetting if it is about safety netting,",
  "follow-up, review, or when to seek further help.",
].join("\n");

const SPLIT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["index", "parts", "isSafetyNetting"],
        properties: {
          index: { type: "number" },
          parts: { type: "array", items: { type: "string" } },
          isSafetyNetting: { type: "boolean" },
        },
      },
    },
  },
};

const CHECK_SYSTEM = [
  "For each numbered part below, did the doctor do it? Answer yes or no for",
  "each, in order, and quote the line for every yes.",
  "",
  "This is a question of FACT, not of quality. Do not judge whether it was",
  "done well, thoroughly, or at the right moment. If the doctor did the",
  "thing, the answer is yes.",
  "",
  "Match on substance, not wording. The doctor may use different words or",
  "units and it still counts: a month is four weeks, electrolytes are U+Es,",
  "thyroid function is TFTs, a water tablet is a diuretic, bloods covers the",
  "named tests. Offering or arranging something counts as doing it.",
  "",
  "If you cannot quote it, the answer is no.",
].join("\n");

const CHECK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["parts"],
  properties: {
    parts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["done", "quote"],
        properties: { done: { type: "boolean" }, quote: { type: "string" } },
      },
    },
  },
};

const BAND_SYSTEM = [
  "You are an experienced RCGP examiner awarding the Clinical Management band",
  "for one SCA consultation.",
  "",
  "You are given the expected management for this case, and for each item",
  "whether the candidate DID it, PARTLY did it, or DID NOT do it. That is all",
  "the evidence there is. You have not seen the transcript and you must not",
  "speculate about what else happened, what was said, or how it was said.",
  "",
  "Do not count. Weigh. The items are not of equal importance: for this",
  "patient some of them are central to safe care and some are routine",
  "thoroughness, and a candidate who missed something peripheral is not in",
  "the same position as one who missed something that mattered. Decide which",
  "is which from the items themselves.",
  "",
  "Do not reference guidelines, legislation, or any outside source. The",
  "expected management above is the standard for this case.",
  "",
  "The bands:",
  "- CF: major safety concern, significant gaps, or essentially nothing of",
  "  the expected management was done.",
  "- F: below the expected standard, important elements missing, no immediate",
  "  safety risk.",
  "- P: meets the expected standard for a GP registrar at this stage.",
  "- CP: clearly exceeds it.",
  "",
  "Give the band, and one sentence naming what decided it.",
].join("\n");

/*
  PASS 3. The comment, from the states and the quotes and nothing else.

  This exists because the band and the comment used to be produced by
  different calls with different information, and they contradicted each
  other in front of a candidate. On station 139 the breakdown showed a green
  circle for driving advice — the candidate gave it, 1 part of 1 — while the
  report comment called that same advice "inaccurate and potentially
  harmful", because the grading call had DVLA guidance in its training and
  the marksheet did not.

  Both were right about the question they were asked. The circle answered
  "did you do what the marksheet asks"; the comment answered "was the advice
  correct". A candidate cannot see that distinction, and should not have to.

  So the comment is written from the same evidence as the band: which items
  were met, and in whose words. It is never given the transcript, which is
  what makes it unable to reach for outside guidance — the same structural
  constraint as the band pass, for the same reason. The instruction below
  not to audit the marksheet is belt and braces; the control is the missing
  transcript.

  The cost of this: a comment built only from the marksheet CANNOT tell a
  candidate their clinical content was wrong, even when it was. Anything the
  expected management does not ask about goes unmentioned. That is a real
  loss, taken deliberately, because the alternative was a comment that
  flagged wrong content wrongly.

  The band is deliberately NOT given to this pass. The comment walks the
  marksheet in order and nothing else, so there is no closing move for it
  to make - and a comment that cannot see the band cannot announce it.
  Telling it not to mention the band would be an instruction; withholding
  the band is a control.
*/
const COMMENT_SYSTEM = [
  "You are writing the Clinical Management feedback for one SCA",
  'consultation, addressed to the candidate as "you".',
  "",
  "You are given the expected management for this case, item by item, with",
  "what the candidate did and did not say for each, in the candidate's own",
  "words where they were found. That is all the evidence there is.",
  "",
  "You have NOT seen the transcript. Do not speculate about anything you",
  "were not given, and never state the candidate said something that no",
  "quote below supports.",
  "",
  "Do not reference guidelines, legislation, or any outside source, and do",
  "not assess whether the expected management is itself correct. It is the",
  "standard for this case. You are saying which parts of it were met, not",
  "auditing it.",
  "",
  "You answer with ONE ENTRY PER ITEM, carrying that item's number and one",
  "sentence of at most 25 words. Every item gets an entry, in the order",
  "given. An item with nothing left out still gets one - credit it in a few",
  "words and move on; it is the candidate's work and they should hear it.",
  "An item with nothing covered gets the suggestion alone.",
  "",
  "Some items show a \"did NOT\" list and some do not. An item with no",
  '"did NOT" list is complete as far as you are concerned: credit it in a',
  "few words and offer nothing. Never suggest an addition to an item that",
  "has no \"did NOT\" list, however obvious the gap might seem - the",
  "candidate is shown a breakdown that marks that item as met, and a",
  "suggestion against it would contradict what they can see.",
  "",
  "Within a sentence: say what the candidate covered, in their own words in",
  "single quotes where you have them, and then what to consider next time",
  "if anything was left out.",
  "",
  "The numbers go in the index field, never in the text. Never write",
  '"item 1", "for item 2", or any item number in a sentence - name the',
  "thing itself, the way a GP would say it out loud.",
  "",
  "EVERY forward-looking suggestion is an invitation, not an instruction.",
  'Build it on the word "consider": "consider also checking ...", "you',
  'might consider ...", "it would be worth considering ...". Never write',
  '"include", "make sure", "remember to", "you should", "you need to", or',
  'a bare imperative such as "next time, advise her to ...". A suggestion',
  "that could be read as an order has been written the wrong way round -",
  "the candidate is weighing up what to do differently, and you are",
  "offering them options, not telling them what to do.",
  "",
  "This is a summary, not an inventory. Where one item has several missing",
  "parts, group them into a single suggestion rather than listing each one,",
  "and name the theme instead of reciting the list. The candidate is shown",
  "the full item-by-item breakdown separately, so you do not have to",
  "reproduce it here.",
  "",
  "Never mention a band, a grade, a mark, a score, a pass or a fail, and do",
  "not say how the consultation was judged overall. You are describing what",
  "was and was not covered, and what to add next time. Nothing else.",
  "",
  "Second person throughout. The report joins the entries into a single",
  "paragraph, so write each as a plain sentence - no opening summary, no",
  "closing verdict, no headings, no bullets, no numbering.",
].join("\n");

/*
  One field.

  An earlier cut split the comment into named fields so the join could fix
  their order. With a single in-order walk there is nothing left to order,
  and the ordering now comes from the list the model is given.
*/
/*
  One entry per item, not one blob of prose.

  Asked for "three to five sentences, in order", the pass dropped station
  139's only fully-covered item: the driving advice had nothing to suggest,
  so it was not worth a sentence. Order and completeness were both left to
  an instruction, and completeness is the one that broke.

  An entry per item makes both structural. joinComment() sorts on index, so
  the order cannot come out wrong, and it can see when an item has no entry
  rather than the omission passing silently.
*/
const COMMENT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["entries"],
  properties: {
    entries: {
      type: "array",
      description:
        "One entry per expected-management item, in the order given, including items with nothing left out.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["index", "text"],
        properties: {
          index: {
            type: "integer",
            description: "The item's number, exactly as given.",
          },
          text: {
            type: "string",
            description:
              "One sentence, at most 25 words: what the candidate covered, and what to consider next time if anything was left out.",
          },
        },
      },
    },
  },
};

/*
  The comment is the entries in index order, joined into a paragraph.

  A missing entry is logged rather than thrown: the states, the band and
  the breakdown are already earned by this point, and a short comment is
  worth more to a candidate than no report at all. The log is there so a
  pass that starts skipping items is visible instead of silent.
*/
function joinComment(out: unknown, scored: CmItem[]): string {
  const raw = (out as { entries?: { index?: number; text?: string }[] })?.entries;
  if (!Array.isArray(raw)) return "";
  const byIndex = new Map<number, string>();
  for (const e of raw) {
    const text = String(e?.text ?? "").trim();
    if (typeof e?.index === "number" && text) byIndex.set(e.index, text);
  }
  const missing = scored.filter((s) => !byIndex.has(s.index)).map((s) => s.index);
  if (missing.length) {
    console.warn(`[cm-items] comment skipped item(s) ${missing.join(", ")}`);
  }
  return scored
    .map((s) => byIndex.get(s.index))
    .filter((t): t is string => !!t)
    .join(" ");
}

const BAND_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["band", "reason"],
  properties: {
    band: { type: "string", enum: ["CP", "P", "F", "CF"] },
    reason: { type: "string" },
  },
};

type TextBlock = { type: "text"; text: string; cache_control?: { type: "ephemeral" } };

/*
  One request, with retries.

  `user` is a list of blocks rather than a string so the caller can mark the
  transcript cacheable. Every per-item check in a grading sends the same
  transcript and differs only in the short list of parts after it, so the
  transcript is a shared prefix: written once at 1.25x, read by the rest at
  0.1x. On a six-item station that is the difference between ~24k input
  tokens and ~6.5k.

  Depends on the grading model, and fails SILENTLY if it changes. The
  minimum cacheable prefix is 1024 tokens on Sonnet 4.6, which a station
  context plus transcript clears at roughly 3.5k. It is 4096 on Haiku 4.5 —
  so pointing site_settings.grading_model at Haiku would stop every one of
  these caching, with no error and no sign beyond cache_creation_input_tokens
  coming back 0. The saving is an optimisation, not a correctness condition,
  so this is a comment rather than a guard.
*/
async function call(
  model: string,
  system: string,
  user: TextBlock[],
  schema: object
): Promise<Record<string, unknown> | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": process.env.ANTHROPIC_API_KEY!,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model,
          max_tokens: 3000,
          system,
          messages: [{ role: "user", content: user }],
          output_config: { format: { type: "json_schema", schema } },
        }),
      });
      if (res.ok) {
        const d = await res.json();
        if (d.stop_reason !== "max_tokens") {
          const text = (d.content ?? [])
            .filter((b: { type: string }) => b.type === "text")
            .map((b: { text: string }) => b.text)
            .join("");
          try {
            return JSON.parse(text) as Record<string, unknown>;
          } catch {
            /* malformed despite the schema — retry */
          }
        }
      }
    } catch {
      /* network — retry */
    }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 1000));
  }
  return null;
}

/*
  A part count of zero is NOT DONE whatever else is true, so an item nobody
  touched never reads as partial credit. Otherwise the ratio decides, and
  nothing else does.

  There used to be a third rule here: a safety-netting item that happened but
  named nothing specific was capped at PARTIAL however many parts it ticked,
  to stop "come back if you're worried" scoring as proper safety netting.

  It is gone, for three reasons. The split already catches that — a netting
  item breaks into "seek help if X", "if Y", "within N days", and a vague
  reassurance matches none of them, which is how station 139's netting item
  scored 0/4 without the cap's help. The cap asked a judgement of DEGREE
  ("specific enough?") inside the layer whose whole purpose is questions of
  fact; weighing belongs in the band pass. And it did active harm: it fired
  on exactly one item in the only consultation it has ever run against — a
  driving restriction the split had mislabelled as netting — and demoted a
  part the model had correctly found 1 of 1 times.

  Removing it left isSafetyNetting with no consumer. The flag is still
  collected, because it is one boolean in a response we already pay for and
  it answers "do fails cluster on netting items" later, from stored data
  rather than a new sweep. Nothing reads it.
*/
export function stateFor(doneParts: number, totalParts: number): ItemState {
  if (doneParts === 0) return "not_done";
  return doneParts / totalParts > 0.5 ? "done" : "partial";
}

/*
  Arithmetic over items, stored for comparison and not used to award anything.

  It is here because on station 139 it disagreed with the judgement layer (P
  against F) and moved eight points when the split changed, while the
  judgement layer did not move at all. Keeping both on every real
  consultation is how that gets settled with a distribution instead of an
  argument.
*/
export function pctFor(items: CmItem[]): number {
  if (!items.length) return 0;
  const score = items.reduce(
    (a, i) => a + (i.state === "done" ? 1 : i.state === "partial" ? 0.5 : 0),
    0
  );
  return Math.round((score / items.length) * 1000) / 10;
}

export interface SplitItem {
  index: number;
  parts: string[];
  isSafetyNetting: boolean;
}

export interface CachedSplit {
  hash: string;
  items: SplitItem[];
  model: string;
  computedAt: string;
}

/**
 * Identity of a management list, for cache keying.
 *
 * Whitespace-normalised so a reformatting edit does not throw away a good
 * split, but any change to the words does. The marksheet changes often and
 * that is the point: there is deliberately no way to keep using a split of
 * management that no longer exists.
 */
export function splitHash(management: string[]): string {
  // JSON rather than a joined string: no separator to choose, and therefore
  // no separator that could appear inside an item and collide.
  const normalised = JSON.stringify(
    gradedItems(management).map((s) => s.replace(/\s+/g, " "))
  );
  return createHash("sha256").update(normalised).digest("hex").slice(0, 32);
}

/** The same normalisation splitHash applies, so the two cannot disagree. */
const normalise = (s: string) => s.replace(/\s+/g, " ");

/**
 * Did an edit leave the ticked essentials pointing at what was ticked?
 *
 * The hash binds the essentials to the WHOLE marksheet, which is the right
 * default for the admin form: there the author is looking at the tickboxes
 * while they edit, so releasing on any change costs one glance to re-confirm.
 * The case-page pencil has no tickboxes in it, so the same strictness left no
 * way at all to re-arm them from there — the warning said "save to re-confirm"
 * and the only save to hand could not do it.
 *
 * This is the narrower question that door can answer honestly: are the items
 * the author actually chose still, word for word, at the positions they chose?
 * If they are, nothing anybody picked has moved and the binding can carry
 * forward. If one of them was reworded, deleted, or shifted by an insertion
 * above it, it cannot — that is exactly the case the binding exists for, and
 * no amount of convenience is worth re-arming a band cap against an item the
 * author never looked at again.
 *
 * Indices are 1-based into gradedItems, matching lib/cm-band.ts.
 */
export function essentialsSurviveEdit(
  before: string[],
  after: string[],
  essentials: number[] | null | undefined
): boolean {
  if (!essentials?.length) return false;
  const oldItems = gradedItems(before);
  const newItems = gradedItems(after);
  return essentials.every((n) => {
    const oldText = oldItems[n - 1];
    const newText = newItems[n - 1];
    // Out of range on either side: the item the tick named is not there.
    if (oldText === undefined || newText === undefined) return false;
    return normalise(oldText) === normalise(newText);
  });
}

/**
 * Score one consultation's Clinical Management item by item.
 *
 * Returns null if the split fails or every item check fails — a null means
 * "no breakdown", which the report treats as nothing to show rather than as
 * a bad result. Never throws: a failure here must not cost the candidate
 * their grading, which has already succeeded by the time this runs.
 */
export async function computeCmItemStates(
  stationContext: string,
  transcript: string,
  management: string[],
  model: string,
  cachedSplit?: CachedSplit | null,
  storeSplit?: (split: CachedSplit) => Promise<void>,
  /** 1-based indices into the graded management items. Exactly two switches
   *  the band from model judgement to the rule in lib/cm-band.ts; anything
   *  else is ignored and the model pass runs as before. */
  essentialItems?: number[] | null,
  /** splitHash of the management list those indices were ticked against.
   *  A mismatch means the marksheet has been edited since, so the indices
   *  may now point at different items — see the check below. */
  essentialItemsHash?: string | null
): Promise<CmItemStates | null> {
  const items = gradedItems(management);
  if (!items.length) return null;

  /*
    The split is reused when it was computed from this exact management list,
    and regenerated when it was not.

    Not an optimisation. Measured three times on station 139, the same item
    came back as 5 parts, then 3, then 5 — and 2-of-5 is below the half-way
    mark where 2-of-3 is above it, so the item's state flipped on nothing but
    which split the model happened to return that minute, and the band moved
    with it. Two candidates who did identical things could be marked
    differently. Reusing the split makes a grade a function of the
    consultation again.

    Keyed on content rather than frozen by hand, because the marksheet
    changes often. A hand-frozen split would go stale in silence; this one
    cannot be used at all once the words it was built from have changed.
  */
  const hash = splitHash(management);
  let parsed: SplitItem[];

  if (cachedSplit?.hash === hash && cachedSplit.items?.length === items.length) {
    parsed = cachedSplit.items;
  } else {
    const split = await call(
      model,
      SPLIT_SYSTEM,
      [{ type: "text", text: "EXPECTED MANAGEMENT:\n" + items.map((s, i) => `${i + 1}. ${s}`).join("\n") }],
      SPLIT_SCHEMA
    );
    parsed = (split?.items ?? []) as SplitItem[];
    if (parsed.length !== items.length) return null;
    if (storeSplit) {
      // A failed store costs determinism on the next grading, not this one.
      try {
        await storeSplit({ hash, items: parsed, model, computedAt: new Date().toISOString() });
      } catch {
        /* the next grading tries again */
      }
    }
  }

  // Marked cacheable: identical across every per-item check below.
  const evidence: TextBlock = {
    type: "text",
    text: `STATION CONTEXT:\n${stationContext}\n\nTRANSCRIPT:\n${transcript}\n\n`,
    cache_control: { type: "ephemeral" },
  };

  const checkOne = async (p: { parts: string[]; isSafetyNetting: boolean }, i: number): Promise<CmItem | null> => {
    const checked = await call(
      model,
      CHECK_SYSTEM,
      [evidence, { type: "text", text: "PARTS:\n" + p.parts.map((s, j) => `${j + 1}. ${s}`).join("\n") }],
      CHECK_SCHEMA
    );
    const answers = (checked?.parts ?? []) as { done: boolean; quote: string }[];
    if (answers.length !== p.parts.length) return null;
    const doneParts = answers.filter((a) => a.done).length;

    return {
      index: i + 1,
      text: items[i],
      state: stateFor(doneParts, p.parts.length),
      doneParts,
      totalParts: p.parts.length,
      isSafetyNetting: p.isSafetyNetting,
      parts: p.parts.map((text, j) => ({
        text,
        done: !!answers[j]?.done,
        // Empty on a no, by the check contract: no quote, no yes.
        quote: answers[j]?.done ? String(answers[j]?.quote ?? "") : "",
      })),
    };
  };

  /*
    The first item runs alone so its transcript block writes the cache; the
    rest then read it concurrently. Firing all of them at once would have
    every call miss, since none would have finished writing yet — the one
    extra round trip buys roughly a 70% cut in input tokens.
  */
  const first = await checkOne(parsed[0], 0);
  const rest = await Promise.all(parsed.slice(1).map((p, i) => checkOne(p, i + 1)));
  const scored = [first, ...rest].filter((x): x is CmItem => x !== null);
  if (scored.length !== items.length) return null;

  /*
    PASS 2. The band.

    By RULE when the station's author has marked exactly two essential
    items, and by MODEL JUDGEMENT when they have not. The rule is in
    lib/cm-band.ts and the case for it is argued there; the short version is
    that the model pass is a weighted coin on exactly the borderline cases
    where a candidate is most likely to contest the grade - 14 Pass to 6
    Fail over 20 runs on station 139, from item states that were identical
    across six full-chain runs.

    The fallback is not a hedge, it is the rollout. 246 stations have no
    essentials marked and will not have for a while, and a station whose
    author has not yet said what it turns on has not given the rule
    anything to work with. Marking two items is what switches a station over.
  */
  /*
    ESSENTIALS EXPIRE WHEN THE MARKSHEET MOVES.

    They are stored as positions, so inserting, deleting or reordering a
    management item re-points them at something the author never ticked —
    and the band would go on being computed, confidently, against the wrong
    two items. Rewording is just as bad in a quieter way: "arrange an urgent
    2-week-wait referral" edited into "consider referral" is not the item
    anybody marked essential.

    So the author's tick is bound to the exact marksheet it was made
    against, by the same content hash that keys the split, and any change to
    the words releases it. The station falls back to the model band pass —
    which is what all 246 do today, so a stale station degrades to the old
    behaviour rather than to a wrong answer — and the admin form shows the
    author that the ticks need re-confirming.

    Deliberately strict: a typo fix invalidates too. Re-ticking two boxes is
    cheap, and this is the one mechanism carrying the author's judgement.
    (Whitespace alone does not, because splitHash normalises it and
    reflowing a line moves no indices.)
  */
  let essentials = essentialItems;
  if (essentials?.length && essentialItemsHash !== hash) {
    console.warn(
      `[cm-items] essential items ignored: they were set against a different version of this marksheet (${essentialItemsHash ?? "no hash"} vs ${hash}). Re-tick them on the station to restore the rule-based band.`
    );
    essentials = null;
  }

  const ruled = bandFromEssentials(scored, essentials);

  let bandLetter: CmBand;
  let bandReason: string;

  if (ruled) {
    bandLetter = ruled.band;
    bandReason = ruled.reason;
  } else {
    const stateWord: Record<ItemState, string> = {
      done: "DONE",
      partial: "PARTLY DONE",
      not_done: "NOT DONE",
    };
    const band = await call(
      model,
      BAND_SYSTEM,
      [
        {
          type: "text",
          text:
            "EXPECTED MANAGEMENT, with what the candidate did:\n" +
            scored.map((s) => `${s.index}. [${stateWord[s.state]}] ${s.text}`).join("\n"),
        },
      ],
      BAND_SCHEMA
    );
    if (!band?.band) return null;
    bandLetter = band.band as CmBand;
    bandReason = String(band.reason ?? "");
  }

  /*
    PASS 3. The comment.

    It is NOT given the band. The comment walks the marksheet in order and
    says what was and was not done; the band is not a fact it needs and a
    pass that cannot see the band cannot announce it. Telling it not to
    mention the band would be an instruction, which is about 60-70%
    reliable; withholding the band is a control.

    (This comment used to claim the opposite - that pass 3 is handed the
    band "so the three stages agree by construction". It never was. The
    stages agree because they are all computed from the same item states,
    which is a better reason.)

    A failure here costs the comment, not the breakdown. The states and the
    band are the useful part and are already earned; an empty comment reads
    as "no comment", which the report already knows how to show.
  */
  /*
    One section, in marksheet order.

    Two earlier cuts grouped the items - three ways, then two - and both
    read worse than they sound. Bucketing reorders the marksheet, so on 139
    the driving advice (5th) opened the comment and the face-to-face
    assessment (1st) came after it; the See Details modal lists items in
    marksheet order, so a comment that jumps around cannot be read beside
    it. Opening on a separate line of praise read stranger still on a fail.

    So the comment walks every item once, in the order the marksheet gives
    them, crediting what was covered as it reaches it. Order is the only
    structure, and it comes from this list rather than from an instruction.

    Each item carries what was said, and - only where there is something
    to suggest - what was not. An item whose state is "done" is shown its
    done parts alone, so the pass cannot suggest anything against it.

    That gate is the state, not completeness, and it is there to stop the
    comment contradicting its own breakdown. A "done" item shows a green
    circle in See Details; a comment that then tells the candidate to add
    something to it hands them a green circle and a criticism of the same
    item, which is the defect that started this whole module. On 139 that
    was item 2: ECG, FBC, U+Es and TFTs ordered, LFTs not, 4 parts of 5,
    green - and the comment kept telling the candidate about the LFTs.

    The price is real: a "done" item can be missing up to half its parts
    under stateFor()'s 0.5 threshold, and those parts are now mentioned
    nowhere. Suggestions belong to the amber and red items, which is where
    a candidate's attention should go anyway.
  */
  const quoted = (p: CmPart) =>
    `   - ${p.text}${p.quote ? `  [said: "${p.quote}"]` : ""}`;

  const commentOut = await call(
    model,
    COMMENT_SYSTEM,
    [
      {
        type: "text",
        text:
          "THE EXPECTED MANAGEMENT, in order, with what was and was not said:\n" +
          scored
            .map((s) => {
              const did = s.parts.filter((p) => p.done);
              const not = s.state === "done" ? [] : s.parts.filter((p) => !p.done);
              return [
                `${s.index}. ${s.text}`,
                ...(did.length ? ["  did:", ...did.map(quoted)] : []),
                ...(not.length
                  ? ["  did NOT:", ...not.map((p) => `   - ${p.text}`)]
                  : []),
              ].join("\n");
            })
            .join("\n"),
      },
    ],
    COMMENT_SCHEMA
  );

  return {
    items: scored,
    band: bandLetter,
    reason: bandReason,
    comment: joinComment(commentOut, scored),
    pct: pctFor(scored),
    model,
    computedAt: new Date().toISOString(),
    ...(ruled
      ? {
          start: ruled.start,
          step: ruled.step,
          coverage: ruled.coverage,
          stepUpBlocked: ruled.stepUpBlocked,
          essentialItems: [...new Set(essentials ?? [])],
        }
      : {}),
  };
}
