"use server";

import { getSupabaseAdmin } from "@/lib/supabase";
import { isAdmin } from "@/lib/admin-auth";
import { splitHash, essentialsSurviveEdit } from "@/lib/cm-items";

// Which station columns the case-page pencil is allowed to write, and how the
// raw editor text should be parsed.
//
// Keep this in sync with stationFromForm in app/admin/actions.ts. Two doors
// write these columns and they have to agree on more than the parse: a column
// that carries something alongside it — today management, which the essential
// criteria are bound to — has to carry it through BOTH doors or the one that
// does not quietly undoes the other. That is not a style note. It is the bug
// this file shipped with: the pencil wrote management and left the binding
// behind, so grading dropped the author's chosen items without saying so.
//
// "lines" splits on newlines exactly as parseLines does there.
const EDITABLE_FIELDS = {
  title: "text",
  patient_name: "text",
  patient_age: "text",
  reason_for_consultation: "text",
  recent_notes: "text",
  pmh: "lines",
  medications_and_allergies: "lines",
  dilemma: "text",
  opening_statement: "text",
  if_asked_further: "text",
  only_if_asked: "lines",
  social_history: "text",
  ice_ideas: "text",
  ice_concerns: "text",
  ice_expectations: "text",
  scenarios: "lines",
  question_for_doctor: "lines",
  data_gathering: "lines",
  management: "lines",
  example_explanation: "text",
  trainer_qa: "qa",
  admin_note: "text",
} as const;

export type EditableField = keyof typeof EDITABLE_FIELDS;

interface UpdateResult {
  error?: string;
  /** Said back to the author when an edit changed something beyond the field
   *  they were typing in — today, only the essential-criteria binding. */
  notice?: string;
}

export async function updateStationFieldAction(
  stationId: string,
  field: string,
  raw: string
): Promise<UpdateResult> {
  if (!(await isAdmin())) return { error: "Not authorised." };

  const type = EDITABLE_FIELDS[field as EditableField];
  if (!type) return { error: "That field can't be edited here." };

  const supabase = getSupabaseAdmin();
  if (!supabase) return { error: "Database not available." };

  let value: string | string[] | { question: string; answer: string }[];

  if (type === "text") {
    value = raw.trim();
  } else if (type === "lines") {
    value = raw
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
  } else {
    // qa — client sends a JSON array of {question, answer}
    try {
      const parsed = JSON.parse(raw);
      value = Array.isArray(parsed)
        ? parsed
            .map((r) => ({
              question: String(r?.question ?? "").trim(),
              answer: String(r?.answer ?? "").trim(),
            }))
            .filter((r) => r.question && r.answer)
        : [];
    } catch {
      return { error: "Couldn't read the Q&A data." };
    }
  }

  /*
    Editing the marksheet here also has to answer for the essential criteria.

    The two ticked items are stored as positions plus a hash of the marksheet
    they were ticked against, so grading can notice a reworded list and fall
    back to letting the model weigh the items. The admin form writes the list
    and the hash together. This action wrote only the list — so every pencil
    edit silently released the ticks, and the warning it raised on the admin
    page ("save to re-confirm") could not be cleared from the pencil at all.
    Station 157 sat in that state: ticks on items 1 and 8, a hash matching
    neither, and the band being set by the model rather than by the two items
    its author had chosen.

    Carried forward only when the chosen items are untouched. Re-hashing
    unconditionally would be worse than the bug: it would re-arm a band cap
    against wording the author never re-read, and an index past the end of a
    shortened list would arm it against an item that no longer exists.
  */
  const patch: Record<string, unknown> = { [field]: value };
  let notice: string | undefined;

  if (field === "management") {
    const { data: row } = await supabase
      .from("stations")
      .select("management, essential_items")
      .eq("id", stationId)
      .single<{ management: string[] | null; essential_items: number[] | null }>();

    if (row?.essential_items?.length) {
      const before = row.management ?? [];
      const after = value as string[];
      if (essentialsSurviveEdit(before, after, row.essential_items)) {
        patch.essential_items_hash = splitHash(after);
      } else {
        notice =
          "The two essential criteria were tied to items you have just changed, so " +
          "grading has released them and is weighing the management items itself. " +
          "Re-pick them in the station editor when you are happy with this wording.";
      }
    }
  }

  const { error } = await supabase.from("stations").update(patch).eq("id", stationId);

  if (error) return { error: error.message };
  return notice ? { notice } : {};
}

export async function toggleStationPublishedAction(
  stationId: string,
  publish: boolean
): Promise<UpdateResult> {
  if (!(await isAdmin())) return { error: "Not authorised." };

  const supabase = getSupabaseAdmin();
  if (!supabase) return { error: "Database not available." };

  const { error } = await supabase
    .from("stations")
    .update({ published: publish })
    .eq("id", stationId);

  if (error) return { error: error.message };
  return {};
}
