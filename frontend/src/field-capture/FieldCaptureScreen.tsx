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
import { FieldLabel } from "../components/FieldLabel";
import { PageHeader } from "../components/ReferenceUI";
import { ErrorState, LoadingState, Page } from "../components/WorkspaceUI";
import { getT } from "../i18n";
import { fieldCaptureCatalog } from "../i18n/catalogs/fieldCapture";
import {
  listLocations,
  locationsForScope,
  type LocationResponse,
} from "../locations/api";
import { useServerCapability, useServerVersion } from "../mobile/capabilities";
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
import { PositionCard, type PositionStatus } from "./PositionCard";
import "./field-capture.css";

const t = getT(fieldCaptureCatalog);
const DRAFT_STORAGE_KEY = "florabase:field-capture-draft:v1";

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

function loadDraft(): StoredDraft | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_STORAGE_KEY);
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

function saveDraft(draft: StoredDraft) {
  try {
    window.sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota / private mode errors.
  }
}

function clearDraft() {
  try {
    window.sessionStorage.removeItem(DRAFT_STORAGE_KEY);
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

function apiErrorMessage(failure: unknown): string {
  if (failure instanceof ApiError) {
    const detail = (failure.body as { detail?: unknown } | undefined)?.detail;
    if (detail && typeof detail === "object" && "message" in detail) {
      const message = (detail as { message?: unknown }).message;
      if (typeof message === "string" && message) return message;
    }
    if (Array.isArray(detail)) {
      return t("fieldCaptureScreen.invalidRequest");
    }
  }
  return t("fieldCaptureScreen.couldNotSave");
}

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
}

/** FIELD-CAPTURE-001: mobile-first field capture (photo + GPS -> material + provenance + W acquisition). */
export function FieldCaptureScreen({
  photoSuggestionSlot,
  cameraPrompt = false,
  draftId,
}: FieldCaptureScreenProps = {}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const token = activeCsrfToken(auth.state);
  const currentUserName =
    auth.state.status === "authenticated"
      ? (auth.state.session.display_name ?? auth.state.session.login_name)
      : "";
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

  const [initialDraft] = useState<StoredDraft | null>(() =>
    draftId ? null : loadDraft(),
  );
  const [idempotencyKey, setIdempotencyKey] = useState(
    () => initialDraft?.idempotencyKey ?? newIdempotencyKey(),
  );
  const [references, setReferences] = useState<
    | { status: "loading" }
    | { status: "error" }
    | { status: "draft_unavailable" }
    | {
        status: "ready";
        identities: BotanicalIdentityResponse[];
        locations: LocationResponse[];
      }
  >({ status: "loading" });
  const [loadedDraft, setLoadedDraft] =
    useState<FieldCaptureDraftResponse | null>(null);
  const [draftCount, setDraftCount] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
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
    draftId || (initialDraft?.latitude && initialDraft.longitude)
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
  >("editing");
  const [error, setError] = useState<string | null>(null);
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

  useEffect(() => {
    if (!authorized || unsupported) return;
    const controller = new AbortController();
    if (hasFieldCaptureDrafts) {
      void listFieldCaptureDrafts(capability, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) setDraftCount(res.total);
        })
        .catch(() => undefined);
    }

    if (draftId) {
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
          setReferences({ status: "ready", identities, locations });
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
    } else {
      void Promise.all([
        listBotanicalIdentities(capability, controller.signal),
        listLocations(capability, controller.signal),
      ])
        .then(([identities, locations]) => {
          setReferences({ status: "ready", identities, locations });
        })
        .catch((failure: unknown) => {
          if (controller.signal.aborted || isExpectedAuthCancellation(failure))
            return;
          if (failure instanceof ApiError && failure.status === 401)
            sessionExpired();
          else setReferences({ status: "error" });
        });
    }
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    sessionExpired,
    attempt,
    draftId,
    unsupported,
    hasFieldCaptureDrafts,
  ]);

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

  // Request device GPS once on entering Field capture (never when editing a saved draft).
  useEffect(() => {
    if (
      unsupported ||
      draftId ||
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
  }, [draftId, initialDraft, unsupported]);

  // Persist text draft in sessionStorage to survive WebView camera restarts.
  useEffect(() => {
    if (draftId || phase === "done" || phase === "draft_saved") return;
    saveDraft({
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
    draftId,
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

  function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0] ?? null;
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    if (file) setShowCameraPrompt(false);
    setPhotoFile(file);
    setPhotoPreviewUrl(file ? URL.createObjectURL(file) : null);
    setExifFallback(null);
    if (file) {
      void readPhotoExifGps(file).then((coords) => {
        if (coords) setExifFallback(coords);
      });
    }
  }

  function removePhoto() {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoFile(null);
    setPhotoPreviewUrl(null);
    setExifFallback(null);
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

  function buildPayload(): FieldCaptureRequest | string {
    const trimmedName = name.trim();
    if (!trimmedName) return t("fieldCaptureScreen.enterScientificName");

    if (
      capturedOn?.precision !== "day" ||
      !capturedOn.month ||
      !capturedOn.day
    ) {
      return t("fieldCaptureScreen.captureDateRequired");
    }

    const material = resolvedMaterial();
    let quantity: FieldCaptureRequest["quantity"] = null;
    if (material === "plant_group") {
      const value = Number(count);
      if (!/^\d+$/.test(count.trim()) || value < 1) {
        return t("fieldCaptureScreen.enterCount");
      }
      quantity = { value, is_approximate: quantityKind === "approximate" };
    } else if (material === "vegetative_lot" && count.trim()) {
      const value = Number(count);
      if (!/^\d+$/.test(count.trim()) || value < 1) {
        return t("fieldCaptureScreen.enterCount");
      }
      quantity = { value, is_approximate: quantityKind === "approximate" };
    }

    const position = parsePositionInput();
    if (typeof position === "string") return position;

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
      captured_on: capturedOn,
      position,
      collector: collector.trim() || null,
      collector_number: collectorNumber.trim() || null,
      material_type: material === "vegetative_lot" ? cuttingType : null,
      quantity,
      label: label.trim() || null,
      location_id: locationId || null,
      notes: notes.trim() || null,
    };
  }

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    if (!token || phase !== "editing") return;
    const built = buildPayload();
    if (typeof built === "string") {
      setError(built);
      return;
    }

    setPhase("saving");
    setError(null);
    setIdempotencyConflict(false);
    setPhotoError(null);
    setCanRetryPhoto(true);

    let captureResult: FieldCaptureResponse;
    try {
      captureResult = draftId
        ? await completeFieldCaptureDraftAsNew(
            draftId,
            built,
            idempotencyKey,
            token,
            capability,
          )
        : await createFieldCapture(built, idempotencyKey, token, capability);
    } catch (failure: unknown) {
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
      } else if (
        (failure instanceof ApiError && failure.status === 409) ||
        apiDetailCode(failure) === "idempotency_key_conflict"
      ) {
        setIdempotencyConflict(true);
        setError(t("fieldCaptureScreen.idempotencyConflict"));
      } else {
        setError(apiErrorMessage(failure));
      }
      setPhase("editing");
      return;
    }

    if (draftId) {
      setDraftCount((countValue) =>
        countValue !== null && countValue > 0 ? countValue - 1 : countValue,
      );
    } else {
      clearDraft();
    }
    setSaved(captureResult);

    if (photoFile && !loadedDraft?.photo_attachment_id) {
      setPhase("uploading_photo");
      try {
        const photo = await attachFieldCapturePhoto(
          captureResult.capture_id,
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
      }
    }

    setPhase("done");
  }

  async function saveForLater() {
    if (draftId || !token || phase !== "editing") return;
    if (
      capturedOn?.precision !== "day" ||
      !capturedOn.month ||
      !capturedOn.day
    ) {
      setError(t("fieldCaptureScreen.captureDateRequired"));
      return;
    }
    const parsedPosition = parsePositionInput();
    if (typeof parsedPosition === "string") {
      setError(parsedPosition);
      return;
    }
    if (!photoFile && parsedPosition === null) return;

    setPhase("saving_draft");
    setError(null);
    setIdempotencyConflict(false);
    setPhotoError(null);
    setCanRetryPhoto(true);

    let draftResult: FieldCaptureDraftResponse;
    try {
      draftResult = await createFieldCaptureDraft(
        {
          captured_on: capturedOn,
          position: parsedPosition
            ? {
                latitude: parsedPosition.latitude,
                longitude: parsedPosition.longitude,
                coordinate_accuracy_m: parsedPosition.coordinate_accuracy_m,
              }
            : null,
          notes: notes.trim() || null,
        },
        idempotencyKey,
        token,
        capability,
      );
    } catch (failure: unknown) {
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
      } else if (
        (failure instanceof ApiError && failure.status === 409) ||
        apiDetailCode(failure) === "idempotency_key_conflict"
      ) {
        setIdempotencyConflict(true);
        setError(t("fieldCaptureScreen.idempotencyConflict"));
      } else {
        setError(apiErrorMessage(failure));
      }
      setPhase("editing");
      return;
    }

    clearDraft();
    setSavedDraft(draftResult);
    if (!draftResult.replayed) {
      setDraftCount((value) => (value === null ? 1 : value + 1));
    }

    if (photoFile) {
      setPhase("uploading_photo");
      try {
        const uploaded = await uploadFieldCaptureDraftPhoto(
          draftResult.id,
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
    clearDraft();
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
    setError(null);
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
    phase === "uploading_photo";
  const hasDraftPosition =
    latitude.trim().length > 0 && longitude.trim().length > 0;
  const canSaveForLater = !busy && (Boolean(photoFile) || hasDraftPosition);

  if (!hasFieldCapture) {
    return (
      <Page titleId={ids.title} className="field-capture-page">
        <PageHeader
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
            <a href="#/dashboard" className="button button--primary">
              {t("fieldCaptureScreen.backHome")}
            </a>
          </div>
        </section>
      </Page>
    );
  }

  if (draftId && !hasFieldCaptureDrafts) {
    return (
      <Page titleId={ids.title} className="field-capture-page">
        <PageHeader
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
            <a href="#/field-capture" className="button button--primary">
              {t("fieldCaptureDrafts.newCapture")}
            </a>
            <a href="#/dashboard" className="button button--secondary">
              {t("fieldCaptureScreen.backHome")}
            </a>
          </div>
        </section>
      </Page>
    );
  }

  return (
    <Page titleId={ids.title} className="field-capture-page">
      <PageHeader
        titleId={ids.title}
        eyebrow={t("fieldCaptureScreen.collection")}
        title={t("fieldCaptureScreen.fieldCapture")}
        description={t("fieldCaptureScreen.subtitle")}
        actions={
          hasFieldCaptureDrafts ? (
            <a
              href="#/field-capture/drafts"
              className="button button--secondary field-capture-drafts-link"
            >
              <span>{t("fieldCaptureScreen.toComplete")}</span>
              {draftCount !== null && (
                <span className="field-capture-badge">{draftCount}</span>
              )}
            </a>
          ) : undefined
        }
      />

      {phase !== "done" &&
        phase !== "draft_saved" &&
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
            onChange={handlePhotoChange}
          />
        )}

      {phase === "editing" &&
        !draftId &&
        references.status !== "error" &&
        references.status !== "draft_unavailable" &&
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

      {phase === "draft_saved" && savedDraft ? (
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
            <a className="button button--primary" href="#/field-capture/drafts">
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
              className="button button--primary"
              href={fieldCaptureRecordHref(saved)}
            >
              {t("fieldCaptureScreen.openRecord")}
            </a>
            {draftId ? (
              <a
                className="button button--secondary"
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
          <a href="#/field-capture/drafts" className="button button--secondary">
            {t("fieldCaptureScreen.backToDrafts")}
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
        <form
          className="field-capture-form"
          onSubmit={(event) => {
            void submit(event);
          }}
          noValidate
        >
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
                        className="button button--secondary"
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
                    className="button button--secondary field-capture-photo-cta"
                  >
                    {t("fieldCaptureScreen.takeOrChoosePhoto")}
                  </label>
                ) : null}
                <p className="field-help">
                  {t("fieldCaptureScreen.photoHelp")}
                </p>
                {photoSuggestionSlot?.(photoFile)}
              </>
            )}
          </section>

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
                <div className="field">
                  <label htmlFor={ids.count}>
                    {t("fieldCaptureScreen.cuttingCount")}
                  </label>
                  <input
                    id={ids.count}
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
                </div>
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
                    <div className="field">
                      <FieldLabel required htmlFor={ids.count}>
                        {t("fieldCaptureScreen.howManyPlants")}
                      </FieldLabel>
                      <input
                        id={ids.count}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        step={1}
                        required
                        disabled={busy}
                        value={count}
                        onChange={(event) => {
                          setCount(event.currentTarget.value);
                        }}
                      />
                    </div>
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
                <div className="field">
                  <label htmlFor={ids.cultivar}>
                    {t("fieldCaptureScreen.cultivar")}
                  </label>
                  <input
                    id={ids.cultivar}
                    type="text"
                    disabled={busy}
                    value={cultivar}
                    onChange={(event) => {
                      setCultivar(event.currentTarget.value);
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor={ids.common}>
                    {t("fieldCaptureScreen.commonName")}
                  </label>
                  <input
                    id={ids.common}
                    type="text"
                    disabled={busy}
                    value={commonName}
                    onChange={(event) => {
                      setCommonName(event.currentTarget.value);
                    }}
                  />
                </div>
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
                id={ids.date}
                label={t("fieldCaptureScreen.captureDate")}
                value={capturedOn}
                disabled={busy}
                onChange={setCapturedOn}
              />
              <div className="field-capture-two-col">
                <div className="field">
                  <label htmlFor={ids.collector}>
                    {t("fieldCaptureScreen.collector")}
                  </label>
                  <input
                    id={ids.collector}
                    type="text"
                    placeholder={currentUserName}
                    disabled={busy}
                    value={collector}
                    onChange={(event) => {
                      setCollector(event.currentTarget.value);
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor={ids.collectorNumber}>
                    {t("fieldCaptureScreen.collectorNumber")}
                  </label>
                  <input
                    id={ids.collectorNumber}
                    type="text"
                    disabled={busy}
                    value={collectorNumber}
                    onChange={(event) => {
                      setCollectorNumber(event.currentTarget.value);
                    }}
                  />
                </div>
              </div>
              <div className="field">
                <label htmlFor={ids.siteName}>
                  {t("fieldCaptureScreen.siteNameOverride")}
                </label>
                <input
                  id={ids.siteName}
                  type="text"
                  placeholder={t("fieldCaptureScreen.siteNamePlaceholder")}
                  disabled={busy}
                  value={siteName}
                  onChange={(event) => {
                    setSiteName(event.currentTarget.value);
                  }}
                />
              </div>
              <ReferencePicker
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
              <div className="field">
                <label htmlFor={ids.label}>
                  {t("fieldCaptureScreen.label")}
                </label>
                <input
                  id={ids.label}
                  type="text"
                  disabled={busy}
                  value={label}
                  onChange={(event) => {
                    setLabel(event.currentTarget.value);
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor={ids.notes}>
                  {t("fieldCaptureScreen.notes")}
                </label>
                <textarea
                  id={ids.notes}
                  rows={3}
                  disabled={busy}
                  value={notes}
                  onChange={(event) => {
                    setNotes(event.currentTarget.value);
                  }}
                />
              </div>
            </div>
          </details>

          {error && (
            <div
              className="field-capture-notice field-capture-notice--error"
              role="alert"
            >
              <p>{error}</p>
              {idempotencyConflict && (
                <div className="field-capture-notice__actions">
                  <a
                    className="button button--secondary"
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

          <div className="field-capture-submit field-capture-actions">
            <button
              type="submit"
              className="button button--primary field-capture-submit__button"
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
                className="button button--secondary field-capture-submit__button"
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
          </div>
        </form>
      )}
    </Page>
  );
}
