import type { Equivalence } from "@/lib/equivalence";

const DARK = "#333333";
const AMBER_TEXT = "#92400E";
const AMBER_BG = "rgba(245,158,11,0.09)";
const AMBER_LINE = "rgba(245,158,11,0.35)";

/**
 * Where the candidate took a different route, under the three domain cards.
 *
 * IT SAYS, PLAINLY, THAT THE GRADE HAS NOT CHANGED. Everything about this
 * feature was redesigned around not moving the grade, and a box that leaves
 * that ambiguous invites exactly the misreading the redesign was meant to
 * avoid — a candidate deciding their fail was overturned, or a reviewer
 * assuming the AI already made the call.
 *
 * Amber rather than green or red on purpose. Green would read as credit
 * awarded, which it is not; red as another fault, which it also is not. This
 * is the colour of "a human should look at this", which is what it is.
 *
 * Safety-critical items never reach here — lib/equivalence.ts excludes them
 * before asking, because a reassuring note under a missed red flag is the
 * one thing this box must never print.
 */
export function EquivalenceNote({
  items,
  isDoctor,
}: {
  items: Equivalence[];
  isDoctor: boolean;
}) {
  if (!items.length) return null;

  return (
    <section
      className="rounded-2xl px-5 py-5 mb-5"
      style={{ background: AMBER_BG, border: `1px solid ${AMBER_LINE}` }}
      aria-label="Management worth a second look"
    >
      <h2 className="font-display font-extrabold text-[15px] mb-1.5" style={{ color: AMBER_TEXT }}>
        Worth a second look at your management
      </h2>
      <p className="text-[13px] leading-[1.6] mb-4" style={{ color: "rgba(51,51,51,0.72)" }}>
        The marksheet for this case describes one good way to manage it.{" "}
        {isDoctor ? "You" : "The candidate"} approached{" "}
        {items.length === 1 ? "one thing" : `${items.length} things`} differently:
      </p>

      <ol className="list-none p-0 m-0">
        {items.map((it, i) => (
          <li
            key={i}
            className="mb-4 last:mb-0 pl-4"
            style={{ borderLeft: `2px solid ${AMBER_LINE}` }}
          >
            <p className="text-[11px] font-bold uppercase tracking-[0.06em] mb-1 mt-0" style={{ color: "rgba(51,51,51,0.45)" }}>
              Expected
            </p>
            <p className="text-[13.5px] leading-[1.55] mb-2 mt-0" style={{ color: DARK }}>
              {it.expected}
            </p>
            <p className="text-[11px] font-bold uppercase tracking-[0.06em] mb-1 mt-0" style={{ color: "rgba(51,51,51,0.45)" }}>
              {isDoctor ? "What you did" : "What the candidate did"}
            </p>
            <p className="text-[13.5px] leading-[1.55] mb-1 mt-0 italic" style={{ color: DARK }}>
              &ldquo;{it.did}&rdquo;
            </p>
            {it.serves && (
              <p className="text-[12.5px] leading-[1.55] m-0" style={{ color: "rgba(51,51,51,0.6)" }}>
                {it.serves}
              </p>
            )}
          </li>
        ))}
      </ol>

      <p
        className="text-[12.5px] leading-[1.6] mt-4 mb-0 pt-3"
        style={{ color: "rgba(51,51,51,0.6)", borderTop: `1px solid ${AMBER_LINE}` }}
      >
        There is often more than one safe way to manage a case.{" "}
        <strong style={{ color: AMBER_TEXT }}>This has not changed the grade above.</strong>{" "}
        {isDoctor
          ? "A GP reviewer can take these into account if you send this consultation for review."
          : "Worth weighing before you confirm the Clinical Management grade."}
      </p>
    </section>
  );
}
