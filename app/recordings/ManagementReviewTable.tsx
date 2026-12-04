import type { ReviewRow } from "@/lib/management-review";

const DARK = "#333333";
const AMBER_TEXT = "#92400E";
const AMBER_BG = "rgba(245,158,11,0.09)";
const AMBER_LINE = "rgba(245,158,11,0.35)";

/**
 * Expected action against action taken, for items that were not done.
 *
 * IT ASSERTS NOTHING, and the note underneath says why in the product's own
 * voice: the AI cannot reliably tell when an alternative route is
 * acceptable, so it lists what it found and asks a human to decide. That
 * framing is not modesty, it is what makes the table safe — five earlier
 * designs tried to make the claim and the best of them was right about half
 * the time.
 *
 * NO CAP ON ROWS, on Brandon's call: if the candidate did not do it, it is
 * worth considering. On a ten-item marksheet where one item was done, six
 * rows is a long table and still the right answer.
 *
 * IT DISAPPEARS WHEN THE REVIEW COMES BACK. The table exists to prompt a
 * judgement; once a GP has made that judgement and sent their report, it has
 * been acted on and would only muddy what they concluded. See the
 * sent_to_candidate_at check at the call site.
 */
export function ManagementReviewTable({ rows }: { rows: ReviewRow[] }) {
  if (!rows.length) return null;

  return (
    <section
      className="rounded-2xl px-5 py-5 mb-5"
      style={{ background: AMBER_BG, border: `1px solid ${AMBER_LINE}` }}
      aria-labelledby="mgmt-review-heading"
    >
      <h2
        id="mgmt-review-heading"
        className="font-display font-extrabold text-[15px] mb-3"
        style={{ color: AMBER_TEXT }}
      >
        Management worth a second look
      </h2>

      {/* A real table, because it is tabular: two columns, read across. On a
          phone the grid collapses to stacked pairs with their own labels. */}
      <div className="overflow-hidden rounded-xl" style={{ border: `1px solid ${AMBER_LINE}` }}>
        <div
          className="hidden sm:grid grid-cols-2 gap-px text-[11px] font-bold uppercase tracking-[0.06em]"
          style={{ background: AMBER_LINE, color: "rgba(51,51,51,0.55)" }}
        >
          <div className="px-3 py-2" style={{ background: AMBER_BG }}>Expected action</div>
          <div className="px-3 py-2" style={{ background: AMBER_BG }}>Action taken</div>
        </div>

        {rows.map((r, i) => (
          <div
            key={i}
            className="grid grid-cols-1 sm:grid-cols-2 gap-px"
            style={{ background: AMBER_LINE }}
          >
            <div className="px-3 py-3" style={{ background: "#FFFDF8" }}>
              <span className="sm:hidden block text-[10px] font-bold uppercase tracking-[0.06em] mb-1" style={{ color: "rgba(51,51,51,0.45)" }}>
                Expected action
              </span>
              <span className="text-[13px] leading-[1.55]" style={{ color: DARK }}>{r.expected}</span>
            </div>
            <div className="px-3 py-3" style={{ background: "#FFFDF8" }}>
              <span className="sm:hidden block text-[10px] font-bold uppercase tracking-[0.06em] mb-1" style={{ color: "rgba(51,51,51,0.45)" }}>
                Action taken
              </span>
              <span className="text-[13px] leading-[1.55] italic" style={{ color: DARK }}>
                &ldquo;{r.taken}&rdquo;
              </span>
            </div>
          </div>
        ))}
      </div>

      <p className="text-[12.5px] leading-[1.65] mt-4 mb-0" style={{ color: "rgba(51,51,51,0.65)" }}>
        AI can struggle to tell when a candidate has taken an alternative route that is
        acceptable. The above are instances a human reviewer or examiner would consider,
        to see if they were appropriate. Please consider these. If you would like further
        detail, consider submitting this consultation for GP review.
      </p>
    </section>
  );
}
