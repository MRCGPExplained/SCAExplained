export type QAPair = { question: string; answer: string };

export type Station = {
  id: string;
  number: number;
  title: string;
  subject: string;
  consultation_type: string;
  published: boolean;
  archived: boolean;
  admin_note: string | null;
  patient_name: string;
  patient_age: string;
  pmh: string[];
  medications_and_allergies: string[];
  recent_notes: string | null;
  reason_for_consultation: string;
  opening_statement: string;
  if_asked_further: string;
  only_if_asked: string[];
  social_history: string;
  ice_ideas: string;
  ice_concerns: string;
  ice_expectations: string;
  scenarios: string[] | null;
  question_for_doctor: string[] | null;
  role_player_instruction: string | null;
  dilemma: string | null;
  data_gathering: string[];
  management: string[];
  /**
   * The two items this station turns on, as 1-based indices into
   * `management`. Exactly two switches the Clinical Management band from
   * model judgement to the rule in lib/cm-band.ts; null, one, or three
   * falls back to the model pass.
   *
   * Optional because the column is added by supabase/add-essential-items.sql,
   * run by hand, and a station row read before that has no such field.
   */
  essential_items?: number[] | null;
  /**
   * splitHash of the `management` list those indices were ticked against.
   *
   * Indices are positions, so an edit that inserts, removes, reorders or
   * rewords an item leaves them pointing at something the author never
   * chose. Binding them to the exact marksheet means grading can tell, and
   * falls back to the model band pass instead of grading the wrong items.
   */
  essential_items_hash?: string | null;
  example_explanation: string;
  message: string[] | null;
  key_takeaways: string[];
  trainer_qa: QAPair[];
  trainer_insight_audio_url: string | null;
  /** A real take, chosen by an admin, published on the station. Two tracks
   *  because that is how a consultation is recorded. */
  model_consultation_doctor_url: string | null;
  model_consultation_patient_url: string | null;
  model_consultation_transcript: string | null;
  audio_url: string | null;
  audio_notes: string | null;
  image_urls: string[] | null;
  marking_notes_data_gathering: string | null;
  marking_notes_clinical_management: string | null;
  marking_notes_relating_to_others: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * Fields that exist for the AI grader and the examiner, and are never shown to
 * a candidate — the case guide is explicit that the marking notes are context
 * for grading, not study material.
 *
 * Add to this union rather than remembering to strip a new field by hand: the
 * case page builds what it sends the browser by omitting these, so anything
 * named here stops being shipped and the type says why.
 */
export const EXAMINER_ONLY_STATION_FIELDS = [
  "marking_notes_data_gathering",
  "marking_notes_clinical_management",
  "marking_notes_relating_to_others",
] as const;

export type ExaminerOnlyStationField = (typeof EXAMINER_ONLY_STATION_FIELDS)[number];

/**
 * Just enough of a station to render the doctor's brief and the patient's
 * story — the eighteen fields those two components actually read.
 *
 * They were typed as CandidateStation, which is the whole row minus the
 * marking notes. That was fine while the case page was the only caller; the
 * examiner's review page is the second, and it has no business selecting
 * trainer_qa, the model-consultation URLs or the example explanation in order
 * to show a brief. Narrowing the prop is what lets that page select eighteen
 * columns and no more, which matters because everything handed to a client
 * component is serialised into the HTML the browser receives.
 *
 * CandidateStation still satisfies this structurally, so the case page passes
 * its whole station as before.
 */
export type BriefFields = Pick<
  Station,
  | "consultation_type"
  | "dilemma"
  | "ice_concerns"
  | "ice_expectations"
  | "ice_ideas"
  | "if_asked_further"
  | "image_urls"
  | "medications_and_allergies"
  | "only_if_asked"
  | "opening_statement"
  | "patient_age"
  | "patient_name"
  | "pmh"
  | "question_for_doctor"
  | "reason_for_consultation"
  | "recent_notes"
  | "scenarios"
  | "social_history"
>;

/**
 * What the examiner's station modal needs: both briefs, plus the two
 * per-domain lists it shows beside them.
 *
 * Deliberately NOT the whole row and deliberately not CandidateStation
 * either. `title` is here only so a caller can compare it with the title
 * snapshotted on the recording and notice when a case has been re-authored
 * since the consultation.
 *
 * What is absent is the point: example_explanation, key_takeaways and the
 * three marking_notes_* columns. The first two are a model answer, and a
 * model answer put in front of an examiner mid-marking changes what they are
 * marking against. The marking notes are empty in production anyway, which is
 * exactly what would make shipping them by accident easy to miss.
 */
export type StationMaterial = BriefFields &
  Pick<Station, "title" | "data_gathering" | "management">;

/** A station as the candidate is allowed to see it. */
export type CandidateStation = Omit<Station, ExaminerOnlyStationField>;

/**
 * Strips the examiner-only fields from a station row. Driven by the list above
 * rather than by naming each field at the call site, so the type and what is
 * actually removed cannot drift apart.
 */
export function toCandidateStation(station: Station): CandidateStation {
  const out: Record<string, unknown> = { ...station };
  for (const field of EXAMINER_ONLY_STATION_FIELDS) delete out[field];
  return out as CandidateStation;
}

export type StationListRow = {
  id: string;
  number: number;
  title: string;
  subject: string;
  consultation_type: string;
  published: boolean;
  archived: boolean;
};

export type StudyRoom = {
  id: string;
  room_code: string;
  host_user_id: string;
  doctor_user_id: string | null;
  patient_user_id: string | null;
  current_station_id: string | null;
  current_station_number: number | null;
  timer_phase: "PREREAD" | "CONSULT";
  timer_started_at: string | null;
  timer_paused_at: string | null;
  timer_paused_remaining: number | null;
  timer_skipped_preread: boolean;
  /**
   * The live call, while one is running. Written by the host when a
   * consultation starts and nulled when the debrief ends, so that joining
   * the call is something anyone in the room can discover rather than
   * something only the people present for one broadcast ever knew.
   */
  daily_room_name: string | null;
  daily_room_url: string | null;
  created_at: string;
};

export type RoomParticipant = {
  id: string;
  room_id: string;
  user_id: string;
  joined_at: string;
  muted: boolean;
};

export type UserProfile = {
  id: string;
  display_name: string;
  initials: string;
};

export type ChatMessage = {
  id: string;
  from: string;
  fromSelf: boolean;
  text: string;
  time: string;
};

export type HighlightColor = "red" | "orange" | "yellow" | "green" | "blue" | "violet" | "pink";

export type Highlight = {
  id: string;
  container_key: string;
  start_offset: number;
  end_offset: number;
  color: HighlightColor;
};

export const HIGHLIGHT_COLORS: Record<HighlightColor, string> = {
  red: "#FFADAD",
  orange: "#FFD6A5",
  yellow: "#FDFFB6",
  green: "#CAFFBF",
  blue: "#A0E7E5",
  violet: "#BDB2FF",
  pink: "#FFC6FF",
};

export type TimerPhase = "PREREAD" | "CONSULT";

export const PHASE_DURATIONS: Record<TimerPhase, number> = {
  PREREAD: 3 * 60,
  CONSULT: 12 * 60,
};

/*
  The voice call stays open this long after recording stops so the room can
  debrief. Shared so the Daily room's expiry can be set to outlast it
  (consult + debrief + buffer).

  Eight minutes, because the report is what there is to talk about and it
  does not arrive instantly. Measured over the first real session on
  27 Oct: transcription 4-6s, grading 45-55s, so the report lands about a
  minute after recording stops, and up to two if the doctor takes a moment
  over the AI-or-GP decision. At three minutes that left one or two minutes
  of debrief with the report actually on screen, which is what the testers
  felt as "too short" — they were not asking for a longer chat, they were
  running out of window as the thing worth discussing appeared.

  The cost is Daily, billed per participant-minute, and it is not a
  constraint: at four people this is 2% of a plan's price in the worst case,
  and £0 until the whole platform passes ~180 stations a month. Nothing
  here should be sized by that. If it needs to be ten, make it ten.

  Every number below is derived from this one, and the prose elsewhere
  deliberately says "the debrief" rather than repeating it — the last set
  of comments all said "three minutes" and would have been wrong the moment
  this line changed.
*/
export const DEBRIEF_DURATION_SECONDS = 8 * 60;

export const SUBJECTS = [
  "All",
  "Cardiovascular",
  "Respiratory",
  "Mental Health",
  "Musculoskeletal",
  "Gastroenterology",
  "Women's Health",
  "Paediatrics",
  "Dermatology",
  "Neurology",
  "Endocrine",
  "Renal",
  "Multimorbidity",
] as const;

export const SUBJECT_COLORS: Record<string, { bg: string; text: string }> = {
  Cardiovascular: { bg: "rgba(239,68,68,0.09)", text: "#B91C1C" },
  Respiratory: { bg: "rgba(59,130,246,0.09)", text: "#1D4ED8" },
  "Mental Health": { bg: "rgba(139,92,246,0.09)", text: "#6D28D9" },
  Musculoskeletal: { bg: "rgba(245,158,11,0.09)", text: "#B45309" },
  Gastroenterology: { bg: "rgba(16,185,129,0.09)", text: "#065F46" },
  "Women's Health": { bg: "rgba(236,72,153,0.09)", text: "#9D174D" },
  Paediatrics: { bg: "rgba(14,165,233,0.09)", text: "#0369A1" },
  Dermatology: { bg: "rgba(234,179,8,0.09)", text: "#854D0E" },
  Neurology: { bg: "rgba(99,102,241,0.09)", text: "#3730A3" },
  Endocrine: { bg: "rgba(20,184,166,0.09)", text: "#0F766E" },
  Renal: { bg: "rgba(168,85,247,0.09)", text: "#7E22CE" },
  Multimorbidity: { bg: "rgba(107,114,128,0.09)", text: "#374151" },
};
