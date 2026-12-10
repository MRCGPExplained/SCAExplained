"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { updateStationFieldAction, type EditableField as EditableFieldName } from "../inline-edit-actions";

// ── Admin-edit context ──────────────────────────────────────────────────────
// Wrap the case page's content in <AdminEditProvider> once; every EditableField
// below it can then show its pencil (or not, for regular subscribers) without
// threading isAdmin through every intermediate component.

interface AdminEditCtx {
  isAdmin: boolean;
  stationId: string;
}

const AdminEditContext = createContext<AdminEditCtx>({ isAdmin: false, stationId: "" });

export function AdminEditProvider({
  isAdmin,
  stationId,
  children,
}: {
  isAdmin: boolean;
  stationId: string;
  children: ReactNode;
}) {
  return <AdminEditContext.Provider value={{ isAdmin, stationId }}>{children}</AdminEditContext.Provider>;
}

function PencilIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    </svg>
  );
}

function PencilButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Edit (admin only)"
      className="absolute -top-2 -right-2 flex items-center justify-center rounded-full opacity-0 group-hover:opacity-100 transition shadow-sm"
      style={{ width: 22, height: 22, background: "rgba(26,27,82,0.55)", color: "white", border: "none", cursor: "pointer", zIndex: 5 }}
    >
      <PencilIcon />
    </button>
  );
}

const editorBoxStyle: CSSProperties = {
  border: "1.5px solid #2563EB",
  borderRadius: 8,
  background: "rgba(37,99,235,0.05)",
};

function SaveCancelRow({
  saving,
  onSave,
  onCancel,
}: {
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        disabled={saving}
        onClick={onSave}
        className="px-3 py-1.5 rounded-md text-[12px] font-semibold text-white"
        style={{ background: "#2563EB", opacity: saving ? 0.6 : 1, cursor: saving ? "not-allowed" : "pointer", border: "none" }}
      >
        {saving ? "Saving…" : "Save"}
      </button>
      <button
        type="button"
        disabled={saving}
        onClick={onCancel}
        className="px-3 py-1.5 rounded-md text-[12px] font-semibold"
        style={{ background: "rgba(0,0,0,0.06)", color: "rgba(0,0,0,0.6)", cursor: saving ? "not-allowed" : "pointer", border: "none" }}
      >
        Cancel
      </button>
    </div>
  );
}

/**
 * One row of a list field: a bullet, the text, and a way to remove it.
 *
 * A textarea rather than an input because these are not short. A management
 * item regularly runs to forty words — the safety-net line on most stations
 * is a paragraph — and an input would show one scrolling line of it with the
 * rest off the right-hand edge, which is how an author ends up editing the
 * wrong item. It grows to fit instead, via rows, so the whole item is on
 * screen while it is being changed.
 */
function BulletRow({
  text,
  index,
  focus,
  onChange,
  onRemove,
  onSplit,
  onBackspaceEmpty,
}: {
  text: string;
  index: number;
  /** This row was just created, so it should take the caret. */
  focus: boolean;
  onChange: (next: string) => void;
  onRemove: () => void;
  onSplit: (before: string, after: string) => void;
  onBackspaceEmpty: () => void;
}) {
  /*
    Sized from the rendered text, not guessed from its length.

    A character count cannot know where the words wrap: at 64 characters a
    row the one-line items here were each given two rows and sat in a box
    half of which was empty, while a long item that happened to wrap early
    was given too few. Measuring scrollHeight asks the browser what it
    actually took, which is the only thing that knows the font and the width.
  */
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Collapse first: scrollHeight never shrinks below the current height.
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  /*
    A row that has just been created takes the caret.

    Without it "+ Add item" produced an empty row and left the focus on the
    button, so the next thing typed went nowhere — and Enter, which splits an
    item in two, left the author typing into the half they had just moved
    away from. Caret to the start, because a split puts the remainder of the
    sentence in this row and the author is continuing in front of it.
  */
  useEffect(() => {
    if (!focus) return;
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(0, 0);
  }, [focus]);

  return (
    <div className="flex items-start gap-2 group/row">
      <span
        className="shrink-0 text-[12px] font-semibold tabular-nums select-none"
        style={{ color: "rgba(26,27,82,0.35)", paddingTop: 7, minWidth: 16, textAlign: "right" }}
      >
        {index + 1}.
      </span>
      <textarea
        ref={ref}
        value={text}
        rows={1}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          /*
            Enter splits at the caret instead of putting a newline inside an
            item. One item per line is the storage format — parseLines and
            gradedItems both split on it — so a newline typed into a row
            would silently become two items on save, numbered differently
            from what the author was looking at. Splitting here makes that
            visible as it happens.

            Shift+Enter is caught too, and deliberately gets no escape hatch.
            A row allowed to hold a line break would look like one item right
            up until it was saved as two — and the essential-criteria ticks
            are positional, so an item quietly becoming two renumbers every
            item after it and moves what those ticks point at.
          */
          if (e.key === "Enter") {
            e.preventDefault();
            const el = e.currentTarget;
            const at = el.selectionStart ?? text.length;
            onSplit(text.slice(0, at), text.slice(at));
            return;
          }
          // Backspace at the very start of an empty row removes it, which is
          // how every list editor behaves and saves reaching for the ×.
          if (e.key === "Backspace" && text === "") {
            e.preventDefault();
            onBackspaceEmpty();
          }
        }}
        className="w-full px-2 py-1.5 rounded-md border border-black/10 text-[13.5px] bg-white outline-none focus:border-blue-500 transition resize-none leading-[1.5]"
        // overflow hidden because the height IS the content height: left to
        // scroll, every row renders a scrollbar for the one pixel that
        // border-box rounding leaves over.
        style={{ color: "#1a1a1a", overflow: "hidden", boxSizing: "border-box" }}
      />
      <button
        type="button"
        onClick={onRemove}
        title="Remove this item"
        className="shrink-0 opacity-0 group-hover/row:opacity-100 focus:opacity-100 transition"
        style={{
          background: "none",
          border: "none",
          color: "rgba(0,0,0,0.35)",
          cursor: "pointer",
          fontSize: 15,
          lineHeight: 1,
          padding: "6px 2px",
        }}
      >
        ×
      </button>
    </div>
  );
}

// ── Text / one-per-line field ────────────────────────────────────────────────
// `value` is a plain string for a "text" field, or a string[] for a "lines"
// field. A "lines" field is edited as a numbered list of rows rather than as
// one textarea of newline-separated text: these lists are the marksheet and
// the brief, their items are long, and picking the third one out of a block
// of wrapped prose is guesswork. The numbers are the same ones the essential
// criteria tickboxes use in the station editor, so an author can see at a
// glance which item is which.

export function EditableField({
  field,
  value,
  children,
}: {
  field: EditableFieldName;
  value: string | string[];
  children: ReactNode;
}) {
  const { isAdmin, stationId } = useContext(AdminEditContext);
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [lines, setLines] = useState<string[]>([]);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  /*
    Kept after the editor closes, unlike the error.

    It reports something the save did BESIDE what was asked — releasing the
    essential-criteria ticks — and the author has already moved on by the time
    it is true. Shown over the field they just edited until they dismiss it,
    because the alternative is what happened before: the consequence appearing
    only on a different page, phrased as an instruction the page they were on
    could not carry out.
  */
  const [notice, setNotice] = useState<string | null>(null);

  if (!isAdmin) return <>{children}</>;

  const isLines = Array.isArray(value);
  const raw = isLines ? value.join("\n") : value;

  const open = () => {
    setDraft(isLines ? "" : value);
    setLines(isLines ? [...value] : []);
    setFocusIndex(null);
    setEditing(true);
  };

  const save = async (payload: string) => {
    setSaving(true);
    setErrorMsg(null);
    const res = await updateStationFieldAction(stationId, field, payload);
    setSaving(false);
    if (res.error) {
      setErrorMsg(res.error);
      return;
    }
    setNotice(res.notice ?? null);
    setEditing(false);
    router.refresh();
  };

  if (editing && isLines) {
    return (
      <div className="flex flex-col gap-2 rounded-lg p-2.5" style={editorBoxStyle}>
        {errorMsg && <p className="text-[12px] text-red-600 m-0">{errorMsg}</p>}

        <div className="flex flex-col gap-1.5">
          {lines.map((text, i) => (
            <BulletRow
              key={i}
              index={i}
              text={text}
              focus={focusIndex === i}
              onChange={(next) => setLines(lines.map((l, idx) => (idx === i ? next : l)))}
              onRemove={() => setLines(lines.filter((_, idx) => idx !== i))}
              onSplit={(before, after) => {
                setLines([...lines.slice(0, i), before, after, ...lines.slice(i + 1)]);
                setFocusIndex(i + 1);
              }}
              onBackspaceEmpty={() => setLines(lines.filter((_, idx) => idx !== i))}
            />
          ))}
          {lines.length === 0 && (
            <p className="text-[12px] text-black/40 m-0 py-1">No items yet.</p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setLines([...lines, ""]);
              setFocusIndex(lines.length);
            }}
            className="px-2.5 py-1 rounded-md text-[12px] font-semibold"
            style={{ background: "rgba(0,0,0,0.06)", border: "none", cursor: "pointer" }}
          >
            + Add item
          </button>
          <span className="text-[11px]" style={{ color: "rgba(0,0,0,0.35)" }}>
            Enter starts a new item
          </span>
        </div>

        <SaveCancelRow
          saving={saving}
          onCancel={() => {
            setEditing(false);
            setErrorMsg(null);
          }}
          /*
            Joined back to newline-separated text, because that is what the
            action parses and what the admin form's textarea submits. The
            editor's shape is a presentation choice; the two doors into this
            column must keep writing the same thing. Blank rows are dropped
            server-side by the same filter either way, so an author who adds a
            row and changes their mind loses nothing.
          */
          onSave={() => void save(lines.join("\n"))}
        />
      </div>
    );
  }

  if (editing) {
    return (
      <div className="flex flex-col gap-2 rounded-lg p-2" style={editorBoxStyle}>
        {errorMsg && <p className="text-[12px] text-red-600 m-0">{errorMsg}</p>}
        <textarea
          autoFocus
          defaultValue={raw}
          onChange={(e) => setDraft(e.target.value)}
          rows={4}
          className="w-full px-2.5 py-2 rounded-md border border-black/10 text-[14px] bg-white outline-none focus:border-blue-500 transition"
          style={{ color: "#1a1a1a" }}
        />
        <SaveCancelRow
          saving={saving}
          onCancel={() => {
            setEditing(false);
            setErrorMsg(null);
          }}
          onSave={() => void save(draft || raw)}
        />
      </div>
    );
  }

  return (
    <div className="group relative">
      {notice && (
        <div
          className="mb-2 rounded-md px-2.5 py-2 text-[11.5px] leading-[1.5] flex items-start gap-2"
          style={{ background: "rgba(245,158,11,0.12)", color: "#92400E" }}
        >
          <span className="flex-1">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            title="Dismiss"
            style={{ background: "none", border: "none", color: "inherit", cursor: "pointer", fontSize: 14, lineHeight: 1 }}
          >
            ×
          </button>
        </div>
      )}
      {children}
      <PencilButton onClick={open} />
    </div>
  );
}

// ── Trainer Q&A pair editor ──────────────────────────────────────────────────

export type QAPair = { question: string; answer: string };

export function QAEditableField({ value, children }: { value: QAPair[]; children: ReactNode }) {
  const { isAdmin, stationId } = useContext(AdminEditContext);
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<QAPair[]>(value);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isAdmin) return <>{children}</>;

  if (!editing) {
    return (
      <div className="group relative">
        {children}
        <PencilButton
          onClick={() => {
            setRows(value);
            setEditing(true);
          }}
        />
      </div>
    );
  }

  const update = (i: number, patch: Partial<QAPair>) =>
    setRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const add = () => setRows([...rows, { question: "", answer: "" }]);
  const remove = (i: number) => setRows(rows.filter((_, idx) => idx !== i));

  return (
    <div className="flex flex-col gap-3 rounded-lg p-3" style={editorBoxStyle}>
      {errorMsg && <p className="text-[12px] text-red-600 m-0">{errorMsg}</p>}
      {rows.length === 0 && <p className="text-[12px] text-black/40 m-0">No questions yet.</p>}
      {rows.map((r, i) => (
        <div key={i} className="rounded-md p-2.5 bg-white border border-black/10 flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wide text-black/40">Q&amp;A #{i + 1}</span>
            <button
              type="button"
              onClick={() => remove(i)}
              className="text-[11px] font-medium text-red-600/70"
              style={{ background: "none", border: "none", cursor: "pointer" }}
            >
              Remove
            </button>
          </div>
          <input
            value={r.question}
            onChange={(e) => update(i, { question: e.target.value })}
            placeholder="Question"
            className="w-full px-2.5 py-1.5 rounded-md border border-black/10 text-[13px] outline-none focus:border-blue-500"
          />
          <textarea
            value={r.answer}
            onChange={(e) => update(i, { answer: e.target.value })}
            placeholder="Answer"
            rows={2}
            className="w-full px-2.5 py-1.5 rounded-md border border-black/10 text-[13px] outline-none focus:border-blue-500"
          />
        </div>
      ))}
      <button
        type="button"
        onClick={add}
        className="self-start px-3 py-1.5 rounded-md text-[12px] font-semibold"
        style={{ background: "rgba(0,0,0,0.06)", border: "none", cursor: "pointer" }}
      >
        + Add Q&amp;A
      </button>
      <SaveCancelRow
        saving={saving}
        onCancel={() => setEditing(false)}
        onSave={async () => {
          setSaving(true);
          setErrorMsg(null);
          const res = await updateStationFieldAction(stationId, "trainer_qa", JSON.stringify(rows));
          setSaving(false);
          if (res.error) {
            setErrorMsg(res.error);
            return;
          }
          setEditing(false);
          router.refresh();
        }}
      />
    </div>
  );
}
