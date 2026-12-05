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

export type ItemState = "done" | "partial" | "not_done";
export type CmBand = "CP" | "P" | "F" | "CF";

export interface CmItem {
  index: number;
  text: string;
  state: ItemState;
  doneParts: number;
  totalParts: number;
  isSafetyNetting: boolean;
}

export interface CmItemStates {
  items: CmItem[];
  band: CmBand;
  reason: string;
  pct: number;
  model: string;
  computedAt: string;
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

/* Asked only of safety-netting and follow-up items, because that is the one
   place the scheme wants specificity rather than occurrence. Still a
   find-the-line question: name the symptoms, or it is not specific. */
const SPECIFIC_SYSTEM = [
  "Did the doctor name SPECIFIC things that should make this patient seek",
  "further help, or a specific time frame for review?",
  "",
  "Naming symptoms, signs, or a concrete time frame is yes, and you must",
  'quote it. "Come back if you are worried" or "we will be in touch" is not',
  "specific and is no.",
].join("\n");

const QUOTED_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["yes", "quote"],
  properties: { yes: { type: "boolean" }, quote: { type: "string" } },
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
  touched never reads as partial credit.

  A safety-netting item that happened but named nothing specific is capped at
  PARTIAL even when most of its parts are ticked: "come back if you're
  worried" is the thing this scheme exists to catch, and on part count alone
  it would pass.
*/
export function stateFor(
  doneParts: number,
  totalParts: number,
  specificityFailed: boolean
): ItemState {
  if (doneParts === 0) return "not_done";
  if (specificityFailed) return "partial";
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
  model: string
): Promise<CmItemStates | null> {
  const items = management.map((s) => s.trim()).filter((s) => s.length > 3);
  if (!items.length) return null;

  const split = await call(
    model,
    SPLIT_SYSTEM,
    [{ type: "text", text: "EXPECTED MANAGEMENT:\n" + items.map((s, i) => `${i + 1}. ${s}`).join("\n") }],
    SPLIT_SCHEMA
  );
  const parsed = (split?.items ?? []) as { index: number; parts: string[]; isSafetyNetting: boolean }[];
  if (parsed.length !== items.length) return null;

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

    let specificityFailed = false;
    if (p.isSafetyNetting && doneParts > 0) {
      const spec = await call(model, SPECIFIC_SYSTEM, [evidence], QUOTED_SCHEMA);
      specificityFailed = spec ? spec.yes !== true : false;
    }

    return {
      index: i + 1,
      text: items[i],
      state: stateFor(doneParts, p.parts.length, specificityFailed),
      doneParts,
      totalParts: p.parts.length,
      isSafetyNetting: p.isSafetyNetting,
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

  return {
    items: scored,
    band: band.band as CmBand,
    reason: String(band.reason ?? ""),
    pct: pctFor(scored),
    model,
    computedAt: new Date().toISOString(),
  };
}
