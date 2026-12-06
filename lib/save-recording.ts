/**
 * Handing a consultation recording to the person whose browser holds it.
 *
 * When an upload fails, the audio is still in that tab and nowhere else. The
 * recovery is deliberately human: they save the file, contact us, send it, and
 * we put it in the bucket and re-run the consultation ourselves. This module
 * is the "save the file" half.
 *
 * WHY THERE IS NO "SAVES TO Documents/SCAFOCUS" OPTION. A web page cannot
 * choose where a download lands — that is the whole point of the download
 * folder, and no browser lets a site write outside it unprompted. What IS
 * available, on Chromium desktop only, is the native save dialog: we can open
 * it already pointing at Documents with the filename filled in, so saving into
 * a folder they made themselves is one click. Everywhere else the file goes to
 * the browser's download folder under the right name, or — on iPad, where the
 * browser's own storage is unreachable through the Files app — to the share
 * sheet, which is the only route off the device at all.
 *
 * A standing write permission to a user folder was considered and rejected.
 * showDirectoryPicker can be remembered across sessions, which would make
 * repeat saves zero-click, but it means holding write access to somebody's
 * Documents folder for a thing that has happened twice in 82 recordings. One
 * dialog is the right trade.
 */

/** What the filename needs to identify a take, and nothing beyond it. */
export interface SavableTake {
  startedAt: number;
  stationNumber: number | null;
  stationTitle: string | null;
  role: "doctor" | "patient";
  recordingId: string;
}

/**
 * A take being offered back, and the two things the offer has to say about it
 * that the filename does not.
 *
 * Kept separate from SavableTake because that type is the filename contract and
 * nothing else. These two drive copy, and both were wrong before they existed:
 * the offer told everyone their recording would be gone if they closed the tab
 * — untrue the moment the device backup shipped, and self-refuting on a take
 * that reached the screen BY surviving a closed tab — and a half consultation
 * was handed over with nothing marking it short.
 */
export interface SavableOffer extends SavableTake {
  /** A copy is on disk, so closing the tab does not lose it. */
  onDisk: boolean;
  /** Known-short, or not known-whole: the recorder never signed off on it. */
  partial: boolean;
}

export type SaveOutcome = "saved" | "cancelled" | "empty" | "failed";

/**
 * Characters Windows forbids outright, plus the ones that break a path on
 * macOS. Measured 6 Dec 2026: 0 of 246 station titles contain any of them, so
 * this is insurance against a title authored later rather than a live problem.
 * Trailing dots and spaces go too — Windows silently strips them, which turns
 * a saved file into one the person cannot find by the name they were shown.
 */
function safeForFilename(s: string): string {
  return s
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
}

const two = (n: number) => String(n).padStart(2, "0");

/**
 * `261206 - 1732 - 144 - Chest pain on exertion.webm`
 *
 * Local time, because it is read by the person who recorded it and has to match
 * their memory of when they sat down. The time is the start of the
 * consultation, not the moment of the failure — those are twelve minutes apart
 * and the first is the one that identifies the session.
 */
export function recordingFilename(take: SavableTake): string {
  const d = new Date(take.startedAt);
  const stamp = `${two(d.getFullYear() % 100)}${two(d.getMonth() + 1)}${two(d.getDate())}`;
  const time = `${two(d.getHours())}${two(d.getMinutes())}`;

  const parts = [stamp, time];
  // A take whose station is unknown still has to produce a findable name, so
  // the id stands in rather than leaving a gap where the number should be.
  parts.push(take.stationNumber === null ? take.recordingId.slice(0, 8) : String(take.stationNumber));
  if (take.stationTitle) parts.push(safeForFilename(take.stationTitle));

  return `${parts.join(" - ")}.webm`;
}

/** Chromium desktop. Not Safari on any platform, not Firefox, not iOS. */
function hasSavePicker(): boolean {
  return typeof window !== "undefined" && "showSaveFilePicker" in window;
}

interface SaveFilePickerWindow {
  showSaveFilePicker(opts: {
    suggestedName?: string;
    startIn?: string;
    types?: { description: string; accept: Record<string, string[]> }[];
  }): Promise<{
    createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
  }>;
}

/**
 * Save `blob` as the take's file, by the best route this browser offers.
 *
 * Returns "cancelled" rather than "failed" when the person backs out of the
 * dialog or the share sheet, so the caller can leave the offer on screen
 * instead of reporting an error at someone who simply changed their mind.
 */
export async function saveRecordingFile(blob: Blob, take: SavableTake): Promise<SaveOutcome> {
  // A zero-byte file looks like a recording and is not one; support would spend
  // the conversation trying to transcribe silence.
  if (blob.size === 0) return "empty";

  const filename = recordingFilename(take);

  // 1. Chromium desktop: the native save dialog, opened at Documents with the
  //    name filled in. The closest a browser can get to "save it in my
  //    SCAFOCUS folder".
  if (hasSavePicker()) {
    try {
      const handle = await (window as unknown as SaveFilePickerWindow).showSaveFilePicker({
        suggestedName: filename,
        startIn: "documents",
        types: [{ description: "Consultation recording", accept: { "audio/webm": [".webm"] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return "saved";
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return "cancelled";
      // Fall through. A picker that throws for any other reason (a managed
      // policy, a sandboxed iframe) should not cost them the recording when an
      // ordinary download would still work.
    }
  }

  // 2. iPad and iPhone: the share sheet. Not a nicety — iOS sandboxes the
  //    browser's container, so this is the only way the bytes leave the device.
  const file = new File([blob], filename, { type: "audio/webm" });
  if (typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return "saved";
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return "cancelled";
    }
  }

  // 3. Everything else: the download folder, under the right name.
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Not revoked immediately: doing so before the browser has begun reading
    // the blob cancels the download in some engines.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return "saved";
  } catch {
    return "failed";
  }
}

/**
 * Where the file lands, for the message shown after saving. Deliberately vague
 * where the platform is vague: naming a folder the browser did not actually
 * use is worse than saying "your downloads".
 */
export function saveDestinationHint(): string {
  if (hasSavePicker()) return "You'll be asked where to put it.";
  if (typeof navigator !== "undefined" && navigator.canShare?.({ files: [] })) {
    return "Your device will ask what to do with it — “Save to Files” keeps it.";
  }
  return "It'll go to your downloads folder.";
}
