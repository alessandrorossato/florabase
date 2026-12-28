import { createContext, useContext } from "react";
import type {
  FieldCaptureDraftCreate,
  FieldCaptureMaterial,
  FieldCaptureRequest,
} from "../api";
import type { OfflineAction } from "../../offline-actions/api";
import type {
  ActionLabels,
  SaveActionInput,
  SavedAction,
} from "../../offline-actions/save";
import type { OutboxEntry, OutboxScope } from "./types";

export interface EnqueueCaptureInput {
  idempotencyKey: string;
  payload: FieldCaptureRequest;
  displaySpeciesName: string;
  photoFile?: File | null;
  remoteId?: string;
  remoteRecordKind?: FieldCaptureMaterial;
  remoteRecordId?: string;
}

export interface EnqueueDraftInput {
  idempotencyKey: string;
  payload: FieldCaptureDraftCreate;
  photoFile?: File | null;
  remoteId?: string;
}

export interface UpdateOutboxEntryInput {
  payload: FieldCaptureRequest | FieldCaptureDraftCreate;
  displaySpeciesName?: string;
  newPhotoFile?: File | null;
  removePhoto?: boolean;
  rotateKey?: boolean;
}

/** `gone`: it is no longer on this device, for example discarded in another tab. */
export type ActionOutcome = "done" | "sent" | "gone" | "unknown";

export interface OutboxContextValue {
  readonly scope: OutboxScope | null;
  readonly entries: readonly OutboxEntry[];
  readonly waitingCount: number;
  readonly waitingDraftCount: number;
  readonly needsAttentionCount: number;
  readonly flushing: boolean;
  readonly pausedForAuth: boolean;
  readonly storageUnavailable: boolean;
  enqueueCapture: (input: EnqueueCaptureInput) => Promise<OutboxEntry>;
  enqueueDraft: (input: EnqueueDraftInput) => Promise<OutboxEntry>;
  updateEntryForRetry: (
    entryId: string,
    input: UpdateOutboxEntryInput,
  ) => Promise<OutboxEntry | null>;
  /** Saves something done to existing records: at once when connected, otherwise queued. */
  saveAction: (input: SaveActionInput) => Promise<SavedAction>;
  /**
   * Puts another action in the place of a waiting one, under a new key, unless the server has it or
   * may have it: then nothing is changed.
   */
  replaceAction: (
    entryId: string,
    action: OfflineAction,
    /** The names shown for the new action; the ones of the old when omitted. */
    labels?: ActionLabels,
  ) => Promise<ActionOutcome>;
  /** Closes an answered partial action (e.g. move_partly_applied), optionally queueing a follow-up. */
  resolvePartialAction: (
    entryId: string,
    followUp?: ActionLabels & { action: OfflineAction },
  ) => Promise<ActionOutcome>;
  /** Throws a waiting action away; one that may have been sent only when the person knows that. */
  discardAction: (
    entryId: string,
    mayBeSent: boolean,
  ) => Promise<ActionOutcome>;
  /**
   * Whether a waiting action never reached the server. Asked before it is changed or thrown away:
   * a request that got no answer may still have been carried out.
   */
  settleAction: (
    entryId: string,
  ) => Promise<"not-sent" | "sent" | "gone" | "unknown">;
  discardEntry: (entryId: string) => Promise<void>;
  sendNow: () => Promise<void>;
  retryEntry: (entryId: string) => Promise<void>;
  getEntryWithPhoto: (
    entryId: string,
  ) => Promise<{ entry: OutboxEntry; photoBlob: Blob | null } | null>;
  refresh: () => Promise<void>;
}

export const FieldOutboxContext = createContext<OutboxContextValue | null>(
  null,
);

export function useOptionalFieldOutbox(): OutboxContextValue | null {
  return useContext(FieldOutboxContext);
}

export function useFieldOutbox(): OutboxContextValue {
  const ctx = useContext(FieldOutboxContext);
  if (ctx === null) {
    throw new Error("useFieldOutbox must be used within FieldOutboxProvider.");
  }
  return ctx;
}

/** Reactive waiting count (0 when outside provider or signed out). */
export function useOutboxWaitingCount(): number {
  return useOptionalFieldOutbox()?.waitingCount ?? 0;
}

export const OUTBOX_RESUME_EVENT = "florabase:outbox-resume";

export function dispatchOutboxResumeEvent(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(OUTBOX_RESUME_EVENT));
  }
}
