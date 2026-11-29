import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { BulkCheckbox, BulkSelect, BulkToolbar } from "../bulk/BulkLocation";
import { useBulkSelection } from "../bulk/useBulkSelection";
import { ActionButton, ActionLink } from "../components/Action";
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
import { FormSections } from "../components/FormSections";
import { firstValidationField } from "../components/formValidation";
import {
  RecordIdentities,
  useRecordName,
} from "../components/recordPresentation";
import { BotanicalName } from "../components/ReferenceUI";
import { useRecordDetailFocus } from "../components/useRecordDetailFocus";
import { useCollectionPageReturnFocus } from "../components/useCollectionPageReturnFocus";
import { useDirectoryPagination } from "../components/useDirectoryPagination";
import { DirectorySortSelect } from "../components/DirectorySort";
import { sortDirectory } from "../components/directorySort";
import { useEditRoute } from "../components/useEditRoute";
import { LifecycleStatus, StatusBadge } from "../components/WorkspaceUI";
import { BotanicalIdentityFilter } from "../harvests/BotanicalIdentityFilter";
import { RecordVisual } from "../photos/RecordVisual";
import { CreationReversal } from "../propagation/CreationReversal";
import { PotOnLauncher } from "../propagation/PotOnDialog";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { RecordAlmanac } from "../timeline/RecordAlmanac";
import { LineagePanel } from "../lineage/LineagePanel";
import { LineageStrip } from "../lineage/LineageStrip";
import { ReadOnlyLocationField } from "../move/LocationField";
import { MoveDialog } from "../move/MoveDialog";
import { locationEdit } from "../move/api";
import { MoveHistoryCard } from "../move/MoveHistoryCard";
import { sowingFormPanels } from "./SowingFormFields";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  Breadcrumbs,
  DetailContext,
  DetailHeader,
  DetailTabs,
  RecordDescendants,
  RecordOverview,
  WorkspaceIntro,
  DetailLoading,
  DetailPage,
  SpecimenLabel,
  SpecimenPlate,
} from "../components/CollectionUI";
import {
  closeCollectionPage,
  openCollectionPage,
  setRecordRoute,
} from "../components/recordNavigation";
import { DirectorySearch } from "../components/ReferenceUI";
import { useCreationDisclosure } from "../components/useCreationDisclosure";
import { listLocations, type LocationResponse } from "../locations/api";
import { PhotosSection } from "../photos/PhotosSection";
import { usePhotoCount } from "../photos/usePhotoCount";
import { daysLabel, daysSince } from "../components/keyFactValues";
import { listSeedLots, type SeedLotResponse } from "../seed-lots/api";
import {
  hasDateDraft,
  invalidDateControls,
  invalidDateErrorField,
} from "../seed-lots/dateControls";
import {
  createSowing,
  getSowing,
  getSowingGermination,
  getSowingPropagationSummary,
  listSowings,
  sowingConflictMessage,
  sowingValidationMessages,
  updateSowing,
  type PartialDate,
  type SowingCreate,
  type SowingGerminationDetail,
  type SowingLifecycle,
  type SowingPropagationSummary,
  type SowingResponse,
} from "./api";
import { GerminationSection } from "./GerminationSection";

type CollectionState =
  | { status: "loading" }
  | { status: "ready"; sowings: SowingResponse[] }
  | { status: "error" };
type DetailState =
  | { status: "idle" }
  | { status: "loading"; id: string }
  | { status: "ready"; sowing: SowingResponse }
  | { status: "error"; id: string };
type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "success"; message: string }
  | { status: "error"; messages: string[]; field?: string };
type QuantityKind = "unknown" | "seed_count" | "weight";

interface References {
  seedLots: SeedLotResponse[];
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
  active: "Active",
  reversed: "Reversed",
  completed: "Completed",
  failed: "Failed",
  abandoned: "Abandoned",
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
  if (!date) return "Not recorded";
  const year = String(date.year).padStart(4, "0");
  if (date.precision === "year") return year;
  const month = String(date.month).padStart(2, "0");
  if (date.precision === "month") return `${year}-${month}`;
  return `${year}-${month}-${String(date.day).padStart(2, "0")}`;
}

function quantityLabel(sowing: SowingResponse): string {
  const quantity = sowing.quantity;
  if (!quantity) return "Unknown";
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
    return { text: "Germination not recorded", percent: null };
  if (
    quantity?.kind === "seed_count" &&
    !quantity.is_approximate &&
    Number.isSafeInteger(Number(quantity.value)) &&
    Number(quantity.value) === 0
  )
    return {
      text: `${String(count)} germinated · 0 seeds recorded`,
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
      text: `${String(count)} germinated · exact seed count unavailable`,
      percent: null,
    };
  const denominator = Number(quantity.value);
  const percent = (count / denominator) * 100;
  const label = new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 1,
  }).format(percent);
  return {
    text: `${String(count)} of ${String(denominator)} germinated · ${label}%`,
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
          aria-label="Germination percentage"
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
  reversalAction,
  potOnAction,
  onMove,
}: {
  sowing: SowingResponse;
  onMove?: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onEdit: (trigger: HTMLButtonElement) => void;
  onReturnToList?: () => void;
  initialTab?: string;
  reversalAction?: ReactNode;
  potOnAction?: ReactNode;
}) {
  const recordName = useRecordName();
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();

  const [summary, setSummary] = useState<
    | { status: "loading" }
    | { status: "ready"; value: SowingPropagationSummary }
    | { status: "error" }
  >({ status: "loading" });
  const [germination, setGermination] =
    useState<SowingGerminationDetail | null>(null);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getSowingPropagationSummary(sowing.id, capability, controller.signal)
      .then((value) => {
        if (!Array.isArray(value.plants) || !Array.isArray(value.plant_groups))
          throw new Error("Invalid propagation summary");
        setSummary({ status: "ready", value });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setSummary({ status: "error" });
      });
    void getSowingGermination(sowing.id, capability, controller.signal)
      .then((value) => {
        if (
          !controller.signal.aborted &&
          typeof value === "object" &&
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
          value !== null &&
          "summary" in value
        )
          setGermination(value);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
      });
    return () => {
      controller.abort();
    };
  }, [sowing.id, sowing.updated_at, authorized, capability, sessionExpired]);
  const tabOf = (value?: string) =>
    value === "propagation"
      ? "lineage"
      : value &&
          ["overview", "germination", "photos", "lineage"].includes(value)
        ? value
        : "overview";
  const [tab, setTab] = useState(() => tabOf(initialTab));
  const photoCount = usePhotoCount("sowing", sowing.id, tab);
  // Follow later route changes on the same mounted record (a link or Record sheet action to
  // ?tab=lineage while this record is open); useState only reads the first value. Edit
  // routes are handled by the edit workspace and leave the selected section alone.
  const [lastRouteTab, setLastRouteTab] = useState(initialTab);
  if (lastRouteTab !== initialTab) {
    setLastRouteTab(initialTab);
    if (initialTab !== "edit") setTab(tabOf(initialTab));
  }
  // Canonicalize the legacy ?tab=propagation address in the same commit as the Lineage tab
  // renders (before paint), so the address and the selected tab never disagree. As a passive
  // effect this left a window in which the tab was selected but the address still said
  // "propagation" (observed in 2 of 150 renders; M6 SowingScreen intermittent).
  useLayoutEffect(() => {
    if (initialTab === "propagation")
      window.history.replaceState(
        null,
        "",
        `#/sowings/${sowing.id}?tab=lineage`,
      );
  }, [initialTab, sowing.id]);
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
      ? `${sowing.temperature_min_c}–${sowing.temperature_max_c} °C`
      : sowing.temperature_min_c
        ? `Minimum ${sowing.temperature_min_c} °C`
        : sowing.temperature_max_c
          ? `Maximum ${sowing.temperature_max_c} °C`
          : null;
  const germSummary = germination?.summary ?? null;
  const germinatedTotalLabel =
    sowing.germinated_count !== null
      ? `${String(sowing.germinated_count)} germinated`
      : germSummary && germSummary.observed_cumulative_count > 0
        ? `${String(germSummary.observed_cumulative_count)} observed`
        : "Not recorded";
  return (
    <DetailPage className="sowing-detail">
      <Breadcrumbs
        items={[
          { label: "Collection", href: "#/dashboard" },
          {
            label: "Sowings",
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
          { label: recordName(sowing, "Unlabelled sowing") },
        ]}
      />
      <DetailHeader
        label={
          <SpecimenLabel
            kind="Sowing"
            name="Current Sowing state"
            rows={[
              { label: "Sown", value: dateLabel(sowing.sowing_date) },
              {
                label: "Germination",
                wide: true,
                unknown: sowing.germinated_count === null,
                mono: sowing.germinated_count !== null,
                value: <GerminationProgress sowing={sowing} />,
              },
              {
                label: "Current location",
                wide: true,
                value: sowing.location ? (
                  <a href={`#/locations/${sowing.location.id}`}>
                    {sowing.location.display_path}
                  </a>
                ) : (
                  "Not recorded"
                ),
              },
            ]}
          />
        }
        headingRef={headingRef}
        eyebrow="Sowing"
        keyFacts={[
          { label: "sown", value: quantityLabel(sowing) },
          {
            label: "germinated",
            value:
              sowing.germinated_count !== null
                ? String(sowing.germinated_count)
                : germination &&
                    germination.summary.observed_cumulative_count > 0
                  ? String(germination.summary.observed_cumulative_count)
                  : "Not recorded",
          },
          {
            label: "since sowing",
            value: (() => {
              const days = daysSince(sowing.sowing_date);
              return days === null ? "Date not recorded" : daysLabel(days);
            })(),
          },
        ]}
        plate={
          <SpecimenPlate
            addPhoto={{
              href: `#/sowings/${sowing.id}?tab=photos`,
              onSelect: () => {
                setTab("photos");
              },
            }}
          >
            <RecordVisual
              kind="sowing"
              label={recordName(sowing, "Sowing")}
              identity={{
                id: sowing.seed_lot.botanical_identity_id,
                display_label: sowing.seed_lot.botanical_identity_display_label,
              }}
              showSource
            />
          </SpecimenPlate>
        }
        title={recordName(sowing, "Unlabelled sowing")}
        secondary={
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
        lineage={
          <LineageStrip
            currentKind={"sowing"}
            key={sowing.updated_at}
            kind="seed-lots"
            id={sowing.seed_lot.id}
            includeSubject
            current="This Sowing"
            descendantsKind="sowing"
            descendantsId={sowing.id}
            fullHref={`#/sowings/${sowing.id}?tab=lineage`}
            onLineageTab={tab === "lineage"}
            onFull={() => {
              setTab("lineage");
            }}
          />
        }
        primaryActions={
          sowing.lifecycle !== "reversed" ? (
            <a
              className="button-link"
              href={`#/plants?action=from-sowing&sowing=${sowing.id}&kind=plant`}
            >
              Create Plant
            </a>
          ) : undefined
        }
        secondaryActions={
          sowing.lifecycle !== "reversed" ? (
            <>
              <a
                className="button-link button--secondary"
                href={`#/sowings/${sowing.id}?tab=germination`}
                onClick={() => {
                  setTab("germination");
                }}
              >
                Record germination
              </a>
              {onMove && sowing.lifecycle === "active" && (
                <button
                  type="button"
                  className="button--secondary"
                  onClick={onMove}
                >
                  Move…
                </button>
              )}
              {potOnAction}
            </>
          ) : undefined
        }
        overflow={reversalAction}
        editLabel="Edit Sowing"
        onEdit={(event) => {
          onEdit(event.currentTarget);
        }}
      />
      <DetailTabs
        tabs={[
          { id: "overview", label: "Overview" },
          {
            id: "germination",
            label: "Germination",
            count: germination ? germination.observations.length : null,
          },
          { id: "photos", label: "Photos", count: photoCount },
          { id: "lineage", label: "Lineage" },
        ]}
        selected={tab}
        onSelect={(next) => {
          setTab(next);
          window.history.replaceState(
            null,
            "",
            `#/sowings/${sowing.id}?tab=${next}`,
          );
        }}
      />
      {tab === "overview" && (
        <div
          id="panel-overview"
          className="detail-tab-panel"
          role="tabpanel"
          aria-labelledby="tab-overview"
        >
          <RecordOverview
            facts={
              <>
                <MoveHistoryCard
                  kind="sowing"
                  recordId={sowing.id}
                  refreshKey={sowing.updated_at}
                  onRequestMove={
                    sowing.lifecycle === "active" ? onMove : undefined
                  }
                />
                <section
                  aria-labelledby="sowing-origin-title"
                  className="sowing-fact-group"
                >
                  <h4 id="sowing-origin-title">Source</h4>
                  <dl>
                    <div>
                      <dt>Seed lot</dt>
                      <dd>
                        <a href={`#/seeds/${sowing.seed_lot.id}`}>
                          {recordName(sowing.seed_lot, "Unlabelled lot")}
                        </a>{" "}
                        · {sowing.seed_lot.lifecycle}
                      </dd>
                    </div>
                    <div>
                      <dt>Quantity sown</dt>
                      <dd>{quantityLabel(sowing)}</dd>
                    </div>
                  </dl>
                </section>
                <section
                  aria-labelledby="sowing-germination-overview-title"
                  className="sowing-fact-group"
                >
                  <h4 id="sowing-germination-overview-title">Germination</h4>
                  <dl>
                    <div>
                      <dt>Germinated total</dt>
                      <dd>{germinatedTotalLabel}</dd>
                    </div>
                    {germSummary?.last_observation_on && (
                      <div>
                        <dt>Last observation</dt>
                        <dd>{germSummary.last_observation_on}</dd>
                      </div>
                    )}
                    {germSummary?.days_to_first_germination != null && (
                      <div>
                        <dt>Days to first</dt>
                        <dd>
                          {String(germSummary.days_to_first_germination)} days
                        </dd>
                      </div>
                    )}
                  </dl>
                  <p>
                    <a
                      href={`#/sowings/${sowing.id}?tab=germination`}
                      onClick={() => {
                        setTab("germination");
                      }}
                    >
                      Open Germination
                    </a>
                  </p>
                </section>
                {hasCultivation && (
                  <section
                    aria-labelledby="sowing-cultivation-title"
                    className="sowing-fact-group"
                  >
                    <h4 id="sowing-cultivation-title">Cultivation</h4>
                    <dl>
                      {sowing.substrate && (
                        <div>
                          <dt>Substrate</dt>
                          <dd>{sowing.substrate}</dd>
                        </div>
                      )}
                      {sowing.method_container && (
                        <div>
                          <dt>Method / container</dt>
                          <dd>{sowing.method_container}</dd>
                        </div>
                      )}
                      {sowing.pretreatment && (
                        <div>
                          <dt>Pretreatment</dt>
                          <dd>{sowing.pretreatment}</dd>
                        </div>
                      )}
                      {temperature && (
                        <div>
                          <dt>Temperature</dt>
                          <dd>{temperature}</dd>
                        </div>
                      )}
                      {sowing.environment && (
                        <div>
                          <dt>Environment</dt>
                          <dd>{sowing.environment}</dd>
                        </div>
                      )}
                    </dl>
                  </section>
                )}
                <RecordDescendants
                  headingId="descendants-title"
                  loading={summary.status === "loading"}
                  error={summary.status === "error"}
                  items={
                    summary.status === "ready"
                      ? [
                          {
                            label: `${String(summary.value.plants.length)} ${summary.value.plants.length === 1 ? "plant" : "plants"}`,
                          },
                          {
                            label: `${String(summary.value.plant_groups.length)} ${summary.value.plant_groups.length === 1 ? "plant group" : "plant groups"}`,
                          },
                        ]
                      : []
                  }
                  lineageHref={`#/sowings/${sowing.id}?tab=lineage`}
                  onOpenLineage={() => {
                    setTab("lineage");
                  }}
                />
                {sowing.notes && (
                  <section aria-labelledby="sowing-notes-title">
                    <h4 id="sowing-notes-title">Notes</h4>
                    <p className="preserve-lines">{sowing.notes}</p>
                  </section>
                )}
              </>
            }
            almanac={
              <RecordAlmanac
                kind="sowing"
                id={sowing.id}
                current={sowing.lifecycle === "active"}
                recordedElsewhere={
                  <>
                    {germSummary?.last_observation_on
                      ? `Last germination check ${germSummary.last_observation_on} (${String(germSummary.observed_cumulative_count)} observed). `
                      : `${germinatedTotalLabel}. `}
                    <a
                      href={`#/sowings/${sowing.id}?tab=germination`}
                      onClick={() => {
                        setTab("germination");
                      }}
                    >
                      Open Germination
                    </a>
                  </>
                }
              />
            }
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
            key={sowing.updated_at}
            kind="seed-lots"
            id={sowing.seed_lot.id}
            includeSubject
            subject={{
              kind: "sowing",
              id: sowing.id,
              label: recordName(sowing, "Unlabelled sowing"),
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
          <GerminationSection key={sowing.updated_at} sowingId={sowing.id} />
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
            targetLabel={recordName(sowing, "Unlabelled sowing")}
          />
        </div>
      )}
    </DetailPage>
  );
}

const sowingPage = {
  eyebrow: "Collection",
  title: "Sowings",
  directory: true,
  titleId: "sowings-title",
  description: "From sowing to seedlings.",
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
  const view = useDirectoryView("sowings", () => {
    setSelectedId(null);
    setMobileDetail(false);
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

  const [editing, setEditing] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [locationCorrection, setLocationCorrection] = useState(false);
  const editBaseline = useRef("");
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const directEditHandled = useRef(false);
  const edit = useEditRoute({
    routeIsEdit: initialTab === "edit",
    canDismiss: () =>
      save.status !== "saving" &&
      ((JSON.stringify(form) === editBaseline.current &&
        !hasDateDraft(formElement.current)) ||
        window.confirm("Discard unsaved sowing changes?")),
    onDismiss: () => {
      setEditing(false);
      setSave((current) =>
        current.status === "success" ? current : { status: "idle" },
      );
      if (!edit.modal && selectedId)
        setRecordRoute(`#/sowings/${selectedId}`, true);
    },
  });
  const lastRouteId = useRef(initialId);
  useEffect(() => {
    if (lastRouteId.current === initialId) return;
    lastRouteId.current = initialId;
    if (edit.modal) return;
    directEditHandled.current = false;
    const timeout = window.setTimeout(() => {
      if (initialId && initialId !== selectedId) {
        setDetail({ status: "loading", id: initialId });
        setSelectedId(initialId);
      }
      setMobileDetail(Boolean(initialId));
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [initialId, selectedId, edit.modal]);
  const [form, setForm] = useState<FormState>(blankForm);
  const formElement = useRef<HTMLFormElement>(null);
  const addAnother = useRef(false);
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  const feedback = useRef<HTMLDivElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const selectedTrigger = useRef<HTMLButtonElement | null>(null);
  const {
    expanded: creationExpanded,
    triggerRef: creationTriggerRef,
    panelRef: creationPanelRef,
    open: openCreation,
    close: closeCreation,
    focusFirst: focusCreation,
  } = useCreationDisclosure();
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

  useEffect(() => {
    if (
      !startCreating ||
      !references?.seedLots.length ||
      dashboardCreationStarted.current
    )
      return;
    dashboardCreationStarted.current = true;
    setSelectedId(null);
    setDetail({ status: "idle" });
    setEditing(true);
    setMobileDetail(true);
    setForm(blankForm());
    setSave({ status: "idle" });
    openCreation();
  }, [openCreation, references, startCreating]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    Promise.all([
      listSowings(capability, controller.signal),
      listSeedLots(capability, controller.signal),
      listLocations(capability, controller.signal),
    ])
      .then(([sowings, seedLots, locations]) => {
        setCollection({ status: "ready", sowings });
        setReferences({ seedLots, locations });
        setSelectedId((current) =>
          current && sowings.some(({ id }) => id === current) ? current : null,
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setCollection({ status: "error" });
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
        else setDetail({ status: "error", id: selectedId });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, detailAttempt, selectedId]);

  useEffect(() => {
    if (save.status === "error") feedback.current?.focus();
  }, [save]);

  useRecordDetailFocus({
    recordKey: mobileDetail ? selectedId : null,
    detailReady: detail.status === "ready" && detail.sowing.id === selectedId,
    directoryReady: collection.status === "ready",
    paused: editing || edit.modal || creationExpanded,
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
  const visible = pagination.visible;
  const bulkChoices = visible.map((sowing) => ({
    kind: "sowing" as const,
    id: sowing.id,
    label: `Sowing · ${recordName(sowing, "Unlabelled sowing")}`,
    eligible: sowing.lifecycle === "active",
  }));
  const bulk = useBulkSelection(
    JSON.stringify(view.state) + String(initialId) + String(editing),
    bulkChoices,
    true,
  );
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
    if (edit.modal) {
      directEditHandled.current = true;
      return;
    }
    if (directEditHandled.current || !selected || selected.id !== initialId)
      return;
    directEditHandled.current = true;
    const timer = window.setTimeout(() => {
      const values = formFrom(selected);
      editBaseline.current = JSON.stringify(values);
      setForm(values);
      setEditing(true);
      setMobileDetail(true);
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [initialTab, edit.modal, selected, initialId]);

  if (!references && collection.status === "loading") {
    return (
      <section
        className="workspace ui-directory-page sowings-workspace"
        aria-labelledby="sowings-title"
      >
        <WorkspaceIntro {...sowingPage} contextOnly={Boolean(initialId)} />
        {initialId && (
          <div className="workspace-context-actions">
            <a
              className="button-link button--secondary sowing-back"
              href="#/sowings"
            >
              ← Back to Sowings
            </a>
          </div>
        )}
        {initialId ? (
          <DetailLoading
            eyebrow="Sowing"
            label="Loading Sowings…"
            parents={[
              { label: "Collection", href: "#/dashboard" },
              { label: "Sowings", href: "#/sowings" },
            ]}
            className="sowing-detail"
          />
        ) : (
          <p role="status">Loading Sowings…</p>
        )}
      </section>
    );
  }
  if (collection.status === "error" || !references) {
    return (
      <section
        className="workspace ui-directory-page sowings-workspace"
        aria-labelledby="sowings-title"
      >
        <WorkspaceIntro {...sowingPage} />
        <div className="notice notice--error" role="alert">
          <p>Florabase could not load the Sowing collection or its choices.</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            Retry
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
    setLocationCorrection(false);
    setEditing(true);

    edit.open(`#/sowings/${sowing.id}?tab=edit`);
    setSave({ status: "idle" });
  }

  function selectSowing(id: string, trigger: HTMLButtonElement) {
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
    setSave({ status: "idle" });
  }

  function returnToList() {
    if (creationExpanded) closeCreation({ returnFocus: false });
    setSelectedId(null);
    setDetail({ status: "idle" });
    setMobileDetail(false);
    setEditing(false);
    setRecordRoute("#/sowings", true);
    window.setTimeout(() => {
      const trigger = selectedTrigger.current;
      (trigger?.isConnected ? trigger : directoryList.current)?.focus();
    }, 0);
  }

  function updateForm<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function validate(): string[] {
    const errors: string[] = [];
    const quantity = Number(form.quantityValue);
    const germinated = Number(form.germinatedCount);
    if (!form.seedLotId) errors.push("Choose a SeedLot.");
    if (form.quantityKind !== "unknown") {
      if (!form.quantityValue || !Number.isFinite(quantity) || quantity <= 0)
        errors.push("Quantity sown must be greater than zero.");
      else if (
        form.quantityKind === "seed_count" &&
        !Number.isInteger(quantity)
      )
        errors.push("Seed count must be a whole number.");
    }
    if (
      form.germinatedCount !== "" &&
      (!Number.isInteger(germinated) || germinated < 0)
    )
      errors.push("Germinated count must be zero or a positive whole number.");
    if (
      form.germinatedCount !== "" &&
      form.quantityKind === "seed_count" &&
      !form.quantityApproximate &&
      Number.isFinite(quantity) &&
      germinated > quantity
    )
      errors.push("Germinated count cannot exceed an exact seed count.");
    const minimum = Number(form.temperatureMinC);
    const maximum = Number(form.temperatureMaxC);
    if (form.temperatureMinC !== "" && !Number.isFinite(minimum))
      errors.push("Enter a valid minimum temperature.");
    if (form.temperatureMaxC !== "" && !Number.isFinite(maximum))
      errors.push("Enter a valid maximum temperature.");
    if (
      form.temperatureMinC !== "" &&
      form.temperatureMaxC !== "" &&
      Number.isFinite(minimum) &&
      Number.isFinite(maximum) &&
      minimum > maximum
    )
      errors.push(
        "Minimum temperature cannot be greater than maximum temperature.",
      );
    return errors;
  }

  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    const another = addAnother.current;
    addAnother.current = false;
    if (pending) return;
    const errors = [
      ...validate(),
      ...invalidDateControls(event.currentTarget).map(
        (control) => control.validationMessage,
      ),
    ];
    if (errors.length) {
      setSave({ status: "error", messages: errors });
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
        setSave({
          status: "success",
          message: "Sowing was recorded. Add the next one.",
        });
        window.setTimeout(focusCreation, 0);
        return;
      }
      setSelectedId(authoritative.id);
      setDetail({ status: "ready", sowing: authoritative });
      if (edit.modal) edit.close(true);
      setEditing(false);
      if (wasCreating) {
        closeCreation();
        setRecordRoute(`#/sowings/${authoritative.id}`, true);
      } else if (!edit.modal)
        setRecordRoute(`#/sowings/${authoritative.id}`, true);
      setSave({
        status: "success",
        message: wasCreating
          ? "Sowing was recorded."
          : "Sowing changes were saved.",
      });
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setSave({ status: "idle" });
      } else if (error instanceof ApiError && error.status === 401) {
        setSave({ status: "idle" });
        sessionExpired();
      } else if (error instanceof ApiError && error.status === 422) {
        setSave({
          status: "error",
          messages: sowingValidationMessages(error),
          field: firstValidationField(error),
        });
      } else if (error instanceof ApiError && error.status === 409)
        setSave({
          status: "error",
          messages: [
            sowingConflictMessage(error) ??
              "Florabase could not apply these Sowing changes. Refresh and try again.",
          ],
        });
      else if (error instanceof ApiError && error.status === 403)
        setSave({
          status: "error",
          messages: [
            "Florabase could not authorize this change. Refresh and try again.",
          ],
        });
      else
        setSave({
          status: "error",
          messages: [
            "Florabase could not save or refresh this Sowing. Check the connection and try again.",
          ],
        });
    }
  }

  const activeSeedLots = references.seedLots.filter(
    (lot) => lot.lifecycle === "active",
  );
  const inactiveSeedLots = references.seedLots.filter(
    (lot) =>
      lot.lifecycle !== "active" &&
      (lot.lifecycle !== "reversed" || lot.id === selected?.seed_lot_id),
  );

  const editor = editing ? (
    <EditWorkspace
      modal={edit.modal}
      title="Edit Sowing"
      returnFocusTo={editTrigger}
      onClose={() => {
        edit.close();
      }}
    >
      {
        <form
          ref={formElement}
          className="seed-form sowing-form collection-form"
          onClickCapture={(event) => {
            if (!selected || !(event.target instanceof Element)) return;
            const link =
              event.target.closest<HTMLAnchorElement>('a[href^="#"]');
            if (
              link &&
              link.target !== "_blank" &&
              link.hash !== window.location.hash &&
              !edit.prepareDeparture()
            )
              event.preventDefault();
          }}
          onSubmit={(event) => void submit(event)}
          noValidate
        >
          <Breadcrumbs
            items={[
              { label: "Sowings", href: "#/sowings" },
              { label: selected ? "Edit Sowing" : "New Sowing" },
            ]}
          />
          <DetailHeader
            eyebrow="Sowing"
            title={selected ? "Edit Sowing" : "Record Sowing"}
            secondary={
              selected && (
                <DetailContext
                  items={[
                    {
                      label: "Record",
                      value: recordName(selected, "Unlabelled sowing"),
                    },
                    {
                      label: "Botanical identity",
                      value: selected.seed_lot.botanical_identity_display_label,
                    },
                  ]}
                />
              )
            }
          />
          <FormSections
            key={selectedId ?? "new"}
            mode={selected ? "edit" : "page"}
            disabled={pending}
            error={save.status === "error" ? save : undefined}
            errorFields={[
              invalidDateErrorField,
              { match: /seedlot|seed lot/i, selector: "#sowing-seed-lot" },
              {
                match: /quantity|seed count/i,
                selector: "#sowing-quantity-value",
              },
              { match: /germinated/i, selector: "#germinated-count" },
              {
                match: /maximum|temperature max/i,
                selector: "#temperature-max",
              },
              {
                match: /minimum|temperature/i,
                selector: "#temperature-min",
              },
              { match: /notes/i, selector: "#sowing-notes" },
              { match: /substrate/i, selector: "#sowing-substrate" },
              { match: /environment/i, selector: "#sowing-environment" },
              { match: /location/i, selector: "#sowing-location" },
              { match: /label/i, selector: "#sowing-label" },
              { match: /lifecycle/i, selector: "#sowing-lifecycle" },
              { match: /method/i, selector: "#sowing-method" },
              { match: /pretreatment/i, selector: "#sowing-pretreatment" },
              { match: /sowing date/i, selector: "#sowing-date-precision" },
            ]}
            panels={sowingFormPanels({
              form,
              updateForm: (key, value) => {
                setForm((current) => ({ ...current, [key]: value }));
              },
              locations: references.locations,
              pending,
              locationField: selected
                ? (picker) => (
                    <ReadOnlyLocationField
                      label="Current location"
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
                : undefined,
              source: (
                <ReferencePicker
                  id="sowing-seed-lot"
                  label="SeedLot"
                  required
                  help="One source SeedLot; historical lots remain available."
                  placeholder="Choose a SeedLot"
                  disabled={pending}
                  choices={[...activeSeedLots, ...inactiveSeedLots].map(
                    (lot) => ({
                      id: lot.id,
                      label: seedLotLabel(lot),
                    }),
                  )}
                  value={form.seedLotId}
                  onChange={(id) => {
                    updateForm("seedLotId", id);
                  }}
                />
              ),
              outcome: (
                <>
                  <div className="field">
                    <label htmlFor="germinated-count">Germinated count </label>
                    <input
                      id="germinated-count"
                      inputMode="numeric"
                      value={form.germinatedCount}
                      disabled={pending}
                      onChange={(event) => {
                        updateForm(
                          "germinatedCount",
                          event.currentTarget.value,
                        );
                      }}
                    />
                    <small>
                      Use 0 when none germinated; leave empty when unknown.
                    </small>
                  </div>
                  <div className="field">
                    <label htmlFor="sowing-lifecycle">Lifecycle</label>
                    <select
                      id="sowing-lifecycle"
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
                  </div>
                  {form.lifecycle === "completed" && (
                    <div
                      className="completion-outcome field--full"
                      aria-live="polite"
                    >
                      <h4>Final Sowing outcome</h4>
                      {form.quantityKind === "seed_count" &&
                      !form.quantityApproximate &&
                      form.quantityValue !== "" &&
                      form.germinatedCount !== "" &&
                      Number(form.germinatedCount) <=
                        Number(form.quantityValue) ? (
                        <dl>
                          <div>
                            <dt>Sown</dt>
                            <dd>{form.quantityValue}</dd>
                          </div>
                          <div>
                            <dt>Germinated</dt>
                            <dd>{form.germinatedCount}</dd>
                          </div>
                          <div>
                            <dt>Not germinated</dt>
                            <dd>
                              {String(
                                Number(form.quantityValue) -
                                  Number(form.germinatedCount),
                              )}
                            </dd>
                          </div>
                        </dl>
                      ) : (
                        <p>
                          The exact non-germinated remainder cannot be derived
                          from the available quantity precision. You may still
                          complete this Sowing.
                        </p>
                      )}
                      <p className="field-help">
                        Review the germinated count above before saving. No
                        separate remainder is persisted.
                      </p>
                    </div>
                  )}
                </>
              ),
            })}
            submit={
              <>
                <button type="submit" disabled={pending}>
                  {pending
                    ? "Saving…"
                    : selected
                      ? "Save changes"
                      : "Record Sowing"}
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
                    Save and add another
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
                Cancel
              </button>
            }
          />
          {save.status === "error" && (
            <div
              className="notice notice--error"
              role="alert"
              tabIndex={-1}
              ref={feedback}
            >
              <ul>
                {save.messages.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            </div>
          )}
        </form>
      }
    </EditWorkspace>
  ) : null;

  return (
    <section
      className="workspace ui-directory-page sowings-workspace"
      aria-labelledby="sowings-title"
    >
      <div
        className="collection-context-page"
        inert={edit.modal}
        aria-hidden={edit.modal || undefined}
      >
        <WorkspaceIntro
          contextOnly={mobileDetail || (editing && !edit.modal)}
          {...sowingPage}
          tools={
            !(mobileDetail || (editing && !edit.modal)) && (
              <DirectoryTools
                stableFilterSummary
                context={
                  identityFilter ? (
                    <a href={`#/identities/${identityFilter}?tab=overview`}>
                      Return to botanical identity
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
                name="Sowings"
                search={
                  <DirectorySearch
                    hideLabel
                    id="sowing-search"
                    label="Search Sowings"
                    placeholder="Search sowings, seed lots or location"
                    value={search}
                    onChange={setSearch}
                  />
                }
                sort={
                  <DirectorySortSelect
                    value={view.state.sort}
                    dateLabel="sowing date"
                    onChange={(value) => {
                      view.update("sort", value);
                    }}
                  />
                }
                savedViews={
                  <SavedViews
                    presentation="dialog"
                    surface="sowings"
                    state={view.savedState}
                  />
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
                      label="Lifecycle"
                      value={filter}
                      onChange={setFilter}
                      options={[
                        { value: "active", label: "Active" },
                        { value: "completed", label: "Completed" },
                        { value: "all", label: "All" },
                      ]}
                    />
                  </>
                }
                activeFilters={[
                  ...(identityFilter
                    ? [
                        {
                          label: "Botanical identity",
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
                          label: "Lifecycle",
                          value: filter === "active" ? "Active" : "Completed",
                          onRemove: () => {
                            setFilter("all");
                          },
                        },
                      ]
                    : []),
                ]}
                actions={
                  <>
                    <ActionButton
                      icon="add"
                      type="button"
                      ref={creationTriggerRef}
                      data-collection-return="create"
                      aria-expanded={creationExpanded}
                      aria-controls="new-sowing-panel"
                      disabled={references.seedLots.length === 0}
                      onClick={() => {
                        if (creationExpanded) focusCreation();
                        else startCreate();
                      }}
                    >
                      New sowing
                    </ActionButton>
                  </>
                }
              />
            )
          }
        />
        {references.seedLots.length === 0 && (
          <div className="notice" role="status">
            <p>
              A SeedLot is required before you can record a Sowing. Add one from
              Seeds first.
            </p>
          </div>
        )}
        <DirectoryWorkspace
          className={
            mobileDetail || (editing && !edit.modal)
              ? "is-detail-view"
              : undefined
          }
        >
          {!(mobileDetail || (editing && !edit.modal)) &&
            collection.status === "ready" && (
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
          {!(mobileDetail || (editing && !edit.modal)) && (
            <section
              className="seed-master sowing-master"
              aria-labelledby="sowing-list-title"
            >
              <h3 className="sr-only" id="sowing-list-title">
                Sowing collection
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
              {sowings.length === 0 ? (
                <div className="profile-empty">
                  <h4>No Sowings recorded yet</h4>
                  <p>
                    {references.seedLots.length
                      ? "Use New sowing to record the first attempt."
                      : "Create a SeedLot from Seeds first."}
                  </p>
                </div>
              ) : visible.length === 0 ? (
                <p>No Sowings match this search and lifecycle view.</p>
              ) : (
                <DirectoryRecords
                  view={presentation.view}
                  label="Sowing collection"
                  listRef={directoryList}
                >
                  {visible.map((sowing, bulkIndex) => (
                    <DirectoryItem
                      onClick={(event) => {
                        bulk.recordClick(event, bulkChoices[bulkIndex]);
                      }}
                      key={sowing.id}
                      previewId={sowing.id}
                      selected={
                        bulk.active
                          ? bulk.checked({ kind: "sowing", id: sowing.id })
                          : selectedId === sowing.id
                      }
                    >
                      <BulkCheckbox
                        selection={bulk}
                        choice={bulkChoices[bulkIndex]}
                      />
                      <DirectoryTrigger
                        type="button"
                        className="ui-directory-trigger"
                        description={`${lifecycleLabels[sowing.lifecycle]} · Open details`}
                        aria-pressed={selectedId === sowing.id}
                        onClick={(event) => {
                          if (bulk.recordClick(event, bulkChoices[bulkIndex]))
                            return;
                          selectSowing(sowing.id, event.currentTarget);
                        }}
                      >
                        <DirectoryRecordContent
                          visual={
                            <RecordVisual
                              kind="sowing"
                              showSource
                              label={recordName(sowing, "Sowing")}
                              compact
                              identity={{
                                id: sowing.seed_lot.botanical_identity_id,
                                display_label:
                                  sowing.seed_lot
                                    .botanical_identity_display_label,
                              }}
                            />
                          }
                          name={<>{recordName(sowing, "Unlabelled sowing")}</>}
                          secondary={
                            <>
                              <BotanicalName
                                label={
                                  sowing.seed_lot
                                    .botanical_identity_display_label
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
                            </>
                          }
                          status={
                            sowing.lifecycle === "active" ? (
                              <StatusBadge compactState="active">
                                Active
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
                      </DirectoryTrigger>
                      <DirectoryRecordActions
                        label={recordName(sowing, "Unlabelled sowing")}
                        extraActions={
                          sowing.lifecycle !== "reversed" ? (
                            <>
                              <ActionLink
                                className="ui-directory-quick-action"
                                icon="plant"
                                aria-label={`Create plant from ${recordName(sowing, "Unlabelled sowing")}`}
                                title="Create Plant"
                                href={`#/plants?action=from-sowing&sowing=${sowing.id}&kind=plant`}
                              >
                                <span className="sr-only">Create Plant</span>
                              </ActionLink>
                              <ActionLink
                                className="ui-directory-quick-action"
                                icon="plant"
                                aria-label={`Create plant group from ${recordName(sowing, "Unlabelled sowing")}`}
                                title="Create Plant group"
                                href={`#/plants?action=from-sowing&sowing=${sowing.id}&kind=group`}
                              >
                                <span className="sr-only">
                                  Create Plant group
                                </span>
                              </ActionLink>
                              <ActionLink
                                className="ui-directory-quick-action"
                                icon="sprout"
                                aria-label={`Record germination for ${recordName(sowing, "Unlabelled sowing")}`}
                                title="Record germination"
                                href={`#/sowings/${sowing.id}?tab=germination`}
                              >
                                <span className="sr-only">
                                  Record germination
                                </span>
                              </ActionLink>
                            </>
                          ) : undefined
                        }
                        onDetails={(trigger) => {
                          selectSowing(sowing.id, trigger);
                        }}
                        onEdit={(trigger) => {
                          startEdit(sowing, trigger);
                        }}
                      />
                    </DirectoryItem>
                  ))}
                </DirectoryRecords>
              )}
            </section>
          )}
          {(creationExpanded || editing || mobileDetail) && (
            <section
              id={creationExpanded ? "new-sowing-panel" : undefined}
              className={`seed-detail-pane sowing-detail-pane${creationExpanded ? " seed-creation-panel" : ""}`}
              ref={creationExpanded ? creationPanelRef : undefined}
              aria-label="Sowing detail and editor"
            >
              {save.status === "success" && (
                <div className="notice notice--success" role="status">
                  {save.message}
                </div>
              )}
              {editing && !edit.modal ? (
                editor
              ) : detail.status === "loading" && (mobileDetail || !selected) ? (
                <DetailLoading
                  eyebrow="Sowing"
                  label="Loading Sowing detail…"
                  parents={[
                    { label: "Collection", href: "#/dashboard" },
                    { label: "Sowings", href: "#/sowings" },
                  ]}
                  className="sowing-detail"
                />
              ) : detail.status === "error" && (mobileDetail || !selected) ? (
                <div className="notice notice--error" role="alert">
                  <p>Florabase could not load this Sowing.</p>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedId)
                        setDetail({ status: "loading", id: selectedId });
                      setDetailAttempt((value) => value + 1);
                    }}
                  >
                    Retry detail
                  </button>
                </div>
              ) : selected ? (
                mobileDetail ? (
                  <div className="selected-seed selected-sowing">
                    <Detail
                      key={selected.id}
                      sowing={selected}
                      headingRef={detailHeading}
                      onReturnToList={returnToList}
                      potOnAction={
                        <PotOnLauncher
                          source={{ kind: "sowing", sowing: selected }}
                          locations={references.locations}
                          fallbackFocusTo={detailHeading}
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
                      }
                      reversalAction={
                        <CreationReversal
                          inMoreMenu
                          moreActions={
                            selected.lifecycle !== "reversed" ? (
                              <a
                                className="button-link button--secondary"
                                href={`#/plants?action=from-sowing&sowing=${selected.id}&kind=group`}
                              >
                                Create Plant group
                              </a>
                            ) : undefined
                          }
                          key={`reversal:${selected.id}`}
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
                                      value.id === result.sowing.id
                                        ? result.sowing
                                        : value,
                                    ),
                                  }
                                : current,
                            );
                            setReferences((current) =>
                              current
                                ? {
                                    ...current,
                                    seedLots: current.seedLots.map((value) =>
                                      value.id === result.seed_lot.id
                                        ? result.seed_lot
                                        : value,
                                    ),
                                  }
                                : current,
                            );
                          }}
                        />
                      }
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
      {edit.modal && editor}
      {moveOpen && selected && (
        <MoveDialog
          targets={[{ kind: "sowing", id: selected.id }]}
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
      )}
    </section>
  );
}
