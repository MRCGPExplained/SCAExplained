"use client";

/**
 * The switch for the on-device recording backup.
 *
 * Deliberately the quietest thing in the sidebar. It is on by default and it
 * is doing something the person asked for — keeping the consultation they are
 * about to record long enough to survive a failed upload — so it should read
 * as a setting they can find, not a decision being pressed on them.
 *
 * Unticking asks once, because the cost of switching it off is invisible
 * until the day it matters and nobody would connect the two. Once. Both
 * buttons plain, both right there, and "Turn it off" actually turns it off:
 * the point of an opt-out is that it is simple to exercise, and a control
 * that argues twice is not one.
 */

import { useState, useSyncExternalStore } from "react";
import {
  backupEnabled,
  backupEnabledServerSnapshot,
  setBackupEnabled,
  subscribeBackupEnabled,
} from "@/lib/recording-backup-store";

const NAVY = "#1F2937";

export function BackupAudioToggle() {
  /*
    Read through useSyncExternalStore rather than copied into state on mount.
    The preference is external to React and shared by every tab on this
    browser, so a tab where it was switched off would otherwise sit there
    still showing it ticked.
  */
  const on = useSyncExternalStore(subscribeBackupEnabled, backupEnabled, backupEnabledServerSnapshot);
  const [asking, setAsking] = useState(false);

  function onChange(next: boolean) {
    if (!next) {
      setAsking(true);
      return;
    }
    void setBackupEnabled(true);
  }

  function turnOff() {
    setAsking(false);
    void setBackupEnabled(false);
  }

  return (
    <div className="px-1 pt-2">
      <label className="flex items-start gap-1.5 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-[1px] shrink-0"
          style={{ width: 11, height: 11, accentColor: NAVY, cursor: "pointer" }}
        />
        <span className="text-[10px] leading-[1.4]" style={{ color: "rgba(26,27,82,0.38)" }}>
          Store my audio on my device
        </span>
      </label>

      {asking && (
        <div
          className="mt-2 rounded-lg p-2.5 flex flex-col gap-2"
          style={{ background: "rgba(246,212,75,0.16)", border: "1px solid rgba(26,27,82,0.08)" }}
        >
          <div className="text-[11px] font-semibold" style={{ color: NAVY }}>
            Keep the backup on?
          </div>
          <div className="text-[10px] leading-[1.5]" style={{ color: "rgba(26,27,82,0.6)" }}>
            If an upload ever fails, this backup is the only copy of your
            consultation &mdash; without it there is nothing to recover and
            nothing we can mark. It holds only your own microphone, it never
            leaves your device unless you send it to us, and it is deleted as
            soon as a recording uploads.
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setAsking(false)}
              className="text-[10px] px-2 py-1 rounded font-semibold shrink-0"
              style={{ background: NAVY, color: "white", border: "none", cursor: "pointer" }}
            >
              Keep it on
            </button>
            <button
              onClick={turnOff}
              className="text-[10px] shrink-0"
              style={{ background: "none", border: "none", color: "rgba(26,27,82,0.5)", textDecoration: "underline", cursor: "pointer" }}
            >
              Turn it off
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
