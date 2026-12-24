import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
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
import { botanicalIdentityChoice } from "../botanical-identities/names";
import { IdentityCreateDialog } from "../botanical-identities/IdentityCreateDialog";
import { Field, FieldGroup } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import { FormSteps } from "../components/form/FormSteps";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
  type FormErrorSpec,
} from "../components/form/formErrors";
import { useRecordName } from "../components/recordPresentation";
import { TaskDialog } from "../components/TaskDialog";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import {
  listLocations,
  locationsForScope,
  type LocationResponse,
} from "../locations/api";
import {
  getPlantGroup,
  type PlantGroupResponse,
  type PlantResponse,
} from "../plants/api";
import { hasDateDraft } from "../seed-lots/dateControls";
import { PartialDateField } from "../seed-lots/PartialDateField";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  createPlantGroupFromSowing,
  getSowing,
  type PartialDate,
  type SowingLifecycle,
  type SowingResponse,
} from "../sowings/api";
import {
  defaultCounterPadding,
  expandLabelPattern,
  extractPlantsFromGroup,
  MAX_BATCH_COUNT,
  MAX_LABEL_LENGTH,
  normalizeSingleLineLabel,
  potOnSowing,
  previewLabelSample,
  propagationErrorDetail,
} from "./api";
import { getT } from "../i18n";
import { propagationCatalog } from "../i18n/catalogs/propagation";
import { formatPartialDate as formatIsoPartialDate } from "../i18n/format";
const t = getT(propagationCatalog);

export type PotOnSource =
  | { kind: "sowing"; sowing: SowingResponse }
  | { kind: "group"; group: PlantGroupResponse };

type PotOnMode = "plants" | "group";
type Step = "form" | "preview" | "success";
const stepNames = [t("potOnDialog.stepDetails"), t("potOnDialog.stepReview")];
type WritableSowingLifecycle = Exclude<SowingLifecycle, "reversed">;

const sowingLifecycleOptions: {
  value: WritableSowingLifecycle;
  label: string;
  display: string;
}[] = [
  {
    value: "active",
    label: t("potOnDialog.keepActive"),
    display: t("potOnDialog.active"),
  },
  {
    value: "completed",
    label: t("potOnDialog.completeSowing"),
    display: t("potOnDialog.completed"),
  },
  {
    value: "failed",
    label: t("potOnDialog.markFailed"),
    display: t("potOnDialog.failed"),
  },
  {
    value: "abandoned",
    label: t("potOnDialog.abandonSowing"),
    display: t("potOnDialog.abandoned"),
  },
];

function todayPartialDate(): PartialDate {
  const now = new Date();
  return {
    precision: "day",
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

function defaultSowingLifecycle(
  sowing: SowingResponse,
  count: number,
): WritableSowingLifecycle {
  if (sowing.germinated_count !== null && count >= sowing.germinated_count) {
    return "completed";
  }
  return "active";
}

function initialCountFor(source: PotOnSource): number {
  if (source.kind === "sowing") {
    const germinated = source.sowing.germinated_count;
    if (germinated !== null && germinated >= 1) {
      return Math.min(germinated, MAX_BATCH_COUNT);
    }
    return 1;
  }
  const qty = source.group.quantity;
  if (qty && !qty.is_approximate && qty.value >= 1) {
    return Math.min(qty.value, 1);
  }
  return 1;
}

function defaultPatternFor(source: PotOnSource): string {
  const label =
    source.kind === "sowing" ? source.sowing.label : source.group.label;
  return label ? `${label}-{n}` : "";
}

function formatPartialDate(value: PartialDate | null): string {
  if (!value) return t("potOnDialog.notRecorded");
  return formatIsoPartialDate(value);
}

/** Refusals that a new look at the source must settle before trying again. */
const STALE_CODES = new Set([
  "stale_preview",
  "sowing_not_active",
  "reversed_sowing_is_historical",
  "plant_group_not_active",
  "plant_group_quantity_exceeded",
  "propagation_concurrency_conflict",
]);

const kinds = ["sowing", "group"] as const;
const potOnErrorSpecs = Object.fromEntries(
  kinds.map((kind): [PotOnSource["kind"], FormErrorSpec] => [
    kind,
    {
      aliases: { plant_group: "", "plant_group.quantity": "count" },
      codes: {
        botanical_identity_not_found: "botanical_identity_id",
        location_not_found: "location_id",
        location_scope_not_supported: "location_id",
      },
      codeMessages: {
        stale_preview:
          kind === "sowing"
            ? t("potOnDialog.thisSowingChangedBeforeConfirmation")
            : t("potOnDialog.thisPlantGroupChangedBefore"),
        sowing_not_active: t("potOnDialog.thisSowingIsNoLonger"),
        reversed_sowing_is_historical: t(
          "potOnDialog.thisSowingHasBeenReversed",
        ),
        plant_group_not_active: t("potOnDialog.thisPlantGroupIsNo"),
        plant_group_quantity_exceeded: t(
          "potOnDialog.theRequestedCountExceedsThe",
        ),
        location_scope_not_supported: t(
          "potOnDialog.theSelectedLocationDoesNot",
        ),
        propagation_concurrency_conflict: t(
          "potOnDialog.concurrentChangesConflictedRefreshAnd",
        ),
      },
      fallback:
        kind === "sowing"
          ? t("potOnDialog.florabaseCouldNotPotOn")
          : t("potOnDialog.florabaseCouldNotSplitPlants"),
    },
  ]),
) as Record<PotOnSource["kind"], FormErrorSpec>;

export function PotOnDialog({
  source: initialSource,
  identities: providedIdentities,
  locations: providedLocations,
  returnFocusTo,
  fallbackFocusTo,
  onClose,
  onSowingUpdated,
  onGroupUpdated,
}: {
  source: PotOnSource;
  identities?: BotanicalIdentityResponse[];
  locations?: LocationResponse[];
  returnFocusTo?: RefObject<HTMLElement | null>;
  fallbackFocusTo?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onSowingUpdated?: (sowing: SowingResponse) => void;
  onGroupUpdated?: (group: PlantGroupResponse, plants: PlantResponse[]) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const recordName = useRecordName();
  const titleId = useId();
  const countId = useId();
  const patternId = useId();
  const startId = useId();
  const paddingId = useId();
  const groupLabelId = useId();
  const notesId = useId();

  const [source, setSource] = useState<PotOnSource>(initialSource);
  const [fetchedReferences, setFetchedReferences] = useState<
    | { status: "loading" }
    | { status: "error" }
    | {
        status: "ready";
        identities: BotanicalIdentityResponse[];
        locations: LocationResponse[];
      }
  >({ status: "loading" });
  // Identities created from the picker here (UX-ENTRY-002) join whichever list is in use.
  const [createdIdentities, setCreatedIdentities] = useState<
    BotanicalIdentityResponse[]
  >([]);
  const [identityDraft, setIdentityDraft] = useState<string | null>(null);
  const references = useMemo(() => {
    const base =
      providedIdentities && providedLocations
        ? {
            status: "ready" as const,
            identities: providedIdentities,
            locations: providedLocations,
          }
        : fetchedReferences;
    if (base.status !== "ready" || createdIdentities.length === 0) return base;
    const created = new Set(createdIdentities.map((item) => item.id));
    return {
      ...base,
      identities: [
        ...base.identities.filter((item) => !created.has(item.id)),
        ...createdIdentities,
      ],
    };
  }, [
    fetchedReferences,
    providedIdentities,
    providedLocations,
    createdIdentities,
  ]);
  const [refAttempt, setRefAttempt] = useState(0);

  const [mode, setMode] = useState<PotOnMode>("plants");
  const [countInput, setCountInput] = useState(() =>
    String(initialCountFor(initialSource)),
  );
  const [labelPattern, setLabelPattern] = useState(() =>
    defaultPatternFor(initialSource),
  );
  const [groupLabel, setGroupLabel] = useState(() =>
    initialSource.kind === "sowing" ? (initialSource.sowing.label ?? "") : "",
  );
  const [counterStartInput, setCounterStartInput] = useState("1");
  const [counterPaddingInput, setCounterPaddingInput] = useState("");
  const [identityId, setIdentityId] = useState(() =>
    initialSource.kind === "sowing"
      ? initialSource.sowing.seed_lot.botanical_identity_id
      : initialSource.group.botanical_identity_id,
  );
  const [locationId, setLocationId] = useState(() => {
    const rawLocation =
      initialSource.kind === "sowing"
        ? (initialSource.sowing.location_id ?? "")
        : (initialSource.group.location_id ?? "");
    if (!rawLocation || !providedLocations) return rawLocation;
    const valid = locationsForScope(providedLocations, "plants").some(
      (item) => item.id === rawLocation,
    );
    return valid ? rawLocation : "";
  });
  const [entryDate, setEntryDate] = useState<PartialDate | null>(() =>
    todayPartialDate(),
  );
  const [notes, setNotes] = useState("");
  const [resultingLifecycle, setResultingLifecycle] =
    useState<WritableSowingLifecycle>(() =>
      initialSource.kind === "sowing"
        ? defaultSowingLifecycle(
            initialSource.sowing,
            initialCountFor(initialSource),
          )
        : "active",
    );
  const [lifecycleManuallyChosen, setLifecycleManuallyChosen] = useState(false);

  const [step, setStep] = useState<Step>("form");
  const [pending, setPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
  const [staleConflict, setStaleConflict] = useState(false);
  const [result, setResult] = useState<
    | { kind: "plants"; plants: PlantResponse[]; summary: string }
    | { kind: "group"; group: PlantGroupResponse; summary: string }
    | null
  >(null);
  const successRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const draft = JSON.stringify({
    mode,
    countInput,
    labelPattern,
    groupLabel,
    counterStartInput,
    counterPaddingInput,
    identityId,
    entryDate,
    notes,
    resultingLifecycle,
  });
  const [baseline] = useState({ draft, locationId });
  const { dismiss, discardDialog } = useFormDismissal({
    busy: pending,
    onClose,
    isDirty: () => {
      if (step === "success" || references.status !== "ready") return false;
      // A stored location that cannot hold plants is cleared on load: not a change made here.
      const startLocation = locationsForScope(
        references.locations,
        "plants",
      ).some(({ id }) => id === baseline.locationId)
        ? baseline.locationId
        : "";
      return (
        draft !== baseline.draft ||
        locationId !== startLocation ||
        hasDateDraft(formRef.current)
      );
    },
  });

  useEffect(() => {
    if (providedIdentities && providedLocations) {
      return;
    }
    if (!authorized) return;
    const controller = new AbortController();
    void Promise.all([
      providedIdentities
        ? Promise.resolve(providedIdentities)
        : listBotanicalIdentities(capability, controller.signal),
      providedLocations
        ? Promise.resolve(providedLocations)
        : listLocations(capability, controller.signal),
    ])
      .then(([identities, locations]) => {
        if (controller.signal.aborted) return;
        setFetchedReferences({ status: "ready", identities, locations });
        setLocationId((current) => {
          if (!current) return "";
          const supported = locationsForScope(locations, "plants").some(
            (item) => item.id === current,
          );
          return supported ? current : "";
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error)) {
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
        } else {
          setFetchedReferences({ status: "error" });
        }
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    providedIdentities,
    providedLocations,
    refAttempt,
    sessionExpired,
  ]);

  const exactGroupQuantity =
    source.kind === "group" &&
    source.group.quantity &&
    !source.group.quantity.is_approximate
      ? source.group.quantity.value
      : null;

  const approximateGroupQuantity =
    source.kind === "group" && source.group.quantity?.is_approximate
      ? source.group.quantity.value
      : null;

  const maxCount =
    exactGroupQuantity !== null
      ? Math.min(exactGroupQuantity, MAX_BATCH_COUNT)
      : MAX_BATCH_COUNT;

  const parsedCount = /^\d+$/.test(countInput.trim())
    ? Number(countInput.trim())
    : NaN;
  const parsedStart = /^\d+$/.test(counterStartInput.trim())
    ? Number(counterStartInput.trim())
    : NaN;
  const parsedPadding =
    counterPaddingInput.trim() === ""
      ? null
      : /^\d+$/.test(counterPaddingInput.trim())
        ? Number(counterPaddingInput.trim())
        : NaN;

  const autoPadding =
    Number.isInteger(parsedCount) &&
    parsedCount >= 1 &&
    Number.isInteger(parsedStart) &&
    parsedStart >= 0
      ? defaultCounterPadding(parsedCount, parsedStart)
      : 1;

  const labelExpansion = useMemo(() => {
    if (source.kind === "sowing" && mode === "group") {
      return { labels: [], duplicateWarning: false };
    }
    if (
      !Number.isInteger(parsedCount) ||
      parsedCount < 1 ||
      parsedCount > MAX_BATCH_COUNT ||
      !Number.isInteger(parsedStart) ||
      parsedStart < 0 ||
      (parsedPadding !== null &&
        (!Number.isInteger(parsedPadding) || parsedPadding < 0))
    ) {
      return { labels: [], duplicateWarning: false };
    }
    return expandLabelPattern(
      labelPattern,
      parsedCount,
      parsedStart,
      parsedPadding,
    );
  }, [
    labelPattern,
    mode,
    parsedCount,
    parsedPadding,
    parsedStart,
    source.kind,
  ]);

  const labelSample = useMemo(
    () => previewLabelSample(labelExpansion.labels),
    [labelExpansion.labels],
  );

  const plantLocations = useMemo(
    () =>
      references.status === "ready"
        ? locationsForScope(references.locations, "plants")
        : [],
    [references],
  );

  const selectedLocation = useMemo(
    () => plantLocations.find((item) => item.id === locationId) ?? null,
    [locationId, plantLocations],
  );

  const selectedIdentity = useMemo(
    () =>
      references.status === "ready"
        ? (references.identities.find((item) => item.id === identityId) ?? null)
        : null,
    [identityId, references],
  );

  function handleCountChange(nextValue: string) {
    setCountInput(nextValue);
    if (source.kind === "sowing" && !lifecycleManuallyChosen) {
      const numeric = /^\d+$/.test(nextValue.trim())
        ? Number(nextValue.trim())
        : NaN;
      if (Number.isInteger(numeric) && numeric >= 1) {
        setResultingLifecycle(defaultSowingLifecycle(source.sowing, numeric));
      }
    }
  }

  function validateForm(formElement: HTMLFormElement): FormError[] {
    const nextErrors: FormError[] = [];
    if (
      !Number.isInteger(parsedCount) ||
      parsedCount < 1 ||
      parsedCount > maxCount
    ) {
      if (exactGroupQuantity !== null && parsedCount > exactGroupQuantity) {
        nextErrors.push({
          field: "count",
          message: t("potOnDialog.countCannotExceedTheExact", {
            exactGroupQuantity: String(exactGroupQuantity),
          }),
        });
      } else {
        nextErrors.push({
          field: "count",
          message: t("potOnDialog.countMustBeAWhole", {
            maxCount: String(maxCount),
          }),
        });
      }
    }
    if (source.kind === "sowing" && mode === "group") {
      const normalized = normalizeSingleLineLabel(groupLabel);
      if (normalized.error) {
        nextErrors.push({ field: "label", message: normalized.error });
      } else if (
        normalized.normalized &&
        normalized.normalized.length > MAX_LABEL_LENGTH
      ) {
        nextErrors.push({
          field: "label",
          message: t("potOnDialog.labelMustNotExceedCharacters", {
            MAX_LABEL_LENGTH: String(MAX_LABEL_LENGTH),
          }),
        });
      }
    } else {
      if (!Number.isInteger(parsedStart) || parsedStart < 0) {
        nextErrors.push({
          field: "counter_start",
          message: t("potOnDialog.counterStartMustBeZero"),
        });
      }
      if (
        parsedPadding !== null &&
        (!Number.isInteger(parsedPadding) ||
          parsedPadding < 0 ||
          parsedPadding > MAX_LABEL_LENGTH)
      ) {
        nextErrors.push({
          field: "counter_padding",
          message: t("potOnDialog.counterPaddingMustBeA"),
        });
      }
      if (
        nextErrors.length === 0 &&
        Number.isInteger(parsedCount) &&
        parsedCount >= 1 &&
        parsedCount <= MAX_BATCH_COUNT
      ) {
        const checked = expandLabelPattern(
          labelPattern,
          parsedCount,
          parsedStart,
          parsedPadding,
        );
        if (checked.error)
          nextErrors.push({ field: "label_pattern", message: checked.error });
      }
    }
    return collectErrors(formElement, nextErrors);
  }

  function handlePreview(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const nextErrors = validateForm(event.currentTarget);
    if (nextErrors.length > 0) {
      setErrors(nextErrors);
      setStaleConflict(false);
      return;
    }
    setErrors([]);
    setStaleConflict(false);
    setStep("preview");
  }

  async function handleRefreshSource() {
    if (refreshing || pending) return;
    setRefreshing(true);
    try {
      if (source.kind === "sowing") {
        const fresh = await getSowing(source.sowing.id, capability);
        setSource({ kind: "sowing", sowing: fresh });
        onSowingUpdated?.(fresh);
        setStaleConflict(false);
        setErrors(
          fresh.lifecycle !== "active"
            ? [
                {
                  field: null,
                  message: t("potOnDialog.sowingIsNowAndCannot", {
                    lifecycle: fresh.lifecycle,
                  }),
                },
              ]
            : [],
        );
        setStep("form");
      } else {
        const fresh = await getPlantGroup(source.group.id, capability);
        setSource({ kind: "group", group: fresh });
        onGroupUpdated?.(fresh, []);
        setStaleConflict(false);
        setErrors(
          fresh.lifecycle !== "active"
            ? [
                {
                  field: null,
                  message: t("potOnDialog.plantGroupIsNowAnd", {
                    lifecycle: fresh.lifecycle,
                  }),
                },
              ]
            : [],
        );
        setStep("form");
      }
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
      } else {
        setErrors([
          {
            field: null,
            message: t("potOnDialog.florabaseCouldNotRefreshThe"),
          },
        ]);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleConfirm() {
    if (pending) return;
    const csrfToken = activeCsrfToken(auth.state);
    if (!csrfToken) return;
    setPending(true);
    setErrors([]);
    setStaleConflict(false);
    try {
      if (source.kind === "sowing" && mode === "plants") {
        const response = await potOnSowing(
          source.sowing.id,
          {
            count: parsedCount,
            label_pattern: labelPattern.trim() ? labelPattern : null,
            counter_start: parsedStart,
            counter_padding: parsedPadding,
            botanical_identity_id: identityId,
            location_id: locationId || null,
            collection_entry_date: entryDate,
            notes: notes.trim() ? notes : null,
            plant_lifecycle: "active",
            resulting_sowing_lifecycle: resultingLifecycle,
            expected_sowing_updated_at: source.sowing.updated_at,
          },
          csrfToken,
          capability,
        );
        setSource({ kind: "sowing", sowing: response.sowing });
        onSowingUpdated?.(response.sowing);
        const lifecycleDisplay =
          sowingLifecycleOptions.find(
            (item) => item.value === response.sowing.lifecycle,
          )?.display ?? response.sowing.lifecycle;
        setResult({
          kind: "plants",
          plants: response.plants,
          summary: t("potOnDialog.createdPlantsSowingIsNow", {
            count: response.plants.length,
            lifecycleDisplay,
          }),
        });
        setStep("success");
        window.setTimeout(() => successRef.current?.focus(), 0);
      } else if (source.kind === "sowing" && mode === "group") {
        const response = await createPlantGroupFromSowing(
          source.sowing.id,
          {
            plant_group: {
              botanical_identity_id: identityId,
              label: groupLabel.trim() ? groupLabel : null,
              collection_entry_date: entryDate,
              location_id: locationId || null,
              lifecycle: "active",
              notes: notes.trim() ? notes : null,
              quantity: { value: parsedCount, is_approximate: false },
            },
            resulting_sowing_lifecycle: resultingLifecycle,
          },
          csrfToken,
          capability,
        );
        setSource({ kind: "sowing", sowing: response.sowing });
        onSowingUpdated?.(response.sowing);
        const lifecycleDisplay =
          sowingLifecycleOptions.find(
            (item) => item.value === response.sowing.lifecycle,
          )?.display ?? response.sowing.lifecycle;
        setResult({
          kind: "group",
          group: response.plant_group,
          summary: t("potOnDialog.created1PlantGroupOf", {
            parsedCount: String(parsedCount),
            lifecycleDisplay,
          }),
        });
        setStep("success");
        window.setTimeout(() => successRef.current?.focus(), 0);
      } else if (source.kind === "group") {
        const response = await extractPlantsFromGroup(
          source.group.id,
          {
            count: parsedCount,
            label_pattern: labelPattern.trim() ? labelPattern : null,
            counter_start: parsedStart,
            counter_padding: parsedPadding,
            botanical_identity_id: identityId,
            location_id: locationId || null,
            collection_entry_date: entryDate,
            notes: notes.trim() ? notes : null,
            expected_plant_group_updated_at: source.group.updated_at,
          },
          csrfToken,
          capability,
        );
        setSource({ kind: "group", group: response.plant_group });
        onGroupUpdated?.(response.plant_group, response.plants);
        const qtySummary = response.plant_group.quantity
          ? response.plant_group.quantity.is_approximate
            ? t("potOnDialog.groupRemains", {
                value: String(response.plant_group.quantity.value),
              })
            : response.plant_group.lifecycle === "completed"
              ? t("potOnDialog.groupIsNowCompleted0")
              : t("potOnDialog.groupQuantityIsNow", {
                  value: String(response.plant_group.quantity.value),
                })
          : t("potOnDialog.groupQuantityRemainsUnknown");
        setResult({
          kind: "plants",
          plants: response.plants,
          summary: t("potOnDialog.splitPlantsFromGroup", {
            count: response.plants.length,
            qtySummary,
          }),
        });
        setStep("success");
        window.setTimeout(() => successRef.current?.focus(), 0);
      }
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setPending(false);
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
      } else {
        const found = formErrorsFrom(error, potOnErrorSpecs[source.kind]);
        const stale =
          error instanceof ApiError &&
          STALE_CODES.has(propagationErrorDetail(error).code ?? "");
        setErrors(found);
        setStaleConflict(stale);
        // The review has no fields: go back to the ones the server refused.
        if (found.some(({ field }) => field !== null)) setStep("form");
      }
    } finally {
      setPending(false);
    }
  }

  const previewSentence = useMemo(() => {
    const noun = t("potOnDialog.plants2", { count: parsedCount });
    const locationPart = selectedLocation
      ? ` in ${selectedLocation.display_path}`
      : "";
    if (source.kind === "sowing") {
      const lifecycleDisplay =
        sowingLifecycleOptions.find((item) => item.value === resultingLifecycle)
          ?.display ?? resultingLifecycle;
      const sowingClause = t("potOnDialog.sowingBecomes", { lifecycleDisplay });
      if (mode === "group") {
        const normalized = normalizeSingleLineLabel(groupLabel).normalized;
        const labelPart = normalized ? ` ${normalized}` : "";
        return t("potOnDialog.willCreate1PlantGroup", {
          parsedCount: String(parsedCount),
          labelPart,
          locationPart,
          sowingClause,
        });
      }
      const labelPart =
        labelSample.first && labelSample.last
          ? parsedCount === 1
            ? ` ${labelSample.first}`
            : ` ${labelSample.first} … ${labelSample.last}`
          : t("potOnDialog.unlabelledSuffix");
      return t("potOnDialog.willCreate", {
        parsedCount: String(parsedCount),
        noun,
        labelPart,
        locationPart,
        sowingClause,
      });
    }
    const labelPart =
      labelSample.first && labelSample.last
        ? parsedCount === 1
          ? ` ${labelSample.first}`
          : ` ${labelSample.first} … ${labelSample.last}`
        : t("potOnDialog.unlabelledSuffix");
    const groupClause =
      exactGroupQuantity !== null
        ? exactGroupQuantity - parsedCount === 0
          ? t("potOnDialog.groupBecomesCompleted")
          : t("potOnDialog.groupQuantityBecomes", {
              value: String(exactGroupQuantity - parsedCount),
            })
        : approximateGroupQuantity !== null
          ? t("potOnDialog.approximateGroupQuantityRemainsUnchanged", {
              approximateGroupQuantity: String(approximateGroupQuantity),
            })
          : t("potOnDialog.unknownGroupQuantityRemainsUnchanged");
    return t("potOnDialog.willCreateParsedCountNounLabel", {
      parsedCount: String(parsedCount),
      noun,
      labelPart,
      locationPart,
      groupClause,
    });
  }, [
    approximateGroupQuantity,
    exactGroupQuantity,
    groupLabel,
    labelSample.first,
    labelSample.last,
    mode,
    parsedCount,
    resultingLifecycle,
    selectedLocation,
    source.kind,
  ]);

  const dialogTitle =
    source.kind === "sowing"
      ? t("potOnDialog.potOnSeedlings")
      : t("potOnDialog.splitIntoPlants");
  const sourceDisplayName =
    source.kind === "sowing"
      ? recordName(source.sowing, t("potOnDialog.unlabelledSowing"))
      : recordName(source.group, t("potOnDialog.unlabelledPlantGroup"));

  return (
    <>
      <TaskDialog
        title={dialogTitle}
        className="pot-on-dialog"
        returnFocusTo={returnFocusTo}
        fallbackFocusTo={fallbackFocusTo}
        dismissOnBackdrop
        onClose={dismiss}
      >
        <h2 id={titleId}>{dialogTitle}</h2>
        <p className="field-help">
          {t.rich("potOnDialog.from", {
            sourceDisplayName,
            strong: (chunks) => <strong>{chunks}</strong>,
          })}
        </p>

        {references.status === "loading" ? (
          <div role="status">
            <p>{t("potOnDialog.loadingBotanicalIdentitiesAndLocations")}</p>
            <div className="actions">
              <button
                type="button"
                className="button--secondary"
                onClick={onClose}
              >
                {t("potOnDialog.cancel")}
              </button>
            </div>
          </div>
        ) : references.status === "error" ? (
          <div>
            <div className="notice notice--error" role="alert">
              {t("potOnDialog.florabaseCouldNotLoadBotanical")}
            </div>
            <div className="actions">
              <button
                type="button"
                className="button--secondary"
                onClick={onClose}
              >
                {t("potOnDialog.close")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setFetchedReferences({ status: "loading" });
                  setRefAttempt((value) => value + 1);
                }}
              >
                {t("potOnDialog.retry")}
              </button>
            </div>
          </div>
        ) : step === "success" && result ? (
          <div>
            <div
              className="notice notice--success"
              role="status"
              tabIndex={-1}
              ref={successRef}
            >
              <p>{result.summary}</p>
            </div>
            {result.kind === "plants" ? (
              <div style={{ marginBlock: "0.75rem" }}>
                <p className="field-help">{t("potOnDialog.createdPlants")}</p>
                <ul
                  style={{
                    maxHeight: "14rem",
                    overflowY: "auto",
                    paddingInlineStart: "1.25rem",
                    marginBlock: "0.5rem",
                  }}
                >
                  {result.plants.map((plant) => (
                    <li key={plant.id}>
                      <a href={`#/plants/${plant.id}`} onClick={onClose}>
                        {plant.label ?? plant.botanical_identity.display_label}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p style={{ marginBlock: "0.75rem" }}>
                <a href={`#/plant-groups/${result.group.id}`} onClick={onClose}>
                  {t("potOnDialog.open", {
                    value:
                      result.group.label ??
                      result.group.botanical_identity.display_label,
                  })}
                </a>
              </p>
            )}
            <div className="actions">
              <button
                className="button--primary"
                type="button"
                onClick={onClose}
              >
                {t("potOnDialog.done")}
              </button>
            </div>
          </div>
        ) : step === "preview" ? (
          <FormLayout
            key="preview"
            errors={errors}
            pending={pending || refreshing}
            onSubmit={(event) => {
              event.preventDefault();
              if (!staleConflict) void handleConfirm();
            }}
            header={<FormSteps steps={stepNames} current={1} />}
            cancel={
              <button
                type="button"
                className="button--secondary"
                disabled={pending || refreshing}
                onClick={() => {
                  setErrors([]);
                  setStaleConflict(false);
                  setStep("form");
                }}
              >
                {t("potOnDialog.backToEdit")}
              </button>
            }
            submit={
              staleConflict ? (
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => {
                    void handleRefreshSource();
                  }}
                >
                  {refreshing
                    ? t("potOnDialog.refreshing")
                    : source.kind === "sowing"
                      ? t("potOnDialog.refreshSowing")
                      : t("potOnDialog.refreshPlantGroup")}
                </button>
              ) : (
                <button
                  className="button--primary"
                  type="submit"
                  disabled={pending}
                >
                  {pending
                    ? t("potOnDialog.creating")
                    : source.kind === "sowing"
                      ? t("potOnDialog.confirmPotOn")
                      : t("potOnDialog.confirmSplit")}
                </button>
              )
            }
          >
            <div className="notice" aria-live="polite">
              <p>
                <strong>{previewSentence}</strong>
              </p>
            </div>
            <dl
              style={{ display: "grid", gap: "0.5rem", marginBlock: "0.75rem" }}
            >
              <div>
                <dt>{t("potOnDialog.botanicalIdentity")}</dt>
                <dd>
                  {selectedIdentity?.display_label ??
                    t("potOnDialog.selectedIdentity")}
                </dd>
              </div>
              <div>
                <dt>{t("potOnDialog.location")}</dt>
                <dd>
                  {selectedLocation?.display_path ??
                    t("potOnDialog.notRecorded")}
                </dd>
              </div>
              <div>
                <dt>{t("potOnDialog.collectionEntryDate")}</dt>
                <dd>{formatPartialDate(entryDate)}</dd>
              </div>
              {(source.kind === "group" || mode === "plants") &&
                labelSample.head.length > 0 && (
                  <div>
                    <dt>
                      {t("potOnDialog.labels", {
                        parsedCount: String(parsedCount),
                      })}
                    </dt>
                    <dd>
                      {labelSample.head.join(", ")}
                      {labelSample.omitted > 0 && labelSample.tail
                        ? t("potOnDialog.more", {
                            omitted: String(labelSample.omitted),
                            tail: labelSample.tail,
                          })
                        : labelSample.tail
                          ? `, ${labelSample.tail}`
                          : ""}
                    </dd>
                  </div>
                )}
            </dl>
          </FormLayout>
        ) : (
          <FormLayout
            key="form"
            formRef={formRef}
            errors={errors}
            pending={pending}
            onSubmit={handlePreview}
            header={<FormSteps steps={stepNames} current={0} />}
            cancel={
              <button
                type="button"
                className="button--secondary"
                disabled={pending}
                onClick={dismiss}
              >
                {t("potOnDialog.cancel")}
              </button>
            }
            submit={
              <button
                className="button--primary"
                type="submit"
                disabled={pending}
              >
                {t("potOnDialog.reviewConfirm")}
              </button>
            }
          >
            {source.kind === "sowing" && (
              <FieldGroup
                name="create_as"
                label={t("potOnDialog.createAs")}
                className="sowing-state-options"
              >
                <label>
                  <input
                    type="radio"
                    name="pot-on-mode"
                    checked={mode === "plants"}
                    disabled={pending}
                    onChange={() => {
                      setMode("plants");
                    }}
                  />
                  {t("potOnDialog.nIndividualPlants")}
                </label>
                <label>
                  <input
                    type="radio"
                    name="pot-on-mode"
                    checked={mode === "group"}
                    disabled={pending}
                    onChange={() => {
                      setMode("group");
                    }}
                  />
                  {t("potOnDialog.onePlantGroupOfN")}
                </label>
              </FieldGroup>
            )}

            <Field
              name="count"
              id={countId}
              label={
                source.kind === "sowing"
                  ? t("potOnDialog.numberOfSeedlings")
                  : t("potOnDialog.numberOfPlantsToSplit")
              }
              required
              help={
                source.kind === "sowing"
                  ? source.sowing.germinated_count !== null
                    ? t("potOnDialog.germinatedCountHintOnlyNot", {
                        germinated_count: String(
                          source.sowing.germinated_count,
                        ),
                        MAX_BATCH_COUNT: String(MAX_BATCH_COUNT),
                      })
                    : t("potOnDialog.noGerminatedCountRecorded1", {
                        MAX_BATCH_COUNT: String(MAX_BATCH_COUNT),
                      })
                  : exactGroupQuantity !== null
                    ? t("potOnDialog.exactGroupQuantitySplitUp", {
                        exactGroupQuantity: String(exactGroupQuantity),
                        maxCount: String(maxCount),
                      })
                    : approximateGroupQuantity !== null
                      ? t("potOnDialog.approximateGroupQuantityUpTo", {
                          approximateGroupQuantity: String(
                            approximateGroupQuantity,
                          ),
                          MAX_BATCH_COUNT: String(MAX_BATCH_COUNT),
                        })
                      : t("potOnDialog.groupQuantityIsUnknownAnd", {
                          MAX_BATCH_COUNT: String(MAX_BATCH_COUNT),
                        })
              }
            >
              {(control) => (
                <input
                  {...control}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={maxCount}

                  value={countInput}
                  disabled={pending}
                  onChange={(event) => {
                    handleCountChange(event.currentTarget.value);
                  }}
                />
              )}
            </Field>

            {approximateGroupQuantity !== null && (
              <div className="notice notice--duplicate" role="status">
                {t("potOnDialog.thisGroupHasAnApproximate", {
                  approximateGroupQuantity: String(approximateGroupQuantity),
                })}
              </div>
            )}

            {source.kind === "sowing" && mode === "group" ? (
              <Field
                name="label"
                id={groupLabelId}
                label={t("potOnDialog.plantGroupLabel")}
              >
                {(control) => (
                  <input
                    {...control}
                    value={groupLabel}
                    maxLength={MAX_LABEL_LENGTH}
                    disabled={pending}
                    onChange={(event) => {
                      setGroupLabel(event.currentTarget.value);
                    }}
                  />
                )}
              </Field>
            ) : (
              <>
                <Field
                  name="label_pattern"
                  id={patternId}
                  label={t("potOnDialog.labelPattern")}
                  help={
                    <>
                      {t("potOnDialog.use")} <code>{"{n}"}</code>{" "}
                      {t("potOnDialog.forTheCounterOrLeave")}
                    </>
                  }
                >
                  {(control) => (
                    <input
                      {...control}
                      placeholder={t("potOnDialog.labelPatternExample")}
                      value={labelPattern}
                      maxLength={MAX_LABEL_LENGTH}
                      disabled={pending}
                      onChange={(event) => {
                        setLabelPattern(event.currentTarget.value);
                      }}
                    />
                  )}
                </Field>

                <div className="form-grid">
                  <Field
                    name="counter_start"
                    id={startId}
                    label={t("potOnDialog.counterStart")}
                  >
                    {(control) => (
                      <input
                        {...control}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={counterStartInput}
                        disabled={pending}
                        onChange={(event) => {
                          setCounterStartInput(event.currentTarget.value);
                        }}
                      />
                    )}
                  </Field>
                  <Field
                    name="counter_padding"
                    id={paddingId}
                    label={t("potOnDialog.counterPadding")}
                  >
                    {(control) => (
                      <input
                        {...control}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={MAX_LABEL_LENGTH}
                        placeholder={t("potOnDialog.auto", {
                          autoPadding: String(autoPadding),
                        })}
                        value={counterPaddingInput}
                        disabled={pending}
                        onChange={(event) => {
                          setCounterPaddingInput(event.currentTarget.value);
                        }}
                      />
                    )}
                  </Field>
                </div>

                {labelExpansion.duplicateWarning && (
                  <div className="notice notice--duplicate" role="status">
                    {t("potOnDialog.patternDoesNotInclude")}{" "}
                    <code>{"{n}"}</code>{" "}
                    {t("potOnDialog.allPlantsWillReceiveThe", {
                      parsedCount,
                    })}
                  </div>
                )}

                {!labelExpansion.error && labelSample.head.length > 0 && (
                  <div className="field" aria-live="polite">
                    <span className="field-help">
                      {t.rich("potOnDialog.labelPreview", {
                        join: labelSample.head.join(", "),
                        value:
                          labelSample.omitted > 0 && labelSample.tail
                            ? `, …, ${labelSample.tail}`
                            : labelSample.tail
                              ? `, ${labelSample.tail}`
                              : "",
                        strong: (chunks) => <strong>{chunks}</strong>,
                      })}
                    </span>
                  </div>
                )}
              </>
            )}

            <ReferencePicker
              fieldName="botanical_identity_id"
              label={t("potOnDialog.botanicalIdentity")}
              required
              openOnFocus={false}
              disabled={pending}
              choices={references.identities.map((identity) =>
                botanicalIdentityChoice(identity),
              )}
              value={identityId}
              onChange={setIdentityId}
              onCreate={(query) => {
                setIdentityDraft(query);
              }}
              createLabel={t("potOnDialog.createIdentity")}
            />
            {identityDraft !== null && (
              <IdentityCreateDialog
                initialName={identityDraft}
                onClose={() => {
                  setIdentityDraft(null);
                }}
                onCreated={(identity) => {
                  setCreatedIdentities((current) => [
                    ...current.filter((item) => item.id !== identity.id),
                    identity,
                  ]);
                  setIdentityId(identity.id);
                  setIdentityDraft(null);
                }}
              />
            )}

            <ReferencePicker
              fieldName="location_id"
              label={t("potOnDialog.currentLocation")}
              placeholder={t("potOnDialog.notRecorded")}
              openOnFocus={false}
              disabled={pending}
              choices={plantLocations.map((location) => ({
                id: location.id,
                label: location.display_path,
                retired: Boolean(location.retired_at),
              }))}
              value={locationId}
              onChange={setLocationId}
            />

            <PartialDateField
              id="pot-on-entry-date"
              fieldName="collection_entry_date"
              label={t("potOnDialog.collectionEntryDate")}
              hidePrecisionLabel
              value={entryDate}
              disabled={pending}
              onChange={setEntryDate}
            />

            <Field name="notes" id={notesId} label={t("potOnDialog.notes")}>
              {(control) => (
                <textarea
                  {...control}
                  rows={2}
                  value={notes}
                  disabled={pending}
                  onChange={(event) => {
                    setNotes(event.currentTarget.value);
                  }}
                />
              )}
            </Field>

            {source.kind === "sowing" && (
              <FieldGroup
                name="resulting_sowing_lifecycle"
                label={t("potOnDialog.sowingAfterwards")}
                help={t("potOnDialog.defaultsToCompletedWhenThe")}
                className="sowing-state-options"
              >
                {sowingLifecycleOptions.map((option) => (
                  <label key={option.value}>
                    <input
                      type="radio"
                      name="pot-on-sowing-lifecycle"
                      checked={resultingLifecycle === option.value}
                      disabled={pending}
                      onChange={() => {
                        setLifecycleManuallyChosen(true);
                        setResultingLifecycle(option.value);
                      }}
                    />
                    {option.label}
                  </label>
                ))}
              </FieldGroup>
            )}
          </FormLayout>
        )}
      </TaskDialog>
      {discardDialog}
    </>
  );
}

export function PotOnLauncher({
  source,
  identities,
  locations,
  fallbackFocusTo,
  onSowingUpdated,
  onGroupUpdated,
}: {
  source: PotOnSource;
  identities?: BotanicalIdentityResponse[];
  locations?: LocationResponse[];
  fallbackFocusTo?: RefObject<HTMLElement | null>;
  onSowingUpdated?: (sowing: SowingResponse) => void;
  onGroupUpdated?: (group: PlantGroupResponse, plants: PlantResponse[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const isActive =
    source.kind === "sowing"
      ? source.sowing.lifecycle === "active"
      : source.group.lifecycle === "active";
  if (!isActive && !open) return null;
  const label =
    source.kind === "sowing"
      ? t("potOnDialog.potOnSeedlingsEllipsis")
      : t("potOnDialog.splitIntoPlantsEllipsis");
  return (
    <>
      {isActive && (
        <button
          type="button"
          className="button--secondary"
          ref={triggerRef}
          onClick={() => {
            setOpen(true);
          }}
        >
          {label}
        </button>
      )}
      {open && (
        <PotOnDialog
          source={source}
          identities={identities}
          locations={locations}
          returnFocusTo={triggerRef}
          fallbackFocusTo={fallbackFocusTo}
          onClose={() => {
            setOpen(false);
          }}
          onSowingUpdated={onSowingUpdated}
          onGroupUpdated={onGroupUpdated}
        />
      )}
    </>
  );
}
