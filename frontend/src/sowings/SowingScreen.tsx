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
import type { DirectorySort } from "../components/directorySort";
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
import { MaterialDeleteDialog } from "../components/MaterialDeleteDialog";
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
  deleteSowing,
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
import { getT } from "../i18n";
import { sowingsCatalog } from "../i18n/catalogs/sowings";
import { formatNumber } from "../i18n/format";
import { formatPartialDate as formatIsoPartialDate } from "../i18n/format";
const t = getT(sowingsCatalog);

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
  reversalAction,
  onMove,
}: {
  sowing: SowingResponse;
  onMove?: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onEdit: (trigger: HTMLButtonElement) => void;
  onReturnToList?: () => void;
  initialTab?: string;
  reversalAction?: ReactNode;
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
          throw new Error(t("sowingScreen.invalidPropagationSummary"));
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
  const germinatedTotalLabel =
    sowing.germinated_count !== null
      ? `${String(sowing.germinated_count)} germinated`
      : germSummary && germSummary.observed_cumulative_count > 0
        ? `${String(germSummary.observed_cumulative_count)} observed`
        : t("sowingScreen.notRecorded");
  return (
    <DetailPage className="sowing-detail">
      <Breadcrumbs
        items={[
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
          { label: recordName(sowing, t("sowingScreen.unlabelledSowing")) },
        ]}
      />
      <DetailHeader
        label={
          <SpecimenLabel
            kind={t("sowingScreen.sowing")}
            name={t("sowingScreen.currentSowingState")}
            rows={[
              {
                label: t("sowingScreen.sown"),
                value: dateLabel(sowing.sowing_date),
              },
              {
                label: t("sowingScreen.germination"),
                wide: true,
                unknown: sowing.germinated_count === null,
                mono: sowing.germinated_count !== null,
                value: <GerminationProgress sowing={sowing} />,
              },
              {
                label: t("sowingScreen.currentLocation"),
                wide: true,
                value: sowing.location ? (
                  <a href={`#/locations/${sowing.location.id}`}>
                    {sowing.location.display_path}
                  </a>
                ) : (
                  t("sowingScreen.notRecorded")
                ),
              },
            ]}
          />
        }
        headingRef={headingRef}
        eyebrow={t("sowingScreen.sowing")}
        keyFacts={[
          {
            label: t("sowingScreen.sownLowercase"),
            value: quantityLabel(sowing),
          },
          {
            label: t("sowingScreen.germinated"),
            value:
              sowing.germinated_count !== null
                ? String(sowing.germinated_count)
                : germination &&
                    germination.summary.observed_cumulative_count > 0
                  ? String(germination.summary.observed_cumulative_count)
                  : t("sowingScreen.notRecorded"),
          },
          {
            label: t("sowingScreen.sinceSowing"),
            value: (() => {
              const days = daysSince(sowing.sowing_date);
              return days === null
                ? t("sowingScreen.dateNotRecorded")
                : daysLabel(days);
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
              label={recordName(sowing, t("sowingScreen.sowing"))}
              identity={{
                id: sowing.seed_lot.botanical_identity_id,
                display_label: sowing.seed_lot.botanical_identity_display_label,
              }}
              showSource
            />
          </SpecimenPlate>
        }
        title={recordName(sowing, t("sowingScreen.unlabelledSowing"))}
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
            current={t("sowingScreen.thisSowing")}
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
              {t("sowingScreen.createPlant")}
            </a>
          ) : undefined
        }
        secondaryActions={
          sowing.lifecycle !== "reversed" ? (
            <a
              className="button-link button--secondary"
              href={`#/sowings/${sowing.id}?tab=germination`}
              onClick={() => {
                setTab("germination");
              }}
            >
              {t("sowingScreen.recordGermination")}
            </a>
          ) : undefined
        }
        overflow={reversalAction}
        editLabel={t("sowingScreen.editSowing")}
        onEdit={(event) => {
          onEdit(event.currentTarget);
        }}
      />
      <DetailTabs
        tabs={[
          { id: "overview", label: t("sowingScreen.overview") },
          {
            id: "germination",
            label: t("sowingScreen.germination"),
            count: germination ? germination.observations.length : null,
          },
          { id: "photos", label: t("sowingScreen.photos"), count: photoCount },
          { id: "lineage", label: t("sowingScreen.lineage") },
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
                  <h4 id="sowing-origin-title">{t("sowingScreen.source")}</h4>
                  <dl>
                    <div>
                      <dt>{t("sowingScreen.seedLot")}</dt>
                      <dd>
                        <a href={`#/seeds/${sowing.seed_lot.id}`}>
                          {recordName(
                            sowing.seed_lot,
                            t("sowingScreen.unlabelledLot"),
                          )}
                        </a>{" "}
                        · {sowing.seed_lot.lifecycle}
                      </dd>
                    </div>
                    <div>
                      <dt>{t("sowingScreen.quantitySown")}</dt>
                      <dd>{quantityLabel(sowing)}</dd>
                    </div>
                  </dl>
                </section>
                <section
                  aria-labelledby="sowing-germination-overview-title"
                  className="sowing-fact-group"
                >
                  <h4 id="sowing-germination-overview-title">
                    {t("sowingScreen.germination")}
                  </h4>
                  <dl>
                    <div>
                      <dt>{t("sowingScreen.germinatedTotal")}</dt>
                      <dd>{germinatedTotalLabel}</dd>
                    </div>
                    {germSummary?.last_observation_on && (
                      <div>
                        <dt>{t("sowingScreen.lastObservation")}</dt>
                        <dd>{germSummary.last_observation_on}</dd>
                      </div>
                    )}
                    {germSummary?.days_to_first_germination != null && (
                      <div>
                        <dt>{t("sowingScreen.daysToFirst")}</dt>
                        <dd>
                          {t("sowingScreen.days", {
                            days_to_first_germination: String(
                              germSummary.days_to_first_germination,
                            ),
                          })}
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
                      {t("sowingScreen.openGermination")}
                    </a>
                  </p>
                </section>
                {hasCultivation && (
                  <section
                    aria-labelledby="sowing-cultivation-title"
                    className="sowing-fact-group"
                  >
                    <h4 id="sowing-cultivation-title">
                      {t("sowingScreen.cultivation")}
                    </h4>
                    <dl>
                      {sowing.substrate && (
                        <div>
                          <dt>{t("sowingScreen.substrate")}</dt>
                          <dd>{sowing.substrate}</dd>
                        </div>
                      )}
                      {sowing.method_container && (
                        <div>
                          <dt>{t("sowingScreen.methodContainer")}</dt>
                          <dd>{sowing.method_container}</dd>
                        </div>
                      )}
                      {sowing.pretreatment && (
                        <div>
                          <dt>{t("sowingScreen.pretreatment")}</dt>
                          <dd>{sowing.pretreatment}</dd>
                        </div>
                      )}
                      {temperature && (
                        <div>
                          <dt>{t("sowingScreen.temperature")}</dt>
                          <dd>{temperature}</dd>
                        </div>
                      )}
                      {sowing.environment && (
                        <div>
                          <dt>{t("sowingScreen.environment")}</dt>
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
                            label: t("sowingScreen.plants", {
                              count: summary.value.plants.length,
                            }),
                          },
                          {
                            label: t("sowingScreen.plantGroups", {
                              count: summary.value.plant_groups.length,
                            }),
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
                    <h4 id="sowing-notes-title">{t("sowingScreen.notes")}</h4>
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
                      ? t("sowingScreen.lastGerminationCheckObserved", {
                          last_observation_on: germSummary.last_observation_on,
                          observed_cumulative_count: String(
                            germSummary.observed_cumulative_count,
                          ),
                        })
                      : `${germinatedTotalLabel}. `}
                    <a
                      href={`#/sowings/${sowing.id}?tab=germination`}
                      onClick={() => {
                        setTab("germination");
                      }}
                    >
                      {t("sowingScreen.openGermination")}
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
              label: recordName(sowing, t("sowingScreen.unlabelledSowing")),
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
            targetLabel={recordName(sowing, t("sowingScreen.unlabelledSowing"))}
          />
        </div>
      )}
    </DetailPage>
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
  const [confirmDelete, setConfirmDelete] = useState(false);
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
        window.confirm(t("sowingScreen.discardUnsavedSowingChanges"))),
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
    label: t("sowingScreen.sowingRecordName", {
      recordName: recordName(sowing, t("sowingScreen.unlabelledSowing")),
    }),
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
              {t("sowingScreen.backToSowings")}
            </a>
          </div>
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
          <p role="status">{t("sowingScreen.loadingSowings")}</p>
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
          <p>{t("sowingScreen.florabaseCouldNotLoadThe")}</p>
          <button
            type="button"
            onClick={() => {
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
    if (!form.seedLotId) errors.push(t("sowingScreen.chooseASeedlot"));
    if (form.quantityKind !== "unknown") {
      if (!form.quantityValue || !Number.isFinite(quantity) || quantity <= 0)
        errors.push(t("sowingScreen.quantitySownMustBeGreater"));
      else if (
        form.quantityKind === "seed_count" &&
        !Number.isInteger(quantity)
      )
        errors.push(t("sowingScreen.seedCountMustBeA"));
    }
    if (
      form.germinatedCount !== "" &&
      (!Number.isInteger(germinated) || germinated < 0)
    )
      errors.push(t("sowingScreen.germinatedCountMustBeZero"));
    if (
      form.germinatedCount !== "" &&
      form.quantityKind === "seed_count" &&
      !form.quantityApproximate &&
      Number.isFinite(quantity) &&
      germinated > quantity
    )
      errors.push(t("sowingScreen.germinatedCountCannotExceedAn"));
    const minimum = Number(form.temperatureMinC);
    const maximum = Number(form.temperatureMaxC);
    if (form.temperatureMinC !== "" && !Number.isFinite(minimum))
      errors.push(t("sowingScreen.enterAValidMinimumTemperature"));
    if (form.temperatureMaxC !== "" && !Number.isFinite(maximum))
      errors.push(t("sowingScreen.enterAValidMaximumTemperature"));
    if (
      form.temperatureMinC !== "" &&
      form.temperatureMaxC !== "" &&
      Number.isFinite(minimum) &&
      Number.isFinite(maximum) &&
      minimum > maximum
    )
      errors.push(t("sowingScreen.minimumTemperatureCannotBeGreater"));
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
          message: t("sowingScreen.sowingWasRecordedAddThe"),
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
          ? t("sowingScreen.sowingWasRecorded")
          : t("sowingScreen.sowingChangesWereSaved"),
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
              t("sowingScreen.florabaseCouldNotApplyThese"),
          ],
        });
      else if (error instanceof ApiError && error.status === 403)
        setSave({
          status: "error",
          messages: [t("sowingScreen.florabaseCouldNotAuthorizeThis")],
        });
      else
        setSave({
          status: "error",
          messages: [t("sowingScreen.florabaseCouldNotSaveOr")],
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
      title={t("sowingScreen.editSowing")}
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
              { label: t("sowingScreen.sowings"), href: "#/sowings" },
              {
                label: selected
                  ? t("sowingScreen.editSowing")
                  : t("sowingScreen.newSowingCapitalized"),
              },
            ]}
          />
          <DetailHeader
            eyebrow={t("sowingScreen.sowing")}
            title={
              selected
                ? t("sowingScreen.editSowing")
                : t("sowingScreen.recordSowing")
            }
            secondary={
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
                : undefined,
              source: (
                <ReferencePicker
                  id="sowing-seed-lot"
                  label={t("sowingScreen.seedLotTerm")}
                  required
                  help={t("sowingScreen.oneSourceSeedlotHistoricalLots")}
                  placeholder={t("sowingScreen.chooseASeedLot")}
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
                    <label htmlFor="germinated-count">
                      {t("sowingScreen.germinatedCount")}{" "}
                    </label>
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
                    <small>{t("sowingScreen.use0WhenNoneGerminated")}</small>
                  </div>
                  <div className="field">
                    <label htmlFor="sowing-lifecycle">
                      {t("sowingScreen.lifecycle")}
                    </label>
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
                      <h4>{t("sowingScreen.finalSowingOutcome")}</h4>
                      {form.quantityKind === "seed_count" &&
                      !form.quantityApproximate &&
                      form.quantityValue !== "" &&
                      form.germinatedCount !== "" &&
                      Number(form.germinatedCount) <=
                        Number(form.quantityValue) ? (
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
                        <p>
                          {t("sowingScreen.theExactNonGerminatedRemainder")}
                        </p>
                      )}
                      <p className="field-help">
                        {t("sowingScreen.reviewTheGerminatedCountAbove")}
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
                      {t("sowingScreen.newSowing")}
                    </ActionButton>
                  </>
                }
              />
            )
          }
        />
        {references.seedLots.length === 0 && (
          <div className="notice" role="status">
            <p>{t("sowingScreen.aSeedlotIsRequiredBefore")}</p>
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
              {sowings.length === 0 ? (
                <div className="profile-empty">
                  <h4>{t("sowingScreen.noSowingsRecordedYet")}</h4>
                  <p>
                    {references.seedLots.length
                      ? t("sowingScreen.useNewSowingToRecord")
                      : t("sowingScreen.createASeedlotFromSeeds")}
                  </p>
                </div>
              ) : visible.length === 0 ? (
                <p>{t("sowingScreen.noSowingsMatchThisSearch")}</p>
              ) : (
                <DirectoryRecords
                  view={presentation.view}
                  label={t("sowingScreen.sowingCollection")}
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
                        description={t("sowingScreen.openDetails", {
                          value: lifecycleLabels[sowing.lifecycle],
                        })}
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
                              label={recordName(
                                sowing,
                                t("sowingScreen.sowing"),
                              )}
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
                      </DirectoryTrigger>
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
                                aria-label={t("sowingScreen.createPlantFrom", {
                                  name: recordName(
                                    sowing,
                                    t("sowingScreen.unlabelledSowing"),
                                  ),
                                })}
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
              aria-label={t("sowingScreen.sowingDetailAndEditor")}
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
                    <Detail
                      key={selected.id}
                      sowing={selected}
                      headingRef={detailHeading}
                      onReturnToList={returnToList}
                      reversalAction={
                        <CreationReversal
                          inMoreMenu
                          moreActions={
                            selected.lifecycle !== "reversed" ? (
                              <>
                                <a
                                  className="button-link button--quiet"
                                  href={`#/plants?action=from-sowing&sowing=${selected.id}&kind=group`}
                                >
                                  {t("sowingScreen.createPlantGroup")}
                                </a>
                                {selected.lifecycle === "active" && (
                                  <button
                                    type="button"
                                    className="button--quiet"
                                    onClick={() => {
                                      setMoveOpen(true);
                                    }}
                                  >
                                    {t("sowingScreen.move")}
                                  </button>
                                )}
                                <PotOnLauncher
                                  source={{ kind: "sowing", sowing: selected }}
                                  locations={references.locations}
                                  fallbackFocusTo={detailHeading}
                                  onSowingUpdated={(updated) => {
                                    setDetail({
                                      status: "ready",
                                      sowing: updated,
                                    });
                                    setCollection((current) =>
                                      current.status === "ready"
                                        ? {
                                            ...current,
                                            sowings: current.sowings.map(
                                              (value) =>
                                                value.id === updated.id
                                                  ? updated
                                                  : value,
                                            ),
                                          }
                                        : current,
                                    );
                                  }}
                                />
                                {activeCsrfToken(auth.state) && (
                                  <>
                                    <hr className="overflow-separator" />
                                    <button
                                      type="button"
                                      className="button--danger"
                                      onClick={() => {
                                        setConfirmDelete(true);
                                      }}
                                    >
                                      {t("sowingScreen.deletePermanently")}
                                    </button>
                                  </>
                                )}
                              </>
                            ) : activeCsrfToken(auth.state) ? (
                              <>
                                <hr className="overflow-separator" />
                                <button
                                  type="button"
                                  className="button--danger"
                                  onClick={() => {
                                    setConfirmDelete(true);
                                  }}
                                >
                                  {t("sowingScreen.deletePermanently")}
                                </button>
                              </>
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
          onDelete={() => {
            const token = activeCsrfToken(auth.state);
            if (!token) return Promise.resolve();
            return deleteSowing(selected.id, token, capability);
          }}
          onDeleted={() => {
            const label = recordName(
              selected,
              t("sowingScreen.unlabelledSowing"),
            );
            setConfirmDelete(false);
            setSelectedId(null);
            setDetail({ status: "idle" });
            setAttempt((v) => v + 1);
            closeCollectionPage("#/sowings");
            setSave({
              status: "success",
              message: t("sowingScreen.deleted", { label }),
            });
          }}
          onClose={() => {
            setConfirmDelete(false);
          }}
        />
      )}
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
