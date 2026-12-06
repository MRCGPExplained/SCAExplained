"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useStudyRoom, type ReviewStage } from "./study-room/context";
import { TranscribedDecisionModal } from "./TranscribedDecisionModal";
import { MarkingFailedModal } from "./MarkingFailedModal";
import { recordingFilename, saveDestinationHint } from "@/lib/save-recording";

const NAVY = "#1F2937";
const YELLOW = "#F6D44B";
const LIGHT_BG = "#F3F2FB";

function PhoneIcon({ color = "currentColor" }: { color?: string }) {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.362 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.338 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
    </svg>
  );
}

/**
 * The four stages a finished take passes through, in order. Everything before
 * "review" is work still in progress; "review" is the report being ready to
 * read, and is the only stage that goes anywhere.
 */
const REVIEW_STAGES: { key: ReviewStage; label: string }[] = [
  { key: "uploading", label: "Uploading" },
  { key: "transcribing", label: "Transcribing" },
  { key: "marking", label: "Marking" },
  { key: "review", label: "Review" },
];

function ReviewStageChip({
  stage,
  recordingId,
  onDismiss,
}: {
  stage: ReviewStage;
  recordingId: string | null;
  onDismiss: () => void;
}) {
  if (stage === "failed") {
    // Dismissable, because this can be wrong: a poll that lost the network
    // reports failure over a pipeline that went on to finish. The report is
    // still worth opening, so keep the link and let the chip be cleared.
    return (
      <span className="text-[10px] flex items-center gap-1.5" style={{ color: "#FCA5A5" }}>
        {recordingId ? (
          <Link
            href={`/recordings/${recordingId}`}
            style={{ color: "#FCA5A5", textDecoration: "underline", textUnderlineOffset: 2 }}
          >
            Marking failed: open anyway
          </Link>
        ) : (
          "Marking failed"
        )}
        <button
          onClick={onDismiss}
          title="Dismiss"
          style={{ background: "none", border: "none", color: "rgba(255,255,255,0.4)", cursor: "pointer", padding: 0, lineHeight: 1 }}
        >
          ✕
        </button>
      </span>
    );
  }

  if (stage === "decide") {
    // Deliberately not one of REVIEW_STAGES. The pipeline has not stalled
    // here, it has finished the free half and stopped to be asked: grading
    // costs a credit. A spinner would be claiming work is happening, and the
    // progress count would read 0/4 for a stage that is not progress.
    return (
      <span className="text-[10px] flex items-center gap-1.5" style={{ color: "#F6D44B" }}>
        <span style={{ fontSize: 11 }}>●</span>
        {/* Same tab, like the two report links above it. A new tab from
            inside a room is the thing a tester called confusing: you end up
            with two of them and the room is only live in one. Navigating
            here does not end the session — StudyRoomProvider is in the root
            layout — and the dock follows you with the clock and the way
            back. */}
        <Link
          href="/recordings"
          style={{ color: "#F6D44B", textDecoration: "underline", textUnderlineOffset: 2 }}
        >
          Transcribed: choose what to do
        </Link>
      </span>
    );
  }

  const index = REVIEW_STAGES.findIndex((s) => s.key === stage);
  const label = REVIEW_STAGES[index]?.label ?? "";
  const done = stage === "review";

  // Only the finished stage is a link — the earlier ones have nothing to open
  // yet, and a dead link that becomes live is worse than a label that becomes
  // one. The report page is readable by both candidates, not just the doctor.
  const body = (
    <>
      {done ? (
        <span style={{ fontSize: 11 }}>✓</span>
      ) : (
        <svg width="11" height="11" viewBox="0 0 18 18" fill="none" style={{ animation: "sr-spin 0.9s linear infinite" }}>
          {/* Kept with the element that uses it, as the other spinners in this
              codebase do — there is no shared keyframe stylesheet. */}
          <style>{`@keyframes sr-spin { to { transform: rotate(360deg) } }`}</style>
          <circle cx="9" cy="9" r="7" stroke="rgba(255,255,255,0.2)" strokeWidth="2.5" />
          <path d="M9 2a7 7 0 0 1 7 7" stroke="rgba(255,255,255,0.75)" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      )}
      {label}
      <span style={{ color: "rgba(255,255,255,0.3)" }}>
        {index + 1}/{REVIEW_STAGES.length}
      </span>
    </>
  );

  const className = "text-[10px] flex items-center gap-1.5";
  const color = done ? "rgba(134,239,172,0.9)" : "rgba(255,255,255,0.6)";

  return done && recordingId ? (
    <Link
      href={`/recordings/${recordingId}`}
      className={className}
      style={{ color, textDecoration: "underline", textUnderlineOffset: 2 }}
    >
      {body}
    </Link>
  ) : (
    <span className={className} style={{ color }}>
      {body}
    </span>
  );
}

/**
 * Presentational only. Every piece of session state lives in StudyRoomProvider,
 * which is mounted in the root layout and therefore survives navigation. This
 * panel remounts freely with the page; that is cheap now, because it holds
 * nothing but its own transient UI state. It renders in the station page's
 * sidebar, and inside StudyRoomDock everywhere else.
 */
export function StudyRoomPanel() {
  const {
    userId,
    room,
    participants,
    connectedIds,
    doctorUserId,
    patientUserId,
    myAssignedRole,
    rolesReady,
    sessionIdle,
    rolesSaving,
    iAmHost,
    loading,
    joinError,
    createRoom,
    joinRoom,
    leaveRoom,
    setRoles,
    removeParticipant,
    messages,
    sendChat: sendChatMessage,
    recordingState,
    recordingError,
    savableRecording,
    saveRecording,
    discardSavableRecording,
    reviewStage,
    reviewRecordingId,
    dismissReviewStage,
    myRecordingRole,
    reviewMineAsDoctor,
    reviewError,
    clearRecordingError,
    showStartWarning,
    confirmStart,
    cancelStart,
    stopRecording,
    dailyConnecting,
    callConnected,
    dailyReconnecting,
    callEnded,
    dailyFailed,
    debriefSecondsLeft,
    endDebrief,
    recentReportId,
    shareRecentReport,
    showScreenTip,
    dontShowScreenTip,
    setDontShowScreenTip,
    dismissScreenTip,
  } = useStudyRoom();

  // Transient UI state — safe to lose on navigation, so it stays local.
  const [chatInput, setChatInput] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [linkCopied, setLinkCopied] = useState(false);
  // Only "stop" remains: Leave is hidden while a session is running, so
  // there is no longer a leave-and-stop to confirm.
  const [stopConfirmMode, setStopConfirmMode] = useState<"stop" | null>(null);
  const chatContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Scroll only the chat pane itself — scrollIntoView would also drag the
    // whole page down to reveal it, since the panel usually sits below the fold.
    const el = chatContainerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // Thin wrappers so the markup below reads the same as before the split.
  const handleCreate = createRoom;
  const handleLeave = leaveRoom;
  const handleSetRoles = setRoles;
  const handleRemoveParticipant = removeParticipant;
  const handleStopRecording = stopRecording;
  const handleShareReport = shareRecentReport;
  const handleJoin = () => joinRoom(joinCode);
  const sendChat = () => { const t = chatInput; setChatInput(""); return sendChatMessage(t); };

  const hostName = participants.find((p) => p.isHost)?.displayName ?? "host";

  // ── Not in a room ──────────────────────────────────────────────────────────
  if (!room) {
    return (
      <div
        className="rounded-xl overflow-hidden"
        style={{ background: "white", border: "1px solid rgba(26,27,82,0.10)" }}
      >
        <div className="px-4 py-3" style={{ background: NAVY }}>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em]" style={{ color: "white" }}>
            Study Group
          </div>
          <div className="text-[10px] mt-0.5" style={{ color: "rgba(255,255,255,0.4)" }}>
            Practice with friends in real time
          </div>
        </div>

        <div className="p-4 flex flex-col gap-3">
          {joinError && (
            <div className="text-[12px] px-3 py-2 rounded-lg" style={{ background: "rgba(239,68,68,0.07)", color: "#B91C1C" }}>
              {joinError}
            </div>
          )}

          <button
            onClick={handleCreate}
            disabled={loading}
            className="w-full rounded-lg py-2.5 text-[13px] font-bold"
            style={{ background: NAVY, border: "none", color: "white", cursor: "pointer", opacity: loading ? 0.6 : 1 }}
          >
            Create Room
          </button>

          <div className="flex gap-1.5">
            <input
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              onKeyDown={(e) => e.key === "Enter" && handleJoin()}
              placeholder="Room code"
              maxLength={8}
              className="flex-1 rounded-md px-2.5 py-1.5 text-[12px]"
              style={{ border: "1px solid rgba(31,41,55,0.15)", color: NAVY, background: LIGHT_BG, outline: "none", fontFamily: "monospace" }}
            />
            <button
              onClick={handleJoin}
              disabled={loading || !joinCode.trim()}
              className="rounded-md px-3 py-1.5 text-[12px] font-bold"
              style={{ background: YELLOW, border: "none", color: NAVY, cursor: "pointer", opacity: loading ? 0.6 : 1 }}
            >
              Join
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── In a room ──────────────────────────────────────────────────────────────
  return (
    <>
    {/* The "Starting…" and "REC" dots below have always asked for this and
        never had it: the only @keyframes pulse in the app is defined locally
        inside the examiner review client, so both were rendering here as plain
        static circles. */}
    <style>{`@keyframes pulse { 0%,100% { opacity: 1 } 50% { opacity: 0.25 } }`}</style>
    <div data-study-panel className="rounded-xl overflow-hidden" style={{ border: "1px solid rgba(26,27,82,0.10)" }}>
      {/*
        Header. Wraps rather than overflowing: at panel widths this sits in on
        a phone, "Study Group" was breaking across two lines, "Call Connected"
        was splitting mid-phrase and the Leave button was being cut off at the
        right edge. The title holds its width, each status chip stays on one
        line, and the row drops to a second line when there is not room.
      */}
      <div
        className="px-3.5 py-3 flex items-center justify-between flex-wrap gap-x-3 gap-y-2"
        style={{ background: NAVY }}
      >
        <div className="shrink-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] whitespace-nowrap" style={{ color: "white" }}>
            Study Group
          </div>
          <div className="text-[10px] mt-0.5 whitespace-nowrap" style={{ color: "rgba(255,255,255,0.4)" }}>
            {iAmHost ? "You are navigating" : `${hostName} is navigating`}
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end min-w-0">
          {/*
            No Record button. The timer starts the session now: Start runs the
            three-minute preparation, then the voice call connects and the
            consultation records itself. This header only reports what is
            happening.
          */}
          {recordingState === "idle" && iAmHost && !rolesReady && (
            <span className="text-[10px]" style={{ color: "rgba(255,255,255,0.45)" }}>
              Set a doctor and a patient
            </span>
          )}
          {(recordingState === "recording" || recordingState === "starting") && (
            <div className="flex items-center gap-1.5">
              {recordingState === "starting" ? (
                <span className="flex items-center gap-1 text-[10px] whitespace-nowrap" style={{ color: "rgba(255,255,255,0.5)" }}>
                  <span style={{ display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: "rgba(255,255,255,0.4)", animation: "pulse 1.2s infinite" }} />
                  Starting…
                </span>
              ) : (
                <span className="flex items-center gap-1 text-[10px] whitespace-nowrap" style={{ color: "#FCA5A5" }}>
                  <span style={{ display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: "#ef4444", animation: "pulse 1.2s infinite" }} />
                  REC
                </span>
              )}
              {dailyConnecting && (
                <span className="flex items-center gap-1 text-[10px] whitespace-nowrap" style={{ color: "rgba(255,255,255,0.5)" }}>
                  <PhoneIcon color="rgba(255,255,255,0.5)" /> Connecting…
                </span>
              )}
              {callConnected && !dailyReconnecting && (
                <span className="flex items-center gap-1 text-[10px] whitespace-nowrap" style={{ color: "rgba(134,239,172,0.9)" }}>
                  <PhoneIcon color="rgba(134,239,172,0.9)" /> Call Connected
                </span>
              )}
              {callConnected && dailyReconnecting && (
                <span className="flex items-center gap-1 text-[10px] whitespace-nowrap" style={{ color: "#FCD34D" }}>
                  <PhoneIcon color="#FCD34D" /> Reconnecting…
                </span>
              )}
              {callEnded && !callConnected && !dailyConnecting && !dailyFailed && (
                <span className="flex items-center gap-1 text-[10px] whitespace-nowrap" style={{ color: "rgba(255,255,255,0.4)" }}>
                  <PhoneIcon color="rgba(255,255,255,0.4)" /> Call ended
                </span>
              )}
              {dailyFailed && !callConnected && (
                <span className="flex items-center gap-1 text-[10px] whitespace-nowrap" style={{ color: "rgba(255,255,255,0.4)" }}>
                  <PhoneIcon color="rgba(255,255,255,0.4)" /> Voice call off: connection failed
                </span>
              )}
              {iAmHost && recordingState === "recording" && (
                <button
                  onClick={() => setStopConfirmMode("stop")}
                  className="text-[10px] px-2 py-1 rounded shrink-0 whitespace-nowrap"
                  style={{ background: "rgba(239,68,68,0.25)", color: "#FCA5A5", border: "none", cursor: "pointer" }}
                >
                  Stop
                </button>
              )}
            </div>
          )}
          {/* The link is live for everyone. The report page admits the
              candidate, the patient and anyone still in the room, so all
              three can read what the marking said and talk about it. */}
          {reviewStage && <ReviewStageChip stage={reviewStage} recordingId={reviewRecordingId} onDismiss={dismissReviewStage} />}
          {debriefSecondsLeft !== null && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="flex items-center gap-1 text-[10px] whitespace-nowrap" style={{ color: "rgba(96,165,250,0.9)" }}>
                <PhoneIcon color="rgba(96,165,250,0.9)" /> Debrief: call closes in {Math.floor(debriefSecondsLeft / 60)}:{String(debriefSecondsLeft % 60).padStart(2, "0")}
              </span>
              <button
                onClick={endDebrief}
                className="text-[10px] px-2 py-1 rounded shrink-0 whitespace-nowrap"
                style={{ background: "rgba(239,68,68,0.15)", color: "#FCA5A5", border: "none", cursor: "pointer" }}
              >
                End Call Now
              </button>
            </div>
          )}
          {/*
            Only while nothing is running. During the preparation, the
            consultation and the debrief, Leave sat in the same red at the
            same size as the action that actually belongs to that moment, and
            during the debrief it did nearly the same job as End Call Now
            right beside it. Stop ends the take; End Call Now ends the call;
            Leave is for when there is no session to end.
          */}
          {sessionIdle && (
            <button
              onClick={handleLeave}
              className="text-[10px] px-2 py-1 rounded shrink-0 whitespace-nowrap"
              style={{ background: "rgba(239,68,68,0.15)", color: "#FCA5A5", border: "none", cursor: "pointer" }}
            >
              Leave
            </button>
          )}
        </div>
      </div>
      {recordingError && (
        <div className="px-3.5 py-2 text-[11px] flex items-center justify-between gap-3" style={{ background: "rgba(239,68,68,0.12)", color: "#FCA5A5" }}>
          <span>{recordingError}</span>
          {recordingState === "error" && iAmHost && (
            <button
              onClick={clearRecordingError}
              className="shrink-0 font-semibold"
              style={{ background: "none", border: "none", color: "#FCA5A5", textDecoration: "underline", cursor: "pointer" }}
            >
              Try Again
            </button>
          )}
        </div>
      )}

      {/*
        An upload failed and this browser still has the audio.

        Gated on nothing but that. Not on iAmHost, because the patient is the
        side that has failed both times and the only other control here is
        host-only; not on recordingState or reviewStage, because both are
        suppressed once the take is stale, and leaving the room or the host
        moving on to the next station makes it stale — the orderings where the
        recording survives in memory and nobody is currently being told.
      */}
      {savableRecording && (
        <div className="px-3.5 py-3 flex flex-col gap-2" style={{ background: "rgba(246,212,75,0.14)", borderBottom: "1px solid rgba(26,27,82,0.07)" }}>
          <div className="text-[11px] font-semibold" style={{ color: NAVY }}>
            This consultation didn&apos;t upload
          </div>
          <div className="text-[11px] leading-[1.5]" style={{ color: "rgba(26,27,82,0.65)" }}>
            The recording is still in this browser, but it will be gone if you
            close the tab. Save it now, then email it to us and we&apos;ll mark
            the consultation by hand. {saveDestinationHint()}
          </div>
          <div className="text-[10px] font-mono break-all" style={{ color: "rgba(26,27,82,0.45)" }}>
            {recordingFilename(savableRecording)}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => { void saveRecording(); }}
              className="text-[11px] px-2.5 py-1.5 rounded font-semibold shrink-0"
              style={{ background: NAVY, color: "white", border: "none", cursor: "pointer" }}
            >
              Save the recording
            </button>
            <button
              onClick={discardSavableRecording}
              className="text-[11px] shrink-0"
              style={{ background: "none", border: "none", color: "rgba(26,27,82,0.5)", textDecoration: "underline", cursor: "pointer" }}
            >
              Discard it
            </button>
          </div>
        </div>
      )}

      {/* Roles — anyone can set these while idle; locked once a session starts */}
      <div className="px-3.5 py-3 flex flex-col gap-2.5" style={{ background: "white", borderBottom: "1px solid rgba(26,27,82,0.07)" }}>
        {(["doctor", "patient"] as const).map((role) => {
          const currentId = role === "doctor" ? doctorUserId : patientUserId;
          const disconnected = !!currentId && connectedIds.size > 0 && !connectedIds.has(currentId);
          return (
            <div key={role} className="flex items-center gap-2.5">
              <label className="text-[11px] font-bold uppercase tracking-[0.06em] w-[58px] shrink-0" style={{ color: "rgba(26,27,82,0.5)" }}>
                {role === "doctor" ? "Doctor" : "Patient"}
              </label>
              <select
                value={currentId ?? ""}
                disabled={!sessionIdle || rolesSaving}
                onChange={(e) => {
                  const val = e.target.value || null;
                  if (role === "doctor") {
                    if (!val) return; // doctor is required (and is the host)
                    handleSetRoles(val, patientUserId === val ? null : patientUserId);
                  } else {
                    const nextDoctor = doctorUserId ?? userId;
                    if (!nextDoctor) return;
                    handleSetRoles(nextDoctor, val);
                  }
                }}
                className="flex-1 min-w-0 rounded-lg px-2.5 py-1.5 text-[12.5px]"
                style={{
                  border: "1.5px solid rgba(26,27,82,0.15)",
                  color: NAVY,
                  background: !sessionIdle ? "rgba(26,27,82,0.04)" : LIGHT_BG,
                  outline: "none",
                  fontFamily: "inherit",
                  cursor: !sessionIdle || rolesSaving ? "not-allowed" : "pointer",
                  opacity: !sessionIdle ? 0.7 : 1,
                }}
              >
                <option value="">None</option>
                {participants.map((p) => (
                  <option key={p.userId} value={p.userId} disabled={role === "doctor" && p.isGuest}>
                    {p.isSelf ? `You (${p.displayName})` : p.displayName}
                    {role === "doctor" && p.isGuest ? " (guest, can't be doctor)" : ""}
                  </option>
                ))}
              </select>
              {disconnected && (
                <span className="text-[10px] font-semibold shrink-0" style={{ color: "#B91C1C" }}>
                  disconnected
                </span>
              )}
            </div>
          );
        })}
        {!sessionIdle && (
          <p className="text-[10px]" style={{ color: "rgba(26,27,82,0.4)" }}>
            Roles are locked once the session starts. Reset the timer to change them.
          </p>
        )}
      </div>

      {/* Participants */}
      <div className="py-1.5 px-1.5" style={{ background: "white", borderBottom: "1px solid rgba(26,27,82,0.07)" }}>
        {participants.map((p) => {
          const role =
            p.userId === doctorUserId ? "Doctor" : p.userId === patientUserId ? "Patient" : null;
          const disconnected = connectedIds.size > 0 && !connectedIds.has(p.userId);
          const removable = iAmHost && !p.isSelf;
          return (
            <div
              key={p.userId}
              onContextMenu={
                removable
                  ? (e) => {
                      e.preventDefault();
                      handleRemoveParticipant(p.userId, p.displayName);
                    }
                  : undefined
              }
              title={removable ? "Right-click to remove from room" : undefined}
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg"
              style={{
                background: p.isHost
                  ? "rgba(246,212,75,0.15)"
                  : p.isSelf
                  ? "rgba(59,130,246,0.08)"
                  : "transparent",
                cursor: removable ? "context-menu" : undefined,
              }}
            >
              <div className="flex items-center gap-1 text-[12px] font-semibold" style={{ color: NAVY }}>
                {p.isSelf ? "You" : p.displayName}
                {role && (
                  <span className="text-[9px] px-1 py-0.5 rounded" style={{ background: "rgba(31,41,55,0.12)", color: "rgba(31,41,55,0.5)", fontWeight: 600 }}>
                    {role.toUpperCase()}
                  </span>
                )}
                {disconnected && (
                  <span className="text-[9px] font-semibold" style={{ color: "#B91C1C" }}>(disconnected)</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Chat */}
      <div className="p-3" style={{ background: LIGHT_BG }}>
        <div className="text-[10px] font-bold uppercase tracking-[0.08em] mb-2" style={{ color: "rgba(26,27,82,0.4)" }}>
          Chat
        </div>
        <div ref={chatContainerRef} className="max-h-[130px] overflow-y-auto flex flex-col gap-2 mb-2.5">
          {messages.map((msg) =>
            msg.from === "System" ? (
              <div key={msg.id} className="text-center py-0.5">
                <span className="text-[10.5px] italic" style={{ color: "rgba(26,27,82,0.38)" }}>
                  {msg.text}
                </span>
              </div>
            ) : (
              <div key={msg.id}>
                <div className="text-[10px] mb-0.5" style={{ color: "rgba(26,27,82,0.4)" }}>
                  <strong style={{ color: msg.fromSelf ? NAVY : "rgba(26,27,82,0.7)" }}>
                    {msg.fromSelf ? "You" : msg.from}
                  </strong>{" "}
                  · {msg.time}
                </div>
                <div className="text-[12px] leading-snug break-words" style={{ color: "rgba(26,27,82,0.8)" }}>
                  {msg.text.split(/(https?:\/\/\S+)/g).map((part, i) =>
                    /^https?:\/\//.test(part) ? (
                      <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline" style={{ color: "#2563EB", wordBreak: "break-all" }}>
                        {part}
                      </a>
                    ) : (
                      <span key={i}>{part}</span>
                    )
                  )}
                </div>
              </div>
            )
          )}
        </div>
        <div className="flex gap-1.5">
          <input
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && sendChat()}
            placeholder="Message or paste a link…"
            className="flex-1 rounded-lg px-3 py-1.5 text-[12px]"
            style={{ border: "1px solid rgba(26,27,82,0.15)", color: NAVY, background: "white", outline: "none", fontFamily: "inherit" }}
          />
          <button
            onClick={sendChat}
            className="rounded-lg px-3 py-1.5 text-[12px] font-bold"
            style={{ background: NAVY, border: "none", color: "white", cursor: "pointer" }}
          >
            →
          </button>
        </div>
      </div>

      {/* Room code / invite link */}
      <div
        className="flex items-center justify-between gap-2 flex-wrap px-3.5 py-2.5"
        style={{ background: "white", borderTop: "1px solid rgba(26,27,82,0.07)" }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] shrink-0" style={{ color: "rgba(26,27,82,0.4)" }}>Room code</span>
          <span className="font-mono font-bold text-[12px] tracking-[0.08em]" style={{ color: NAVY }}>
            {room.room_code}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard.writeText(`${window.location.origin}/room/${room.room_code}`);
            setLinkCopied(true);
            setTimeout(() => setLinkCopied(false), 2000);
          }}
          className="text-[11px] font-medium shrink-0"
          style={{ background: "none", border: "none", color: linkCopied ? "#166534" : "rgba(26,27,82,0.45)", cursor: "pointer", textDecoration: linkCopied ? "none" : "underline" }}
        >
          {linkCopied ? "Copied!" : "Copy link"}
        </button>
      </div>

    </div>

    {/*
      The decision a finished consultation waits on, asked where the
      consultation happened rather than on a page they have to find. Only
      the doctor is asked: they own the recording and the credits, and the
      server refuses anyone else. The partner sees the stage chip.

      Dismissing it is not losing it. The take sits in My Reviews with the
      same three choices for as long as they like, and grading still works
      later because the transcript outlives the audio.
    */}
    {/*
      Gated on reviewMineAsDoctor, not myRecordingRole. The latter describes
      the live take and is cleared when the debrief closes, so a transcription
      that took longer than the debrief used to find it null and show a chip
      instead of asking. The decision belongs to whoever recorded the take,
      however long the pipeline takes to get there.
    */}
    {reviewStage === "decide" && reviewRecordingId && reviewMineAsDoctor && (
      <TranscribedDecisionModal
        recordingId={reviewRecordingId}
        onClose={dismissReviewStage}
      />
    )}

    {/* Why it failed, rather than only that it did. Same audience as the
        decision modal: whoever recorded the take as doctor. */}
    {reviewStage === "failed" && reviewMineAsDoctor && (
      <MarkingFailedModal reason={reviewError} onClose={dismissReviewStage} />
    )}

    {showStartWarning && (
      <div
        className="fixed inset-0 flex items-center justify-center z-50 px-6"
        style={{ background: "rgba(26,27,82,0.55)" }}
      >
        <div
          className="w-full max-w-[400px] rounded-2xl p-6"
          style={{ background: "white", boxShadow: "0 20px 60px rgba(26,27,82,0.25)" }}
        >
          <div className="flex items-center gap-2 mb-3">
            <span style={{ fontSize: 20 }}>⚠️</span>
            <h2 className="font-display font-bold text-[15px]" style={{ color: NAVY }}>
              Before you start
            </h2>
          </div>
          <ul className="flex flex-col gap-2.5 mb-6 text-[13px]" style={{ color: "rgba(26,27,82,0.7)" }}>
            <li>• You get <strong>3 minutes</strong> to read the case, then the voice call connects on its own.</li>
            <li>• Recording and transcription start the moment it connects. There is nothing else to press.</li>
            <li>• Recording and transcription are free. Nothing is spent by starting.</li>
            <li>• The consultation runs for a fixed <strong>12 minutes</strong> and cannot be paused or reset.</li>
            <li>• Recording stops automatically at the 12-minute mark.</li>
            <li>• Afterwards you choose what to do with the transcript: AI grading, GP review, or discard. Only the first two spend anything.</li>
          </ul>

          <div className="flex gap-2.5">
            <button
              onClick={cancelStart}
              className="flex-1 rounded-lg py-2.5 text-[13px] font-semibold"
              style={{ background: LIGHT_BG, border: "none", color: NAVY, cursor: "pointer" }}
            >
              Back
            </button>
            <button
              onClick={confirmStart}
              className="flex-1 rounded-lg py-2.5 text-[13px] font-bold"
              style={{ background: "#B91C1C", border: "none", color: "white", cursor: "pointer" }}
            >
              I Understand, Start Preparation
            </button>
          </div>
        </div>
      </div>
    )}

    {/* Screen-timeout tip — shown once to the assigned doctor/patient on mobile */}
    {showScreenTip && (
      <div className="fixed inset-0 flex items-center justify-center z-50 px-6" style={{ background: "rgba(26,27,82,0.55)" }}>
        <div className="w-full max-w-[400px] rounded-2xl p-6" style={{ background: "white", boxShadow: "0 20px 60px rgba(26,27,82,0.25)" }}>
          <div className="flex items-center gap-2 mb-3">
            <span style={{ fontSize: 20 }}>📱</span>
            <h2 className="font-display font-bold text-[15px]" style={{ color: NAVY }}>
              You&apos;re the {myAssignedRole === "doctor" ? "Doctor" : "Patient"} for this consultation
            </h2>
          </div>
          <p className="text-[13px] mb-4 leading-snug" style={{ color: "rgba(26,27,82,0.7)" }}>
            Set your device&apos;s screen timeout to <strong>20 minutes or more</strong> so it doesn&apos;t
            lock or go to sleep during the consultation. If the screen sleeps, the recording and timer can
            be interrupted.
          </p>
          <label className="flex items-center gap-2 mb-5 text-[12.5px]" style={{ color: "rgba(26,27,82,0.6)", cursor: "pointer" }}>
            <input type="checkbox" checked={dontShowScreenTip} onChange={(e) => setDontShowScreenTip(e.target.checked)} />
            Don&apos;t show me this message again
          </label>
          <button
            onClick={dismissScreenTip}
            className="w-full rounded-lg py-2.5 text-[13px] font-bold"
            style={{ background: NAVY, border: "none", color: "white", cursor: "pointer" }}
          >
            Got it
          </button>
        </div>
      </div>
    )}

    {/* Stop / leave-during-recording confirmation */}
    {stopConfirmMode && (
      <div
        className="fixed inset-0 flex items-center justify-center z-50 px-6"
        style={{ background: "rgba(26,27,82,0.55)" }}
      >
        <div
          className="w-full max-w-[400px] rounded-2xl p-6"
          style={{ background: "white", boxShadow: "0 20px 60px rgba(26,27,82,0.25)" }}
        >
          <div className="flex items-center gap-2 mb-3">
            <span style={{ fontSize: 20 }}>⚠️</span>
            <h2 className="font-display font-bold text-[15px]" style={{ color: NAVY }}>
              Stop recording now?
            </h2>
          </div>
          <p className="text-[13px] mb-6 leading-snug" style={{ color: "rgba(26,27,82,0.7)" }}>
            If you stop now, the consultation ends early and only what&apos;s been recorded so far will be transcribed and AI-reviewed.
          </p>

          <div className="flex gap-2.5">
            <button
              onClick={() => setStopConfirmMode(null)}
              className="flex-1 rounded-lg py-2.5 text-[13px] font-semibold"
              style={{ background: LIGHT_BG, border: "none", color: NAVY, cursor: "pointer" }}
            >
              Cancel
            </button>
            <button
              onClick={() => {
                setStopConfirmMode(null);
                handleStopRecording();
              }}
              className="flex-1 rounded-lg py-2.5 text-[13px] font-bold"
              style={{ background: "#B91C1C", border: "none", color: "white", cursor: "pointer" }}
            >
              Stop Recording
            </button>
          </div>
        </div>
      </div>
    )}

    {/* Share Most Recent Report */}
    {recentReportId && (
      <div className="flex justify-center pt-1">
        <button
          onClick={handleShareReport}
          style={{
            background: "none",
            border: "none",
            cursor: "pointer",
            fontSize: 10,
            letterSpacing: "0.07em",
            textTransform: "uppercase",
            color: "rgba(26,27,82,0.28)",
            fontFamily: "inherit",
            fontWeight: 600,
            padding: 0,
          }}
        >
          Share Most Recent Report
        </button>
      </div>
    )}

    </>
  );
}
