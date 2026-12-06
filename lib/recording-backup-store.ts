/**
 * The on-device backup of a consultation, so a tab that dies does not take the
 * recording with it.
 *
 * Until now the audio existed in one place: an array in the tab that recorded
 * it. Close it, crash it, let the phone kill it, and a twelve-minute
 * consultation is gone with nothing anywhere to recover. The upload's own
 * failure path is covered by the save offer in the study room panel, but that
 * needs a living tab to offer anything. This is the case that one cannot
 * reach.
 *
 * WHAT THIS IS NOT. It is not a resume: nothing here re-uploads anything. The
 * recovery is deliberately human — the person is offered the file, they send
 * it to us, we put it in the bucket and re-run the consultation by hand. So a
 * survivor found on a later visit is handed to the SAME save offer the live
 * failure path uses, and no server round trip is involved in deciding that.
 *
 * THE RULES THAT MATTER, because this writes real people's voices to disk on
 * a machine we do not control:
 *
 *  - Every record is keyed by user id, and nothing is ever read back without
 *    matching it. On a shared practice computer the alternative is one
 *    trainee's browser offering another trainee's consultation.
 *  - It holds the owner of that browser's own microphone only. The recorder is
 *    built on the local getUserMedia stream and Daily's remote tracks are
 *    never fed to it, so this is not a copy of the two-sided consultation.
 *  - It expires. MAX_AGE_MS is the honest limit of a backup whose only purpose
 *    is to survive long enough for someone to notice a failure and ask us
 *    about it.
 *  - Deletion is best-effort by construction and must be treated that way. A
 *    browser is not a server: the only things that can remove these bytes are
 *    this code running in an open tab, the person clearing site data, and the
 *    browser's own eviction. A tab that never opens again keeps its record,
 *    and no promise should be made that says otherwise.
 *  - Nothing in here may throw into its caller. A backup that breaks the
 *    recording it exists to protect is worse than no backup.
 */

const DB_NAME = "sca-recording-backup";
const DB_VERSION = 1;
const STORE = "chunks";
const USER_TAKE_INDEX = "userId_recordingId";
const USER_INDEX = "userId";

/**
 * How long a backup is worth keeping.
 *
 * Twenty-four hours, and the number follows from how recovery actually works
 * here. An earlier design assumed the client would silently re-upload, which
 * would have pegged this to the server's give-up window (~35 minutes), after
 * which no gate would accept the bytes and anything still on disk would be
 * serving no purpose at all. Recovery is a conversation instead: they finish,
 * notice there is no mark, email us, and we ask them to send the file. That is
 * a same-day loop, not a same-hour one, and a backup that expired at 35
 * minutes would reliably be gone before the first reply.
 *
 * It is not longer than a day, because beyond that the person has either
 * raised it or decided not to, and the copy is pure exposure.
 */
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** The identity of a take, carried so a survivor can name its own file. */
export interface BackupTakeMeta {
  userId: string;
  recordingId: string;
  role: "doctor" | "patient";
  startedAt: number;
  stationNumber: number | null;
  stationTitle: string | null;
}

interface ChunkRecord extends BackupTakeMeta {
  key: string;
  seq: number;
  data: ArrayBuffer;
}

export function backupSupported(): boolean {
  return typeof indexedDB !== "undefined";
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (!backupSupported()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      // Private browsing on some engines throws here rather than failing the
      // request. Nothing to report: the feature is simply unavailable.
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "key" });
        // Reads are always "this user's takes" or "this user's one take";
        // there is deliberately no way to ask for a take without a user.
        store.createIndex(USER_INDEX, "userId", { unique: false });
        store.createIndex(USER_TAKE_INDEX, ["userId", "recordingId"], { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  }).catch(() => null);

  return dbPromise;
}

function tx(db: IDBDatabase, mode: IDBTransactionMode): IDBObjectStore {
  return db.transaction(STORE, mode).objectStore(STORE);
}

function done<T>(req: IDBRequest<T>): Promise<T | null> {
  return new Promise((resolve) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

/**
 * Keys sort lexically, so the sequence is zero-padded: without it chunk 10
 * sorts before chunk 2 and the assembled audio is shuffled into noise. Six
 * digits is ~11 days of one-second chunks, which the age sweep makes
 * unreachable long before it matters.
 */
function chunkKey(userId: string, recordingId: string, seq: number): string {
  return `${userId}|${recordingId}|${String(seq).padStart(6, "0")}`;
}

/** Append one recorder segment. Silent on every failure, including a full disk. */
export async function putChunk(meta: BackupTakeMeta, seq: number, blob: Blob): Promise<void> {
  try {
    const db = await openDb();
    if (!db) return;
    const data = await blob.arrayBuffer();
    const record: ChunkRecord = {
      ...meta,
      key: chunkKey(meta.userId, meta.recordingId, seq),
      seq,
      data,
    };
    await done(tx(db, "readwrite").put(record));
  } catch {
    /* A quota error mid-consultation must not surface. */
  }
}

/**
 * This user's surviving takes, newest first, as metadata only — the audio is
 * left on disk until something actually asks to assemble it.
 */
export async function listTakes(userId: string): Promise<BackupTakeMeta[]> {
  try {
    const db = await openDb();
    if (!db) return [];
    const rows = await done<ChunkRecord[]>(
      tx(db, "readonly").index(USER_INDEX).getAll(IDBKeyRange.only(userId)) as IDBRequest<ChunkRecord[]>
    );
    if (!rows?.length) return [];

    const byTake = new Map<string, BackupTakeMeta>();
    for (const r of rows) {
      // Belt and braces over the index: a read must never cross users.
      if (r.userId !== userId) continue;
      if (!byTake.has(r.recordingId)) {
        byTake.set(r.recordingId, {
          userId: r.userId,
          recordingId: r.recordingId,
          role: r.role,
          startedAt: r.startedAt,
          stationNumber: r.stationNumber,
          stationTitle: r.stationTitle,
        });
      }
    }
    return [...byTake.values()].sort((a, b) => b.startedAt - a.startedAt);
  } catch {
    return [];
  }
}

/**
 * Rebuild a take's audio. Returns null if the first chunk is missing: chunk 0
 * carries the WebM header, and without it the file decodes to nothing — far
 * better to offer no recording than one that cannot be played or transcribed.
 */
export async function assemble(userId: string, recordingId: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    if (!db) return null;
    const rows = await done<ChunkRecord[]>(
      tx(db, "readonly").index(USER_TAKE_INDEX).getAll(IDBKeyRange.only([userId, recordingId])) as IDBRequest<ChunkRecord[]>
    );
    if (!rows?.length) return null;

    const mine = rows.filter((r) => r.userId === userId).sort((a, b) => a.seq - b.seq);
    if (!mine.length || mine[0].seq !== 0) return null;

    const blob = new Blob(mine.map((r) => r.data), { type: "audio/webm" });
    return blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}

async function deleteWhere(predicate: (r: ChunkRecord) => boolean): Promise<number> {
  try {
    const db = await openDb();
    if (!db) return 0;
    const rows = await done<ChunkRecord[]>(tx(db, "readonly").getAll() as IDBRequest<ChunkRecord[]>);
    if (!rows?.length) return 0;

    const doomed = rows.filter(predicate).map((r) => r.key);
    if (!doomed.length) return 0;

    /*
      A fresh transaction, because the read one auto-committed the moment its
      getAll settled and the await returned. Awaiting the write's completion
      rather than just issuing the deletes matters at sign-out, where the
      caller tears the session down immediately afterwards — a promise that
      resolved before the transaction committed would let that race.
    */
    await new Promise<void>((resolve) => {
      const t = db.transaction(STORE, "readwrite");
      const store = t.objectStore(STORE);
      for (const key of doomed) store.delete(key);
      t.oncomplete = () => resolve();
      t.onerror = () => resolve();
      t.onabort = () => resolve();
    });
    return doomed.length;
  } catch {
    /* Deletion is best effort; the age sweep is the backstop. */
    return 0;
  }
}

export async function dropTake(userId: string, recordingId: string): Promise<number> {
  return deleteWhere((r) => r.userId === userId && r.recordingId === recordingId);
}

/** Everything of this user's EXCEPT the named take — used when a new take starts. */
export async function dropOtherTakes(userId: string, keepRecordingId: string): Promise<number> {
  return deleteWhere((r) => r.userId === userId && r.recordingId !== keepRecordingId);
}

export async function dropAllForUser(userId: string): Promise<number> {
  return deleteWhere((r) => r.userId === userId);
}

/** Switching the backup off, or signing out: nothing of anyone's is kept. */
export async function dropEverything(): Promise<number> {
  return deleteWhere(() => true);
}

/**
 * Expire old takes, and anything belonging to someone other than the person
 * now signed in.
 *
 * The second half is the shared-computer rule and it runs on sight, not on a
 * clock: if this browser is holding a take for a different account, the person
 * at the keyboard is not the one who recorded it and it should not be here.
 */
export async function sweep(currentUserId: string | null, now: number): Promise<number> {
  return deleteWhere(
    (r) => now - r.startedAt > MAX_AGE_MS || (!!currentUserId && r.userId !== currentUserId)
  );
}

/*
  The preference, and why it lives in localStorage rather than on the account.

  It is a statement about THIS device — "keep a copy here" — so it belongs to
  the browser making the copy, not to the person across all their machines.
  Someone who is happy for a backup on their own laptop has said nothing about
  the shared computer in the practice office.

  Default on. The backup exists to deliver the recording they asked us to make,
  so it is not consent being collected here; it is a control over something
  strictly necessary, and turning it off genuinely turns it off.
*/
const PREF_KEY = "sca_keep_audio_backup";

export function backupEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(PREF_KEY) !== "0";
  } catch {
    // Storage blocked entirely: there is nowhere to put a backup either.
    return false;
  }
}

/** Switching it off wipes what is already there — an off switch that leaves
 *  yesterday's consultation on disk is not an off switch. */
export async function setBackupEnabled(on: boolean): Promise<void> {
  try {
    window.localStorage.setItem(PREF_KEY, on ? "1" : "0");
  } catch {
    /* Nothing to do; backupEnabled() will read false and the feature is off. */
  }
  for (const l of prefListeners) l();
  if (!on) await dropEverything();
}

/*
  Subscription, so the checkbox can be read with useSyncExternalStore instead
  of copied into component state on mount. Besides satisfying React about
  setState-in-an-effect, it is the honest shape: the preference is external
  state shared by every tab on this browser, and `storage` events mean a tab
  where it was switched off does not sit there still showing it on.
*/
type PrefListener = () => void;
const prefListeners = new Set<PrefListener>();

export function subscribeBackupEnabled(listener: PrefListener): () => void {
  prefListeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === PREF_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    prefListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Server render: assume on, matching the stored default, so the first paint
 *  agrees with what the client is about to read and hydration is quiet. */
export function backupEnabledServerSnapshot(): boolean {
  return true;
}
