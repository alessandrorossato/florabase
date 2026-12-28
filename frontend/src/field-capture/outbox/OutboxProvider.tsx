import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { activeCsrfToken, ApiError } from "../../auth/api";
import { useAuth } from "../../auth/context";
import { getT } from "../../i18n";
import { offlineActionsCatalog } from "../../i18n/catalogs/offlineActions";
import { useServerCapability } from "../../mobile/capabilities";
import { answered, isFinalRefusal } from "../../offline-actions/answers";
import {
  readOfflineActionByKey,
  type OfflineAction,
} from "../../offline-actions/api";
import { dependentLaterMoves } from "../../offline-actions/moveOrder";
import {
  newActionEntry,
  saveAction as saveActionNow,
  type SaveActionInput,
  type SavedAction,
} from "../../offline-actions/save";
import {
  cleanupCapturedPhotoIfNative,
  SUPPORTED_IMAGE_MIME_TYPES,
  type SupportedImageMimeType,
} from "../../photos/imageValidation";
import { newIdempotencyKey } from "../api";
import {
  FieldOutboxContext,
  OUTBOX_RESUME_EVENT,
  type EnqueueCaptureInput,
  type EnqueueDraftInput,
  type ActionOutcome,
  type OutboxContextValue,
  type UpdateOutboxEntryInput,
} from "./context";
import {
  deleteOutboxEntry,
  enqueueOutboxEntry,
  getOutboxEntry,
  getOutboxPhotoBlob,
  listOutboxEntries,
  materializePhotoBlob,
  OutboxUnavailableError,
  pruneSentEntriesForScope,
  recoverStuckSendingEntries,
  updateOutboxEntry,
  withdrawOutboxEntry,
} from "./db";
import { extractApiDetail, nextAttemptMs } from "./failures";
import { notifyOutboxChanged, subscribeOutboxChanges } from "./lock";
import { flushFieldOutbox } from "./sender";
import {
  isHeld,
  isWaitingStatus,
  makeScopeKey,
  resolveCurrentServerUrl,
  type ActionOutboxEntry,
  type CaptureOutboxEntry,
  type DraftOutboxEntry,
  type OutboxEntry,
  type OutboxPhotoMeta,
  type OutboxScope,
} from "./types";

function resolveSupportedMime(file: File): SupportedImageMimeType {
  const normalized = file.type.split(";", 1)[0].trim().toLowerCase();
  if ((SUPPORTED_IMAGE_MIME_TYPES as readonly string[]).includes(normalized)) {
    return normalized as SupportedImageMimeType;
  }
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith(".png")) return "image/png";
  if (lowerName.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function buildPhotoMeta(file: File, blob: Blob): OutboxPhotoMeta {
  const mediaType = resolveSupportedMime(file);
  return {
    filename: file.name || `field-capture.${mediaType.split("/")[1]}`,
    mediaType,
    sizeBytes: blob.size,
  };
}

let chunksPrefetched = false;

function prefetchFieldCaptureChunksOnce(): void {
  if (chunksPrefetched) return;
  chunksPrefetched = true;
  // Ruling #1 (Option B): prefetch Field capture, To complete, and Outbox chunks once
  // signed in so an already-open PWA tab can open all three screens without network.
  void Promise.allSettled([
    import("../FieldCaptureScreen"),
    import("../FieldCaptureDraftsScreen"),
    import("../FieldOutboxScreen"),
  ]);
}

const tOffline = getT(offlineActionsCatalog);

export function FieldOutboxProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const hasFieldCapture = useServerCapability("field-capture");
  const hasFieldCaptureDrafts = useServerCapability("field-capture-drafts");
  const hasOfflineActions = useServerCapability("offline-actions");
  const hasOfflineMaterial = useServerCapability("offline-actions-material");

  const activeUserId =
    auth.state.status === "authenticated" || auth.state.status === "offline"
      ? auth.state.session.demo_readonly
        ? null
        : auth.state.session.user_id
      : null;

  const activeServerUrl =
    activeUserId !== null ? resolveCurrentServerUrl() : null;

  const scope = useMemo<OutboxScope | null>(() => {
    if (activeUserId === null || activeServerUrl === null) return null;
    return { serverUrl: activeServerUrl, userId: activeUserId };
  }, [activeServerUrl, activeUserId]);

  const currentScopeKey = scope ? makeScopeKey(scope) : null;
  const authorized =
    auth.state.status === "authenticated" &&
    !auth.state.session.demo_readonly &&
    capability.isAuthorized();
  const csrfToken = activeCsrfToken(auth.state);

  const [allEntries, setEntries] = useState<OutboxEntry[]>([]);
  // What a form is saving right now is the form's to show.
  const entries = useMemo(
    () => allEntries.filter((entry) => !isHeld(entry)),
    [allEntries],
  );
  const [flushing, setFlushing] = useState(false);
  const [pausedForAuth, setPausedForAuth] = useState(false);
  const [storageUnavailable, setStorageUnavailable] = useState(false);

  // Sending goes on after this provider is gone (the queue must not stop halfway), but it then has no
  // screen to update. Declared before the effects that start work, so it is set when they run.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const whenMounted = useCallback((update: () => void) => {
    if (mountedRef.current) update();
  }, []);

  const flushingRef = useRef(false);
  const rerunRequestedRef = useRef(false);
  const scopeRef = useRef<OutboxScope | null>(scope);
  scopeRef.current = scope;
  const authRef = useRef({ authorized, csrfToken, capability, sessionExpired });
  authRef.current = { authorized, csrfToken, capability, sessionExpired };

  const refresh = useCallback(async () => {
    const active = scopeRef.current;
    if (!active) {
      setEntries([]);
      return;
    }
    try {
      const list = await listOutboxEntries(active);
      if (
        scopeRef.current &&
        makeScopeKey(scopeRef.current) === makeScopeKey(active)
      ) {
        whenMounted(() => {
          setEntries(list);
          setStorageUnavailable(false);
        });
      }
    } catch (error: unknown) {
      whenMounted(() => {
        if (error instanceof OutboxUnavailableError) {
          setStorageUnavailable(true);
        }
        setEntries([]);
      });
    }
  }, [whenMounted]);

  const runFlush = useCallback(
    async (options: { ignoreBackoff?: boolean; onlyEntryId?: string } = {}) => {
      const active = scopeRef.current;
      const {
        authorized: isAuth,
        csrfToken: token,
        sessionExpired: onUnauth,
      } = authRef.current;
      if (!active || !isAuth || !token) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        return;
      }
      if (flushingRef.current) {
        rerunRequestedRef.current = true;
        return;
      }
      flushingRef.current = true;
      setFlushing(true);
      try {
        let ignoreBackoff = options.ignoreBackoff === true;
        let onlyEntryId = options.onlyEntryId;
        const shouldRerun = (): boolean => rerunRequestedRef.current;
        for (;;) {
          rerunRequestedRef.current = false;
          const result = await flushFieldOutbox({
            scope: active,
            csrfToken: authRef.current.csrfToken,
            capability: authRef.current.capability,
            onUnauthorized: () => {
              whenMounted(() => {
                setPausedForAuth(true);
              });
              onUnauth();
            },
            ignoreBackoff,
            onlyEntryId,
            onProgress: () => {
              void refresh();
            },
          });
          whenMounted(() => {
            if (result.pausedForAuth) {
              setPausedForAuth(true);
            } else if (result.acquiredLock) {
              setPausedForAuth(false);
            }
          });
          await refresh();
          if (
            !shouldRerun() ||
            !authRef.current.authorized ||
            result.pausedForAuth ||
            result.stoppedOnNetwork
          ) {
            break;
          }
          ignoreBackoff = false;
          onlyEntryId = undefined;
        }
      } catch (error: unknown) {
        if (error instanceof OutboxUnavailableError) {
          whenMounted(() => {
            setStorageUnavailable(true);
          });
        }
      } finally {
        flushingRef.current = false;
        whenMounted(() => {
          setFlushing(false);
        });
      }
    },
    [refresh, whenMounted],
  );

  // Startup / scope change: recover stuck sending rows (if offline), prune sent, refresh, and flush if online.
  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    void (async () => {
      try {
        if (!authorized) {
          // When booting offline, recover stuck sending rows locally so the UI shows Waiting accurately.
          await recoverStuckSendingEntries(scope);
        }
        await pruneSentEntriesForScope(scope);
        if (!controller.signal.aborted) {
          await refresh();
        }
        if (!controller.signal.aborted && authorized) {
          setPausedForAuth(false);
          prefetchFieldCaptureChunksOnce();
          await runFlush();
        }
      } catch (error: unknown) {
        if (
          !controller.signal.aborted &&
          error instanceof OutboxUnavailableError
        ) {
          setStorageUnavailable(true);
        }
      }
    })();
    return () => {
      controller.abort();
    };
  }, [scope, authorized, refresh, runFlush]);

  // Trigger flush when native capabilities change (e.g., server upgraded while entries were held).
  useEffect(() => {
    if (!scope || !authorized) return;
    const timer = window.setTimeout(() => {
      void runFlush();
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [
    scope,
    authorized,
    hasFieldCapture,
    hasFieldCaptureDrafts,
    hasOfflineActions,
    hasOfflineMaterial,
    runFlush,
  ]);

  // Lifecycle listeners: online, visibilitychange, native resume, cross-tab BroadcastChannel.
  useEffect(() => {
    if (!scope || !currentScopeKey) return;
    const handleOnline = () => {
      void runFlush();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void refresh();
        void runFlush();
      }
    };
    const handleNativeResume = () => {
      void refresh();
      void runFlush();
    };

    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener(OUTBOX_RESUME_EVENT, handleNativeResume);
    const unsubBroadcast = subscribeOutboxChanges((changedKey) => {
      if (changedKey === currentScopeKey) {
        void refresh();
      }
    });

    return () => {
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener(OUTBOX_RESUME_EVENT, handleNativeResume);
      unsubBroadcast();
    };
  }, [scope, currentScopeKey, refresh, runFlush]);

  // Schedule a single wake timer for the earliest backoff nextAttemptAt.
  useEffect(() => {
    if (!scope) return;
    const canSend = authorized && !pausedForAuth;
    let earliestMs: number | null = null;
    for (const entry of allEntries) {
      // A form that was closed while it was saving: the queue takes over when its time is up.
      if (isHeld(entry) && entry.kind === "action" && entry.heldUntil) {
        earliestMs = Math.min(earliestMs ?? Infinity, entry.heldUntil + 1);
      } else if (
        canSend &&
        (entry.status === "pending" || entry.status === "photo_pending") &&
        entry.nextAttemptAt !== null
      ) {
        earliestMs = Math.min(
          earliestMs ?? Infinity,
          nextAttemptMs(entry.nextAttemptAt),
        );
      }
    }
    if (earliestMs === null) return;
    const delay = Math.max(250, earliestMs - Date.now());
    const timer = window.setTimeout(() => {
      if (canSend) void runFlush();
      // Without the server it can still be shown again as waiting.
      else
        void recoverStuckSendingEntries(scope).then(refresh, () => undefined);
    }, delay);
    return () => {
      window.clearTimeout(timer);
    };
  }, [scope, authorized, pausedForAuth, allEntries, refresh, runFlush]);

  const enqueueCapture = useCallback(
    async (input: EnqueueCaptureInput): Promise<OutboxEntry> => {
      const active = scopeRef.current;
      if (!active) {
        throw new OutboxUnavailableError(
          "Sign in before saving a field capture on this device.",
        );
      }
      let photoBlob: Blob | undefined;
      let photoMeta: OutboxPhotoMeta | undefined;
      if (input.photoFile) {
        const mime = resolveSupportedMime(input.photoFile);
        photoBlob = await materializePhotoBlob(input.photoFile, mime);
        photoMeta = buildPhotoMeta(input.photoFile, photoBlob);
      }
      const nowIso = new Date().toISOString();
      const entry: CaptureOutboxEntry = {
        id: newIdempotencyKey(),
        serverUrl: active.serverUrl,
        userId: active.userId,
        kind: "capture",
        idempotencyKey: input.idempotencyKey,
        payload: input.payload,
        displaySpeciesName: input.displaySpeciesName,
        photo: photoMeta,
        status: input.remoteId ? "photo_pending" : "pending",
        remoteId: input.remoteId,
        remoteRecordKind: input.remoteRecordKind,
        remoteRecordId: input.remoteRecordId,
        createdAt: nowIso,
        updatedAt: nowIso,
        attempts: 0,
        nextAttemptAt: null,
        taxonomyUnavailableSince: null,
        lastError: null,
      };
      await enqueueOutboxEntry(entry, photoBlob);
      if (input.photoFile) {
        cleanupCapturedPhotoIfNative(input.photoFile);
      }
      notifyOutboxChanged(makeScopeKey(active));
      await refresh();
      return entry;
    },
    [refresh],
  );

  const enqueueDraft = useCallback(
    async (input: EnqueueDraftInput): Promise<OutboxEntry> => {
      const active = scopeRef.current;
      if (!active) {
        throw new OutboxUnavailableError(
          "Sign in before saving a draft on this device.",
        );
      }
      let photoBlob: Blob | undefined;
      let photoMeta: OutboxPhotoMeta | undefined;
      if (input.photoFile) {
        const mime = resolveSupportedMime(input.photoFile);
        photoBlob = await materializePhotoBlob(input.photoFile, mime);
        photoMeta = buildPhotoMeta(input.photoFile, photoBlob);
      }
      const nowIso = new Date().toISOString();
      const entry: DraftOutboxEntry = {
        id: newIdempotencyKey(),
        serverUrl: active.serverUrl,
        userId: active.userId,
        kind: "draft",
        idempotencyKey: input.idempotencyKey,
        payload: input.payload,
        photo: photoMeta,
        status: input.remoteId ? "photo_pending" : "pending",
        remoteId: input.remoteId,
        createdAt: nowIso,
        updatedAt: nowIso,
        attempts: 0,
        nextAttemptAt: null,
        taxonomyUnavailableSince: null,
        lastError: null,
      };
      await enqueueOutboxEntry(entry, photoBlob);
      if (input.photoFile) {
        cleanupCapturedPhotoIfNative(input.photoFile);
      }
      notifyOutboxChanged(makeScopeKey(active));
      await refresh();
      return entry;
    },
    [refresh],
  );

  const updateEntryForRetry = useCallback(
    async (
      entryId: string,
      input: UpdateOutboxEntryInput,
    ): Promise<OutboxEntry | null> => {
      const active = scopeRef.current;
      if (!active) return null;
      const existing = await getOutboxEntry(entryId);
      if (
        existing?.serverUrl !== active.serverUrl ||
        existing.userId !== active.userId ||
        existing.kind === "action" ||
        // Tried again in another tab while the form was open.
        existing.status === "sending" ||
        existing.status === "sent"
      ) {
        return null;
      }

      let replacePhoto: Blob | undefined;
      let deletePhoto = false;
      let nextPhotoMeta = existing.photo;
      if (input.newPhotoFile) {
        const mime = resolveSupportedMime(input.newPhotoFile);
        replacePhoto = await materializePhotoBlob(input.newPhotoFile, mime);
        nextPhotoMeta = buildPhotoMeta(input.newPhotoFile, replacePhoto);
      } else if (input.removePhoto) {
        deletePhoto = true;
        nextPhotoMeta = undefined;
      }

      const nowIso = new Date().toISOString();
      const nextKey = input.rotateKey
        ? newIdempotencyKey()
        : existing.idempotencyKey;
      const nextStatus = existing.remoteId ? "photo_pending" : "pending";

      const updated: OutboxEntry =
        existing.kind === "capture"
          ? {
              ...existing,
              idempotencyKey: nextKey,
              payload: input.payload as CaptureOutboxEntry["payload"],
              displaySpeciesName:
                input.displaySpeciesName ?? existing.displaySpeciesName,
              photo: nextPhotoMeta,
              status: nextStatus,
              nextAttemptAt: null,
              taxonomyUnavailableSince: null,
              lastError: null,
              updatedAt: nowIso,
            }
          : {
              ...existing,
              idempotencyKey: nextKey,
              payload: input.payload,
              photo: nextPhotoMeta,
              status: nextStatus,
              nextAttemptAt: null,
              taxonomyUnavailableSince: null,
              lastError: null,
              updatedAt: nowIso,
            };

      const changed = await updateOutboxEntry(updated, {
        deletePhoto,
        replacePhoto,
        onlyIf: (stored) =>
          stored.status === existing.status &&
          stored.idempotencyKey === existing.idempotencyKey,
      });
      if (!changed) return null;
      if (input.newPhotoFile) {
        cleanupCapturedPhotoIfNative(input.newPhotoFile);
      }
      notifyOutboxChanged(makeScopeKey(active));
      await refresh();
      if (authRef.current.authorized) {
        void runFlush({ ignoreBackoff: true, onlyEntryId: updated.id });
      }
      return updated;
    },
    [refresh, runFlush],
  );

  const saveAction = useCallback(
    async (input: SaveActionInput): Promise<SavedAction> => {
      const active = scopeRef.current;
      if (!active) throw new OutboxUnavailableError();
      const { authorized: isAuth, csrfToken: token } = authRef.current;
      const connected =
        isAuth && token && navigator.onLine
          ? {
              csrfToken: token,
              capability: authRef.current.capability,
              onUnauthorized: () => {
                whenMounted(() => {
                  setPausedForAuth(true);
                });
                authRef.current.sessionExpired();
              },
            }
          : null;
      try {
        return await saveActionNow(active, input, connected);
      } finally {
        notifyOutboxChanged(makeScopeKey(active));
        await refresh();
      }
    },
    [refresh, whenMounted],
  );

  const ownAction = useCallback(
    async (entryId: string): Promise<ActionOutboxEntry | null> => {
      const active = scopeRef.current;
      const entry = active ? await getOutboxEntry(entryId) : null;
      return entry?.kind === "action" &&
        entry.serverUrl === active?.serverUrl &&
        entry.userId === active.userId
        ? entry
        : null;
    },
    [],
  );

  /** The row as it is now, and whether the server has it. */
  const settle = useCallback(
    async (
      entryId: string,
    ): Promise<
      | { state: "sent" }
      | { state: "gone" }
      | { state: "not-sent" | "unknown"; entry: ActionOutboxEntry }
    > => {
      const entry = await ownAction(entryId);
      if (!entry) return { state: "gone" };
      if (entry.status === "sent") return { state: "sent" };
      if (entry.status === "sending") return { state: "unknown", entry };
      if (
        !entry.attempted ||
        (entry.status === "needs_attention" && isFinalRefusal(entry.lastError))
      )
        return { state: "not-sent", entry };
      if (!authRef.current.authorized) return { state: "unknown", entry };
      try {
        const result = await readOfflineActionByKey(
          entry.idempotencyKey,
          authRef.current.capability,
        );
        await updateOutboxEntry(answered(entry, result, Date.now()));
        notifyOutboxChanged(makeScopeKey(entry));
        await refresh();
        return { state: "sent" };
      } catch (error: unknown) {
        return {
          state:
            error instanceof ApiError &&
            error.status === 404 &&
            extractApiDetail(error).code === "action_not_found"
              ? "not-sent"
              : "unknown",
          entry,
        };
      }
    },
    [ownAction, refresh],
  );

  const settleAction = useCallback(
    async (entryId: string) => (await settle(entryId)).state,
    [settle],
  );

  /**
   * The queue goes on while a dialog is open, so what was true when it opened is looked at again,
   * and the entry is only taken away if it is still exactly that.
   */
  const withdraw = useCallback(
    async (
      entryId: string,
      mayBeSent: boolean,
      replacement?: (entry: ActionOutboxEntry) => ActionOutboxEntry,
    ): Promise<ActionOutcome> => {
      const settled = await settle(entryId);
      if (settled.state === "sent" || settled.state === "gone")
        return settled.state;
      const { entry } = settled;
      if (
        entry.status === "sending" ||
        (settled.state === "unknown" && !mayBeSent)
      )
        return "unknown";
      if (!(await withdrawOutboxEntry(entry, replacement?.(entry))))
        return "unknown";
      notifyOutboxChanged(makeScopeKey(entry));
      await refresh();
      return "done";
    },
    [refresh, settle],
  );

  const replaceAction = useCallback(
    async (
      entryId: string,
      action: OfflineAction,
      meta?: { label?: string; destinationLabel?: string },
    ) => {
      const key = newIdempotencyKey();
      const outcome = await withdraw(entryId, false, (entry) => {
        const next = newActionEntry(
          entry,
          {
            key,
            action,
            label: meta?.label ?? entry.label,
            destinationLabel: meta?.destinationLabel ?? entry.destinationLabel,
          },
          Date.now(),
        );
        return {
          ...next,
          createdAt: entry.createdAt,
          payload: { ...next.payload, recorded_at: entry.payload.recorded_at },
        };
      });
      if (outcome === "done")
        void runFlush({ ignoreBackoff: true, onlyEntryId: key });
      return outcome;
    },
    [runFlush, withdraw],
  );

  const resolvePartialAction = useCallback(
    async (
      entryId: string,
      followUp?: {
        action: OfflineAction;
        label: string;
        destinationLabel?: string;
      },
    ): Promise<ActionOutcome> => {
      const entry = await ownAction(entryId);
      if (!entry) return "gone";
      if (entry.status === "sent") return "sent";
      const now = Date.now();
      const resolved = await updateOutboxEntry(
        {
          ...entry,
          status: "sent",
          lastError: null,
          updatedAt: new Date(now).toISOString(),
        },
        { onlyIf: (stored) => stored.status === entry.status },
      );
      if (!resolved) return "unknown";
      let followUpKey: string | undefined;
      if (followUp) {
        followUpKey = newIdempotencyKey();
        const next = newActionEntry(
          entry,
          {
            key: followUpKey,
            action: followUp.action,
            label: followUp.label,
            destinationLabel: followUp.destinationLabel,
          },
          now + 1,
        );
        await enqueueOutboxEntry({
          ...next,
          payload: { ...next.payload, recorded_at: entry.payload.recorded_at },
        });
      }
      notifyOutboxChanged(makeScopeKey(entry));
      await refresh();
      if (followUpKey && authRef.current.authorized) {
        void runFlush({ ignoreBackoff: true, onlyEntryId: followUpKey });
      }
      return "done";
    },
    [ownAction, refresh, runFlush],
  );

  const discardAction = useCallback(
    async (entryId: string, mayBeSent: boolean): Promise<ActionOutcome> => {
      const active = scopeRef.current;
      const before = active ? await listOutboxEntries(active) : [];
      const target = before.find((item) => item.id === entryId);
      const outcome = await withdraw(entryId, mayBeSent);
      if (
        outcome === "done" &&
        active &&
        target?.kind === "action" &&
        target.payload.action.type === "move"
      ) {
        const dependents = dependentLaterMoves(
          before,
          target.id,
          target.payload.action.targets,
        );
        let flagged = false;
        for (const dep of dependents) {
          if (dep.status !== "pending") continue;
          const updated = await updateOutboxEntry(
            {
              ...dep,
              status: "needs_attention",
              nextAttemptAt: null,
              updatedAt: new Date().toISOString(),
              lastError: {
                kind: "conflict",
                status: null,
                code: "earlier_move_discarded",
                message: tOffline("queue.earlierMoveDiscarded"),
              },
            },
            { onlyIf: (stored) => stored.status === "pending" },
          );
          if (updated) flagged = true;
        }
        if (flagged) {
          notifyOutboxChanged(makeScopeKey(active));
          await refresh();
        }
      }
      return outcome;
    },
    [refresh, withdraw],
  );

  const discardEntry = useCallback(
    async (entryId: string): Promise<void> => {
      const active = scopeRef.current;
      if (!active) return;
      const existing = await getOutboxEntry(entryId);
      if (
        existing?.serverUrl !== active.serverUrl ||
        existing.userId !== active.userId
      ) {
        return;
      }
      await deleteOutboxEntry(entryId);
      notifyOutboxChanged(makeScopeKey(active));
      await refresh();
    },
    [refresh],
  );

  const sendNow = useCallback(async () => {
    await runFlush({ ignoreBackoff: true });
  }, [runFlush]);

  const retryEntry = useCallback(
    async (entryId: string) => {
      const active = scopeRef.current;
      if (!active) return;
      const existing = await getOutboxEntry(entryId);
      if (
        existing?.serverUrl !== active.serverUrl ||
        existing.userId !== active.userId
      ) {
        return;
      }
      if (existing.status === "sent" || existing.status === "sending") return;
      await updateOutboxEntry(
        {
          ...existing,
          status: existing.remoteId ? "photo_pending" : "pending",
          nextAttemptAt: null,
          updatedAt: new Date().toISOString(),
        },
        { onlyIf: (stored) => stored.status === existing.status },
      );
      notifyOutboxChanged(makeScopeKey(active));
      await refresh();
      await runFlush({ ignoreBackoff: true, onlyEntryId: entryId });
    },
    [refresh, runFlush],
  );

  const getEntryWithPhoto = useCallback(async (entryId: string) => {
    const active = scopeRef.current;
    if (!active) return null;
    const entry = await getOutboxEntry(entryId);
    if (
      entry?.serverUrl !== active.serverUrl ||
      entry.userId !== active.userId
    ) {
      return null;
    }
    const photoBlob = entry.photo ? await getOutboxPhotoBlob(entry.id) : null;
    return { entry, photoBlob };
  }, []);

  const visibleEntries = useMemo(
    () => (scope ? entries : []),
    [scope, entries],
  );
  const visiblePausedForAuth = scope ? pausedForAuth : false;

  const waitingCount = useMemo(
    () =>
      visibleEntries.filter((entry) => isWaitingStatus(entry.status)).length,
    [visibleEntries],
  );

  const waitingDraftCount = useMemo(
    () =>
      visibleEntries.filter(
        (entry) => entry.kind === "draft" && isWaitingStatus(entry.status),
      ).length,
    [visibleEntries],
  );

  const needsAttentionCount = useMemo(
    () =>
      visibleEntries.filter((entry) => entry.status === "needs_attention")
        .length,
    [visibleEntries],
  );

  const value = useMemo<OutboxContextValue>(
    () => ({
      scope,
      entries: visibleEntries,
      waitingCount,
      waitingDraftCount,
      needsAttentionCount,
      flushing,
      pausedForAuth: visiblePausedForAuth,
      storageUnavailable,
      enqueueCapture,
      enqueueDraft,
      updateEntryForRetry,
      saveAction,
      replaceAction,
      resolvePartialAction,
      discardAction,
      settleAction,
      discardEntry,
      sendNow,
      retryEntry,
      getEntryWithPhoto,
      refresh,
    }),
    [
      scope,
      visibleEntries,
      waitingCount,
      waitingDraftCount,
      needsAttentionCount,
      flushing,
      visiblePausedForAuth,
      storageUnavailable,
      enqueueCapture,
      enqueueDraft,
      updateEntryForRetry,
      saveAction,
      replaceAction,
      resolvePartialAction,
      discardAction,
      settleAction,
      discardEntry,
      sendNow,
      retryEntry,
      getEntryWithPhoto,
      refresh,
    ],
  );

  return (
    <FieldOutboxContext.Provider value={value}>
      {children}
    </FieldOutboxContext.Provider>
  );
}
