"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CmItem } from "@/lib/cm-items";

const DARK = "#333333";

/*
  Traffic lights on the base colours of the report's own grade palette
  (GRADE_META in the page), so a green circle here is the green of a Pass
  badge two inches above it rather than a second colour language.
*/
const STATE_META: Record<CmItem["state"], { dot: string; label: string }> = {
  done: { dot: "#22C55E", label: "Done" },
  partial: { dot: "#F59E0B", label: "Partly done" },
  not_done: { dot: "#EF4444", label: "Not done" },
};

/**
 * The management list, with what the marker found for each item.
 *
 * Behind a link rather than on the page because the marksheet is already
 * visible to the candidate and most people should not need to open this. It
 * appears only on a fail, which is the one case where someone has a reason
 * to ask which item went against them.
 *
 * WHAT DECIDED IT COMES FIRST, and that is the whole point of this dialog.
 * The band is awarded by weighing the items, not by counting them, so a
 * candidate can see three greens, two ambers and one red and reasonably
 * conclude the arithmetic is broken. This file used to try to pre-empt that
 * with the static limitations note alone, and the note was not enough:
 * shown exactly that screen, the first person to look at it asked "mostly
 * green and orange and still a fail?". A general warning that marking can
 * be wrong does not answer "why did THIS fail".
 *
 * So the band pass's own sentence goes at the top. It is written by the
 * same pass that awards the band, from the item states and nothing else -
 * it has never seen the transcript - so it cannot contradict the dots below
 * it or the chip behind it. It was being written on every grading and
 * displayed on none: page.tsx used it only as a fallback for when the
 * comment came back empty, so the one line that explains the band appeared
 * only when the feedback was broken.
 *
 * THE BAND WAS CHECKED BEFORE THIS WAS BUILT, because showing the reason is
 * the wrong fix if the grade is wrong. Two measurements, 5 Dec 2026:
 *
 *   Fourteen synthetic item profiles through the production band pass on
 *   this station, four repeats each: all fourteen stable, and the weighting
 *   is real rather than arithmetic. Three profiles with IDENTICAL counts
 *   (3 done, 2 partly, 1 not done) split P/F purely on which item carried
 *   the omission. Missing the safety-net alone, with everything else done,
 *   is a Pass - so no single item is a hidden trapdoor. Repeated across
 *   eight other stations, the single omissions that fail on their own are
 *   consistently the urgent ones (a 2-week-wait referral, an urgent
 *   safeguarding referral, an urgent blood film) and never the follow-ups
 *   or the lifestyle advice.
 *
 *   A five-examiner panel banded the same profile blind: three F, two P,
 *   and all five called it borderline. F is the modal and the median human
 *   verdict, and both P voters recorded that they had considered F.
 *
 * The grade was right and the explanation was missing, which is why this is
 * a display change and not a marking one.
 */
export function CmSeeDetails({
  items,
  reason,
  showLimitations,
}: {
  items: CmItem[];
  /** The band pass's one sentence. Empty on gradings written before it was
   *  surfaced, and on any grading whose band pass came back without one. */
  reason?: string | null;
  showLimitations: boolean;
}) {
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  if (!items.length) return null;

  return (
    <>
      {/* Faint by intent: an offer, not a call to action. It sits under the
          comment as the last thing in the card. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-[11.5px] font-semibold mt-auto pt-2 self-start"
        style={{ background: "none", border: "none", padding: 0, color: "rgba(146,64,14,0.75)", cursor: "pointer" }}
      >
        See details
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 flex items-center justify-center z-[60] px-6 py-10 overflow-y-auto"
            style={{ background: "rgba(51,51,51,0.6)" }}
            onClick={() => setOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="cm-details-heading"
              className="w-full max-w-[560px] rounded-2xl p-6 my-auto"
              style={{ background: "white", boxShadow: "0 20px 60px rgba(51,51,51,0.3)" }}
              onClick={(e) => e.stopPropagation()}
            >
              <h2
                id="cm-details-heading"
                className="font-display font-extrabold text-[17px] mb-4"
                style={{ color: DARK }}
              >
                Clinical Management
              </h2>

              {/*
                The sentence that decided the band, before anything else in
                the dialog. Labelled as what decided the grade rather than as
                feedback, because the comment on the card is the feedback and
                these two have different jobs: the comment walks every item
                in marksheet order and credits what was done, which is
                exactly why it reads as paragraphs of credit followed by an
                unexplained Fail. This is the missing half of that.
              */}
              {!!reason?.trim() && (
                <section
                  className="rounded-xl px-4 py-3.5 mb-4"
                  style={{ background: "rgba(51,51,51,0.045)" }}
                >
                  <p
                    className="text-[10.5px] font-bold tracking-[0.07em] uppercase mb-1.5"
                    style={{ color: "rgba(51,51,51,0.45)" }}
                  >
                    What decided this grade
                  </p>
                  <p className="text-[12.5px] leading-[1.7] mb-0" style={{ color: "rgba(51,51,51,0.85)" }}>
                    {reason.trim()}
                  </p>
                </section>
              )}

              {/*
                The same words that used to sit on the report itself, moved in
                here. It makes no claim about THIS consultation: every version
                that did was measured and was wrong often enough to matter.
                A static note cannot misfire, because it asserts nothing
                specific to assert wrongly.

                It now sits BELOW the reason rather than at the top. Read in
                that order it says "here is what decided it, and you may
                still disagree"; the other way round it warned about marking
                in the abstract before the candidate had been told anything
                to disagree with.

                Hidden once the GP report has been sent — at that point the
                thing it asks the candidate to consider is no longer open to
                them. The circles below stay, because which item went against
                them is useful whether or not a GP has since looked.
              */}
              {showLimitations && (
                <section
                  className="rounded-xl px-4 py-4 mb-5"
                  style={{ background: "rgba(245,158,11,0.09)", border: "1px solid rgba(245,158,11,0.35)" }}
                >
                  <p className="text-[12.5px] leading-[1.7] mb-0" style={{ color: "rgba(51,51,51,0.8)" }}>
                    <strong style={{ color: "#92400E" }}>
                      There is often more than one reasonable way to manage a patient.
                    </strong>{" "}
                    AI marking may not always recognise a reasoned and sound alternative.
                    Look back at what you did and decide whether you&rsquo;d stand by your
                    reasoning. If you&rsquo;re unsure, consider sending this consultation for
                    GP review.
                  </p>
                </section>
              )}

              <ul className="flex flex-col gap-3 mb-5" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                {items.map((item) => {
                  const meta = STATE_META[item.state];
                  return (
                    <li key={item.index} className="flex items-start gap-3">
                      {/* aria-hidden on the dot and the state in text beside
                          the item, so the status is never colour-only. */}
                      <span
                        aria-hidden="true"
                        className="rounded-full shrink-0"
                        style={{ width: 10, height: 10, background: meta.dot, marginTop: 5 }}
                      />
                      <span className="flex flex-col gap-0.5">
                        <span className="text-[13px] leading-[1.55]" style={{ color: "rgba(51,51,51,0.85)" }}>
                          {item.text}
                        </span>
                        <span className="text-[11px] font-semibold" style={{ color: "rgba(51,51,51,0.45)" }}>
                          {meta.label}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>

              <button
                ref={closeRef}
                type="button"
                onClick={() => setOpen(false)}
                className="w-full rounded-lg py-2.5 text-[13px] font-semibold"
                style={{ background: "#F4F4F2", border: "none", color: DARK, cursor: "pointer" }}
              >
                Close
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
