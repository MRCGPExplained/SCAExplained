"use client";

import { useActionState, useState, useRef, useEffect } from "react";
import Link from "next/link";
import { SUBJECTS, type Station, type QAPair } from "@/lib/case-bank-types";
import { gradedItems } from "@/lib/cm-band";
import { AudioRecordUpload } from "@/app/components/AudioRecordUpload";
import {
  createStationAction,
  updateStationAction,
  getAudioUploadUrlAction,
  confirmAudioUploadAction,
  deleteAudioAction,
  getTrainerInsightAudioUploadUrlAction,
  confirmTrainerInsightAudioUploadAction,
  deleteTrainerInsightAudioAction,
  uploadImageAction,
  deleteImageAction,
} from "../actions";

/**
 * The host part of a URL, or "" if it is not one yet.
 *
 * `new URL(x)` throws on anything short of a complete URL, and this is read
 * while someone is typing — so the very first character threw, the handler
 * died before its setState, and the controlled input snapped straight back
 * to empty. The field could not be filled in at all.
 */
function hostnameOf(value: string): string {
  const raw = value.trim();
  if (!raw) return "";
  try {
    return new URL(raw).hostname;
  } catch {
    return "";
  }
}

// Subjects come from lib/case-bank-types. This file used to keep its own copy,
// and the two drifted: the case bank filtered on one list while the admin form
// validated against another, and a station could be filed under something that
// neither of them carried.

function Field({
  label,
  name,
  defaultValue,
  type = "text",
  required = false,
  hint,
}: {
  label: string;
  name: string;
  defaultValue?: string;
  type?: string;
  required?: boolean;
  hint?: string;
}) {
  return (
    <div>
      <label className="block text-[11px] font-bold uppercase tracking-[0.06em] mb-1 text-navy/50">
        {label}
        {required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {hint && <p className="text-[11px] text-navy/40 mb-1">{hint}</p>}
      <input
        name={name}
        type={type}
        defaultValue={defaultValue}
        required={required}
        className="w-full px-3 py-2 rounded-lg border border-navy/15 text-[13.5px] text-navy bg-[#F3F2FB] outline-none focus:border-navy/40 transition"
      />
    </div>
  );
}

function TextareaField({
  label,
  name,
  defaultValue,
  required = false,
  hint,
  rows = 3,
}: {
  label: string;
  name: string;
  defaultValue?: string;
  required?: boolean;
  hint?: string;
  rows?: number;
}) {
  return (
    <div>
      <label className="block text-[11px] font-bold uppercase tracking-[0.06em] mb-1 text-navy/50">
        {label}
        {required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {hint && <p className="text-[11px] text-navy/40 mb-1">{hint}</p>}
      <textarea
        name={name}
        defaultValue={defaultValue}
        required={required}
        rows={rows}
        className="w-full px-3 py-2 rounded-lg border border-navy/15 text-[13.5px] text-navy bg-[#F3F2FB] outline-none focus:border-navy/40 transition resize-y"
      />
    </div>
  );
}

function ArrayField({
  label,
  name,
  defaultValue,
  hint,
  rows = 4,
}: {
  label: string;
  name: string;
  defaultValue?: string[];
  hint?: string;
  rows?: number;
}) {
  return (
    <TextareaField
      label={label}
      name={name}
      defaultValue={(defaultValue ?? []).join("\n")}
      hint={hint ?? "One item per line"}
      rows={rows}
    />
  );
}

/**
 * The management marksheet, plus which two items the station turns on.
 *
 * The essentials cap the Clinical Management band — see lib/cm-band.ts for
 * the ladder. This is where an author passes on the judgement the marker
 * cannot infer: not how well something was done, which the model is
 * reliable at, but which items carry the case, which it was guessing.
 *
 * The checkboxes are derived from the textarea on every keystroke rather
 * than stored alongside it, because the two would otherwise drift. Indices
 * are positional, so inserting a line at the top silently re-points an
 * essential at the wrong item; reading the list live means the author sees
 * the ticks move as they type and can put them back. parseLines() on the
 * server splits and trims exactly the same way, so what is numbered here is
 * what is numbered there.
 */
function ManagementField({
  defaultValue,
  defaultEssential,
  essentialsStale,
}: {
  defaultValue?: string[];
  defaultEssential?: number[] | null;
  /** The saved ticks were made against a different version of this
   *  marksheet, so grading is ignoring them until they are re-confirmed.
   *  Computed on the server, because the hash needs node crypto. */
  essentialsStale?: boolean;
}) {
  const [raw, setRaw] = useState((defaultValue ?? []).join("\n"));
  const [essential, setEssential] = useState<number[]>(defaultEssential ?? []);

  /* gradedItems, not a local split, so the numbers beside these tickboxes
     are the same numbers the grader uses. See lib/cm-band.ts. */
  const items = gradedItems(raw.split("\n"));

  /* Oldest out when a third is ticked, rather than refusing the click. The
     author's last two clicks are what they meant; a disabled checkbox makes
     them hunt for which one to untick first. */
  const toggle = (n: number) =>
    setEssential((cur) =>
      cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n].slice(-2)
    );

  const live = essential.filter((n) => n >= 1 && n <= items.length).sort((a, b) => a - b);
  const stale = essential.filter((n) => n > items.length);

  return (
    <div>
      <input type="hidden" name="essential_items" value={live.join(",")} />
      <label className="block text-[11px] font-bold uppercase tracking-[0.06em] mb-1 text-navy/50">
        Management
      </label>
      <p className="text-[11px] text-navy/40 mb-1">One item per line</p>
      <textarea
        name="management"
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        rows={8}
        className="w-full px-3 py-2 rounded-lg border border-navy/15 text-[13.5px] text-navy bg-[#F3F2FB] outline-none focus:border-navy/40 transition resize-y"
      />

      <div className="mt-3 rounded-lg border border-navy/12 p-3" style={{ background: "rgba(26,27,82,0.02)" }}>
        <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-navy/50 mb-1">
          Essential criteria
        </p>
        <p className="text-[11px] text-navy/45 mb-2.5">
          Tick the <strong>two</strong> items this station really turns on — the ones
          most tied to the dilemma. They cap the Clinical Management grade: miss
          both and a pass is out of reach however much else is covered. Pick the
          substance of the case, not safety-netting, which is one line in almost
          every marksheet. Leave blank and the AI weighs the items itself.
        </p>

        {/* The ticks are bound to the exact marksheet they were made
            against, so any edit to the wording releases them and grading
            reverts to letting the AI weigh the items. Saying so here is the
            whole reason the binding is safe to be strict about. */}
        {essentialsStale && (
          <p
            className="text-[11.5px] font-semibold rounded-md px-2.5 py-2 mb-2.5"
            style={{ background: "rgba(245,158,11,0.12)", color: "#92400E" }}
          >
            The marksheet has been edited since these were ticked, so grading is
            ignoring them and letting the AI weigh the items instead. Check the two
            below are still the right ones and save to re-confirm.
          </p>
        )}

        {items.length === 0 && (
          <p className="text-[12px] text-navy/40">Add management items above first.</p>
        )}

        <div className="flex flex-col gap-1.5">
          {items.map((text, i) => {
            const n = i + 1;
            const on = live.includes(n);
            return (
              <label
                key={n}
                className="flex items-start gap-2 text-[12.5px] leading-[1.5] cursor-pointer"
                style={{ color: on ? "#1A1B52" : "rgba(26,27,82,0.6)" }}
              >
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggle(n)}
                  className="mt-[3px] shrink-0"
                />
                <span style={{ fontWeight: on ? 600 : 400 }}>
                  {n}. {text.length > 120 ? `${text.slice(0, 117)}…` : text}
                </span>
              </label>
            );
          })}
        </div>

        {items.length > 0 && live.length !== 2 && (
          <p className="text-[11.5px] mt-2.5 font-semibold" style={{ color: "#92400E" }}>
            {live.length === 0
              ? "None ticked — the AI will weigh the items itself, as it does today."
              : "One ticked. Exactly two are needed; with one the AI weighs the items itself."}
          </p>
        )}
        {stale.length > 0 && (
          <p className="text-[11.5px] mt-1.5 font-semibold" style={{ color: "#B91C1C" }}>
            {stale.length} saved essential{stale.length > 1 ? "s" : ""} point past the end of
            the list and will be dropped on save — re-tick after editing.
          </p>
        )}
      </div>
    </div>
  );
}

function QAField({ defaultValue }: { defaultValue?: QAPair[] }) {
  const [rows, setRows] = useState<QAPair[]>(defaultValue ?? []);
  const update = (i: number, patch: Partial<QAPair>) =>
    setRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const add = () => setRows([...rows, { question: "", answer: "" }]);
  const remove = (i: number) => setRows(rows.filter((_, idx) => idx !== i));

  return (
    <div className="flex flex-col gap-3">
      <input
        type="hidden"
        name="trainer_qa"
        value={JSON.stringify(
          rows.filter((r) => r.question.trim() && r.answer.trim())
        )}
      />
      {rows.length === 0 && (
        <p className="text-[12px] text-navy/40">No questions yet.</p>
      )}
      {rows.map((r, i) => (
        <div
          key={i}
          className="rounded-lg border border-navy/12 p-3 flex flex-col gap-2"
          style={{ background: "rgba(26,27,82,0.02)" }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-[0.06em] text-navy/40">
              Q&amp;A #{i + 1}
            </span>
            <button
              type="button"
              onClick={() => remove(i)}
              className="text-[11px] font-medium text-red-600/70 hover:text-red-700"
              style={{ background: "none", border: "none", cursor: "pointer" }}
            >
              Remove
            </button>
          </div>
          <input
            value={r.question}
            onChange={(e) => update(i, { question: e.target.value })}
            placeholder="A question candidates often ask you about this case…"
            className="w-full px-3 py-2 rounded-lg border border-navy/15 text-[13.5px] text-navy bg-[#F3F2FB] outline-none focus:border-navy/40 transition"
          />
          <textarea
            value={r.answer}
            onChange={(e) => update(i, { answer: e.target.value })}
            placeholder="Your answer as the trainer…"
            rows={3}
            className="w-full px-3 py-2 rounded-lg border border-navy/15 text-[13.5px] text-navy bg-[#F3F2FB] outline-none focus:border-navy/40 transition resize-y"
          />
        </div>
      ))}
      <button
        type="button"
        onClick={add}
        className="self-start px-4 py-2 rounded-lg text-[13px] font-semibold"
        style={{ background: "rgba(26,27,82,0.08)", color: "rgba(26,27,82,0.7)", border: "none", cursor: "pointer" }}
      >
        + Add Q&amp;A
      </button>
    </div>
  );
}

export function StationForm({
  station,
  essentialsStale,
}: {
  station?: Station;
  /** Passed down from the page, which can compute the hash; this component
   *  is client-side and node crypto is not. */
  essentialsStale?: boolean;
}) {
  /*
    The station's own subject is always offered, even when SUBJECTS has stopped
    carrying it.

    Without this, a station filed under something the list does not know shows
    "Choose…" with nothing selected — and because the control is `required`,
    the browser cancels the submit, focuses it, and scrolls the page to it. No
    request, no error banner, nothing to read: the save just appears to do
    nothing. That is precisely what 173 of the 246 stations did.

    Fixing the list fixes today. This fixes the failure mode, which is the part
    that will happen again: the next subject added by hand in the database, or
    the next rename, strands its stations the same way. Here it degrades to an
    extra option instead of a form that cannot be submitted and will not say why.
  */
  const subjectOptions =
    station?.subject && !(SUBJECTS as readonly string[]).includes(station.subject)
      ? [station.subject, ...SUBJECTS]
      : [...SUBJECTS];

  const action = station ? updateStationAction : createStationAction;
  const [state, formAction, pending] = useActionState(action, {} as { error?: string });

  const [currentAudioUrl, setCurrentAudioUrl] = useState<string | null>(station?.audio_url ?? null);
  const [audioUploading, setAudioUploading] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const audioFileRef = useRef<HTMLInputElement>(null);

  interface ImageRecord {
    supabaseUrl: string;
    originalUrl?: string;
    attributedTo?: string;
  }

  const parseImageRecords = (urls: string[] | null): ImageRecord[] => {
    if (!urls) return [];
    return urls.map((url) => {
      try {
        const parsed = JSON.parse(url);
        return typeof parsed === "object" && parsed.supabaseUrl ? parsed : { supabaseUrl: url };
      } catch {
        return { supabaseUrl: url };
      }
    });
  };

  const [imageRecords, setImageRecords] = useState<ImageRecord[]>(parseImageRecords(station?.image_urls ?? []));
  const [imageUploading, setImageUploading] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const imageFileRef = useRef<HTMLInputElement>(null);

  async function handleAudioUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !station?.id) return;
    setAudioUploading(true);
    setAudioError(null);
    try {
      const urlResult = await getAudioUploadUrlAction(station.id, file.name);
      if ("error" in urlResult) { setAudioError(urlResult.error); return; }
      const uploadRes = await fetch(urlResult.signedUrl, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": file.type || "audio/mpeg" },
      });
      if (!uploadRes.ok) { setAudioError("Upload failed — try again."); return; }
      const confirmResult = await confirmAudioUploadAction(station.id, urlResult.path);
      if ("error" in confirmResult) { setAudioError(confirmResult.error); return; }
      setCurrentAudioUrl(confirmResult.audioUrl);
    } finally {
      setAudioUploading(false);
      if (audioFileRef.current) audioFileRef.current.value = "";
    }
  }

  async function handleAudioDelete() {
    if (!station?.id) return;
    setAudioUploading(true);
    const result = await deleteAudioAction(station.id);
    if (result.error) { setAudioError(result.error); } else { setCurrentAudioUrl(null); }
    setAudioUploading(false);
  }

  async function handleInsightAudioUpload(file: File): Promise<{ url?: string; error?: string }> {
    if (!station?.id) return { error: "Save the station first." };
    const urlResult = await getTrainerInsightAudioUploadUrlAction(station.id, file.name);
    if ("error" in urlResult) return { error: urlResult.error };
    const uploadRes = await fetch(urlResult.signedUrl, {
      method: "PUT",
      body: file,
      headers: { "Content-Type": file.type || "audio/webm" },
    });
    if (!uploadRes.ok) return { error: "Upload failed — try again." };
    const confirmResult = await confirmTrainerInsightAudioUploadAction(station.id, urlResult.path);
    if ("error" in confirmResult) return { error: confirmResult.error };
    return { url: confirmResult.audioUrl };
  }

  async function handleInsightAudioDelete(): Promise<{ error?: string }> {
    if (!station?.id) return { error: "No station to delete audio from." };
    return deleteTrainerInsightAudioAction(station.id);
  }

  async function uploadImage(file: File) {
    if (!station?.id) return;
    setImageUploading(true);
    setImageError(null);
    try {
      let uploadFile = file;
      if (file.size > 1000000) {
        const canvas = document.createElement("canvas");
        const img = new Image();
        const objectUrl = URL.createObjectURL(file);
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = objectUrl;
        });
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        if (ctx) ctx.drawImage(img, 0, 0);
        const blob = await new Promise<Blob>((resolve) => {
          canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.7);
        });
        uploadFile = new File([blob], file.name, { type: "image/jpeg" });
        URL.revokeObjectURL(objectUrl);
      }

      const buffer = await uploadFile.arrayBuffer();
      const result = await uploadImageAction(station.id, uploadFile.name, buffer);
      if ("error" in result) { setImageError(result.error); return; }
      setImageRecords([...imageRecords, { supabaseUrl: result.imageUrl }]);
    } catch (err) {
      setImageError(`Error: ${err instanceof Error ? err.message : "unknown error"}`);
    } finally {
      setImageUploading(false);
      if (imageFileRef.current) imageFileRef.current.value = "";
    }
  }

  function handleImageFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) uploadImage(file);
  }

  useEffect(() => {
    function handleDocumentPaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            uploadImage(file);
          }
          break;
        }
      }
    }
    document.addEventListener("paste", handleDocumentPaste);
    return () => document.removeEventListener("paste", handleDocumentPaste);
  }, [imageRecords]);

  async function handleImageDelete(supabaseUrl: string) {
    if (!station?.id) return;
    setImageUploading(true);
    const result = await deleteImageAction(station.id, supabaseUrl);
    if (result.error) { setImageError(result.error); } else { setImageRecords(imageRecords.filter((r) => r.supabaseUrl !== supabaseUrl)); }
    setImageUploading(false);
  }

  return (
    <form action={formAction}>
      {station && <input type="hidden" name="id" value={station.id} />}

      {state.error && (
        <div className="mb-6 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-[13px] text-red-700">
          {state.error}
        </div>
      )}

      {/* ── Core ── */}
      <section className="bg-white rounded-xl border border-navy/10 p-6 mb-4">
        <h2 className="font-display font-bold text-[15px] text-navy mb-4">Core Details</h2>
        <div className="grid grid-cols-2 gap-4 mb-4">
          <Field
            label="Station Number"
            name="number"
            defaultValue={station?.number.toString()}
            type="number"
            required
          />
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.06em] mb-1 text-navy/50">
              Subject <span className="text-red-500">*</span>
            </label>
            <select
              name="subject"
              defaultValue={station?.subject ?? ""}
              required
              className="w-full px-3 py-2 rounded-lg border border-navy/15 text-[13.5px] text-navy bg-[#F3F2FB] outline-none"
            >
              <option value="">Choose…</option>
              {subjectOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="mb-4">
          <Field label="Title" name="title" defaultValue={station?.title} required />
        </div>
        <div className="grid grid-cols-2 gap-4 mb-4">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.06em] mb-1 text-navy/50">
              Consultation Type <span className="text-red-500">*</span>
            </label>
            <select
              name="consultation_type"
              defaultValue={station?.consultation_type ?? "Video Consultation"}
              className="w-full px-3 py-2 rounded-lg border border-navy/15 text-[13.5px] text-navy bg-[#F3F2FB] outline-none"
            >
              <option>Video Consultation</option>
              <option>Telephone Consultation</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.06em] mb-1 text-navy/50">
              Status
            </label>
            <select
              name="status"
              defaultValue={station?.archived ? "archived" : station?.published ? "published" : "draft"}
              className="w-full px-3 py-2 rounded-lg border border-navy/15 text-[13.5px] text-navy bg-[#F3F2FB] outline-none"
            >
              <option value="draft">Draft — work in progress, hidden</option>
              <option value="published">Published — visible to subscribers</option>
              <option value="archived">Archived — retired case, hidden</option>
            </select>
          </div>
        </div>
        <div className="mb-4">
          <TextareaField
            label="Admin Note (internal only)"
            name="admin_note"
            defaultValue={station?.admin_note ?? ""}
            rows={2}
            hint="Never shown to subscribers. Use it to record why a case is archived (e.g. 'purely clinical, no nuance') or any editorial note."
          />
        </div>
      </section>

      {/* ── Doctor's Brief ── */}
      <section className="bg-white rounded-xl border border-navy/10 p-6 mb-4">
        <h2 className="font-display font-bold text-[15px] text-navy mb-4">Doctor&apos;s Brief</h2>
        <div className="grid grid-cols-2 gap-4 mb-4">
          <Field label="Patient Name" name="patient_name" defaultValue={station?.patient_name} required />
          <Field label="Patient Age" name="patient_age" defaultValue={station?.patient_age} required hint='e.g. "34-year-old female"' />
        </div>
        <div className="grid grid-cols-2 gap-4 mb-4">
          <ArrayField label="Past Medical History" name="pmh" defaultValue={station?.pmh} />
          <ArrayField label="Drug & Allergy History" name="medications_and_allergies" defaultValue={station?.medications_and_allergies} />
        </div>
        <div className="mb-4">
          <TextareaField label="Recent Notes" name="recent_notes" defaultValue={station?.recent_notes ?? ""} rows={2} />
        </div>
        <TextareaField
          label="Reason for Consultation"
          name="reason_for_consultation"
          defaultValue={station?.reason_for_consultation}
          required
          rows={2}
        />
      </section>

      {/* ── Patient's Story ── */}
      <section className="bg-white rounded-xl border border-navy/10 p-6 mb-4">
        <h2 className="font-display font-bold text-[15px] text-navy mb-4">Patient&apos;s Story</h2>
        <div className="flex flex-col gap-4">
          <TextareaField
            label="Opening Statement"
            name="opening_statement"
            defaultValue={station?.opening_statement}
            required
            rows={3}
          />
          <TextareaField
            label="If Asked to Explain Further"
            name="if_asked_further"
            defaultValue={station?.if_asked_further}
            required
            rows={3}
          />
          <ArrayField
            label="Only Say If Directly Asked"
            name="only_if_asked"
            defaultValue={station?.only_if_asked}
            rows={5}
          />
          <TextareaField
            label="Social History"
            name="social_history"
            defaultValue={station?.social_history}
            required
            rows={3}
          />
          <div className="grid grid-cols-3 gap-3">
            <TextareaField label="ICE — Ideas" name="ice_ideas" defaultValue={station?.ice_ideas} required rows={3} />
            <TextareaField label="ICE — Concerns" name="ice_concerns" defaultValue={station?.ice_concerns} required rows={3} />
            <TextareaField label="ICE — Expectations" name="ice_expectations" defaultValue={station?.ice_expectations} required rows={3} />
          </div>
          <ArrayField label="Questions for the Doctor" name="question_for_doctor" defaultValue={station?.question_for_doctor ?? []} rows={3} hint="Questions asked BEFORE the doctor gives a management plan — about diagnosis, causes, or possible options." />
          <ArrayField label="Specific Scenarios" name="scenarios" defaultValue={station?.scenarios ?? []} rows={4} hint="Reactions AFTER the doctor proposes something specific in management — gated on what the doctor does, not on history questions (those go in Only Say If Directly Asked)." />
          <TextareaField
            label="The Dilemma — how the patient should play this case"
            name="dilemma"
            defaultValue={station?.dilemma ?? ""}
            rows={4}
            hint="The central tension of the case AND how the role-player should act it, including reveal timing (e.g. 'stay cooperative until the doctor suggests admission, then reveal the childcare problem'). Shown at the top of the role-player's Patient's Story brief and given to the AI grader as context. Never shown to the candidate."
          />
        </div>
      </section>

      {/* ── Marking ── */}
      <section className="bg-white rounded-xl border border-navy/10 p-6 mb-4">
        <h2 className="font-display font-bold text-[15px] text-navy mb-4">Marking Scheme</h2>
        <div className="grid grid-cols-2 gap-4">
          <ArrayField
            label="Data Gathering & Diagnosis"
            name="data_gathering"
            defaultValue={station?.data_gathering}
            rows={8}
          />
          <ManagementField
            defaultValue={station?.management}
            defaultEssential={station?.essential_items}
            essentialsStale={essentialsStale}
          />
        </div>
      </section>

      {/* ── AI Marking Context ── */}
      <section className="bg-white rounded-xl border border-navy/10 p-6 mb-4">
        <h2 className="font-display font-bold text-[15px] text-navy mb-1">AI Marking Context</h2>
        <p className="text-[12px] text-navy/45 mb-4">
          Optional per-domain notes fed to the AI grader. Use these to clarify station-specific expectations that differ from the general RCGP criteria — e.g. a specific red flag that must be excluded, or a management step unique to this condition.
        </p>
        <div className="flex flex-col gap-4">
          <TextareaField
            label="Data Gathering & Diagnosis — AI notes"
            name="marking_notes_data_gathering"
            defaultValue={station?.marking_notes_data_gathering ?? ""}
            rows={3}
            hint="What must the candidate cover to pass data gathering for this specific station?"
          />
          <TextareaField
            label="Clinical Management — AI notes"
            name="marking_notes_clinical_management"
            defaultValue={station?.marking_notes_clinical_management ?? ""}
            rows={3}
            hint="Key management steps / safety-netting specific to this station."
          />
          <TextareaField
            label="Relating to Others — AI notes"
            name="marking_notes_relating_to_others"
            defaultValue={station?.marking_notes_relating_to_others ?? ""}
            rows={3}
            hint="Any communication-specific expectations for this scenario."
          />
        </div>
      </section>

      {/* ── Post-consult ── */}
      <section className="bg-white rounded-xl border border-navy/10 p-6 mb-6">
        <h2 className="font-display font-bold text-[15px] text-navy mb-4">Post-Consultation</h2>
        <div className="flex flex-col gap-4">
          <TextareaField
            label="Example Conversation (optional)"
            name="example_explanation"
            defaultValue={station?.example_explanation}
            rows={10}
            hint="A model answer in the candidate's own words: how they might actually explain the diagnosis or manage the situation in the exam. Hidden from subscribers if blank."
          />
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.06em] mb-1 text-navy/50">
              Trainer Insight (audio, optional)
            </label>
            <p className="text-[11px] text-navy/40 mb-2">
              A short recording of your insight for the candidate about this case (not words to say). Shown above Trainer Q&amp;A in the debrief; hidden if no audio.
            </p>

            {!station ? (
              <p className="text-[12px] text-navy/40">Save the station first, then add trainer insight audio.</p>
            ) : (
              <AudioRecordUpload
                currentUrl={station?.trainer_insight_audio_url ?? null}
                onUpload={handleInsightAudioUpload}
                onDelete={handleInsightAudioDelete}
              />
            )}
          </div>
        </div>
      </section>

      {/* ── Trainer Q&A ── */}
      <section className="bg-white rounded-xl border border-navy/10 p-6 mb-6">
        <h2 className="font-display font-bold text-[15px] text-navy mb-1">Trainer Q&amp;A</h2>
        <p className="text-[11px] text-navy/40 mb-4">
          Questions candidates commonly ask you (as their trainer) about this case, and your answers. Shown in the debrief; hidden if empty.
        </p>
        <QAField defaultValue={station?.trainer_qa} />
      </section>

      {/* ── Sample Consultation ── */}
      {station && (
        <section className="bg-white rounded-xl border border-navy/10 p-6 mb-4">
          <h2 className="font-display font-bold text-[15px] text-navy mb-4">Sample Consultation</h2>

          {audioError && (
            <div className="mb-4 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-[13px] text-red-700">
              {audioError}
            </div>
          )}

          {currentAudioUrl ? (
            <div className="mb-4 flex items-center gap-3 px-4 py-3 rounded-lg" style={{ background: "rgba(26,27,82,0.04)", border: "1px solid rgba(26,27,82,0.08)" }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 opacity-50">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>
              </svg>
              <span className="text-[13px] text-navy/70 flex-1 truncate">
                {currentAudioUrl.split("/").pop()}
              </span>
              <a
                href={currentAudioUrl}
                download
                className="text-[12px] font-medium no-underline text-navy/50 hover:text-navy transition"
              >
                Download
              </a>
              <button
                type="button"
                onClick={handleAudioDelete}
                disabled={audioUploading}
                className="text-[12px] font-medium text-red-600/70 hover:text-red-700 transition"
                style={{ background: "none", border: "none", cursor: audioUploading ? "not-allowed" : "pointer" }}
              >
                Delete
              </button>
            </div>
          ) : (
            <p className="text-[12px] text-navy/40 mb-4">No audio uploaded yet.</p>
          )}

          <div className="flex items-center gap-3 mb-5">
            <input
              type="file"
              accept="audio/*"
              ref={audioFileRef}
              style={{ display: "none" }}
              onChange={handleAudioUpload}
            />
            <button
              type="button"
              onClick={() => audioFileRef.current?.click()}
              disabled={audioUploading}
              className="px-4 py-2 rounded-lg text-[13px] font-semibold transition-opacity"
              style={{ background: "rgba(26,27,82,0.08)", color: "rgba(26,27,82,0.7)", border: "none", cursor: audioUploading ? "not-allowed" : "pointer", opacity: audioUploading ? 0.6 : 1 }}
            >
              {audioUploading ? "Uploading…" : currentAudioUrl ? "Replace audio" : "Upload audio"}
            </button>
            {audioUploading && (
              <span className="text-[12px] text-navy/40">Uploading directly to storage…</span>
            )}
          </div>

          <TextareaField
            label="Audio Notes (optional)"
            name="audio_notes"
            defaultValue={station?.audio_notes ?? ""}
            rows={4}
            hint="Text shown below the audio player. Pipe-delimited rows (A | B | C) render as tables, same as Recent Notes."
          />
        </section>
      )}

      {/* ── Images ── */}
      {station && (
        <section className="bg-white rounded-xl border border-navy/10 p-6 mb-4">
          <h2 className="font-display font-bold text-[15px] text-navy mb-4">Images</h2>

          {imageError && (
            <div className="mb-4 px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-[13px] text-red-700">
              {imageError}
            </div>
          )}

          {imageRecords.length > 0 && (
            <div className="mb-5 flex flex-col gap-4">
              {imageRecords.map((rec, idx) => (
                <div key={idx} className="px-4 py-3 rounded-lg border" style={{ background: "rgba(26,27,82,0.02)", borderColor: "rgba(26,27,82,0.08)" }}>
                  <div className="mb-3 flex items-center gap-3">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 opacity-50">
                      <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>
                    </svg>
                    <span className="text-[12px] text-navy/70 flex-1 truncate font-mono">{rec.supabaseUrl.split("/").pop()}</span>
                    <a href={rec.supabaseUrl} download className="text-[11px] font-medium no-underline text-navy/50 hover:text-navy transition">Download</a>
                    <button type="button" onClick={() => handleImageDelete(rec.supabaseUrl)} disabled={imageUploading} className="text-[11px] font-medium text-red-600/70 hover:text-red-700 transition" style={{ background: "none", border: "none", cursor: imageUploading ? "not-allowed" : "pointer" }}>Delete</button>
                  </div>
                  <div className="flex flex-col gap-2">
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-[0.06em] mb-1 text-navy/50">Original URL</label>
                      <input type="text" value={rec.originalUrl ?? ""} onChange={(e) => { const updated = [...imageRecords]; updated[idx] = { ...rec, originalUrl: e.target.value, attributedTo: rec.attributedTo || hostnameOf(e.target.value) }; setImageRecords(updated); }} className="w-full px-2 py-1.5 rounded-lg border border-navy/15 text-[12px] text-navy bg-[#F3F2FB] outline-none focus:border-navy/40 transition" placeholder="https://example.com/image.jpg" />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-[0.06em] mb-1 text-navy/50">Image Attributed to</label>
                      <input type="text" value={rec.attributedTo ?? ""} onChange={(e) => { const updated = [...imageRecords]; updated[idx] = { ...rec, attributedTo: e.target.value }; setImageRecords(updated); }} className="w-full px-2 py-1.5 rounded-lg border border-navy/15 text-[12px] text-navy bg-[#F3F2FB] outline-none focus:border-navy/40 transition" placeholder="Source or creator name" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div
            className="mb-4 p-4 rounded-lg border-2 border-dashed transition-colors"
            style={{
              borderColor: "rgba(26,27,82,0.15)",
              background: "rgba(26,27,82,0.02)",
              cursor: "pointer",
              outline: "none",
            }}
          >
            <p className="text-[12px] text-navy/50 text-center m-0">
              Click or paste an image here
            </p>
            <input
              type="file"
              accept="image/*"
              ref={imageFileRef}
              style={{ display: "none" }}
              onChange={handleImageFileSelect}
              onClick={(e) => e.stopPropagation()}
            />
            <button
              type="button"
              onClick={() => imageFileRef.current?.click()}
              disabled={imageUploading}
              className="block mx-auto mt-2 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-opacity"
              style={{ background: "rgba(26,27,82,0.08)", color: "rgba(26,27,82,0.7)", border: "none", cursor: imageUploading ? "not-allowed" : "pointer", opacity: imageUploading ? 0.6 : 1 }}
            >
              {imageUploading ? "Uploading…" : "Browse files"}
            </button>
          </div>

          <p className="text-[11px] text-navy/40 m-0">
            You can drag files here, paste from clipboard (Ctrl+V), or click Browse. Uploaded directly to storage.
          </p>

          <input
            type="hidden"
            name="image_urls_manual"
            value={imageRecords.map((r) => JSON.stringify(r)).join("\n")}
          />
        </section>
      )}

      {/* Actions */}
      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="bg-navy text-white px-8 py-3 rounded-lg font-semibold text-[14px] transition-opacity hover:opacity-90"
          style={{ opacity: pending ? 0.6 : 1, cursor: pending ? "not-allowed" : "pointer" }}
        >
          {pending
            ? "Saving…"
            : station
            ? "Save Changes"
            : "Create Station"}
        </button>
        <Link href="/admin/stations" className="text-[13px] text-navy/50 no-underline hover:text-navy transition">
          Cancel
        </Link>
      </div>
    </form>
  );
}
