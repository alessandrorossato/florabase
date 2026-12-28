import type { BotanicalIdentityResponse } from "../../botanical-identities/api";
import type { LocationResponse } from "../../locations/api";
import type { SupportedImageMimeType } from "../../photos/imageValidation";
import { getConfiguredServerUrl } from "../../auth/transport";
import type {
  MoveActionRecord,
  OfflineActionRequest,
  OfflineActionResult,
} from "../../offline-actions/api";
import type { GerminationRefusal } from "../../offline-actions/germination";
import type {
  FieldCaptureDraftCreate,
  FieldCaptureMaterial,
  FieldCaptureRequest,
} from "../api";

export interface OutboxScope {
  readonly serverUrl: string;
  readonly userId: string;
}

export type OutboxEntryKind = "capture" | "draft" | "action";

export type OutboxEntryStatus =
  "pending" | "sending" | "photo_pending" | "sent" | "needs_attention";

export type OutboxErrorKind =
  | "network"
  | "server"
  | "auth"
  | "capability"
  | "conflict"
  | "validation"
  | "record_gone"
  | "forbidden"
  | "taxonomy_unavailable";

export interface OutboxLastError {
  readonly kind: OutboxErrorKind;
  readonly status: number | null;
  readonly code: string | null;
  readonly message: string;
  /** Per-record conflict details returned on move_conflict / nothing_to_move. */
  readonly records?: readonly MoveActionRecord[];
  /** The numbers and limits returned with a refused germination count. */
  readonly germination?: GerminationRefusal;
}

export interface OutboxPhotoMeta {
  readonly filename: string;
  readonly mediaType: SupportedImageMimeType;
  readonly sizeBytes: number;
}

interface OutboxEntryBase {
  readonly id: string;
  readonly serverUrl: string;
  readonly userId: string;
  readonly idempotencyKey: string;
  readonly photo?: OutboxPhotoMeta;
  readonly status: OutboxEntryStatus;
  readonly remoteId?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly attempts: number;
  readonly nextAttemptAt: string | null;
  /** First failure time when 503 taxonomy_unavailable occurs (escalates to needs_attention after 24h). */
  readonly taxonomyUnavailableSince?: string | null;
  readonly lastError: OutboxLastError | null;
}

export interface CaptureOutboxEntry extends OutboxEntryBase {
  readonly kind: "capture";
  readonly payload: FieldCaptureRequest;
  /** Human-readable species label kept for offline queue rendering without reference lookups. */
  readonly displaySpeciesName: string;
  readonly remoteRecordKind?: FieldCaptureMaterial;
  readonly remoteRecordId?: string;
}

export interface DraftOutboxEntry extends OutboxEntryBase {
  readonly kind: "draft";
  readonly payload: FieldCaptureDraftCreate;
}

/** Something done to existing records (OFFLINE-ACTIONS-001). Its id is its idempotency key. */
export interface ActionOutboxEntry extends OutboxEntryBase {
  readonly kind: "action";
  readonly payloadVersion: 1;
  readonly payload: OfflineActionRequest;
  /** What it is about, for the list: the record, the place or the activity. */
  readonly label: string;
  /** Human-readable destination place for a waiting move, kept outside the signed payload. */
  readonly destinationLabel?: string;
  /** The seed lot of a waiting sowing, kept like the place. */
  readonly sourceLabel?: string;
  /** It may have reached the server, so its content must not change under the same key. */
  readonly attempted: boolean;
  /** A form is waiting for the answer until then (ms): nobody else sends it or shows it. */
  readonly heldUntil: number | null;
  /** The form got its answer, so the list has nothing to report. */
  readonly savedDirectly: boolean;
  readonly result?: OfflineActionResult;
}

export type OutboxEntry =
  CaptureOutboxEntry | DraftOutboxEntry | ActionOutboxEntry;

/** Longer than a request may take: past this the form is gone and the queue takes over. */
export const HELD_MS = 20_000;

export function isHeld(entry: OutboxEntry, now = Date.now()): boolean {
  return (
    entry.kind === "action" &&
    entry.status === "sending" &&
    entry.heldUntil !== null &&
    entry.heldUntil > now &&
    // A clock set back must not hold an entry for longer than any form takes.
    entry.heldUntil - now <= HELD_MS + 5_000
  );
}

export type CachedReferenceIdentity = Pick<
  BotanicalIdentityResponse,
  "id" | "scientific_name" | "cultivar_name" | "common_name" | "display_label"
> & {
  common_names?: BotanicalIdentityResponse["common_names"];
};

export type CachedReferenceLocation = Pick<
  LocationResponse,
  "id" | "display_path" | "retired_at"
> & {
  usage_scopes?: string[];
};

export interface CachedFieldReferences {
  readonly scopeKey: string;
  readonly serverUrl: string;
  readonly userId: string;
  readonly identities: CachedReferenceIdentity[];
  readonly locations: CachedReferenceLocation[];
  readonly cachedAt: string;
}

/**
 * Non-secret last-known session & server metadata used ONLY for Android offline
 * cold start (when the bearer token is already in SecureTokenStore and /system/info
 * or /auth/session fails with a network error).
 *
 * Security invariant: NEVER stores tokens, cookies, or CSRF values.
 */
export interface OfflineSessionMeta {
  readonly serverUrl: string;
  readonly userId: string;
  readonly loginName: string;
  readonly displayName: string | null;
  readonly owner: boolean;
  readonly demoReadonly: boolean;
  readonly capabilities: readonly string[];
  readonly serverVersion: string;
  readonly apiVersion: number;
  readonly minClientVersion: string;
  readonly runtimeConfig: {
    readonly mapOnlineEnabled: boolean;
    readonly mapSatelliteEnabled?: boolean;
    readonly mapTileUrl?: string;
    readonly mapAttribution?: string;
  };
  readonly cachedAt: string;
}

export function normalizeServerUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

export function resolveCurrentServerUrl(): string {
  const configured = getConfiguredServerUrl();
  if (configured !== null && configured.trim() !== "") {
    return normalizeServerUrl(configured);
  }
  if (typeof window !== "undefined" && window.location.origin) {
    return normalizeServerUrl(window.location.origin);
  }
  return "http://localhost";
}

export function makeScopeKey(scope: OutboxScope): string {
  return `${normalizeServerUrl(scope.serverUrl)}\n${scope.userId}`;
}

export function isWaitingStatus(status: OutboxEntryStatus): boolean {
  return status !== "sent";
}
