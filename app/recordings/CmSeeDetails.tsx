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
 * The limitations note sits at the TOP of the dialog, before any of the
 * circles. That ordering is load-bearing. The band is awarded by weighing
 * the items, not by counting them, so a candidate can see four greens and a
 * Fail and reasonably conclude the arithmetic is broken. Reading why the
 * marking might not match their reasoning before they see the circles is
 * what makes the list legible instead of looking like a bug.
 */
export function CmSeeDetails({
  items,
  showLimitations,
}: {
  items: CmItem[];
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
                Clinical management, item by item
              </h2>

              {/*
                The same words that used to sit on the report itself, moved in
                here. It makes no claim about THIS consultation: every version
                that did was measured and was wrong often enough to matter.
                A static note cannot misfire, because it asserts nothing
                specific to assert wrongly.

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
