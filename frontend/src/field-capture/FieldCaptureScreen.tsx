import { PageFrame } from "../components/PageFrame";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  listBotanicalIdentities,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
import { Field } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
  type FormErrorSpec,
} from "../components/form/formErrors";

import { ErrorState, LoadingState } from "../components/WorkspaceUI";
import { getT } from "../i18n";
import { fieldCaptureCatalog } from "../i18n/catalogs/fieldCapture";
import {
  listLocations,
  locationsForScope,
  type LocationResponse,
} from "../locations/api";
import { useServerCapability, useServerVersion } from "../mobile/capabilities";
import {
  cleanupCapturedPhotoIfNative,
  validateImageFile,
} from "../photos/imageValidation";
import { resizePhoto } from "../photos/resizePhoto";
import { QuickAddNameField, type NameChoice } from "../quick-add/NameField";
import { localDay } from "../schedule/calendar";
import type { PartialDate } from "../seed-lots/api";
import { PartialDateField } from "../seed-lots/PartialDateField";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  attachFieldCapturePhoto,
  completeFieldCaptureDraftAsNew,
  createFieldCapture,
  createFieldCaptureDraft,
  fieldCaptureRecordHref,
  getFieldCaptureDraft,
  listFieldCaptureDrafts,
  newIdempotencyKey,
  uploadFieldCaptureDraftPhoto,
  type CuttingMaterialType,
  type FieldCaptureDraftResponse,
  type FieldCaptureMaterial,
  type FieldCaptureRequest,
  type FieldCaptureResponse,
  type LocalPhotoResponse,
} from "./api";
import { readPhotoExifGps, type ExifCoordinates } from "./exifGps";
import { requestCurrentPosition } from "./geolocation";
import { useOptionalFieldOutbox } from "./outbox/context";
import { OutboxStatusStrip } from "./outbox/OutboxStatusStrip";
import {
  loadCachedReferences,
  OutboxQuotaError,
  OutboxUnavailableError,
  saveCachedReferences,
} from "./outbox/db";
import {
  CREATE_TIMEOUT_MS,
  createTimeoutSignal,
  isNetworkOrTimeoutFailure,
  PHOTO_TIMEOUT_MS,
} from "./outbox/failures";
import {
  makeScopeKey,
  resolveCurrentServerUrl,
  type OutboxEntry,
  type OutboxScope,
} from "./outbox/types";
import { PositionCard, type PositionStatus } from "./PositionCard";
import {
  hasSharedPhoto,
  subscribeSharedPhoto,
  takeSharedPhoto,
} from "./sharedPhoto";
import "./field-capture.css";

const t = getT(fieldCaptureCatalog);
const DRAFT_STORAGE_PREFIX = "florabase:field-capture-draft:v2:";

function draftStorageKey(scope: OutboxScope | null): string | null {
  if (!scope) return null;
  return `${DRAFT_STORAGE_PREFIX}${makeScopeKey(scope)}`;
}

type TopChoice = "seeds" | "cutting" | "whole_plant";
type WholePlantMode = "plant" | "plant_group";
type QuantityKind = "exact" | "approximate";

interface StoredDraft {
  idempotencyKey: string;
  capturedOn: PartialDate | null;
  topChoice: TopChoice;
  wholePlantMode: WholePlantMode;
  cuttingType: CuttingMaterialType;
  count: string;
  quantityKind: QuantityKind;
  name: string;
  cultivar: string;
  commonName: string;
  latitude: string;
  longitude: string;
  accuracyM: number | null;
  isManualPosition: boolean;
  siteName: string;
  collector: string;
  collectorNumber: string;
  locationId: string;
  label: string;
  notes: string;
}

function today(): PartialDate {
  const [year, month, day] = localDay().split("-").map(Number);
  return { precision: "day", year, month, day };
}

function parseStoredPartialDate(raw: unknown): PartialDate | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Partial<PartialDate>;
  if (
    obj.precision !== "day" ||
    typeof obj.year !== "number" ||
    typeof obj.month !== "number" ||
    typeof obj.day !== "number"
  ) {
    return null;
  }
  return {
    precision: "day",
    year: obj.year,
    month: obj.month,
    day: obj.day,
  };
}

function loadDraft(storageKey: string | null): StoredDraft | null {
  if (!storageKey) return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDraft>;
    if (typeof parsed.idempotencyKey !== "string" || !parsed.idempotencyKey) {
      return null;
    }
    return {
      idempotencyKey: parsed.idempotencyKey,
      capturedOn: parseStoredPartialDate(parsed.capturedOn),
      topChoice:
        parsed.topChoice === "seeds" ||
        parsed.topChoice === "cutting" ||
        parsed.topChoice === "whole_plant"
          ? parsed.topChoice
          : "seeds",
      wholePlantMode:
        parsed.wholePlantMode === "plant_group" ? "plant_group" : "plant",
      cuttingType:
        parsed.cuttingType === "leaf_cutting" ||
        parsed.cuttingType === "root_cutting"
          ? parsed.cuttingType
          : "stem_cutting",
      count: typeof parsed.count === "string" ? parsed.count : "",
      quantityKind:
        parsed.quantityKind === "approximate" ? "approximate" : "exact",
      name: typeof parsed.name === "string" ? parsed.name : "",
      cultivar: typeof parsed.cultivar === "string" ? parsed.cultivar : "",
      commonName:
        typeof parsed.commonName === "string" ? parsed.commonName : "",
      latitude: typeof parsed.latitude === "string" ? parsed.latitude : "",
      longitude: typeof parsed.longitude === "string" ? parsed.longitude : "",
      accuracyM: typeof parsed.accuracyM === "number" ? parsed.accuracyM : null,
      isManualPosition: Boolean(parsed.isManualPosition),
      siteName: typeof parsed.siteName === "string" ? parsed.siteName : "",
      collector: typeof parsed.collector === "string" ? parsed.collector : "",
      collectorNumber:
        typeof parsed.collectorNumber === "string"
          ? parsed.collectorNumber
          : "",
      locationId:
        typeof parsed.locationId === "string" ? parsed.locationId : "",
      label: typeof parsed.label === "string" ? parsed.label : "",
      notes: typeof parsed.notes === "string" ? parsed.notes : "",
    };
  } catch {
    return null;
  }
}

function saveDraft(storageKey: string | null, draft: StoredDraft) {
  if (!storageKey) return;
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(draft));
  } catch {
    // Ignore storage quota / private mode errors.
  }
}

function clearDraft(storageKey: string | null) {
  if (!storageKey) return;
  try {
    window.sessionStorage.removeItem(storageKey);
  } catch {
    // Ignore storage errors.
  }
}

function apiDetailCode(failure: unknown): string | null {
  if (!(failure instanceof ApiError)) return null;
  const detail = (failure.body as { detail?: unknown } | undefined)?.detail;
  if (detail && typeof detail === "object" && "code" in detail) {
    const code = (detail as { code?: unknown }).code;
    if (typeof code === "string" && code) return code;
  }
  return null;
}

function photoFailureResult(failure: unknown): {
  message: string;
  retryable: boolean;
} {
  const code = apiDetailCode(failure);
  if (
    (failure instanceof ApiError && failure.status === 410) ||
    code === "capture_record_gone"
  ) {
    return {
      message: t("fieldCaptureScreen.photoRecordGone"),
      retryable: false,
    };
  }
  if (
    (failure instanceof ApiError && failure.status === 409) ||
    code === "capture_photo_conflict"
  ) {
    return {
      message: t("fieldCaptureScreen.photoConflict"),
      retryable: false,
    };
  }
  return { message: t("fieldCaptureScreen.photoFailed"), retryable: true };
}

function recentRecordsHref(material: FieldCaptureMaterial): string {
  switch (material) {
    case "seed_lot":
      return "#/seeds";
    case "vegetative_lot":
      return "#/cuttings";
    case "plant":
    case "plant_group":
      return "#/plants";
  }
}

const fieldCaptureErrorSpec: FormErrorSpec = {
  aliases: {
    identity: "scientific_name",
    "identity.new": "",
    "identity.new.wfo": "scientific_name",
    position: "",
  },
  codes: {
    botanical_identity_not_found: "scientific_name",
    wfo_name_mismatch: "scientific_name",
    wfo_not_linkable: "scientific_name",
    location_not_found: "location_id",
    location_scope_not_supported: "location_id",
  },
  fallback: t("fieldCaptureScreen.couldNotSave"),
};

function materialLabel(kind: FieldCaptureMaterial): string {
  switch (kind) {
    case "seed_lot":
      return t("fieldCaptureScreen.materialSeedLot");
    case "vegetative_lot":
      return t("fieldCaptureScreen.materialCutting");
    case "plant":
      return t("fieldCaptureScreen.materialPlant");
    case "plant_group":
      return t("fieldCaptureScreen.materialPlantGroup");
  }
}

function hashHasCameraParam(): boolean {
  const raw = window.location.hash.slice(1);
  const queryIndex = raw.indexOf("?");
  if (queryIndex === -1) return false;
  return new URLSearchParams(raw.slice(queryIndex + 1)).get("camera") === "1";
}

function stripCameraParamFromHash() {
  const hash = window.location.hash;
  if (!hash.startsWith("#")) return;
  const raw = hash.slice(1);
  const queryIndex = raw.indexOf("?");
  if (queryIndex === -1) return;
  const pathname = raw.slice(0, queryIndex);
  const params = new URLSearchParams(raw.slice(queryIndex + 1));
  if (!params.has("camera")) return;
  params.delete("camera");
  const remaining = params.toString();
  const nextHash = remaining ? `#${pathname}?${remaining}` : `#${pathname}`;
  window.history.replaceState(null, "", nextHash);
}

export interface FieldCaptureScreenProps {
  /** Post-1.0 hook for a future species-recognition suggestion control. */
  photoSuggestionSlot?: (file: File | null) => ReactNode;
  /** Opened with `camera=1` (launcher shortcut): shows a focused Take photo button first. */
  cameraPrompt?: boolean;
  /** Saved draft id when completing a "save for later" draft as a new record (`?draft=<id>`). */
  draftId?: string;
  /** Outbox entry id when editing a needs_attention entry (`?outbox=<id>`). */
  outboxId?: string;
}

/** FIELD-CAPTURE-001 + FIELD-OUTBOX-001: mobile-first field capture with offline outbox. */
export function FieldCaptureScreen({
  photoSuggestionSlot,
  cameraPrompt = false,
  draftId,
  outboxId,
}: FieldCaptureScreenProps = {}) {
  const auth = useAuth();
  const outbox = useOptionalFieldOutbox();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const offlineAuth = auth.state.status === "offline";
  const token = activeCsrfToken(auth.state);
  const currentUserName =
    auth.state.status === "authenticated" || auth.state.status === "offline"
      ? (auth.state.session.display_name ?? auth.state.session.login_name)
      : "";
  const activeScope: OutboxScope | null =
    auth.state.status === "authenticated" || auth.state.status === "offline"
      ? {
          serverUrl: resolveCurrentServerUrl(),
          userId: auth.state.session.user_id,
        }
      : null;
  const storageKey = draftStorageKey(activeScope);
  const hasFieldCapture = useServerCapability("field-capture");
  const hasFieldCaptureDrafts = useServerCapability("field-capture-drafts");
  const serverVersion = useServerVersion();
  const unsupported =
    !hasFieldCapture || (Boolean(draftId) && !hasFieldCaptureDrafts);

  const ids = {
    title: useId(),
    date: useId(),
    photo: useId(),
    count: useId(),
    cultivar: useId(),
    common: useId(),
    collector: useId(),
    collectorNumber: useId(),
    siteName: useId(),
    label: useId(),
    notes: useId(),
  };

  // A shared photo starts a fresh capture instead of joining a leftover text draft.
  const [initialDraft] = useState<StoredDraft | null>(() =>
    draftId || outboxId || hasSharedPhoto() ? null : loadDraft(storageKey),
  );
  const [idempotencyKey, setIdempotencyKey] = useState(
    () => initialDraft?.idempotencyKey ?? newIdempotencyKey(),
  );
  const [references, setReferences] = useState<
    | { status: "loading" }
    | { status: "error" }
    | { status: "draft_unavailable" }
    | { status: "outbox_unavailable" }
    | {
        status: "ready";
        identities: BotanicalIdentityResponse[];
        locations: LocationResponse[];
        offlineMode: boolean;
        usedCachedRefs: boolean;
      }
  >({ status: "loading" });
  const [loadedDraft, setLoadedDraft] =
    useState<FieldCaptureDraftResponse | null>(null);
  const [editingOutbox, setEditingOutbox] = useState<OutboxEntry | null>(null);
  const [outboxPhotoRemoved, setOutboxPhotoRemoved] = useState(false);
  const [draftCount, setDraftCount] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoValidationError, setPhotoValidationError] = useState<
    string | null
  >(null);
  const [exifFallback, setExifFallback] = useState<ExifCoordinates | null>(
    null,
  );

  const [topChoice, setTopChoice] = useState<TopChoice>(
    initialDraft?.topChoice ?? "seeds",
  );
  const [wholePlantMode, setWholePlantMode] = useState<WholePlantMode>(
    initialDraft?.wholePlantMode ?? "plant",
  );
  const [cuttingType, setCuttingType] = useState<CuttingMaterialType>(
    initialDraft?.cuttingType ?? "stem_cutting",
  );
  const [count, setCount] = useState(initialDraft?.count ?? "");
  const [quantityKind, setQuantityKind] = useState<QuantityKind>(
    initialDraft?.quantityKind ?? "exact",
  );

  const [name, setName] = useState(initialDraft?.name ?? "");
  const [choice, setChoice] = useState<NameChoice>({ kind: "text" });
  const [cultivar, setCultivar] = useState(initialDraft?.cultivar ?? "");
  const [commonName, setCommonName] = useState(initialDraft?.commonName ?? "");

  const [positionStatus, setPositionStatus] = useState<PositionStatus>(
    draftId || outboxId || (initialDraft?.latitude && initialDraft.longitude)
      ? "ready"
      : "loading",
  );
  const [latitude, setLatitude] = useState(initialDraft?.latitude ?? "");
  const [longitude, setLongitude] = useState(initialDraft?.longitude ?? "");
  const [accuracyM, setAccuracyM] = useState<number | null>(
    initialDraft?.accuracyM ?? null,
  );
  const [isManualPosition, setIsManualPosition] = useState(
    initialDraft?.isManualPosition ?? false,
  );

  const [capturedOn, setCapturedOn] = useState<PartialDate | null>(
    () => initialDraft?.capturedOn ?? today(),
  );
  const [collector, setCollector] = useState(initialDraft?.collector ?? "");
  const [collectorNumber, setCollectorNumber] = useState(
    initialDraft?.collectorNumber ?? "",
  );
  const [siteName, setSiteName] = useState(initialDraft?.siteName ?? "");
  const [locationId, setLocationId] = useState(initialDraft?.locationId ?? "");
  const [label, setLabel] = useState(initialDraft?.label ?? "");
  const [notes, setNotes] = useState(initialDraft?.notes ?? "");

  const [phase, setPhase] = useState<
    | "editing"
    | "saving"
    | "saving_draft"
    | "uploading_photo"
    | "done"
    | "draft_saved"
    | "queued"
  >("editing");
  const [errors, setErrors] = useState<FormError[]>([]);
  /** A failure that offers its own way out, next to the actions. */
  const [error, setError] = useState<string | null>(null);
  const [quotaError, setQuotaError] = useState(false);
  const [idempotencyConflict, setIdempotencyConflict] = useState(false);
  const [saved, setSaved] = useState<FieldCaptureResponse | null>(null);
  const [savedDraft, setSavedDraft] =
    useState<FieldCaptureDraftResponse | null>(null);
  const [uploadedPhoto, setUploadedPhoto] = useState<LocalPhotoResponse | null>(
    null,
  );
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [canRetryPhoto, setCanRetryPhoto] = useState(true);
  const [retryingPhoto, setRetryingPhoto] = useState(false);

  const [showCameraPrompt, setShowCameraPrompt] = useState(
    () => cameraPrompt || hashHasCameraParam(),
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraPromptButtonRef = useRef<HTMLButtonElement>(null);
  const didFocusCameraPromptRef = useRef(false);

  useEffect(() => {
    stripCameraParamFromHash();
  }, [cameraPrompt]);

  useEffect(() => {
    if (
      showCameraPrompt &&
      !didFocusCameraPromptRef.current &&
      cameraPromptButtonRef.current
    ) {
      didFocusCameraPromptRef.current = true;
      cameraPromptButtonRef.current.focus();
    }
  }, [showCameraPrompt]);

  const scopeServerUrl = activeScope?.serverUrl ?? null;
  const scopeUserId = activeScope?.userId ?? null;
  const isDemoReadOnly =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;
  const isDraftOffline =
    Boolean(draftId) &&
    (offlineAuth ||
      !authorized ||
      (typeof navigator !== "undefined" && !navigator.onLine));

  useEffect(() => {
    if ((!authorized && !offlineAuth) || unsupported) return;
    const controller = new AbortController();
    const isBrowserOffline =
      offlineAuth || (typeof navigator !== "undefined" && !navigator.onLine);

    if (
      authorized &&
      hasFieldCaptureDrafts &&
      !isBrowserOffline &&
      !isDemoReadOnly
    ) {
      void listFieldCaptureDrafts(capability, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) setDraftCount(res.total);
        })
        .catch(() => undefined);
    }

    if (draftId) {
      if (isBrowserOffline || !authorized || isDemoReadOnly) {
        return () => {
          controller.abort();
        };
      }
      void Promise.all([
        listBotanicalIdentities(capability, controller.signal),
        listLocations(capability, controller.signal),
        getFieldCaptureDraft(draftId, capability, controller.signal),
      ])
        .then(([identities, locations, draft]) => {
          if (draft.status !== "open") {
            setReferences({ status: "draft_unavailable" });
            return;
          }
          if (scopeServerUrl && scopeUserId) {
            void saveCachedReferences(
              { serverUrl: scopeServerUrl, userId: scopeUserId },
              identities,
              locations,
            );
          }
          setLoadedDraft(draft);
          setCapturedOn(draft.captured_on);
          setNotes(draft.notes ?? "");
          if (draft.latitude != null && draft.longitude != null) {
            setLatitude(draft.latitude);
            setLongitude(draft.longitude);
            setAccuracyM(
              draft.coordinate_accuracy_m != null
                ? Number(draft.coordinate_accuracy_m)
                : null,
            );
            setIsManualPosition(draft.coordinate_accuracy_m == null);
            setPositionStatus("ready");
          } else {
            setLatitude("");
            setLongitude("");
            setAccuracyM(null);
            setIsManualPosition(false);
            setPositionStatus("idle");
          }
          setReferences({
            status: "ready",
            identities,
            locations,
            offlineMode: false,
            usedCachedRefs: false,
          });
        })
        .catch((failure: unknown) => {
          if (controller.signal.aborted || isExpectedAuthCancellation(failure))
            return;
          if (failure instanceof ApiError && failure.status === 401)
            sessionExpired();
          else if (
            failure instanceof ApiError &&
            (failure.status === 404 || failure.status === 409)
          )
            setReferences({ status: "draft_unavailable" });
          else setReferences({ status: "error" });
        });
      return () => {
        controller.abort();
      };
    }

    void (async () => {
      const isAborted = (): boolean => controller.signal.aborted;
      const cached =
        scopeServerUrl && scopeUserId
          ? await loadCachedReferences({
              serverUrl: scopeServerUrl,
              userId: scopeUserId,
            })
          : null;
      if (isAborted()) return;

      const cachedIdentities = (cached?.identities ??
        []) as BotanicalIdentityResponse[];
      const cachedLocations = (cached?.locations ?? []) as LocationResponse[];

      if (cached !== null) {
        setReferences({
          status: "ready",
          identities: cachedIdentities,
          locations: cachedLocations,
          offlineMode: isBrowserOffline,
          usedCachedRefs: true,
        });
      } else if (isBrowserOffline || !authorized) {
        setReferences({
          status: "ready",
          identities: [],
          locations: [],
          offlineMode: true,
          usedCachedRefs: false,
        });
      }

      if (isBrowserOffline || !authorized) {
        return;
      }

      try {
        const [identities, locations] = await Promise.all([
          listBotanicalIdentities(capability, controller.signal),
          listLocations(capability, controller.signal),
        ]);
        if (isAborted()) return;
        if (scopeServerUrl && scopeUserId) {
          void saveCachedReferences(
            { serverUrl: scopeServerUrl, userId: scopeUserId },
            identities,
            locations,
          );
        }
        setReferences({
          status: "ready",
          identities,
          locations,
          offlineMode: false,
          usedCachedRefs: false,
        });
      } catch (failure: unknown) {
        if (isAborted() || isExpectedAuthCancellation(failure)) {
          return;
        }
        if (failure instanceof ApiError && failure.status === 401) {
          sessionExpired();
          return;
        }
        // Offline or network failure: keep the form usable with cached or empty references.
        setReferences({
          status: "ready",
          identities: cachedIdentities,
          locations: cachedLocations,
          offlineMode: true,
          usedCachedRefs: cached !== null,
        });
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    authorized,
    offlineAuth,
    capability,
    sessionExpired,
    attempt,
    draftId,
    unsupported,
    hasFieldCaptureDrafts,
    isDemoReadOnly,
    scopeServerUrl,
    scopeUserId,
  ]);

  // Load outbox entry when editing a needs_attention entry (`?outbox=<id>`).
  useEffect(() => {
    if (!outboxId || !outbox) return;
    let active = true;
    void outbox
      .getEntryWithPhoto(outboxId)
      .then((found) => {
        if (!active) return;
        if (!found) {
          setReferences({ status: "outbox_unavailable" });
          return;
        }
        const { entry, photoBlob } = found;
        // Something done to an existing record is changed in the waiting list, not here.
        if (entry.kind === "action") {
          setReferences({ status: "outbox_unavailable" });
          return;
        }
        setEditingOutbox(entry);
        setOutboxPhotoRemoved(false);
        setCapturedOn(entry.payload.captured_on);
        setNotes(entry.payload.notes ?? "");

        if (entry.kind === "capture") {
          const p = entry.payload;
          if (p.material === "seed_lot") {
            setTopChoice("seeds");
          } else if (p.material === "vegetative_lot") {
            setTopChoice("cutting");
            setCuttingType(p.material_type ?? "stem_cutting");
          } else {
            setTopChoice("whole_plant");
            setWholePlantMode(p.material);
          }
          setCount(p.quantity?.value != null ? String(p.quantity.value) : "");
          setQuantityKind(p.quantity?.is_approximate ? "approximate" : "exact");
          if (p.identity.new) {
            setName(p.identity.new.scientific_name);
            setCultivar(p.identity.new.cultivar_name ?? "");
            setCommonName(p.identity.new.common_name ?? "");
            setChoice({ kind: "text" });
          } else {
            setName(entry.displaySpeciesName);
            setCultivar("");
            setCommonName("");
            setChoice({ kind: "text" });
          }
          setCollector(p.collector ?? "");
          setCollectorNumber(p.collector_number ?? "");
          setSiteName(p.position?.site_name ?? "");
          setLocationId(p.location_id ?? "");
          setLabel(p.label ?? "");
          if (p.position) {
            setLatitude(String(p.position.latitude));
            setLongitude(String(p.position.longitude));
            setAccuracyM(
              p.position.coordinate_accuracy_m != null
                ? Number(p.position.coordinate_accuracy_m)
                : null,
            );
            setIsManualPosition(p.position.coordinate_accuracy_m == null);
            setPositionStatus("ready");
          } else {
            setLatitude("");
            setLongitude("");
            setAccuracyM(null);
            setIsManualPosition(false);
            setPositionStatus("idle");
          }
        } else {
          const p = entry.payload;
          if (p.position) {
            setLatitude(String(p.position.latitude));
            setLongitude(String(p.position.longitude));
            setAccuracyM(
              p.position.coordinate_accuracy_m != null
                ? Number(p.position.coordinate_accuracy_m)
                : null,
            );
            setIsManualPosition(p.position.coordinate_accuracy_m == null);
            setPositionStatus("ready");
          } else {
            setLatitude("");
            setLongitude("");
            setAccuracyM(null);
            setIsManualPosition(false);
            setPositionStatus("idle");
          }
        }

        if (photoBlob && entry.photo) {
          const restoredFile = new File([photoBlob], entry.photo.filename, {
            type: entry.photo.mediaType,
          });
          setPhotoFile(restoredFile);
          setPhotoPreviewUrl(URL.createObjectURL(photoBlob));
        }
      })
      .catch(() => {
        if (active) setReferences({ status: "outbox_unavailable" });
      });
    return () => {
      active = false;
    };
  }, [outboxId, outbox]);

  const fetchPosition = useCallback(() => {
    setPositionStatus("loading");
    void requestCurrentPosition().then((outcome) => {
      if (outcome.status === "ready") {
        setLatitude(outcome.fix.latitude);
        setLongitude(outcome.fix.longitude);
        setAccuracyM(outcome.fix.accuracyM);
        setIsManualPosition(false);
        setPositionStatus("ready");
      } else {
        setPositionStatus(outcome.status);
      }
    });
  }, []);

  // Request device GPS once on entering Field capture (never when editing a saved draft or outbox item).
  useEffect(() => {
    if (
      unsupported ||
      draftId ||
      outboxId ||
      (initialDraft?.latitude && initialDraft.longitude)
    )
      return;
    let active = true;
    void requestCurrentPosition().then((outcome) => {
      if (!active) return;
      if (outcome.status === "ready") {
        setLatitude(outcome.fix.latitude);
        setLongitude(outcome.fix.longitude);
        setAccuracyM(outcome.fix.accuracyM);
        setIsManualPosition(false);
        setPositionStatus("ready");
      } else {
        setPositionStatus(outcome.status);
      }
    });
    return () => {
      active = false;
    };
  }, [draftId, outboxId, initialDraft, unsupported]);

  // Persist text draft in sessionStorage (scoped by serverUrl + userId) to survive WebView camera restarts.
  useEffect(() => {
    if (
      draftId ||
      outboxId ||
      phase === "done" ||
      phase === "draft_saved" ||
      phase === "queued"
    )
      return;
    saveDraft(storageKey, {
      idempotencyKey,
      capturedOn,
      topChoice,
      wholePlantMode,
      cuttingType,
      count,
      quantityKind,
      name,
      cultivar,
      commonName,
      latitude,
      longitude,
      accuracyM,
      isManualPosition,
      siteName,
      collector,
      collectorNumber,
      locationId,
      label,
      notes,
    });
  }, [
    storageKey,
    draftId,
    outboxId,
    phase,
    idempotencyKey,
    capturedOn,
    topChoice,
    wholePlantMode,
    cuttingType,
    count,
    quantityKind,
    name,
    cultivar,
    commonName,
    latitude,
    longitude,
    accuracyM,
    isManualPosition,
    siteName,
    collector,
    collectorNumber,
    locationId,
    label,
    notes,
  ]);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  async function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    await acceptPhoto(event.currentTarget.files?.[0] ?? null);
  }

  async function acceptPhoto(chosen: File | null) {
    setPhotoValidationError(null);
    // Read GPS from the original: the resized copy carries no EXIF.
    const originalGps = chosen ? readPhotoExifGps(chosen) : null;
    let file = chosen;
    if (chosen) {
      setPreparingPhoto(true);
      try {
        file = await resizePhoto(chosen);
      } finally {
        setPreparingPhoto(false);
      }
    }
    if (file) {
      const check = validateImageFile(file);
      if (!check.ok) {
        cleanupCapturedPhotoIfNative(file);
        if (fileInputRef.current) fileInputRef.current.value = "";
        setPhotoValidationError(
          check.reason === "empty"
            ? t("fieldCaptureOutbox.photoEmpty")
            : check.reason === "too_large"
              ? t("fieldCaptureOutbox.photoTooLarge")
              : t("fieldCaptureOutbox.photoUnsupportedType"),
        );
        return;
      }
    }
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    if (file) {
      setShowCameraPrompt(false);
      setOutboxPhotoRemoved(false);
    }
    setPhotoFile(file);
    setPhotoPreviewUrl(file ? URL.createObjectURL(file) : null);
    setExifFallback(null);
    void originalGps?.then((coords) => {
      if (coords) setExifFallback(coords);
    });
  }

  // A photo shared into the Android app goes to a new capture (never a draft or outbox edit),
  // on mount or, when this screen is already open, as soon as it is handed off.
  useEffect(() => {
    if (draftId || outboxId) return;
    const take = () => {
      const shared = takeSharedPhoto();
      if (shared) void acceptPhoto(shared);
    };
    take();
    return subscribeSharedPhoto(take);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a stale preview URL is revoked by its own effect
  }, [draftId, outboxId]);

  function removePhoto() {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    if (photoFile) cleanupCapturedPhotoIfNative(photoFile);
    setPhotoFile(null);
    setPhotoPreviewUrl(null);
    setPhotoValidationError(null);
    setExifFallback(null);
    if (editingOutbox) setOutboxPhotoRemoved(true);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function resolvedMaterial(): FieldCaptureMaterial {
    if (topChoice === "seeds") return "seed_lot";
    if (topChoice === "cutting") return "vegetative_lot";
    return wholePlantMode;
  }

  function parsePositionInput():
    NonNullable<FieldCaptureRequest["position"]> | null | string {
    const hasLat = latitude.trim().length > 0;
    const hasLon = longitude.trim().length > 0;
    if (!hasLat && !hasLon) return null;
    const latNum = Number(latitude);
    const lonNum = Number(longitude);
    if (
      !hasLat ||
      !hasLon ||
      !Number.isFinite(latNum) ||
      !Number.isFinite(lonNum) ||
      latNum < -90 ||
      latNum > 90 ||
      lonNum < -180 ||
      lonNum > 180
    ) {
      return t("fieldCaptureScreen.invalidCoordinates");
    }
    return {
      latitude: latNum.toFixed(6),
      longitude: lonNum.toFixed(6),
      coordinate_accuracy_m:
        !isManualPosition && accuracyM !== null ? accuracyM.toFixed(3) : null,
      site_name: siteName.trim() || null,
      reuse_nearby_site: true,
    };
  }

  /** Everything to correct before the details can be sent; `position` when it is usable. */
  function positionAndDate(found: FormError[]) {
    const position = parsePositionInput();
    if (typeof position === "string")
      found.push({
        field: latitude.trim() ? "longitude" : "latitude",
        message: position,
      });
    if (
      capturedOn?.precision !== "day" ||
      !capturedOn.month ||
      !capturedOn.day
    ) {
      found.push({
        field: "captured_on",
        message: t("fieldCaptureScreen.captureDateRequired"),
      });
      return null;
    }
    if (typeof position === "string") return null;
    return { captured_on: capturedOn, position };
  }

  function buildPayload(): FieldCaptureRequest | FormError[] {
    const found: FormError[] = [];
    const trimmedName = name.trim();
    if (!trimmedName)
      found.push({
        field: "scientific_name",
        message: t("fieldCaptureScreen.enterScientificName"),
      });
    const basics = positionAndDate(found);
    const material = resolvedMaterial();
    const countError: FormError = {
      field: "quantity.value",
      message: t("fieldCaptureScreen.enterCount"),
    };
    let quantity: FieldCaptureRequest["quantity"] = null;
    if (material === "plant_group") {
      const value = Number(count);
      if (!/^\d+$/.test(count.trim()) || value < 1) {
        found.push(countError);
      }
      quantity = { value, is_approximate: quantityKind === "approximate" };
    } else if (material === "vegetative_lot" && count.trim()) {
      const value = Number(count);
      if (!/^\d+$/.test(count.trim()) || value < 1) {
        found.push(countError);
      }
      quantity = { value, is_approximate: quantityKind === "approximate" };
    }

    if (!basics || found.length) return found;

    return {
      material,
      identity:
        choice.kind === "existing"
          ? { existing_id: choice.identity.id }
          : {
              new: {
                scientific_name: trimmedName,
                cultivar_name: cultivar.trim() || null,
                common_name: commonName.trim() || null,
                wfo:
                  choice.kind === "wfo"
                    ? {
                        source_taxon_id: choice.candidate.taxon.source_taxon_id,
                      }
                    : null,
              },
            },
      ...basics,
      collector: collector.trim() || null,
      collector_number: collectorNumber.trim() || null,
      material_type: material === "vegetative_lot" ? cuttingType : null,
      quantity,
      label: label.trim() || null,
      location_id: locationId || null,
      notes: notes.trim() || null,
    };
  }

  function handleOutboxWriteFailure(failure: unknown) {
    if (failure instanceof OutboxQuotaError) {
      setQuotaError(true);
      setError(t("fieldCaptureOutbox.storageFull"));
    } else if (failure instanceof OutboxUnavailableError) {
      setError(t("fieldCaptureOutbox.storageUnavailable"));
    } else {
      setError(t("fieldCaptureScreen.couldNotSave"));
    }
    setPhase("editing");
  }

  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (phase !== "editing") return;
    const isBrowserOffline =
      offlineAuth || (typeof navigator !== "undefined" && !navigator.onLine);
    if (!editingOutbox && !isBrowserOffline && !token) return;

    const built = buildPayload();
    const found = collectErrors(
      event.currentTarget,
      Array.isArray(built) ? built : [],
    );
    setErrors(found);
    if (Array.isArray(built) || found.length) return;

    setPhase("saving");
    setError(null);
    setQuotaError(false);
    setIdempotencyConflict(false);
    setPhotoError(null);
    setCanRetryPhoto(true);

    if (editingOutbox && outbox) {
      try {
        const changed = await outbox.updateEntryForRetry(editingOutbox.id, {
          payload: built,
          displaySpeciesName: name.trim(),
          newPhotoFile: photoFile,
          removePhoto: outboxPhotoRemoved,
          rotateKey: true,
        });
        if (!changed) throw new Error("The entry changed meanwhile.");
        window.location.hash = "#/field-capture/outbox";
      } catch (failure: unknown) {
        handleOutboxWriteFailure(failure);
      }
      return;
    }

    if (!draftId && isBrowserOffline && outbox) {
      try {
        await outbox.enqueueCapture({
          idempotencyKey,
          payload: built,
          displaySpeciesName: name.trim(),
          photoFile,
        });
        clearDraft(storageKey);
        setPhase("queued");
      } catch (failure: unknown) {
        handleOutboxWriteFailure(failure);
      }
      return;
    }

    let captureResult: FieldCaptureResponse;
    const createTimeout = createTimeoutSignal(CREATE_TIMEOUT_MS);
    try {
      captureResult = draftId
        ? await completeFieldCaptureDraftAsNew(
            draftId,
            built,
            idempotencyKey,
            token,
            capability,
          )
        : await createFieldCapture(
            built,
            idempotencyKey,
            token,
            capability,
            createTimeout.signal,
          );
    } catch (failure: unknown) {
      if (
        !draftId &&
        outbox &&
        isNetworkOrTimeoutFailure(failure, createTimeout.didTimeout())
      ) {
        try {
          await outbox.enqueueCapture({
            idempotencyKey,
            payload: built,
            displaySpeciesName: name.trim(),
            photoFile,
          });
          clearDraft(storageKey);
          setPhase("queued");
        } catch (queueError: unknown) {
          handleOutboxWriteFailure(queueError);
        }
        return;
      }
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
      } else if (
        (failure instanceof ApiError && failure.status === 409) ||
        apiDetailCode(failure) === "idempotency_key_conflict"
      ) {
        setIdempotencyConflict(true);
        setError(t("fieldCaptureScreen.idempotencyConflict"));
      } else {
        setErrors(formErrorsFrom(failure, fieldCaptureErrorSpec));
      }
      setPhase("editing");
      return;
    } finally {
      createTimeout.cleanup();
    }

    if (draftId) {
      setDraftCount((countValue) =>
        countValue !== null && countValue > 0 ? countValue - 1 : countValue,
      );
    } else {
      clearDraft(storageKey);
    }
    setSaved(captureResult);

    if (photoFile && !loadedDraft?.photo_attachment_id) {
      setPhase("uploading_photo");
      const photoTimeout = createTimeoutSignal(PHOTO_TIMEOUT_MS);
      try {
        const photo = await attachFieldCapturePhoto(
          captureResult.capture_id,
          photoFile,
          token,
          capability,
          undefined,
          photoTimeout.signal,
        );
        cleanupCapturedPhotoIfNative(photoFile);
        setUploadedPhoto(photo);
      } catch (failure: unknown) {
        if (
          !draftId &&
          outbox &&
          isNetworkOrTimeoutFailure(failure, photoTimeout.didTimeout())
        ) {
          try {
            await outbox.enqueueCapture({
              idempotencyKey,
              payload: built,
              displaySpeciesName: name.trim(),
              photoFile,
              remoteId: captureResult.capture_id,
              remoteRecordKind: captureResult.record_kind,
              remoteRecordId: captureResult.record_id,
            });
            setPhase("queued");
            return;
          } catch {
            // Fall back to inline Retry photo UI if IDB is unavailable/full.
          }
        }
        if (failure instanceof ApiError && failure.status === 401) {
          sessionExpired();
          return;
        }
        const photoOutcome = photoFailureResult(failure);
        setPhotoError(photoOutcome.message);
        setCanRetryPhoto(photoOutcome.retryable);
      } finally {
        photoTimeout.cleanup();
      }
    }

    setPhase("done");
  }

  async function saveForLater() {
    if (draftId || phase !== "editing") return;
    const isBrowserOffline =
      offlineAuth || (typeof navigator !== "undefined" && !navigator.onLine);
    if (!editingOutbox && !isBrowserOffline && !token) return;
    const found: FormError[] = [];
    const basics = positionAndDate(found);
    setErrors(found);
    if (!basics) return;
    const { captured_on, position: parsedPosition } = basics;
    if (!photoFile && parsedPosition === null) return;

    const draftPayload = {
      captured_on,
      position: parsedPosition
        ? {
            latitude: parsedPosition.latitude,
            longitude: parsedPosition.longitude,
            coordinate_accuracy_m: parsedPosition.coordinate_accuracy_m,
          }
        : null,
      notes: notes.trim() || null,
    };

    setPhase("saving_draft");
    setError(null);
    setQuotaError(false);
    setIdempotencyConflict(false);
    setPhotoError(null);
    setCanRetryPhoto(true);

    if (editingOutbox?.kind === "draft" && outbox) {
      try {
        const changed = await outbox.updateEntryForRetry(editingOutbox.id, {
          payload: draftPayload,
          newPhotoFile: photoFile,
          removePhoto: outboxPhotoRemoved,
          rotateKey: true,
        });
        if (!changed) throw new Error("The entry changed meanwhile.");
        window.location.hash = "#/field-capture/outbox";
      } catch (failure: unknown) {
        handleOutboxWriteFailure(failure);
      }
      return;
    }

    if (isBrowserOffline && outbox) {
      try {
        await outbox.enqueueDraft({
          idempotencyKey,
          payload: draftPayload,
          photoFile,
        });
        clearDraft(storageKey);
        setPhase("queued");
      } catch (failure: unknown) {
        handleOutboxWriteFailure(failure);
      }
      return;
    }

    let draftResult: FieldCaptureDraftResponse;
    const createTimeout = createTimeoutSignal(CREATE_TIMEOUT_MS);
    try {
      draftResult = await createFieldCaptureDraft(
        draftPayload,
        idempotencyKey,
        token,
        capability,
        createTimeout.signal,
      );
    } catch (failure: unknown) {
      if (
        outbox &&
        isNetworkOrTimeoutFailure(failure, createTimeout.didTimeout())
      ) {
        try {
          await outbox.enqueueDraft({
            idempotencyKey,
            payload: draftPayload,
            photoFile,
          });
          clearDraft(storageKey);
          setPhase("queued");
        } catch (queueError: unknown) {
          handleOutboxWriteFailure(queueError);
        }
        return;
      }
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
      } else if (
        (failure instanceof ApiError && failure.status === 409) ||
        apiDetailCode(failure) === "idempotency_key_conflict"
      ) {
        setIdempotencyConflict(true);
        setError(t("fieldCaptureScreen.idempotencyConflict"));
      } else {
        setErrors(formErrorsFrom(failure, fieldCaptureErrorSpec));
      }
      setPhase("editing");
      return;
    } finally {
      createTimeout.cleanup();
    }

    clearDraft(storageKey);
    setSavedDraft(draftResult);
    if (!draftResult.replayed) {
      setDraftCount((value) => (value === null ? 1 : value + 1));
    }

    if (photoFile) {
      setPhase("uploading_photo");
      const photoTimeout = createTimeoutSignal(PHOTO_TIMEOUT_MS);
      try {
        const uploaded = await uploadFieldCaptureDraftPhoto(
          draftResult.id,
          photoFile,
          token,
          capability,
          photoTimeout.signal,
        );
        cleanupCapturedPhotoIfNative(photoFile);
        setSavedDraft((prev) =>
          prev
            ? {
                ...prev,
                photo_attachment_id: uploaded.attachment_id,
                thumbnail_url: uploaded.thumbnail_url,
                content_url: uploaded.content_url,
              }
            : prev,
        );
      } catch (failure: unknown) {
        if (
          outbox &&
          isNetworkOrTimeoutFailure(failure, photoTimeout.didTimeout())
        ) {
          try {
            await outbox.enqueueDraft({
              idempotencyKey,
              payload: draftPayload,
              photoFile,
              remoteId: draftResult.id,
            });
            setPhase("queued");
            return;
          } catch {
            // Fall back to inline Retry photo UI if IDB is unavailable/full.
          }
        }
        if (failure instanceof ApiError && failure.status === 401) {
          sessionExpired();
          return;
        }
        const photoOutcome = photoFailureResult(failure);
        setPhotoError(photoOutcome.message);
        setCanRetryPhoto(photoOutcome.retryable);
      } finally {
        photoTimeout.cleanup();
      }
    }

    setPhase("draft_saved");
  }

  async function retryPhotoUpload() {
    if (!photoFile || !token || retryingPhoto) return;
    if (saved) {
      setRetryingPhoto(true);
      setPhotoError(null);
      try {
        const photo = await attachFieldCapturePhoto(
          saved.capture_id,
          photoFile,
          token,
          capability,
        );
        setUploadedPhoto(photo);
      } catch (failure: unknown) {
        if (failure instanceof ApiError && failure.status === 401) {
          sessionExpired();
          return;
        }
        const photoOutcome = photoFailureResult(failure);
        setPhotoError(photoOutcome.message);
        setCanRetryPhoto(photoOutcome.retryable);
      } finally {
        setRetryingPhoto(false);
      }
      return;
    }
    if (savedDraft) {
      setRetryingPhoto(true);
      setPhotoError(null);
      try {
        const uploaded = await uploadFieldCaptureDraftPhoto(
          savedDraft.id,
          photoFile,
          token,
          capability,
        );
        setSavedDraft((prev) =>
          prev
            ? {
                ...prev,
                photo_attachment_id: uploaded.attachment_id,
                thumbnail_url: uploaded.thumbnail_url,
                content_url: uploaded.content_url,
              }
            : prev,
        );
      } catch (failure: unknown) {
        if (failure instanceof ApiError && failure.status === 401) {
          sessionExpired();
          return;
        }
        const photoOutcome = photoFailureResult(failure);
        setPhotoError(photoOutcome.message);
        setCanRetryPhoto(photoOutcome.retryable);
      } finally {
        setRetryingPhoto(false);
      }
    }
  }

  function resetForAnother() {
    clearDraft(storageKey);
    removePhoto();
    setIdempotencyKey(newIdempotencyKey());
    setName("");
    setChoice({ kind: "text" });
    setCultivar("");
    setCommonName("");
    setCount("");
    setCollectorNumber("");
    setSiteName("");
    setLabel("");
    setNotes("");
    setCapturedOn(today());
    setErrors([]);
    setError(null);
    setQuotaError(false);
    setIdempotencyConflict(false);
    setShowCameraPrompt(false);
    setSaved(null);
    setSavedDraft(null);
    setUploadedPhoto(null);
    setPhotoError(null);
    setCanRetryPhoto(true);
    setPhase("editing");
    fetchPosition();
  }

  const material = resolvedMaterial();
  const busy =
    phase === "saving" ||
    phase === "saving_draft" ||
    phase === "uploading_photo" ||
    preparingPhoto;
  const hasDraftPosition =
    latitude.trim().length > 0 && longitude.trim().length > 0;
  // The record already exists on the server: only its photo can still change (FIELD-OUTBOX-001).
  const photoOnlyEdit = editingOutbox?.remoteId !== undefined;
  const canSaveForLater = !busy && (Boolean(photoFile) || hasDraftPosition);

  if (!hasFieldCapture) {
    return (
      <section
        aria-labelledby={ids.title}
        className="workspace ui-page field-capture-page"
      >
        <PageFrame
          titleId={ids.title}
          eyebrow={t("fieldCaptureScreen.collection")}
          title={t("fieldCaptureScreen.fieldCapture")}
        />
        <section className="field-capture-card">
          <p>
            {serverVersion
              ? t("fieldCaptureScreen.serverUnsupported", { serverVersion })
              : t("fieldCaptureScreen.serverUnsupportedUnknownVersion")}
          </p>
          <div className="field-capture-success__actions">
            <a href="#/dashboard" className="button-link button--primary">
              {t("fieldCaptureScreen.backHome")}
            </a>
          </div>
        </section>
      </section>
    );
  }

  if (draftId && !hasFieldCaptureDrafts) {
    return (
      <section
        aria-labelledby={ids.title}
        className="workspace ui-page field-capture-page"
      >
        <PageFrame
          titleId={ids.title}
          eyebrow={t("fieldCaptureScreen.collection")}
          title={t("fieldCaptureDrafts.title")}
        />
        <section className="field-capture-card">
          <p>
            {serverVersion
              ? t("fieldCaptureDrafts.serverUnsupported", { serverVersion })
              : t("fieldCaptureDrafts.serverUnsupportedUnknownVersion")}
          </p>
          <div className="field-capture-success__actions">
            <a href="#/field-capture" className="button-link button--primary">
              {t("fieldCaptureDrafts.newCapture")}
            </a>
            <a href="#/dashboard" className="button-link button--secondary">
              {t("fieldCaptureScreen.backHome")}
            </a>
          </div>
        </section>
      </section>
    );
  }

  return (
    <section
      aria-labelledby={ids.title}
      className="workspace ui-page field-capture-page"
    >
      <PageFrame
        titleId={ids.title}
        eyebrow={t("fieldCaptureScreen.collection")}
        title={t("fieldCaptureScreen.fieldCapture")}
        description={t("fieldCaptureScreen.subtitle")}
        actions={
          <div className="field-capture-card__actions">
            {outbox &&
              (outbox.waitingCount > 0 || outbox.entries.length > 0) && (
                <a
                  href="#/field-capture/outbox"
                  className={
                    outbox.needsAttentionCount > 0
                      ? "button-link button--secondary field-capture-drafts-link field-capture-outbox-link--attention"
                      : "button-link button--secondary field-capture-drafts-link"
                  }
                >
                  <span>
                    {outbox.waitingCount > 0
                      ? t("fieldCaptureOutbox.waitingCount", {
                          count: outbox.waitingCount,
                        })
                      : t("fieldCaptureOutbox.viewWaiting")}
                  </span>
                </a>
              )}
            {hasFieldCaptureDrafts && (
              <a
                href="#/field-capture/drafts"
                className="button-link button--secondary field-capture-drafts-link"
              >
                <span>{t("fieldCaptureScreen.toComplete")}</span>
                {draftCount !== null && (
                  <span className="field-capture-badge">{draftCount}</span>
                )}
              </a>
            )}
          </div>
        }
      />

      <OutboxStatusStrip compact />

      {phase !== "done" &&
        phase !== "draft_saved" &&
        phase !== "queued" &&
        (!draftId ||
          (loadedDraft !== null && !loadedDraft.photo_attachment_id)) && (
          <input
            ref={fileInputRef}
            id={ids.photo}
            type="file"
            accept="image/*"
            capture="environment"
            aria-label={t("fieldCaptureScreen.takeOrChoosePhoto")}
            className="field-capture-file-input"
            disabled={busy}
            onChange={(event) => {
              void handlePhotoChange(event);
            }}
          />
        )}

      {phase === "editing" &&
        !draftId &&
        !outboxId &&
        !isDraftOffline &&
        references.status !== "error" &&
        references.status !== "draft_unavailable" &&
        references.status !== "outbox_unavailable" &&
        showCameraPrompt &&
        !photoFile && (
          <button
            ref={cameraPromptButtonRef}
            type="button"
            autoFocus
            className="button button--primary field-capture-photo-cta field-capture-camera-shortcut"
            disabled={busy}
            onClick={() => {
              fileInputRef.current?.click();
            }}
          >
            {t("fieldCaptureScreen.takePhoto")}
          </button>
        )}

      {phase === "queued" ? (
        <section className="field-capture-success" aria-live="polite">
          <h2>{t("fieldCaptureOutbox.queuedTitle")}</h2>
          <p>{t("fieldCaptureOutbox.queuedMessage")}</p>
          <div className="field-capture-success__actions">
            <a
              className="button-link button--primary"
              href="#/field-capture/outbox"
            >
              {outbox && outbox.waitingCount > 0
                ? t("fieldCaptureOutbox.waitingCount", {
                    count: outbox.waitingCount,
                  })
                : t("fieldCaptureOutbox.viewWaiting")}
            </a>
            <button
              type="button"
              className="button button--secondary"
              onClick={resetForAnother}
            >
              {t("fieldCaptureScreen.captureAnother")}
            </button>
          </div>
        </section>
      ) : phase === "draft_saved" && savedDraft ? (
        <section className="field-capture-success" aria-live="polite">
          <h2>{t("fieldCaptureScreen.draftSavedTitle")}</h2>
          <p>{t("fieldCaptureScreen.draftSavedMessage")}</p>
          {photoError && (
            <div
              className="field-capture-notice field-capture-notice--warning"
              role="alert"
            >
              <p>{photoError}</p>
              {photoFile && canRetryPhoto && (
                <button
                  type="button"
                  className="button button--secondary"
                  disabled={retryingPhoto}
                  onClick={() => {
                    void retryPhotoUpload();
                  }}
                >
                  {retryingPhoto
                    ? t("fieldCaptureScreen.retryingPhoto")
                    : t("fieldCaptureScreen.retryPhoto")}
                </button>
              )}
            </div>
          )}
          <div className="field-capture-success__actions">
            <a
              className="button-link button--primary"
              href="#/field-capture/drafts"
            >
              {t("fieldCaptureScreen.toComplete")}
            </a>
            <button
              type="button"
              className="button button--secondary"
              onClick={resetForAnother}
            >
              {t("fieldCaptureScreen.captureAnother")}
            </button>
          </div>
        </section>
      ) : phase === "done" && saved ? (
        <section className="field-capture-success" aria-live="polite">
          <h2>{t("fieldCaptureScreen.captured")}</h2>
          {saved.replayed && (
            <p className="field-help">{t("fieldCaptureScreen.replayed")}</p>
          )}
          <dl className="field-capture-summary">
            <div>
              <dt>{materialLabel(saved.record_kind)}</dt>
              <dd>
                <strong>{saved.identity_display_label}</strong> (
                {saved.identity_created
                  ? t("fieldCaptureScreen.newIdentity")
                  : t("fieldCaptureScreen.existingIdentity")}
                {saved.wfo_linked
                  ? `, ${t("fieldCaptureScreen.wfoLinked")}`
                  : ""}
                )
              </dd>
            </div>
            <div>
              <dt>{t("fieldCaptureScreen.wildProvenance")}</dt>
              <dd>
                {saved.accession_number
                  ? t("fieldCaptureScreen.accession", {
                      accession_number: saved.accession_number,
                    })
                  : t("fieldCaptureScreen.wildProvenance")}
              </dd>
            </div>
            {saved.provenance_site_name && (
              <div>
                <dt>{t("positionCard.position")}</dt>
                <dd>
                  {saved.provenance_site_created
                    ? t("fieldCaptureScreen.newSite", {
                        site_name: saved.provenance_site_name,
                      })
                    : t("fieldCaptureScreen.reusedSite", {
                        site_name: saved.provenance_site_name,
                      })}
                </dd>
              </div>
            )}
          </dl>

          {uploadedPhoto && (
            <p className="field-capture-notice field-capture-notice--success">
              {t("fieldCaptureScreen.photoUploaded")}
            </p>
          )}

          {photoError && (
            <div
              className="field-capture-notice field-capture-notice--warning"
              role="alert"
            >
              <p>{photoError}</p>
              {photoFile && canRetryPhoto && (
                <button
                  type="button"
                  className="button button--secondary"
                  disabled={retryingPhoto}
                  onClick={() => {
                    void retryPhotoUpload();
                  }}
                >
                  {retryingPhoto
                    ? t("fieldCaptureScreen.retryingPhoto")
                    : t("fieldCaptureScreen.retryPhoto")}
                </button>
              )}
            </div>
          )}

          <div className="field-capture-success__actions">
            <a
              className="button-link button--primary"
              href={fieldCaptureRecordHref(saved)}
            >
              {t("fieldCaptureScreen.openRecord")}
            </a>
            {draftId ? (
              <a
                className="button-link button--secondary"
                href="#/field-capture/drafts"
              >
                {t("fieldCaptureScreen.toComplete")}
              </a>
            ) : (
              <button
                type="button"
                className="button button--secondary"
                onClick={resetForAnother}
              >
                {t("fieldCaptureScreen.captureAnother")}
              </button>
            )}
          </div>
        </section>
      ) : references.status === "loading" ? (
        <LoadingState>{t("fieldCaptureScreen.loadingReferences")}</LoadingState>
      ) : references.status === "draft_unavailable" ? (
        <section className="field-capture-card" role="alert">
          <p>{t("fieldCaptureScreen.draftLoadError")}</p>
          <a
            href="#/field-capture/drafts"
            className="button-link button--secondary"
          >
            {t("fieldCaptureScreen.backToDrafts")}
          </a>
        </section>
      ) : isDraftOffline ? (
        <section className="field-capture-card" role="alert">
          <p>{t("fieldCaptureOutbox.draftOfflineUnavailable")}</p>
          <a href="#/field-capture" className="button-link button--primary">
            {t("fieldCaptureOutbox.backToCapture")}
          </a>
        </section>
      ) : references.status === "outbox_unavailable" ? (
        <section className="field-capture-card" role="alert">
          <p>{t("fieldCaptureOutbox.outboxLoadError")}</p>
          <a
            href="#/field-capture/outbox"
            className="button-link button--secondary"
          >
            {t("fieldCaptureOutbox.viewWaiting")}
          </a>
        </section>
      ) : references.status === "error" ? (
        <ErrorState
          onRetry={() => {
            setReferences({ status: "loading" });
            setAttempt((value) => value + 1);
          }}
        >
          {t("fieldCaptureScreen.couldNotLoadReferences")}
        </ErrorState>
      ) : (
        <FormLayout
          errors={errors}
          pending={busy}
          onSubmit={(event) => {
            void submit(event);
          }}
          submit={
            <>
              <button
                type="submit"
                className="button button--primary"
                disabled={busy}
              >
                {phase === "saving"
                  ? t("fieldCaptureScreen.saving")
                  : phase === "uploading_photo"
                    ? t("fieldCaptureScreen.uploadingPhoto")
                    : t("fieldCaptureScreen.saveCapture")}
              </button>
              {!draftId && hasFieldCaptureDrafts && (
                <button
                  type="button"
                  className="button button--secondary"
                  disabled={!canSaveForLater}
                  onClick={() => {
                    void saveForLater();
                  }}
                >
                  {phase === "saving_draft"
                    ? t("fieldCaptureScreen.savingDraft")
                    : t("fieldCaptureScreen.saveForLater")}
                </button>
              )}
            </>
          }
        >
          {editingOutbox && (
            <div
              className="field-capture-notice field-capture-notice--warning"
              role="status"
            >
              <p>{t("fieldCaptureOutbox.editingOutboxNotice")}</p>
              {photoOnlyEdit && (
                <p>{t("fieldCaptureOutbox.photoOnlyEditNotice")}</p>
              )}
              {editingOutbox.lastError && (
                <p>{editingOutbox.lastError.message}</p>
              )}
            </div>
          )}

          {references.offlineMode && (
            <div
              className="field-capture-notice field-capture-notice--warning"
              role="status"
            >
              <p>
                {references.usedCachedRefs
                  ? t("fieldCaptureOutbox.offlineRefsCached")
                  : t("fieldCaptureOutbox.offlineRefsEmpty")}
              </p>
            </div>
          )}

          {/* 1. Photo */}
          <section
            className="field-capture-card"
            aria-label={t("fieldCaptureScreen.photo")}
          >
            <h2 className="field-capture-card__title">
              {t("fieldCaptureScreen.photo")}
            </h2>
            {loadedDraft &&
            (loadedDraft.content_url ?? loadedDraft.thumbnail_url) ? (
              <div className="field-capture-photo-preview">
                <img
                  src={
                    loadedDraft.content_url ??
                    loadedDraft.thumbnail_url ??
                    undefined
                  }
                  alt={t("fieldCaptureScreen.draftPhotoAlt")}
                />
                <p className="field-help">
                  {t("fieldCaptureScreen.draftPhotoHelp")}
                </p>
              </div>
            ) : (
              <>
                {photoPreviewUrl ? (
                  <div className="field-capture-photo-preview">
                    <img
                      src={photoPreviewUrl}
                      alt={t("fieldCaptureScreen.photoPreviewAlt")}
                    />
                    <div className="field-capture-photo-preview__actions">
                      <label
                        htmlFor={ids.photo}
                        className="button-link button--secondary"
                      >
                        {t("fieldCaptureScreen.changePhoto")}
                      </label>
                      <button
                        type="button"
                        className="button button--quiet"
                        disabled={busy}
                        onClick={removePhoto}
                      >
                        {t("fieldCaptureScreen.removePhoto")}
                      </button>
                    </div>
                  </div>
                ) : !showCameraPrompt ? (
                  <label
                    htmlFor={ids.photo}
                    className="button-link button--secondary field-capture-photo-cta"
                  >
                    {t("fieldCaptureScreen.takeOrChoosePhoto")}
                  </label>
                ) : null}
                {preparingPhoto && (
                  <p className="field-help" role="status">
                    {t("fieldCaptureScreen.preparingPhoto")}
                  </p>
                )}
                <p className="field-help">
                  {t("fieldCaptureScreen.photoHelp")}
                </p>
                {photoValidationError && (
                  <p className="field-error" role="alert">
                    {photoValidationError}
                  </p>
                )}
                {photoSuggestionSlot?.(photoFile)}
              </>
            )}
          </section>

          {!photoOnlyEdit && (
            <>
              {/* 2. What are you taking? */}
              <fieldset className="field-capture-card">
                <legend className="field-capture-card__title">
                  {t("fieldCaptureScreen.whatAreYouTaking")}
                </legend>
                <div className="field-capture-segmented" role="radiogroup">
                  {(
                    [
                      ["seeds", t("fieldCaptureScreen.seeds")],
                      ["cutting", t("fieldCaptureScreen.cutting")],
                      ["whole_plant", t("fieldCaptureScreen.wholePlant")],
                    ] as const
                  ).map(([value, caption]) => (
                    <label
                      key={value}
                      className={
                        topChoice === value
                          ? "field-capture-choice field-capture-choice--active"
                          : "field-capture-choice"
                      }
                    >
                      <input
                        type="radio"
                        name="field-capture-material"
                        value={value}
                        checked={topChoice === value}
                        disabled={busy}
                        onChange={() => {
                          setTopChoice(value);
                        }}
                      />
                      <span>{caption}</span>
                    </label>
                  ))}
                </div>

                {topChoice === "cutting" && (
                  <div className="field-capture-suboptions">
                    <fieldset className="field-capture-inline-group">
                      <legend>{t("fieldCaptureScreen.cuttingType")}</legend>
                      {(
                        [
                          ["stem_cutting", t("fieldCaptureScreen.stemCutting")],
                          ["leaf_cutting", t("fieldCaptureScreen.leafCutting")],
                          ["root_cutting", t("fieldCaptureScreen.rootCutting")],
                        ] as const
                      ).map(([value, caption]) => (
                        <label key={value}>
                          <input
                            type="radio"
                            name="field-capture-cutting-type"
                            value={value}
                            checked={cuttingType === value}
                            disabled={busy}
                            onChange={() => {
                              setCuttingType(value);
                            }}
                          />
                          {caption}
                        </label>
                      ))}
                    </fieldset>
                    <Field
                      name="quantity.value"
                      id={ids.count}
                      label={t("fieldCaptureScreen.cuttingCount")}
                    >
                      {(control) => (
                        <input
                          {...control}
                          type="number"
                          inputMode="numeric"
                          min={1}
                          step={1}
                          disabled={busy}
                          value={count}
                          onChange={(event) => {
                            setCount(event.currentTarget.value);
                          }}
                        />
                      )}
                    </Field>
                  </div>
                )}

                {topChoice === "whole_plant" && (
                  <div className="field-capture-suboptions">
                    <fieldset className="field-capture-inline-group">
                      <legend>{t("fieldCaptureScreen.plantKind")}</legend>
                      <label>
                        <input
                          type="radio"
                          name="field-capture-whole-plant"
                          value="plant"
                          checked={wholePlantMode === "plant"}
                          disabled={busy}
                          onChange={() => {
                            setWholePlantMode("plant");
                          }}
                        />
                        {t("fieldCaptureScreen.singlePlant")}
                      </label>
                      <label>
                        <input
                          type="radio"
                          name="field-capture-whole-plant"
                          value="plant_group"
                          checked={wholePlantMode === "plant_group"}
                          disabled={busy}
                          onChange={() => {
                            setWholePlantMode("plant_group");
                          }}
                        />
                        {t("fieldCaptureScreen.groupOfPlants")}
                      </label>
                    </fieldset>
                    {wholePlantMode === "plant_group" && (
                      <div className="field-capture-group-count">
                        <Field
                          name="quantity.value"
                          id={ids.count}
                          label={t("fieldCaptureScreen.howManyPlants")}
                          required
                        >
                          {(control) => (
                            <input
                              {...control}
                              type="number"
                              inputMode="numeric"
                              min={1}
                              step={1}

                              disabled={busy}
                              value={count}
                              onChange={(event) => {
                                setCount(event.currentTarget.value);
                              }}
                            />
                          )}
                        </Field>
                        <label className="field-capture-checkbox">
                          <input
                            type="checkbox"
                            checked={quantityKind === "approximate"}
                            disabled={busy}
                            onChange={(event) => {
                              setQuantityKind(
                                event.currentTarget.checked
                                  ? "approximate"
                                  : "exact",
                              );
                            }}
                          />
                          {t("fieldCaptureScreen.approximateCount")}
                        </label>
                      </div>
                    )}
                  </div>
                )}
              </fieldset>

              {/* 3. Species */}
              <section
                className="field-capture-card"
                aria-label={t("fieldCaptureScreen.species")}
              >
                <h2 className="field-capture-card__title">
                  {t("fieldCaptureScreen.species")}
                </h2>
                <QuickAddNameField
                  fieldName="scientific_name"
                  identities={references.identities}
                  capability={capability}
                  value={name}
                  choice={choice}
                  disabled={busy}
                  onChange={(nextValue, nextChoice) => {
                    setName(nextValue);
                    setChoice(nextChoice);
                  }}
                />
                {choice.kind !== "existing" && (
                  <div className="field-capture-two-col">
                    <Field
                      name="cultivar_name"
                      id={ids.cultivar}
                      label={t("fieldCaptureScreen.cultivar")}
                    >
                      {(control) => (
                        <input
                          {...control}
                          type="text"
                          disabled={busy}
                          value={cultivar}
                          onChange={(event) => {
                            setCultivar(event.currentTarget.value);
                          }}
                        />
                      )}
                    </Field>
                    <Field
                      name="common_name"
                      id={ids.common}
                      label={t("fieldCaptureScreen.commonName")}
                    >
                      {(control) => (
                        <input
                          {...control}
                          type="text"
                          disabled={busy}
                          value={commonName}
                          onChange={(event) => {
                            setCommonName(event.currentTarget.value);
                          }}
                        />
                      )}
                    </Field>
                  </div>
                )}
              </section>

              {/* 4. Position */}
              <PositionCard
                status={positionStatus}
                latitude={latitude}
                longitude={longitude}
                accuracyM={accuracyM}
                isManual={isManualPosition}
                exifFallback={exifFallback}
                disabled={busy}
                onRequestPosition={fetchPosition}
                onManualChange={(nextLat, nextLon) => {
                  setLatitude(nextLat);
                  setLongitude(nextLon);
                  setAccuracyM(null);
                  setIsManualPosition(true);
                  setPositionStatus("ready");
                }}
                onUseExif={(coords) => {
                  setLatitude(coords.latitude);
                  setLongitude(coords.longitude);
                  setAccuracyM(null);
                  setIsManualPosition(true);
                  setPositionStatus("ready");
                }}
                onClear={() => {
                  setLatitude("");
                  setLongitude("");
                  setAccuracyM(null);
                  setIsManualPosition(false);
                  setPositionStatus("idle");
                }}
              />

              {/* 5. Optional details */}
              <details className="field-capture-card field-capture-optional">
                <summary className="field-capture-card__title">
                  {t("fieldCaptureScreen.optionalDetails")}
                </summary>
                <div className="field-capture-optional__body">
                  <PartialDateField
                    fieldName="captured_on"
                    id={ids.date}
                    label={t("fieldCaptureScreen.captureDate")}
                    value={capturedOn}
                    disabled={busy}
                    onChange={setCapturedOn}
                  />
                  <div className="field-capture-two-col">
                    <Field
                      name="collector"
                      id={ids.collector}
                      label={t("fieldCaptureScreen.collector")}
                    >
                      {(control) => (
                        <input
                          {...control}
                          type="text"
                          placeholder={currentUserName}
                          disabled={busy}
                          value={collector}
                          onChange={(event) => {
                            setCollector(event.currentTarget.value);
                          }}
                        />
                      )}
                    </Field>
                    <Field
                      name="collector_number"
                      id={ids.collectorNumber}
                      label={t("fieldCaptureScreen.collectorNumber")}
                    >
                      {(control) => (
                        <input
                          {...control}
                          type="text"
                          disabled={busy}
                          value={collectorNumber}
                          onChange={(event) => {
                            setCollectorNumber(event.currentTarget.value);
                          }}
                        />
                      )}
                    </Field>
                  </div>
                  <Field
                    name="site_name"
                    id={ids.siteName}
                    label={t("fieldCaptureScreen.siteNameOverride")}
                  >
                    {(control) => (
                      <input
                        {...control}
                        type="text"
                        placeholder={t(
                          "fieldCaptureScreen.siteNamePlaceholder",
                        )}
                        disabled={busy}
                        value={siteName}
                        onChange={(event) => {
                          setSiteName(event.currentTarget.value);
                        }}
                      />
                    )}
                  </Field>
                  <ReferencePicker
                    fieldName="location_id"
                    label={t("fieldCaptureScreen.collectionLocation")}
                    value={locationId}
                    disabled={busy}
                    choices={locationsForScope(
                      references.locations,
                      material === "seed_lot" ? "seed_lots" : "plants",
                    ).map((loc) => ({
                      id: loc.id,
                      label: loc.display_path,
                      retired: Boolean(loc.retired_at),
                    }))}
                    onChange={setLocationId}
                  />
                  <Field
                    name="label"
                    id={ids.label}
                    label={t("fieldCaptureScreen.label")}
                  >
                    {(control) => (
                      <input
                        {...control}
                        type="text"
                        disabled={busy}
                        value={label}
                        onChange={(event) => {
                          setLabel(event.currentTarget.value);
                        }}
                      />
                    )}
                  </Field>
                  <Field
                    name="notes"
                    id={ids.notes}
                    label={t("fieldCaptureScreen.notes")}
                  >
                    {(control) => (
                      <textarea
                        {...control}
                        rows={3}
                        disabled={busy}
                        value={notes}
                        onChange={(event) => {
                          setNotes(event.currentTarget.value);
                        }}
                      />
                    )}
                  </Field>
                </div>
              </details>
            </>
          )}

          {error && (
            <div
              className="field-capture-notice field-capture-notice--error"
              role="alert"
            >
              <p>{error}</p>
              {quotaError && (
                <div className="field-capture-notice__actions">
                  <a
                    className="button-link button--secondary"
                    href="#/field-capture/outbox"
                  >
                    {t("fieldCaptureOutbox.viewWaiting")}
                  </a>
                </div>
              )}
              {idempotencyConflict && (
                <div className="field-capture-notice__actions">
                  <a
                    className="button-link button--secondary"
                    href={recentRecordsHref(material)}
                  >
                    {t("fieldCaptureScreen.checkRecentRecords")}
                  </a>
                  <button
                    type="button"
                    className="button button--secondary"
                    onClick={() => {
                      setIdempotencyKey(newIdempotencyKey());
                      setIdempotencyConflict(false);
                      setError(null);
                    }}
                  >
                    {t("fieldCaptureScreen.saveAsNewCapture")}
                  </button>
                </div>
              )}
            </div>
          )}
        </FormLayout>
      )}
    </section>
  );
}
