"use client";

/**
 * The offer to save a consultation this browser still has and our servers do
 * not.
 *
 * WHY IT IS ITS OWN COMPONENT, mounted beside the dock rather than inside the
 * study room panel. It lived in that panel until 6 Dec, below the panel's own
 * `if (!room)` early return — and the dock, the only other place the room has
 * any representation, returns null without a room too. So the offer could only
 * ever render while a live room existed.
 *
 * That excluded the one case the whole device backup was built for. When a tab
 * dies, the room goes with it: the id is held in sessionStorage, which is
 * per-tab, so a reopened tab has no room to restore. The recovery effect would
 * read the chunks off the disk, assemble them, set the offer — and nothing
 * would appear on screen. The audio was rescued and then never handed over,
 * which is indistinguishable, to the person who recorded it, from having lost
 * it. Starting a fresh take would then clear it.
 *
 * So it is gated on one thing: that there is something to offer. Not on a
 * room, not on a station page, not on being the host — the patient is the side
 * that has actually failed, both times it has happened. Fixed rather than in
 * the sidebar for the same reason: after a failure or a dead tab the person is
 * very often not on the station any more, and this has to follow them.
 */

import { useStudyRoom } from "./context";
import { recordingFilename, saveDestinationHint } from "@/lib/save-recording";

const NAVY = "#1F2937";

/**
 * The dock's bar height, duplicated rather than imported.
 *
 * Importing it would pull StudyRoomDock — and the timer that ticks inside it —
 * into every page that mounts this card, which is all of them. The number is
 * a layout fact about a fixed bar; if it ever changes, this card sitting 44px
 * too high is a cosmetic wrong, where sitting on top of the bar hides the only
 * way out of a study room.
 */
const DOCK_BAR_HEIGHT = 44;

export function SavedRecordingOffer() {
  const { savableRecording, saveRecording, discardSavableRecording, room } = useStudyRoom();

  if (!savableRecording) return null;

  const { onDisk, partial } = savableRecording;

  /*
    Clear of the dock. The dock is a fixed bar pinned to the bottom of every
    page outside a station while a room is live, and its only two controls —
    "Return to station" and the Study group toggle — sit in it. A card pinned
    16px from the bottom lands squarely on them, so someone who had just lost a
    recording also lost the way back to the session.
  */
  const bottom = room ? DOCK_BAR_HEIGHT + 12 : 16;

  return (
    <div
      className="fixed rounded-xl overflow-hidden flex flex-col gap-2 px-4 py-3.5"
      style={{
        right: 16,
        bottom,
        width: 300,
        maxWidth: "calc(100vw - 32px)",
        // A short viewport — a laptop in landscape, a phone with the keyboard
        // up — otherwise pushes the card up over the navbar, which is the one
        // place it must not cover: Login and the case list are how someone
        // gets back to anything.
        maxHeight: "calc(100vh - 100px)",
        overflowY: "auto",
        zIndex: 60,
        background: "#FFFDF4",
        border: "1px solid rgba(26,27,82,0.14)",
        boxShadow: "0 8px 28px rgba(26,27,82,0.16)",
      }}
    >
      <div className="text-[11px] font-semibold" style={{ color: NAVY }}>
        This consultation didn&apos;t upload
      </div>

      <div className="text-[11px] leading-[1.5]" style={{ color: "rgba(26,27,82,0.65)" }}>
        {/*
          Branched on where the audio actually is, because the single sentence
          this replaces said the recording "will be gone if you close the tab"
          — written when the chunks really were memory-only, left unchanged
          when the device backup shipped, and self-refuting on a take that
          reached this screen BY surviving a closed tab. A false deadline on a
          decision this size is worse than no deadline.

          Not read from the preference at render time: it can be switched off
          after a take was already backed up, and a recovered take is on disk
          whatever the box currently says.
        */}
        {onDisk
          ? "The recording is saved on this device, so closing the tab won't lose it."
          : "The recording is still in this browser, but it will be gone if you close the tab."}{" "}
        Save it, then email it to us and we&apos;ll mark the consultation by
        hand. {saveDestinationHint()}
      </div>

      {/*
        Said plainly, because the alternative is worse than an awkward sentence.
        A take whose tab died at minute six assembles and plays perfectly; the
        grading pipeline's only completeness check is a 15-word floor on the
        transcript, which catches silence, not half a consultation. Unmarked,
        it would be transcribed, graded and scored as though it were the whole
        thing, and the trainee would carry the mark.
      */}
      {partial && (
        <div
          className="text-[10px] leading-[1.5] rounded px-2 py-1.5"
          style={{ background: "rgba(239,68,68,0.10)", color: "#9B2C2C" }}
        >
          This copy may be incomplete &mdash; the recording was cut short rather
          than stopped. Send it anyway and say so; we will tell you how much of
          the consultation is there before anything is marked.
        </div>
      )}

      <div className="text-[10px] font-mono break-all" style={{ color: "rgba(26,27,82,0.45)" }}>
        {recordingFilename(savableRecording)}
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={() => {
            void saveRecording();
          }}
          className="text-[11px] px-2.5 py-1.5 rounded font-semibold shrink-0"
          style={{ background: NAVY, color: "white", border: "none", cursor: "pointer" }}
        >
          Save the recording
        </button>
        <button
          onClick={discardSavableRecording}
          className="text-[11px] shrink-0"
          style={{
            background: "none",
            border: "none",
            color: "rgba(26,27,82,0.5)",
            textDecoration: "underline",
            cursor: "pointer",
          }}
        >
          Discard it
        </button>
      </div>
    </div>
  );
}
