import { activitySortDate } from "../components/detail/activitySortDate";
import { WriteOnly } from "../components/WriteOnly";
import { useRowQuickActions } from "../bulk/useRowQuickActions";
import {
  DirectorySkeleton,
  LoadingRegion,
  ToolbarSkeleton,
} from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { keepAfterFailedRead } from "../components/async/asyncState";
import { useAsyncResource } from "../components/async/useAsyncResource";
import { readDirectoryPresentation } from "../components/directoryPresentation";
import { PageFrame } from "../components/PageFrame";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { BulkCheckbox, BulkSelect, BulkToolbar } from "../bulk/BulkLocation";
import { useBulkSelection } from "../bulk/useBulkSelection";
import { ActionButton, ActionLink } from "../components/Action";
import { RecordNotFound } from "../components/RecordNotFound";
import "../components/collection-directory.css";
import "../components/collection-page.css";
import "../components/collection-visual.css";
import {
  DirectoryCard,
  DirectoryRecordActions,
  DirectoryRecordContent,
  DirectoryRecords,
  DirectoryRow,
  DirectoryTrigger,
  DirectoryViewSwitcher,
  DirectoryWorkspace,
} from "../components/DirectoryPage";
import { useDirectoryPresentation } from "../components/directoryPresentation";
import { DirectoryResults } from "../components/DirectoryResults";
import {
  DirectoryFilterSelect,
  DirectoryTools,
} from "../components/DirectoryTools";
import { EditWorkspace } from "../components/EditWorkspace";
import { Field } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { sowingFieldErrors } from "./sowingForm";
import {
  RecordIdentities,
  useIdentityNames,
  useRecordName,
} from "../components/recordPresentation";
import { BotanicalName } from "../components/ReferenceUI";
import { useRecordDetailFocus } from "../components/useRecordDetailFocus";
import { useCollectionPageReturnFocus } from "../components/useCollectionPageReturnFocus";
import { useDirectoryPagination } from "../components/useDirectoryPagination";
import { DirectorySortSelect } from "../components/DirectorySort";
import type { DirectorySort } from "../components/directorySort";
import { sortDirectory } from "../components/directorySort";
import { useEditRoute } from "../components/useEditRoute";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import {
  EmptyState,
  LifecycleStatus,
  StatusBadge,
} from "../components/WorkspaceUI";
import { componentsCatalog } from "../i18n/catalogs/components";
import { BotanicalIdentityFilter } from "../harvests/BotanicalIdentityFilter";
import { RecordVisual } from "../photos/RecordVisual";
import { CreationReversal } from "../propagation/CreationReversal";
import { PotOnDialog } from "../propagation/PotOnDialog";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import {
  sowingGerminationCache,
  sowingSummaryCache,
} from "../cache/detailCountCaches";
import { RecordAlmanac } from "../timeline/RecordAlmanac";
import { LineagePanel } from "../lineage/LineagePanel";
import { ReadOnlyLocationField } from "../move/LocationField";
import { MoveDialog } from "../move/MoveDialog";
import { locationEdit } from "../move/api";
import { MoveHistoryCard } from "../move/MoveHistoryCard";
import {
  effectiveMoveLocation,
  useHasPlace,
  useMaterialActionSaver,
  useWaitingMoves,
} from "../offline-actions/useActions";
import {
  RecordLocationLink,
  WaitingMoveBadge,
} from "../offline-actions/WaitingMovePlace";
import { SowingFormSections } from "./SowingFormFields";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
  type ProtectedRequestCapability,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  Breadcrumbs,
  DetailContext,
  DetailLoading,
} from "../components/CollectionUI";
import {
  ActivityTimeline,
  FactsList,
  NotRecordedInline,
  RecordFrame,
  replaceTabInHash,
  resolveTabAlias,
  type ActivityEntry,
  type RecordActionItem,
} from "../components/detail";
import {
  closeCollectionPage,
  isPlainLinkClick,
  openCollectionPage,
  setRecordRoute,
} from "../components/recordNavigation";
import { DirectorySearch } from "../components/ReferenceUI";
import { MaterialDeleteDialog } from "../components/MaterialDeleteDialog";
import { useCreationDisclosure } from "../components/useCreationDisclosure";
import { listLocations, type LocationResponse } from "../locations/api";
import { PhotosSection } from "../photos/PhotosSection";
import { usePhotoCount } from "../photos/usePhotoCount";
import { daysLabel, daysSince } from "../components/keyFactValues";
import { listSeedLots, type SeedLotResponse } from "../seed-lots/api";
import { hasDateDraft } from "../seed-lots/dateControls";
import {
  createSowing,
  deleteSowing,
  getSowing,
  getSowingGermination,
  getSowingPropagationSummary,
  listSowings,
  sowingErrorSpec,
  updateSowing,
  type PartialDate,
  type SowingCreate,
  type SowingGerminationDetail,
  type SowingLifecycle,
  type SowingPropagationSummary,
  type SowingResponse,
} from "./api";
import { GerminationSection } from "./GerminationSection";
import { getT } from "../i18n";
import { sowingsCatalog } from "../i18n/catalogs/sowings";
import { formatNumber } from "../i18n/format";
import { formatPartialDate as formatIsoPartialDate } from "../i18n/format";
const t = getT(sowingsCatalog);
const tComponents = getT(componentsCatalog);

type CollectionState =
  | { status: "loading" }
  | { status: "ready"; sowings: SowingResponse[]; failures?: number }
  | { status: "error" };
type DetailState =
  | { status: "idle" }
  | { status: "loading"; id: string }
  | { status: "ready"; sowing: SowingResponse; failures?: number }
  | { status: "error"; id: string; notFound?: boolean };
type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "success"; message: string }
  | { status: "error"; errors: FormError[] };
type QuantityKind = "unknown" | "seed_count" | "weight";

interface References {
  locations: LocationResponse[];
}

interface FormState {
  seedLotId: string;
  label: string;
  sowingDate: PartialDate | null;
  quantityKind: QuantityKind;
  quantityValue: string;
  quantityUnit: "g" | "mg";
  quantityApproximate: boolean;
  germinatedCount: string;
  locationId: string;
  substrate: string;
  methodContainer: string;
  pretreatment: string;
  temperatureMinC: string;
  temperatureMaxC: string;
  environment: string;
  lifecycle: SowingLifecycle;
  notes: string;
}

const lifecycleLabels: Record<SowingLifecycle, string> = {
  active: t("sowingScreen.active"),
  reversed: t("sowingScreen.reversed"),
  completed: t("sowingScreen.completed"),
  failed: t("sowingScreen.failed"),
  abandoned: t("sowingScreen.abandoned"),
};

function blankForm(): FormState {
  return {
    seedLotId: "",
    label: "",
    sowingDate: null,
    quantityKind: "unknown",
    quantityValue: "",
    quantityUnit: "g",
    quantityApproximate: false,
    germinatedCount: "",
    locationId: "",
    substrate: "",
    methodContainer: "",
    pretreatment: "",
    temperatureMinC: "",
    temperatureMaxC: "",
    environment: "",
    lifecycle: "active",
    notes: "",
  };
}

function formFrom(sowing: SowingResponse): FormState {
  return {
    seedLotId: sowing.seed_lot_id,
    label: sowing.label ?? "",
    sowingDate: sowing.sowing_date,
    quantityKind: sowing.quantity?.kind ?? "unknown",
    quantityValue: sowing.quantity?.value ?? "",
    quantityUnit:
      sowing.quantity?.kind === "weight" ? (sowing.quantity.unit ?? "g") : "g",
    quantityApproximate: sowing.quantity?.is_approximate ?? false,
    germinatedCount:
      sowing.germinated_count === null ? "" : String(sowing.germinated_count),
    locationId: sowing.location_id ?? "",
    substrate: sowing.substrate ?? "",
    methodContainer: sowing.method_container ?? "",
    pretreatment: sowing.pretreatment ?? "",
    temperatureMinC: sowing.temperature_min_c ?? "",
    temperatureMaxC: sowing.temperature_max_c ?? "",
    environment: sowing.environment ?? "",
    lifecycle: sowing.lifecycle,
    notes: sowing.notes ?? "",
  };
}

function payloadFrom(form: FormState): SowingCreate {
  return {
    seed_lot_id: form.seedLotId,
    label: form.label || null,
    sowing_date: form.sowingDate,
    quantity:
      form.quantityKind === "unknown"
        ? null
        : {
            kind: form.quantityKind,
            value: form.quantityValue,
            unit: form.quantityKind === "weight" ? form.quantityUnit : null,
            is_approximate: form.quantityApproximate,
          },
    germinated_count:
      form.germinatedCount === "" ? null : Number(form.germinatedCount),
    location_id: form.locationId || null,
    substrate: form.substrate || null,
    method_container: form.methodContainer || null,
    pretreatment: form.pretreatment || null,
    temperature_min_c: form.temperatureMinC || null,
    temperature_max_c: form.temperatureMaxC || null,
    environment: form.environment || null,
    lifecycle: form.lifecycle,
    notes: form.notes || null,
  };
}

function dateLabel(date: PartialDate | null): string {
  if (!date) return t("sowingScreen.notRecorded");
  return formatIsoPartialDate(date, { padYear: true });
}

function quantityLabel(sowing: SowingResponse): string {
  const quantity = sowing.quantity;
  if (!quantity) return t("sowingScreen.unknown");
  const prefix = quantity.is_approximate ? "~" : "";
  if (quantity.kind === "seed_count") return `${prefix}${quantity.value} seeds`;
  return `${prefix}${quantity.value} ${quantity.unit ?? "g"}`;
}

function germinationProgress(sowing: SowingResponse): {
  text: string;
  percent: number | null;
} {
  const count = sowing.germinated_count;
  const quantity = sowing.quantity;
  if (count === null)
    return { text: t("sowingScreen.germinationNotRecorded"), percent: null };
  if (
    quantity?.kind === "seed_count" &&
    !quantity.is_approximate &&
    Number.isSafeInteger(Number(quantity.value)) &&
    Number(quantity.value) === 0
  )
    return {
      text: t("sowingScreen.germinated0SeedsRecorded", {
        count: String(count),
      }),
      percent: null,
    };
  if (
    quantity?.kind !== "seed_count" ||
    quantity.is_approximate ||
    !Number.isSafeInteger(Number(quantity.value)) ||
    Number(quantity.value) <= 0 ||
    count > Number(quantity.value)
  )
    return {
      text: t("sowingScreen.germinatedExactSeedCountUnavailable", {
        count: String(count),
      }),
      percent: null,
    };
  const denominator = Number(quantity.value);
  const percent = (count / denominator) * 100;
  const label = formatNumber(percent, { maximumFractionDigits: 1 }, "device");
  return {
    text: t("sowingScreen.ofGerminated", {
      count: String(count),
      denominator: String(denominator),
      label,
    }),
    percent,
  };
}

function GerminationProgress({ sowing }: { sowing: SowingResponse }) {
  const progress = germinationProgress(sowing);
  return (
    <span className="sowing-progress">
      <span>{progress.text}</span>
      {progress.percent !== null && (
        <progress
          value={progress.percent}
          max={100}
          aria-label={t("sowingScreen.germinationPercentage")}
        />
      )}
    </span>
  );
}

function seedLotLabel(lot: SeedLotResponse): string {
  const detail = lot.label ? ` · ${lot.label}` : "";
  const lifecycle = lot.lifecycle === "active" ? "" : ` · ${lot.lifecycle}`;
  return `${lot.botanical_identity.display_label}${detail}${lifecycle}`;
}

function Detail({
  sowing,
  headingRef,
  onEdit,
  onReturnToList,
  initialTab,
  onMove,
  onPotOn,
  onUndoCreation,
  onDelete,
  onSowingUpdated,
}: {
  sowing: SowingResponse;
  onMove?: () => void;
  onPotOn?: () => void;
  onUndoCreation?: () => void;
  onDelete?: () => void;
  onSowingUpdated?: (updated: SowingResponse) => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onEdit: (trigger: HTMLButtonElement) => void;
  onReturnToList?: () => void;
  initialTab?: string;
}) {
  const recordName = useRecordName();
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();

  const [summaryState, setSummaryState] = useState<{
    capability: ProtectedRequestCapability;
    id: string;
    result:
      | { status: "ready"; value: SowingPropagationSummary }
      | { status: "error" };
  } | null>(null);
  const [germinationState, setGerminationState] = useState<{
    capability: ProtectedRequestCapability;
    id: string;
    value: SowingGerminationDetail;
  } | null>(null);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getSowingPropagationSummary(sowing.id, capability, controller.signal)
      .then((value) => {
        if (!Array.isArray(value.plants) || !Array.isArray(value.plant_groups))
          throw new Error(t("sowingScreen.invalidPropagationSummary"));
        if (controller.signal.aborted) return;
        sowingSummaryCache.set(capability, sowing.id, value);
        setSummaryState({
          capability,
          id: sowing.id,
          result: { status: "ready", value },
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        sowingSummaryCache.delete(capability, sowing.id);
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else
          setSummaryState({
            capability,
            id: sowing.id,
            result: { status: "error" },
          });
      });
    void getSowingGermination(sowing.id, capability, controller.signal)
      .then((value) => {
        if (
          !controller.signal.aborted &&
          typeof value === "object" &&
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
          value !== null &&
          "summary" in value
        ) {
          sowingGerminationCache.set(capability, sowing.id, value);
          setGerminationState({ capability, id: sowing.id, value });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        sowingGerminationCache.delete(capability, sowing.id);
        if (error instanceof ApiError && error.status === 401) sessionExpired();
      });
    return () => {
      controller.abort();
    };
  }, [sowing.id, sowing.updated_at, authorized, capability, sessionExpired]);
  const cachedSummary = sowingSummaryCache.get(capability, sowing.id) as
    SowingPropagationSummary | undefined;
  const summary:
    | { status: "loading" }
    | { status: "ready"; value: SowingPropagationSummary }
    | { status: "error" } =
    summaryState?.capability === capability && summaryState.id === sowing.id
      ? summaryState.result
      : cachedSummary
        ? { status: "ready", value: cachedSummary }
        : { status: "loading" };
  const germination =
    germinationState?.capability === capability &&
    germinationState.id === sowing.id
      ? germinationState.value
      : ((sowingGerminationCache.get(capability, sowing.id) as
          SowingGerminationDetail | undefined) ?? null);
  const sowingTabs = [
    "overview",
    "germination",
    "activity",
    "photos",
    "lineage",
  ] as const;
  type SowingTab = (typeof sowingTabs)[number];
  const tabOf = (value?: string): SowingTab =>
    resolveTabAlias(
      value,
      sowingTabs,
      {
        propagation: "lineage",
        journal: "activity",
        events: "activity",
        history: "activity",
      },
      "overview",
    );
  const [tab, setTab] = useState<SowingTab>(() => tabOf(initialTab));
  const photoCount = usePhotoCount("sowing", sowing.id, tab);
  const [lastSowingId, setLastSowingId] = useState(sowing.id);
  const [lastRouteTab, setLastRouteTab] = useState(initialTab);
  if (lastSowingId !== sowing.id) {
    setLastSowingId(sowing.id);
    setLastRouteTab(initialTab);
    setTab(tabOf(initialTab));
  } else if (lastRouteTab !== initialTab) {
    setLastRouteTab(initialTab);
    if (initialTab !== "edit") setTab(tabOf(initialTab));
  }
  useLayoutEffect(() => {
    if (initialTab === "propagation")
      window.history.replaceState(
        null,
        "",
        `#/sowings/${sowing.id}?tab=lineage`,
      );
  }, [initialTab, sowing.id]);
  const selectTab = (next: SowingTab) => {
    setTab(next);
    replaceTabInHash(next, "overview");
  };
  const hasCultivation = Boolean(
    sowing.substrate ??
    sowing.method_container ??
    sowing.pretreatment ??
    sowing.temperature_min_c ??
    sowing.temperature_max_c ??
    sowing.environment,
  );
  const temperature =
    sowing.temperature_min_c && sowing.temperature_max_c
      ? t("sowingScreen.c", {
          temperature_min_c: sowing.temperature_min_c,
          temperature_max_c: sowing.temperature_max_c,
        })
      : sowing.temperature_min_c
        ? t("sowingScreen.minimumC", {
            temperature_min_c: sowing.temperature_min_c,
          })
        : sowing.temperature_max_c
          ? t("sowingScreen.maximumC", {
              temperature_max_c: sowing.temperature_max_c,
            })
          : null;
  const germSummary = germination?.summary ?? null;
  const hasGermination =
    (sowing.germinated_count ?? 0) > 0 ||
    (germSummary?.observed_cumulative_count ?? 0) > 0;
  const germinatedTotalLabel =
    sowing.germinated_count !== null
      ? `${String(sowing.germinated_count)} germinated`
      : germSummary && germSummary.observed_cumulative_count > 0
        ? `${String(germSummary.observed_cumulative_count)} observed`
        : t("sowingScreen.notRecorded");

  const sowingTitle = recordName(sowing, t("sowingScreen.unlabelledSowing"));
  const canCreatePlant = sowing.lifecycle !== "reversed" && hasGermination;

  const canQueueMaterial = useMaterialActionSaver() !== null;
  const hasPlace = useHasPlace("sowing", sowing.id, sowing.location_id);
  const menuActions: RecordActionItem[] = [
    ...(sowing.lifecycle !== "reversed" && canCreatePlant
      ? [
          {
            id: "germination",
            label: t("sowingScreen.recordGermination"),
            onSelect: () => {
              selectTab("germination");
            },
          },
        ]
      : []),
    ...(sowing.lifecycle !== "reversed" && !canCreatePlant
      ? [
          {
            id: "create-plant",
            label: t("sowingScreen.createPlant"),
            href: `#/plants?action=from-sowing&sowing=${sowing.id}&kind=plant`,
          },
        ]
      : []),
    ...(sowing.lifecycle !== "reversed"
      ? [
          {
            id: "create-group",
            label: t("sowingScreen.createPlantGroup"),
            href: `#/plants?action=from-sowing&sowing=${sowing.id}&kind=group`,
          },
        ]
      : []),
    ...(sowing.lifecycle === "active" && onPotOn
      ? [
          {
            id: "pot-on",
            label: t("sowingScreen.potOnSeedlings"),
            onSelect: onPotOn,
          },
        ]
      : []),
    ...(sowing.lifecycle === "active" && onMove
      ? [
          {
            id: "move",
            label: t("sowingScreen.move"),
            onSelect: onMove,
            offlineAvailable: canQueueMaterial,
          },
        ]
      : []),
    ...(onUndoCreation
      ? [
          {
            id: "undo-creation",
            label:
              sowing.lifecycle === "reversed"
                ? t("sowingScreen.creationReversed")
                : t("sowingScreen.undoCreation"),
            onSelect: onUndoCreation,
          },
        ]
      : []),
  ];

  const activityEntries: ActivityEntry[] = [
    ...(germination?.observations ?? []).map((obs) => ({
      id: `germ-${obs.id}`,
      sortDate: obs.observed_on,
      dateLabel: obs.observed_on,
      category: "observations" as const,
      typeLabel: t("sowingScreen.germination"),
      summary: t("sowingScreen.activityObservation", {
        count: String(obs.newly_germinated_count),
      }),
    })),
    {
      id: `created-${sowing.id}`,
      sortDate: activitySortDate(sowing.sowing_date, sowing.created_at),
      dateLabel: dateLabel(sowing.sowing_date),
      category: "status" as const,
      typeLabel: t("sowingScreen.sowing"),
      summary: t("sowingScreen.activityCreated"),
    },
  ];

  const handleAlignTotal = async (observedTotal: number) => {
    const csrfToken = activeCsrfToken(auth.state);
    if (!csrfToken) return;
    const updated = await updateSowing(
      sowing.id,
      {
        seed_lot_id: sowing.seed_lot_id,
        label: sowing.label,
        sowing_date: sowing.sowing_date,
        quantity: sowing.quantity,
        substrate: sowing.substrate,
        method_container: sowing.method_container,
        pretreatment: sowing.pretreatment,
        temperature_min_c: sowing.temperature_min_c,
        temperature_max_c: sowing.temperature_max_c,
        environment: sowing.environment,
        germinated_count: observedTotal,
        location_id: sowing.location_id,
        location_correction: false,
        lifecycle: sowing.lifecycle,
        notes: sowing.notes,
      },
      csrfToken,
      capability,
    );
    onSowingUpdated?.(updated);
  };

  return (
    <article className="collection-detail ui-detail-page sowing-detail record-detail-shell">
      <RecordFrame
        resetKey={sowing.id}
        breadcrumbs={[
          { label: t("sowingScreen.collection"), href: "#/dashboard" },
          {
            label: t("sowingScreen.sowings"),
            href: "#/sowings",
            onClick: onReturnToList
              ? (event) => {
                  if (
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.shiftKey &&
                    !event.altKey &&
                    event.button === 0
                  ) {
                    event.preventDefault();
                    onReturnToList();
                  }
                }
              : undefined,
          },
          { label: sowingTitle },
        ]}
        kindLabel={t("sowingScreen.sowing")}
        title={sowingTitle}
        headingRef={headingRef}
        onAddPhoto={() => {
          selectTab("photos");
        }}
        scientificName={
          <a href={`#/identities/${sowing.seed_lot.botanical_identity_id}`}>
            <BotanicalName
              label={sowing.seed_lot.botanical_identity_display_label}
            />
          </a>
        }
        status={
          <LifecycleStatus state={sowing.lifecycle}>
            {lifecycleLabels[sowing.lifecycle]}
          </LifecycleStatus>
        }
        location={
          hasPlace ? (
            <RecordLocationLink
              kind="sowing"
              id={sowing.id}
              locationId={sowing.location_id}
              locationLabel={sowing.location?.display_path ?? null}
            />
          ) : undefined
        }
        primaryAction={
          sowing.lifecycle !== "reversed" ? (
            canCreatePlant ? (
              <a
                className="button-link button--primary"
                href={`#/plants?action=from-sowing&sowing=${sowing.id}&kind=plant`}
              >
                {t("sowingScreen.createPlant")}
              </a>
            ) : (
              <a
                className="button-link button--primary"
                href={`#/sowings/${sowing.id}?tab=germination`}
                onClick={(event) => {
                  event.preventDefault();
                  selectTab("germination");
                }}
              >
                {t("sowingScreen.recordGermination")}
              </a>
            )
          ) : undefined
        }
        editLabel={t("sowingScreen.editSowing")}
        onEdit={(trigger) => {
          onEdit(trigger);
        }}
        actions={menuActions}
        deleteAction={
          onDelete
            ? {
                id: "delete",
                label: t("sowingScreen.deletePermanently"),
                danger: true,
                onSelect: onDelete,
              }
            : null
        }
        stats={[
          {
            id: "sown",
            label: t("sowingScreen.sownLowercase"),
            value: quantityLabel(sowing),
          },
          {
            id: "germinated",
            label: t("sowingScreen.germinated"),
            value:
              sowing.germinated_count !== null
                ? String(sowing.germinated_count)
                : germSummary && germSummary.observed_cumulative_count > 0
                  ? String(germSummary.observed_cumulative_count)
                  : t("sowingScreen.notRecorded"),
            muted:
              sowing.germinated_count === null &&
              !(germSummary && germSummary.observed_cumulative_count > 0),
            onClick: () => {
              selectTab("germination");
            },
          },
          {
            id: "since",
            label: t("sowingScreen.sinceSowing"),
            value: (() => {
              const days = daysSince(sowing.sowing_date);
              return days === null
                ? t("sowingScreen.dateNotRecorded")
                : daysLabel(days);
            })(),
          },
          {
            id: "seed-lot",
            label: t("sowingScreen.seedLot"),
            value: recordName(sowing.seed_lot, t("sowingScreen.unlabelledLot")),
            href: `#/seeds/${sowing.seed_lot.id}`,
          },
        ]}

        tabs={[
          { id: "overview", label: t("sowingScreen.overview") },
          {
            id: "germination",
            label: t("sowingScreen.germination"),
            count: germination ? germination.observations.length : null,
          },
          {
            id: "activity",
            label: t("sowingScreen.activity"),
            count: activityEntries.length,
          },
          {
            id: "photos",
            label: t("sowingScreen.photos"),
            count: photoCount,
          },
          { id: "lineage", label: t("sowingScreen.lineage") },
        ]}
        activeTab={tab}
        onSelectTab={setTab}
      />
      {tab === "overview" && (
        <div
          id="panel-overview"
          className="detail-tab-panel record-overview-grid"
          role="tabpanel"
          aria-labelledby="tab-overview"
        >
          <div>
            <FactsList
              headingId="sowing-overview-details"
              showEmptySectionsHint={!hasCultivation && photoCount === 0}
              rows={[
                {
                  id: "seed-lot",
                  label: t("sowingScreen.seedLot"),
                  value: (
                    <>
                      <a href={`#/seeds/${sowing.seed_lot.id}`}>
                        {recordName(
                          sowing.seed_lot,
                          t("sowingScreen.unlabelledLot"),
                        )}
                      </a>{" "}
                      · {sowing.seed_lot.lifecycle}
                    </>
                  ),
                },
                {
                  id: "sown",
                  label: t("sowingScreen.sown"),
                  value: `${dateLabel(sowing.sowing_date)} · ${quantityLabel(sowing)}`,
                },
                {
                  id: "germination",
                  label: t("sowingScreen.germination"),
                  value: (
                    <>
                      {germinatedTotalLabel}
                      {" · "}
                      <a
                        href={`#/sowings/${sowing.id}?tab=germination`}
                        onClick={(event) => {
                          event.preventDefault();
                          selectTab("germination");
                        }}
                      >
                        {t("sowingScreen.openGermination")}
                      </a>
                    </>
                  ),
                },
                {
                  id: "location",
                  label: t("sowingScreen.currentLocation"),
                  value: hasPlace ? (
                    <RecordLocationLink
                      kind="sowing"
                      id={sowing.id}
                      locationId={sowing.location_id}
                      locationLabel={sowing.location?.display_path ?? null}
                    />
                  ) : (
                    <NotRecordedInline onAction={onMove} />
                  ),
                },
                {
                  id: "substrate",
                  label: t("sowingScreen.substrate"),
                  hidden: !sowing.substrate,
                  value: sowing.substrate,
                },
                {
                  id: "method",
                  label: t("sowingScreen.methodContainer"),
                  hidden: !sowing.method_container,
                  value: sowing.method_container,
                },
                {
                  id: "pretreatment",
                  label: t("sowingScreen.pretreatment"),
                  hidden: !sowing.pretreatment,
                  value: sowing.pretreatment,
                },
                {
                  id: "temperature",
                  label: t("sowingScreen.temperature"),
                  hidden: !temperature,
                  value: temperature,
                },
                {
                  id: "environment",
                  label: t("sowingScreen.environment"),
                  hidden: !sowing.environment,
                  value: sowing.environment,
                },
                {
                  id: "descendants",
                  label: t("sowingScreen.plants", {
                    count:
                      summary.status === "ready"
                        ? summary.value.plants.length
                        : 0,
                  }),
                  hidden:
                    summary.status !== "ready" ||
                    (summary.value.plants.length === 0 &&
                      summary.value.plant_groups.length === 0),
                  value:
                    summary.status === "ready" ? (
                      <>
                        {t("sowingScreen.plants", {
                          count: summary.value.plants.length,
                        })}
                        {" · "}
                        {t("sowingScreen.plantGroups", {
                          count: summary.value.plant_groups.length,
                        })}
                      </>
                    ) : null,
                },
                {
                  id: "notes",
                  label: t("sowingScreen.notes"),
                  value: sowing.notes ? (
                    <span className="preserve-lines">{sowing.notes}</span>
                  ) : (
                    <NotRecordedInline />
                  ),
                },
              ]}
            />
          </div>
          <ActivityTimeline
            compact
            entries={activityEntries}
            planHref="#/schedule"
            onViewAll={() => {
              selectTab("activity");
            }}
          />
        </div>
      )}
      {tab === "activity" && (
        <div
          id="panel-activity"
          className="detail-tab-panel"
          role="tabpanel"
          aria-labelledby="tab-activity"
        >
          <ActivityTimeline entries={activityEntries} planHref="#/schedule" />
          <MoveHistoryCard
            kind="sowing"
            recordId={sowing.id}
            refreshKey={sowing.updated_at}
          />
          <RecordAlmanac
            kind="sowing"
            id={sowing.id}
            current={sowing.lifecycle === "active"}
          />
        </div>
      )}
      {tab === "lineage" && (
        <div
          id="panel-lineage"
          className="detail-tab-panel"
          role="tabpanel"
          aria-labelledby="tab-lineage"
        >
          <LineagePanel
            key={`${sowing.id}:${sowing.updated_at}`}
            kind="seed-lots"
            id={sowing.seed_lot.id}
            includeSubject
            subject={{
              kind: "sowing",
              id: sowing.id,
              label: sowingTitle,
              lifecycle: sowing.lifecycle,
            }}
            descendantsKind="sowing"
            descendantsId={sowing.id}
          />
        </div>
      )}
      {tab === "germination" && (
        <div
          id="panel-germination"
          className="detail-tab-panel"
          role="tabpanel"
          aria-labelledby="tab-germination"
        >
          <GerminationSection
            key={`${sowing.id}:${sowing.updated_at}`}
            sowingId={sowing.id}
            onAlignTotal={handleAlignTotal}
          />
        </div>
      )}
      {tab === "photos" && (
        <div
          id="panel-photos"
          className="detail-tab-panel"
          role="tabpanel"
          aria-labelledby="tab-photos"
        >
          <PhotosSection
            presentation="compact"
            target="sowing"
            targetId={sowing.id}
            targetLabel={sowingTitle}
          />
        </div>
      )}
    </article>
  );
}

const sowingPage = {
  eyebrow: t("sowingScreen.collection"),
  title: t("sowingScreen.sowings"),
  directory: true,
  titleId: "sowings-title",
  description: t("sowingScreen.fromSowingToSeedlings"),
};

export function SowingScreen({
  initialId,
  initialTab,
  startCreating = false,
}: {
  initialId?: string;
  initialTab?: string;
  startCreating?: boolean;
} = {}) {
  const recordName = useRecordName();

  const presentation = useDirectoryPresentation("sowings");
  const directoryList = useRef<HTMLUListElement>(null);
  const identities = useContext(RecordIdentities);
  const identityNames = useIdentityNames();
  const DirectoryItem =
    presentation.view === "gallery" ? DirectoryCard : DirectoryRow;
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [collection, setCollection] = useState<CollectionState>({
    status: "loading",
  });
  const [references, setReferences] = useState<References | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [detail, setDetail] = useState<DetailState>({ status: "idle" });
  const [selectedId, setSelectedId] = useState<string | null>(
    initialId ?? null,
  );
  const [mobileDetail, setMobileDetail] = useState(Boolean(initialId));
  const {
    expanded: creationExpanded,
    triggerRef: creationTriggerRef,
    panelRef: creationPanelRef,
    open: openCreation,
    close: closeCreation,
    focusFirst: focusCreation,
  } = useCreationDisclosure();

  const [editing, setEditing] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [potOnOpen, setPotOnOpen] = useState(false);
  const [reversalOpen, setReversalOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [locationCorrection, setLocationCorrection] = useState(false);
  const [form, setForm] = useState<FormState>(blankForm);
  const [formResetVersion, setFormResetVersion] = useState(0);
  const formElement = useRef<HTMLFormElement>(null);
  const addAnother = useRef(false);
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  const view = useDirectoryView("sowings", () => {
    setSelectedId(null);
    setMobileDetail(false);
    setEditing(false);
    setForm(blankForm());
    setFormResetVersion((value) => value + 1);
    setSave({ status: "idle" });
    closeCreation({ returnFocus: false });
  });
  const filter = view.state.lifecycle;
  const setFilter = (value: "active" | "completed" | "all") => {
    view.update("lifecycle", value);
  };
  const identityFilter = view.state.identity_id;
  const search = view.state.q;
  const setSearch = (value: string) => {
    view.update("q", value);
  };
  const [lastSelectedId, setLastSelectedId] = useState(selectedId);
  if (lastSelectedId !== selectedId) {
    setLastSelectedId(selectedId);
    setMoveOpen(false);
    setPotOnOpen(false);
    setReversalOpen(false);
    setConfirmDelete(false);
    setLocationCorrection(false);
  }
  const editBaseline = useRef("");
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const directEditHandled = useRef(false);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("sowingScreen.discardUnsavedSowingChanges"),
  });
  const isEditModal = editing && Boolean(selectedId);
  const isCreatePage = editing && !selectedId;
  const edit = useEditRoute({
    routeIsEdit: isEditModal || initialTab === "edit",
    canClose: () => save.status !== "saving",
    isDirty: () =>
      JSON.stringify(form) !== editBaseline.current ||
      hasDateDraft(formElement.current),
    requestDiscard: (proceed, cancel) => {
      unsavedGuard.confirm(true, proceed, { onCancel: cancel });
    },
    onDismiss: () => {
      setEditing(false);
      setSave((current) =>
        current.status === "success" ? current : { status: "idle" },
      );
    },
    detailHash: selectedId ? `#/sowings/${selectedId}` : undefined,
  });
  const lastRouteId = useRef(initialId);
  useEffect(() => {
    if (lastRouteId.current === initialId) return;
    lastRouteId.current = initialId;
    directEditHandled.current = false;
    if (initialId && initialId === selectedId) {
      const timeout = window.setTimeout(() => {
        setMobileDetail(true);
      }, 0);
      return () => {
        window.clearTimeout(timeout);
      };
    }
    const timeout = window.setTimeout(() => {
      if (initialId) {
        setDetail({ status: "loading", id: initialId });
        setSelectedId(initialId);
      }
      setMobileDetail(Boolean(initialId));
      setEditing(false);
      setForm(blankForm());
      setFormResetVersion((value) => value + 1);
      setSave({ status: "idle" });
      closeCreation({ returnFocus: false });
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [initialId, selectedId, isEditModal, closeCreation]);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const selectedTrigger = useRef<HTMLElement | null>(null);
  const dashboardCreationStarted = useRef(false);
  const previousCreateRoute = useRef(startCreating);
  useEffect(() => {
    if (previousCreateRoute.current && !startCreating && creationExpanded) {
      setEditing(false);
      setMobileDetail(false);
      setSave({ status: "idle" });
      closeCreation();
    }
    previousCreateRoute.current = startCreating;
    if (!startCreating) dashboardCreationStarted.current = false;
  }, [startCreating, creationExpanded, closeCreation]);
  useCollectionPageReturnFocus(Boolean(references) && !editing);
  const noSowings =
    collection.status === "ready" && collection.sowings.length === 0;
  // The whole seed list is large: read it for the form, or to explain an empty page.
  const seedLots = useAsyncResource({
    resourceKey: "seed-lots",
    load: listSeedLots,
    enabled: editing || noSowings,
  });
  const seedLotChoices =
    seedLots.state.status === "ready" ? seedLots.state.value : [];
  // Every Sowing comes from a SeedLot, so a recorded Sowing answers this without the list.
  const hasSeedLots =
    (collection.status === "ready" && !noSowings) || seedLotChoices.length > 0;

  useEffect(() => {
    if (
      !startCreating ||
      !references ||
      !hasSeedLots ||
      dashboardCreationStarted.current
    )
      return;
    dashboardCreationStarted.current = true;
    setSelectedId(null);
    setDetail({ status: "idle" });
    setEditing(true);
    setMobileDetail(true);
    setForm(blankForm());
    setFormResetVersion((value) => value + 1);
    setSave({ status: "idle" });
    openCreation();
  }, [hasSeedLots, openCreation, references, startCreating]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    Promise.all([
      listSowings(capability, controller.signal),
      listLocations(capability, controller.signal),
    ])
      .then(([sowings, locations]) => {
        setCollection({ status: "ready", sowings });
        setReferences({ locations });
        setSelectedId((current) =>
          current && sowings.some(({ id }) => id === current) ? current : null,
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setCollection(keepAfterFailedRead);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, attempt]);

  useEffect(() => {
    if (!selectedId || !authorized) return;
    const controller = new AbortController();
    void getSowing(selectedId, capability, controller.signal)
      .then((sowing) => {
        setDetail({ status: "ready", sowing });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else
          setDetail((current) => {
            const notFound = error instanceof ApiError && error.status === 404;
            return !notFound &&
              current.status === "ready" &&
              current.sowing.id === selectedId
              ? { ...current, failures: (current.failures ?? 0) + 1 }
              : { status: "error", id: selectedId, notFound };
          });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, detailAttempt, selectedId]);

  useRecordDetailFocus({
    recordKey: mobileDetail ? selectedId : null,
    detailReady: detail.status === "ready" && detail.sowing.id === selectedId,
    directoryReady: collection.status === "ready",
    paused: editing || creationExpanded,
    headingRef: detailHeading,
    directoryRef: directoryList,
    fallbackId: "sowing-search",
  });

  const sowings = useMemo(
    () => (collection.status === "ready" ? collection.sowings : []),
    [collection],
  );
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return sowings.filter((sowing) => {
      if (
        identityFilter &&
        sowing.seed_lot.botanical_identity_id !== identityFilter
      )
        return false;
      const lifecycleMatch =
        filter === "all" ||
        (filter === "active"
          ? sowing.lifecycle === "active"
          : sowing.lifecycle === "completed");
      const textMatch =
        !query ||
        [
          sowing.seed_lot.botanical_identity_display_label,
          sowing.label,
          sowing.location?.display_path,
          sowing.seed_lot.label,
        ].some((value) => value?.toLocaleLowerCase().includes(query));
      return lifecycleMatch && textMatch;
    });
  }, [identityFilter, filter, search, sowings]);

  const ordered = sortDirectory(
    filtered,
    view.state.sort,
    (sowing) => recordName(sowing, ""),
    (sowing) => sowing.sowing_date,
  );
  const pagination = useDirectoryPagination(
    ordered,
    JSON.stringify(view.state) + ordered.map((record) => record.id).join(","),
  );
  const waitingMoves = useWaitingMoves();
  const visible = pagination.visible;
  const bulkChoices = visible.map((sowing) => {
    const effective = effectiveMoveLocation(
      waitingMoves,
      "sowing",
      sowing.id,
      sowing.location_id,
      sowing.location?.display_path ?? null,
    );
    return {
      kind: "sowing" as const,
      id: sowing.id,
      label: t("sowingScreen.sowingRecordName", {
        recordName: recordName(sowing, t("sowingScreen.unlabelledSowing")),
      }),
      eligible: sowing.lifecycle === "active",
      locationId: effective.locationId,
      locationLabel: effective.locationLabel,
    };
  });
  const bulk = useBulkSelection(
    JSON.stringify(view.state) + String(initialId) + String(editing),
    bulkChoices,
    true,
  );
  const quick = useRowQuickActions({
    selecting: bulk.active,
    onMoved: () => {
      setAttempt((value) => value + 1);
    },
  });
  const selected =
    detail.status === "ready" && detail.sowing.id === selectedId
      ? detail.sowing
      : !mobileDetail && !editing
        ? (sowings.find((record) => record.id === selectedId) ?? null)
        : null;
  useEffect(() => {
    if (initialTab !== "edit") {
      directEditHandled.current = false;
      return;
    }
    if (directEditHandled.current || !selected || selected.id !== initialId)
      return;
    directEditHandled.current = true;
    const timer = window.setTimeout(() => {
      const values = formFrom(selected);
      editBaseline.current = JSON.stringify(values);
      setForm(values);
      setFormResetVersion((value) => value + 1);
      setEditing(true);
      setMobileDetail(true);
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [initialTab, selected, initialId]);

  if (
    (!references && collection.status === "loading") ||
    (noSowings && seedLots.state.status === "loading")
  ) {
    return (
      <section
        className="workspace ui-directory-page sowings-workspace"
        aria-labelledby="sowings-title"
      >
        {initialId ? (
          <span className="sr-only" id={sowingPage.titleId}>
            {sowingPage.title}
          </span>
        ) : (
          <PageFrame {...sowingPage} tools={<ToolbarSkeleton />} />
        )}
        {initialId ? (
          <DetailLoading
            eyebrow={t("sowingScreen.sowing")}
            label={t("sowingScreen.loadingSowings")}
            parents={[
              { label: t("sowingScreen.collection"), href: "#/dashboard" },
              { label: t("sowingScreen.sowings"), href: "#/sowings" },
            ]}
            className="sowing-detail"
          />
        ) : (
          <LoadingRegion label={t("sowingScreen.loadingSowings")}>
            <DirectorySkeleton view={readDirectoryPresentation("sowings")} />
          </LoadingRegion>
        )}
      </section>
    );
  }
  if (
    collection.status === "error" ||
    !references ||
    (noSowings && seedLots.state.status === "error")
  ) {
    return (
      <section
        className="workspace ui-directory-page sowings-workspace"
        aria-labelledby="sowings-title"
      >
        {initialId ? (
          <span className="sr-only" id={sowingPage.titleId}>
            {sowingPage.title}
          </span>
        ) : (
          <PageFrame {...sowingPage} />
        )}
        <div className="notice notice--error" role="alert">
          <p>{t("sowingScreen.florabaseCouldNotLoadThe")}</p>
          <button
            type="button"
            onClick={() => {
              if (seedLots.state.status === "error") seedLots.reload();
              setAttempt((value) => value + 1);
            }}
          >
            {t("sowingScreen.retry")}
          </button>
        </div>
      </section>
    );
  }
  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);
  const pending = save.status === "saving";

  function startCreate() {
    openCollectionPage("#/sowings?action=create");
    setSelectedId(null);
    setDetail({ status: "idle" });
    setEditing(true);
    setMobileDetail(true);
    setForm(blankForm());
    setFormResetVersion((value) => value + 1);
    setSave({ status: "idle" });
    openCreation();
  }

  function startEdit(sowing: SowingResponse, trigger: HTMLButtonElement) {
    editTrigger.current = trigger;
    directEditHandled.current = true;
    setSelectedId(sowing.id);
    setDetail({ status: "ready", sowing });
    if (creationExpanded) closeCreation({ returnFocus: false });
    const values = formFrom(sowing);
    editBaseline.current = JSON.stringify(values);
    setForm(values);
    setFormResetVersion((value) => value + 1);
    setLocationCorrection(false);
    setEditing(true);

    edit.open(`#/sowings/${sowing.id}?tab=edit`);
    setSave({ status: "idle" });
  }

  function selectSowing(id: string, trigger: HTMLElement) {
    if (creationExpanded) closeCreation({ returnFocus: false });
    selectedTrigger.current = trigger;
    if (id !== selectedId) {
      setDetail({ status: "loading", id });
    } else if (detail.status === "error") {
      setDetail({ status: "loading", id });
      setDetailAttempt((value) => value + 1);
    }
    setSelectedId(id);
    setMobileDetail(true);
    setRecordRoute(`#/sowings/${id}`);
    setEditing(false);
    setForm(blankForm());
    setFormResetVersion((value) => value + 1);
    setSave({ status: "idle" });
  }

  function returnToList() {
    if (creationExpanded) closeCreation({ returnFocus: false });
    setSelectedId(null);
    setDetail({ status: "idle" });
    setMobileDetail(false);
    setEditing(false);
    setForm(blankForm());
    setFormResetVersion((value) => value + 1);
    setRecordRoute("#/sowings", true);
    window.setTimeout(() => {
      const trigger = selectedTrigger.current;
      (trigger?.isConnected ? trigger : directoryList.current)?.focus();
    }, 0);
  }

  function updateForm<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function validate(): FormError[] {
    const errors = sowingFieldErrors(form);
    const germinated = Number(form.germinatedCount);
    if (!form.seedLotId)
      errors.push({
        field: "seed_lot_id",
        message: t("sowingScreen.chooseASeedlot"),
      });
    if (form.germinatedCount !== "") {
      if (!Number.isInteger(germinated) || germinated < 0)
        errors.push({
          field: "germinated_count",
          message: t("sowingScreen.germinatedCountMustBeZero"),
        });
      else if (
        form.quantityKind === "seed_count" &&
        !form.quantityApproximate &&
        form.quantityValue !== "" &&
        germinated > Number(form.quantityValue)
      )
        errors.push({
          field: "germinated_count",
          message: t("sowingScreen.germinatedCountCannotExceedAn"),
        });
    }
    return errors;
  }

  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    const another = addAnother.current;
    addAnother.current = false;
    if (pending) return;
    const errors = collectErrors(event.currentTarget, validate());
    if (errors.length) {
      setSave({ status: "error", errors });
      return;
    }
    if (!csrfToken) return;
    const wasCreating = !selected;
    setSave({ status: "saving" });
    try {
      const payload = payloadFrom(form);
      const authoritative = selected
        ? await updateSowing(
            selected.id,
            locationEdit(payload, locationCorrection),
            csrfToken,
            capability,
          )
        : await createSowing(payload, csrfToken, capability);
      setCollection((current) => {
        if (current.status !== "ready") return current;
        const exists = current.sowings.some(
          ({ id }) => id === authoritative.id,
        );
        return {
          status: "ready",
          sowings: exists
            ? current.sowings.map((item) =>
                item.id === authoritative.id ? authoritative : item,
              )
            : [...current.sowings, authoritative],
        };
      });
      const refreshed = await listSowings(capability);
      setCollection({ status: "ready", sowings: refreshed });
      if (wasCreating && another) {
        // Stay in the create form; keep the SeedLot for the next Sowing from it.
        setForm({ ...blankForm(), seedLotId: form.seedLotId });
        setFormResetVersion((value) => value + 1);
        setSave({
          status: "success",
          message: t("sowingScreen.sowingWasRecordedAddThe"),
        });
        window.setTimeout(focusCreation, 0);
        return;
      }
      setSelectedId(authoritative.id);
      setDetail({ status: "ready", sowing: authoritative });
      if (wasCreating) {
        setEditing(false);
        closeCreation();
        setRecordRoute(`#/sowings/${authoritative.id}`, true);
      } else {
        edit.close(true);
      }
      setSave({
        status: "success",
        message: wasCreating
          ? t("sowingScreen.sowingWasRecorded")
          : t("sowingScreen.sowingChangesWereSaved"),
      });
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setSave({ status: "idle" });
      } else if (error instanceof ApiError && error.status === 401) {
        setSave({ status: "idle" });
        sessionExpired();
      } else
        setSave({
          status: "error",
          errors: formErrorsFrom(error, sowingErrorSpec),
        });
    }
  }

  const activeSeedLots = seedLotChoices.filter(
    (lot) => lot.lifecycle === "active",
  );
  const inactiveSeedLots = seedLotChoices.filter(
    (lot) =>
      lot.lifecycle !== "active" &&
      (lot.lifecycle !== "reversed" || lot.id === selected?.seed_lot_id),
  );

  const formNode = editing ? (
    <FormLayout
      formRef={formElement}
      errors={save.status === "error" ? save.errors : undefined}
      pending={pending}
      resetKey={`${selectedId ?? "new"}:${String(formResetVersion)}`}
      className="seed-form sowing-form collection-form"
      onClickCapture={(event) => {
        if (!selected || !(event.target instanceof Element)) return;
        const link = event.target.closest<HTMLAnchorElement>('a[href^="#"]');
        if (
          link &&
          link.target !== "_blank" &&
          link.hash !== window.location.hash
        ) {
          event.preventDefault();
          const targetHash = link.hash;
          edit.requestDeparture(() => {
            window.location.hash = targetHash;
          });
        }
      }}
      onSubmit={(event) => void submit(event)}
      header={
        <>
          <Breadcrumbs
            items={[
              { label: t("sowingScreen.sowings"), href: "#/sowings" },
              {
                label: selected
                  ? t("sowingScreen.editSowing")
                  : t("sowingScreen.newSowingCapitalized"),
              },
            ]}
          />
          <PageFrame
            headerOnly
            keepMobileTitle
            eyebrow={t("sowingScreen.sowing")}
            headingLevel={selected ? 2 : 1}
            title={
              selected
                ? t("sowingScreen.editSowing")
                : t("sowingScreen.recordSowing")
            }
            description={
              selected && (
                <DetailContext
                  items={[
                    {
                      label: t("sowingScreen.record"),
                      value: recordName(
                        selected,
                        t("sowingScreen.unlabelledSowing"),
                      ),
                    },
                    {
                      label: t("sowingScreen.botanicalIdentity"),
                      value: selected.seed_lot.botanical_identity_display_label,
                    },
                  ]}
                />
              )
            }
          />
        </>
      }
      submit={
        <>
          <button type="submit" disabled={pending}>
            {pending
              ? t("sowingScreen.saving")
              : selected
                ? t("sowingScreen.saveChanges")
                : t("sowingScreen.recordSowing")}
          </button>
          {!selected && (
            <button
              type="submit"
              className="button--secondary"
              disabled={pending}
              onClick={() => {
                addAnother.current = true;
              }}
            >
              {t("sowingScreen.saveAndAddAnother")}
            </button>
          )}
        </>
      }
      cancel={
        <button
          type="button"
          className="button--secondary"
          onClick={() => {
            if (selected) {
              edit.close();
              return;
            }
            setEditing(false);
            setSave({ status: "idle" });
            setMobileDetail(false);
            closeCreation();
            closeCollectionPage("#/sowings");
          }}
        >
          {t("sowingScreen.cancel")}
        </button>
      }
    >
      <SowingFormSections
        form={form}
        updateForm={(key, value) => {
          setForm((current) => ({ ...current, [key]: value }));
        }}
        locations={references.locations}
        pending={pending}
        locationField={
          selected
            ? (picker) => (
                <ReadOnlyLocationField
                  label={t("sowingScreen.currentLocation")}
                  displayLabel={selected.location?.display_path ?? null}
                  disabled={pending}
                  onMove={
                    selected.lifecycle === "active"
                      ? () => {
                          setMoveOpen(true);
                        }
                      : undefined
                  }
                  correcting={locationCorrection}
                  onCorrectingChange={(open) => {
                    setLocationCorrection(open);
                    if (!open)
                      setForm((current) => ({
                        ...current,
                        locationId: selected.location_id ?? "",
                      }));
                  }}
                >
                  {picker}
                </ReadOnlyLocationField>
              )
            : undefined
        }
        source={
          <ReferencePicker
            id="sowing-seed-lot"
            name="seed_lot_id"
            label={t("sowingScreen.seedLotTerm")}
            required
            help={t("sowingScreen.oneSourceSeedlotHistoricalLots")}
            placeholder={t("sowingScreen.chooseASeedLot")}
            disabled={pending}
            choicesState={{
              status: seedLots.state.status,
              retry: seedLots.reload,
            }}
            choices={[...activeSeedLots, ...inactiveSeedLots].map((lot) => ({
              id: lot.id,
              label: seedLotLabel(lot),
              ...identityNames(lot.botanical_identity_id, seedLotLabel(lot)),
            }))}
            value={form.seedLotId}
            onChange={(id) => {
              updateForm("seedLotId", id);
            }}
          />
        }
        outcome={
          <>
            <Field
              name="germinated_count"
              id="germinated-count"
              label={t("sowingScreen.germinatedCount")}
              help={t("sowingScreen.use0WhenNoneGerminated")}
            >
              {(control) => (
                <input
                  {...control}
                  inputMode="numeric"
                  value={form.germinatedCount}
                  disabled={pending}
                  onChange={(event) => {
                    updateForm("germinatedCount", event.currentTarget.value);
                  }}
                />
              )}
            </Field>
            <Field
              name="lifecycle"
              id="sowing-lifecycle"
              label={t("sowingScreen.lifecycle")}
            >
              {(control) => (
                <select
                  {...control}
                  value={form.lifecycle}
                  disabled={pending}
                  onChange={(event) => {
                    updateForm(
                      "lifecycle",
                      event.currentTarget.value as SowingLifecycle,
                    );
                  }}
                >
                  {(Object.keys(lifecycleLabels) as SowingLifecycle[])
                    .filter(
                      (value) =>
                        value !== "reversed" ||
                        selected?.lifecycle === "reversed",
                    )
                    .map((value) => (
                      <option key={value} value={value}>
                        {lifecycleLabels[value]}
                      </option>
                    ))}
                </select>
              )}
            </Field>
            {form.lifecycle === "completed" && (
              <div
                className="completion-outcome field--full"
                aria-live="polite"
              >
                <h4>{t("sowingScreen.finalSowingOutcome")}</h4>
                {form.quantityKind === "seed_count" &&
                !form.quantityApproximate &&
                form.quantityValue !== "" &&
                form.germinatedCount !== "" &&
                Number(form.germinatedCount) <= Number(form.quantityValue) ? (
                  <dl>
                    <div>
                      <dt>{t("sowingScreen.sown")}</dt>
                      <dd>{form.quantityValue}</dd>
                    </div>
                    <div>
                      <dt>{t("sowingScreen.germinatedCapitalized")}</dt>
                      <dd>{form.germinatedCount}</dd>
                    </div>
                    <div>
                      <dt>{t("sowingScreen.notGerminated")}</dt>
                      <dd>
                        {String(
                          Number(form.quantityValue) -
                            Number(form.germinatedCount),
                        )}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p>{t("sowingScreen.theExactNonGerminatedRemainder")}</p>
                )}
                <p className="field-help">
                  {t("sowingScreen.reviewTheGerminatedCountAbove")}
                </p>
              </div>
            )}
          </>
        }
      />
    </FormLayout>
  ) : null;

  const editor =
    isEditModal && formNode ? (
      <EditWorkspace
        title={t("sowingScreen.editSowing")}
        returnFocusTo={editTrigger}
        onClose={() => {
          edit.close();
        }}
      >
        {formNode}
      </EditWorkspace>
    ) : null;

  return (
    <section
      className="workspace ui-directory-page sowings-workspace"
      aria-labelledby="sowings-title"
    >
      <div
        className="collection-context-page"
        inert={isEditModal}
        aria-hidden={isEditModal || undefined}
      >
        {mobileDetail || isCreatePage ? (
          <span className="sr-only" id={sowingPage.titleId}>
            {sowingPage.title}
          </span>
        ) : (
          <PageFrame
            {...sowingPage}
            tools={
              <DirectoryTools
                stableFilterSummary
                context={
                  identityFilter ? (
                    <a href={`#/identities/${identityFilter}?tab=overview`}>
                      {t("sowingScreen.returnToBotanicalIdentity")}
                    </a>
                  ) : undefined
                }
                onReset={() => {
                  view.replace({
                    ...view.state,
                    lifecycle: "all",
                    identity_id: "",
                  });
                }}
                presentation={
                  <DirectoryViewSwitcher
                    value={presentation.view}
                    onChange={presentation.select}
                  />
                }
                name={t("sowingScreen.sowings")}
                search={
                  <DirectorySearch
                    hideLabel
                    id="sowing-search"
                    label={t("sowingScreen.searchSowings")}
                    placeholder={t("sowingScreen.searchSowingsSeedLotsOr")}
                    value={search}
                    onChange={setSearch}
                  />
                }
                sort={
                  <DirectorySortSelect
                    value={view.state.sort}
                    dateLabel={t("sowingScreen.sowingDate")}
                    onChange={(value: DirectorySort) => {
                      view.update("sort", value);
                    }}
                  />
                }
                savedViews={
                  <SavedViews surface="sowings" state={view.savedState} />
                }
                filters={
                  <>
                    <BotanicalIdentityFilter
                      choices={Array.from(
                        new Map(
                          sowings.map((sowing) => [
                            sowing.seed_lot.botanical_identity_id,
                            {
                              id: sowing.seed_lot.botanical_identity_id,
                              label:
                                sowing.seed_lot
                                  .botanical_identity_display_label,
                            },
                          ]),
                        ).values(),
                      )}
                      value={identityFilter}
                      onChange={(id) => {
                        view.update("identity_id", id);
                      }}
                    />
                    <DirectoryFilterSelect
                      label={t("sowingScreen.lifecycle")}
                      value={filter}
                      onChange={setFilter}
                      options={[
                        { value: "active", label: t("sowingScreen.active") },
                        {
                          value: "completed",
                          label: t("sowingScreen.completed"),
                        },
                        { value: "all", label: t("sowingScreen.all") },
                      ]}
                    />
                  </>
                }
                activeFilters={[
                  ...(identityFilter
                    ? [
                        {
                          label: t("sowingScreen.botanicalIdentity"),
                          value:
                            sowings.find(
                              (s) =>
                                s.seed_lot.botanical_identity_id ===
                                identityFilter,
                            )?.seed_lot.botanical_identity_display_label ??
                            identityFilter,
                          onRemove: () => {
                            view.update("identity_id", "");
                          },
                        },
                      ]
                    : []),
                  ...(filter !== "all"
                    ? [
                        {
                          label: t("sowingScreen.lifecycle"),
                          value:
                            filter === "active"
                              ? t("sowingScreen.active")
                              : t("sowingScreen.completed"),
                          onRemove: () => {
                            setFilter("all");
                          },
                        },
                      ]
                    : []),
                ]}
                actions={
                  <WriteOnly>
                    <ActionButton
                      icon="add"
                      type="button"
                      ref={creationTriggerRef}
                      data-collection-return="create"
                      aria-expanded={creationExpanded}
                      aria-controls="new-sowing-panel"
                      disabled={!hasSeedLots}
                      onClick={() => {
                        if (creationExpanded) focusCreation();
                        else startCreate();
                      }}
                    >
                      {t("sowingScreen.newSowing")}
                    </ActionButton>
                  </WriteOnly>
                }
              />
            }
          />
        )}
        {!hasSeedLots && (
          <div className="notice" role="status">
            <p>{t("sowingScreen.aSeedlotIsRequiredBefore")}</p>
          </div>
        )}
        <DirectoryWorkspace
          className={
            mobileDetail || isCreatePage ? "is-detail-view" : undefined
          }
        >
          {collection.status === "ready" && collection.failures && (
            <StaleNotice
              failures={collection.failures}
              onRetry={() => {
                setAttempt((value) => value + 1);
              }}
            />
          )}
          {!(mobileDetail || isCreatePage) && collection.status === "ready" && (
            <DirectoryResults
              count={filtered.length}
              total={sowings.length}
              pagination={pagination}
              actions={
                <BulkSelect
                  selection={bulk}
                  visible={bulkChoices}
                  onStart={() => {
                    setSelectedId(null);
                    setMobileDetail(false);
                    setDetail({ status: "idle" });
                  }}
                />
              }
            />
          )}
          {!(mobileDetail || isCreatePage) && (
            <section
              className="seed-master sowing-master"
              aria-labelledby="sowing-list-title"
            >
              <h3 className="sr-only" id="sowing-list-title">
                {t("sowingScreen.sowingCollection")}
              </h3>
              <BulkToolbar
                selection={bulk}
                visible={bulkChoices}
                onSuccess={() => {
                  setSelectedId(null);
                  setMobileDetail(false);
                  setDetail({ status: "idle" });
                  setAttempt((value) => value + 1);
                }}
              />
              {quick.dialogs}
              {sowings.length === 0 ? (
                <EmptyState
                  action={
                    hasSeedLots
                      ? {
                          label: t("sowingScreen.startFirstSowing"),
                          writes: true,
                          variant: "primary",
                          onClick: () => {
                            startCreate();
                          },
                        }
                      : {
                          label: t("sowingScreen.createASeedlotFromSeeds"),
                          writes: true,
                          href: "#/seeds?action=create",
                        }
                  }
                  title={t("sowingScreen.noSowingsRecordedYet")}
                >
                  {hasSeedLots
                    ? t("sowingScreen.useNewSowingToRecord")
                    : t("sowingScreen.createASeedlotFromSeeds")}
                </EmptyState>
              ) : visible.length === 0 ? (
                <EmptyState
                  action={{
                    label: tComponents("workspaceUI.clearSearchAndFilters"),
                    onClick: () => {
                      view.replace({
                        ...view.state,
                        q: "",
                        lifecycle: "all",
                        identity_id: "",
                      });
                    },
                  }}
                >
                  {t("sowingScreen.noSowingsMatchThisSearch")}
                </EmptyState>
              ) : (
                <DirectoryRecords
                  view={presentation.view}
                  label={t("sowingScreen.sowingCollection")}
                  listRef={directoryList}
                >
                  {visible.map((sowing, bulkIndex) => {
                    const rowContent = (
                      <DirectoryRecordContent
                        visual={
                          <RecordVisual
                            kind="sowing"
                            showSource
                            label={recordName(sowing, t("sowingScreen.sowing"))}
                            compact
                            identity={{
                              id: sowing.seed_lot.botanical_identity_id,
                              display_label:
                                sowing.seed_lot
                                  .botanical_identity_display_label,
                            }}
                          />
                        }
                        name={
                          <>
                            {recordName(
                              sowing,
                              t("sowingScreen.unlabelledSowing"),
                            )}
                          </>
                        }
                        secondary={
                          <>
                            <BotanicalName
                              label={
                                sowing.seed_lot.botanical_identity_display_label
                              }
                              scientificName={
                                identities.get(
                                  sowing.seed_lot.botanical_identity_id,
                                )?.scientific_name
                              }
                            />
                          </>
                        }
                        summary={
                          <>
                            <GerminationProgress sowing={sowing} />
                            <WaitingMoveBadge kind="sowing" id={sowing.id} />
                          </>
                        }
                        status={
                          sowing.lifecycle === "active" ? (
                            <StatusBadge compactState="active">
                              {t("sowingScreen.active")}
                            </StatusBadge>
                          ) : (
                            <>
                              <LifecycleStatus state={sowing.lifecycle}>
                                {lifecycleLabels[sowing.lifecycle]}
                              </LifecycleStatus>
                            </>
                          )
                        }
                      />
                    );
                    return (
                      <DirectoryItem
                        onClick={(event) => {
                          bulk.recordClick(event, bulkChoices[bulkIndex]);
                        }}
                        key={sowing.id}
                        previewId={sowing.id}
                        selected={
                          bulk.active
                            ? bulk.checked({ kind: "sowing", id: sowing.id })
                            : undefined
                        }
                      >
                        <BulkCheckbox
                          selection={bulk}
                          choice={bulkChoices[bulkIndex]}
                        />
                        {bulk.active ? (
                          <DirectoryTrigger
                            aria-pressed={bulk.checked({
                              kind: "sowing",
                              id: sowing.id,
                            })}
                            onClick={(event) => {
                              bulk.recordClick(event, bulkChoices[bulkIndex]);
                            }}
                          >
                            {rowContent}
                          </DirectoryTrigger>
                        ) : (
                          <DirectoryTrigger
                            href={`#/sowings/${sowing.id}`}
                            onClick={(event) => {
                              if (!isPlainLinkClick(event)) return;
                              event.preventDefault();
                              selectSowing(sowing.id, event.currentTarget);
                            }}
                          >
                            {rowContent}
                          </DirectoryTrigger>
                        )}
                        {presentation.view === "list" &&
                          quick.rowActions(bulkChoices[bulkIndex])}
                        <DirectoryRecordActions
                          label={recordName(
                            sowing,
                            t("sowingScreen.unlabelledSowing"),
                          )}
                          extraActions={
                            sowing.lifecycle !== "reversed" ? (
                              <>
                                <ActionLink
                                  className="ui-directory-quick-action"
                                  icon="plant"
                                  aria-label={t(
                                    "sowingScreen.createPlantFrom",
                                    {
                                      name: recordName(
                                        sowing,
                                        t("sowingScreen.unlabelledSowing"),
                                      ),
                                    },
                                  )}
                                  title={t("sowingScreen.createPlant")}
                                  href={`#/plants?action=from-sowing&sowing=${sowing.id}&kind=plant`}
                                >
                                  <span className="sr-only">
                                    {t("sowingScreen.createPlant")}
                                  </span>
                                </ActionLink>
                                <ActionLink
                                  className="ui-directory-quick-action"
                                  icon="plant"
                                  aria-label={t(
                                    "sowingScreen.createPlantGroupFrom",
                                    {
                                      name: recordName(
                                        sowing,
                                        t("sowingScreen.unlabelledSowing"),
                                      ),
                                    },
                                  )}
                                  title={t("sowingScreen.createPlantGroup")}
                                  href={`#/plants?action=from-sowing&sowing=${sowing.id}&kind=group`}
                                >
                                  <span className="sr-only">
                                    {t("sowingScreen.createPlantGroup")}
                                  </span>
                                </ActionLink>
                                <ActionLink
                                  className="ui-directory-quick-action"
                                  icon="sprout"
                                  aria-label={t(
                                    "sowingScreen.recordGerminationFor",
                                    {
                                      name: recordName(
                                        sowing,
                                        t("sowingScreen.unlabelledSowing"),
                                      ),
                                    },
                                  )}
                                  title={t("sowingScreen.recordGermination")}
                                  href={`#/sowings/${sowing.id}?tab=germination`}
                                >
                                  <span className="sr-only">
                                    {t("sowingScreen.recordGermination")}
                                  </span>
                                </ActionLink>
                              </>
                            ) : undefined
                          }
                        />
                      </DirectoryItem>
                    );
                  })}
                </DirectoryRecords>
              )}
            </section>
          )}
          {(creationExpanded || isCreatePage || mobileDetail) && (
            <section
              id={creationExpanded ? "new-sowing-panel" : undefined}
              className={`seed-detail-pane sowing-detail-pane${creationExpanded ? " seed-creation-panel" : ""}`}
              ref={creationExpanded ? creationPanelRef : undefined}
              aria-label={t("sowingScreen.sowingDetailAndEditor")}
            >
              {save.status === "success" && (
                <div className="notice notice--success" role="status">
                  {save.message}
                </div>
              )}
              {isCreatePage ? (
                formNode
              ) : detail.status === "loading" && (mobileDetail || !selected) ? (
                <DetailLoading
                  eyebrow={t("sowingScreen.sowing")}
                  label={t("sowingScreen.loadingSowingDetail")}
                  parents={[
                    {
                      label: t("sowingScreen.collection"),
                      href: "#/dashboard",
                    },
                    { label: t("sowingScreen.sowings"), href: "#/sowings" },
                  ]}
                  className="sowing-detail"
                />
              ) : detail.status === "error" &&
                detail.notFound &&
                (mobileDetail || !selected) ? (
                <RecordNotFound
                  kind="sowing"
                  directoryHref="#/sowings"
                  directoryLabel={t("sowingScreen.sowings")}
                  headingRef={detailHeading}
                />
              ) : detail.status === "error" && (mobileDetail || !selected) ? (
                <div className="notice notice--error" role="alert">
                  <p>{t("sowingScreen.florabaseCouldNotLoadThis")}</p>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedId)
                        setDetail({ status: "loading", id: selectedId });
                      setDetailAttempt((value) => value + 1);
                    }}
                  >
                    {t("sowingScreen.retryDetail")}
                  </button>
                </div>
              ) : selected ? (
                mobileDetail ? (
                  <div className="selected-seed selected-sowing">
                    {detail.status === "ready" && detail.failures && (
                      <StaleNotice
                        failures={detail.failures}
                        onRetry={() => {
                          setDetailAttempt((value) => value + 1);
                        }}
                      />
                    )}
                    <Detail
                      sowing={selected}
                      headingRef={detailHeading}
                      onReturnToList={returnToList}
                      onDelete={
                        activeCsrfToken(auth.state)
                          ? () => {
                              setConfirmDelete(true);
                            }
                          : undefined
                      }
                      onSowingUpdated={(updated) => {
                        setDetail({ status: "ready", sowing: updated });
                        setCollection((current) =>
                          current.status === "ready"
                            ? {
                                ...current,
                                sowings: current.sowings.map((value) =>
                                  value.id === updated.id ? updated : value,
                                ),
                              }
                            : current,
                        );
                      }}
                      onPotOn={() => {
                        setPotOnOpen(true);
                      }}
                      onUndoCreation={() => {
                        setReversalOpen(true);
                      }}
                      initialTab={initialTab}
                      onEdit={(trigger) => {
                        startEdit(selected, trigger);
                      }}
                      onMove={() => {
                        setMoveOpen(true);
                      }}
                    />
                  </div>
                ) : null
              ) : null}
            </section>
          )}
        </DirectoryWorkspace>
      </div>
      {editor}
      {unsavedGuard.dialog}
      {selected && (
        <CreationReversal
          hideTrigger
          open={reversalOpen}
          onOpenChange={setReversalOpen}
          kind="sowing"
          id={selected.id}
          lifecycle={selected.lifecycle}
          revision={selected.updated_at}
          onReversed={(result) => {
            if (!("seed_lot" in result)) return;
            setDetail({
              status: "ready",
              sowing: result.sowing,
            });
            setCollection((current) =>
              current.status === "ready"
                ? {
                    ...current,
                    sowings: current.sowings.map((value) =>
                      value.id === result.sowing.id ? result.sowing : value,
                    ),
                  }
                : current,
            );
            if (seedLots.state.status === "ready")
              seedLots.replace(
                seedLotChoices.map((value) =>
                  value.id === result.seed_lot.id ? result.seed_lot : value,
                ),
              );
          }}
        />
      )}
      {potOnOpen && selected && (
        <PotOnDialog
          source={{ kind: "sowing", sowing: selected }}
          locations={references.locations}
          fallbackFocusTo={detailHeading}
          onClose={() => {
            setPotOnOpen(false);
          }}
          onSowingUpdated={(updated) => {
            setDetail({ status: "ready", sowing: updated });
            setCollection((current) =>
              current.status === "ready"
                ? {
                    ...current,
                    sowings: current.sowings.map((value) =>
                      value.id === updated.id ? updated : value,
                    ),
                  }
                : current,
            );
          }}
        />
      )}
      {confirmDelete && selected && (
        <MaterialDeleteDialog
          recordLabel={(() => {
            const name = recordName(
              selected,
              t("sowingScreen.unlabelledSowing"),
            );
            const identity = selected.seed_lot.botanical_identity_display_label;
            return identity && !name.includes(identity)
              ? `${name} (${identity})`
              : name;
          })()}
          recordHref={`#/sowings/${selected.id}`}
          apiPath={`/api/v1/sowings/${selected.id}`}
          onDelete={() => {
            const token = activeCsrfToken(auth.state);
            if (!token) return Promise.resolve();
            return deleteSowing(selected.id, token, capability);
          }}
          onDeleted={() => {
            setConfirmDelete(false);
            setSelectedId(null);
            setDetail({ status: "idle" });
            setAttempt((v) => v + 1);
            closeCollectionPage("#/sowings");
          }}
          onClose={() => {
            setConfirmDelete(false);
          }}
        />
      )}
      {moveOpen &&
        selected &&
        (() => {
          const effective = effectiveMoveLocation(
            waitingMoves,
            "sowing",
            selected.id,
            selected.location_id,
            selected.location?.display_path ?? null,
          );
          return (
            <MoveDialog
              targets={[
                {
                  kind: "sowing",
                  id: selected.id,
                  label: recordName(
                    selected,
                    t("sowingScreen.unlabelledSowing"),
                  ),
                  locationId: effective.locationId,
                  locationLabel: effective.locationLabel,
                },
              ]}
              onDone={(result) => {
                setMoveOpen(false);
                if (!result) return;
                const id = selected.id;
                void getSowing(id, capability)
                  .then((sowing) => {
                    setDetail({ status: "ready", sowing });
                    setForm((current) => ({
                      ...current,
                      locationId: sowing.location_id ?? "",
                    }));
                    setCollection((current) =>
                      current.status === "ready"
                        ? {
                            ...current,
                            sowings: current.sowings.map((value) =>
                              value.id === id ? sowing : value,
                            ),
                          }
                        : current,
                    );
                  })
                  .catch((failure: unknown) => {
                    if (isExpectedAuthCancellation(failure)) return;
                    if (failure instanceof ApiError && failure.status === 401)
                      sessionExpired();
                  });
              }}
            />
          );
        })()}
    </section>
  );
}
