import { WriteOnly } from "../../components/WriteOnly";
import { useRowQuickActions } from "../../bulk/useRowQuickActions";
import {
  DirectorySkeleton,
  LoadingRegion,
} from "../../components/async/Skeleton";
import { StaleNotice } from "../../components/async/StaleNotice";
import { PageFrame } from "../../components/PageFrame";
import { useRef, useState } from "react";
import { activeCsrfToken, isPresentationRetainedState } from "../../auth/api";
import { useAuth } from "../../auth/context";
import {
  DirectoryCard,
  DirectoryPage,
  DirectoryRecords,
  DirectoryRow,
  DirectoryRecordContent,
  DirectoryTrigger,
  DirectoryViewSwitcher,
} from "../../components/DirectoryPage";
import {
  DirectoryFilterSelect,
  DirectorySearch,
  DirectoryTools,
} from "../../components/DirectoryTools";
import { DirectorySortSelect } from "../../components/DirectorySort";
import type { DirectorySort } from "../../components/directorySort";

import { Icon } from "../../components/Icon";
import { RecordVisual } from "../../photos/RecordVisual";
import { DirectoryResults } from "../../components/DirectoryResults";
import {
  isPlainLinkClick,
  setRecordRoute,
} from "../../components/recordNavigation";
import { componentsCatalog } from "../../i18n/catalogs/components";
import {
  EmptyState,
  ErrorState,
  LifecycleStatus,
} from "../../components/WorkspaceUI";
import { BulkCheckbox, BulkSelect, BulkToolbar } from "../../bulk/BulkLocation";
import { useBulkSelection, type BulkChoice } from "../../bulk/useBulkSelection";
import {
  effectiveMoveLocation,
  useWaitingMoves,
} from "../../offline-actions/useActions";
import { WaitingMoveBadge } from "../../offline-actions/WaitingMovePlace";
import { useDirectoryPresentation } from "../../components/directoryPresentation";
import { useCollectionPageReturnFocus } from "../../components/useCollectionPageReturnFocus";
import { useRecordName } from "../../components/recordPresentation";
import type { LocationResponse } from "../../locations/api";
import { SavedViews } from "../../saved-views/SavedViews";
import { defaults } from "../../saved-views/state";
import { useDirectoryView } from "../../saved-views/useDirectoryView";
import { CuttingForm } from "./CuttingForm";
import "./cuttings-directory.css";
import { AttemptPage, LotPage } from "./CuttingDetails";
import {
  attempts,
  countLabel,
  lots,
  materialLabels,
  rootingLabel,
  sourceLabels,
  useCuttingData,
  type AttemptListItem,
  type Lot,
} from "./api";
import { getT } from "../../i18n";
import { cuttingsCatalog } from "../../i18n/catalogs/cuttings";
const t = getT(cuttingsCatalog);
const tComponents = getT(componentsCatalog);

type Filter =
  | "lifecycle"
  | "material_type"
  | "source_kind"
  | "location_id"
  | "has_known_mother";
const filters: Record<Filter, string> = {
  lifecycle: t("cuttings.status"),
  material_type: t("cuttings.material"),
  source_kind: t("cuttings.source"),
  location_id: t("cuttings.location"),
  has_known_mother: t("cuttings.knownMother"),
};
const pageSize = 50;
const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

export function Cuttings({
  route,
  id,
  tab,
  action,
  identityId,
  sourceId,
  sourceType,
}: {
  route?: string;
  id?: string;
  tab?: string;
  action?: string;
  identityId?: string;
  sourceId?: string;
  sourceType?: "plant" | "plant_group";
}) {
  const { state } = useAuth();
  if (!isPresentationRetainedState(state)) return null;
  const token = activeCsrfToken(state);
  if (route === "new")
    return (
      <CuttingForm
        token={token}
        identityId={identityId}
        sourceId={sourceId}
        sourceType={sourceType}
      />
    );
  if (route === "lots" && id)
    return (
      <LotPage
        key={id}
        id={id}
        token={token}
        initialTab={tab}
        initialEdit={action === "edit"}
      />
    );
  if (route === "attempts" && id)
    return (
      <AttemptPage
        key={id}
        id={id}
        token={token}
        initialTab={tab}
        initialEdit={action === "edit"}
      />
    );
  return <CuttingsDirectory sourceId={sourceId} sourceType={sourceType} />;
}

function CuttingsDirectory({
  sourceId,
  sourceType,
}: {
  sourceId?: string;
  sourceType?: "plant" | "plant_group";
}) {
  const [offset, setOffset] = useState(0);
  const directory = useDirectoryView("cuttings", () => {
    setOffset(0);
  });
  const { state: selectedFilters } = directory;
  const { record_type: surface, q, sort } = selectedFilters;
  const { view, select: setView } = useDirectoryPresentation("cuttings");
  const fallback = useRef<HTMLAnchorElement>(null);
  const recordName = useRecordName();
  const [locations] = useCuttingData<LocationResponse[]>("/api/v1/locations");
  const params = new URLSearchParams({
    q,
    limit: String(pageSize),
    offset: String(offset),
  });
  if (sort) params.set("sort", sort);
  if (sourceId)
    params.set(
      sourceType === "plant_group"
        ? "mother_plant_group_id"
        : "mother_plant_id",
      sourceId,
    );
  for (const key of Object.keys(filters) as Filter[]) {
    const value = selectedFilters[key];
    if (
      !value ||
      (surface === "attempts" && !["lifecycle", "location_id"].includes(key))
    )
      continue;
    params.set(key, value);
  }
  const hasFilters =
    Boolean(sourceId) ||
    q.trim().length > 0 ||
    [...params.keys()].some((key) => key in filters);
  const [data, retry] = useCuttingData<(Lot | AttemptListItem)[]>(
    `${surface === "lots" ? lots : attempts}?${params}`,
    true,
  );
  useCollectionPageReturnFocus(data.state !== "loading");
  const rows = data.state === "ready" ? data.value : [];
  const isLot = (item: Lot | AttemptListItem): item is Lot =>
    "material_type" in item;
  function label(item: Lot | AttemptListItem) {
    return isLot(item)
      ? recordName(item, materialLabels[item.material_type])
      : (item.label ?? item.botanical_display_label);
  }
  function detail(item: Lot | AttemptListItem) {
    return isLot(item)
      ? t("cuttings.remaining", {
          value: materialLabels[item.material_type],
          value2: sourceLabels[item.source_kind],
          countLabel: countLabel(item.quantity),
        })
      : rootingLabel(item);
  }
  const waitingMoves = useWaitingMoves();
  const locationPathById = new Map(
    locations.state === "ready"
      ? locations.value.map((loc) => [loc.id, loc.display_path])
      : [],
  );
  // MOVE-001: cuttings lots join the shared bulk Move selection (attempts are not material).
  const bulkChoices: BulkChoice[] =
    surface === "lots"
      ? rows.filter(isLot).map((item) => {
          const effective = effectiveMoveLocation(
            waitingMoves,
            "vegetative_lot",
            item.id,
            item.location_id ?? null,
            item.location_id
              ? (locationPathById.get(item.location_id) ?? null)
              : null,
          );
          return {
            kind: "vegetative_lot" as const,
            id: item.id,
            label: t("cuttings.cuttingsLot", { label: label(item) }),
            eligible: item.lifecycle === "active",
            locationId: effective.locationId,
            locationLabel: effective.locationLabel,
          };
        })
      : [];
  const bulk = useBulkSelection(
    JSON.stringify(selectedFilters) + String(offset) + String(sourceId),
    bulkChoices,
    true,
  );
  const quick = useRowQuickActions({ selecting: bulk.active, onMoved: retry });
  function setFilter(name: Filter, value: string) {
    directory.update(name, value);
    setOffset(0);
  }
  const choices = {
    lifecycle:
      surface === "lots"
        ? options({
            active: t("cuttings.active"),
            exhausted: t("cuttings.exhausted"),
            discarded: t("cuttings.discarded"),
            lost: t("cuttings.lost"),
            reversed: t("cuttings.reversed"),
          })
        : options({
            active: t("cuttings.active"),
            completed: t("cuttings.completed"),
            failed: t("cuttings.failed"),
            abandoned: t("cuttings.abandoned"),
            reversed: t("cuttings.reversed"),
          }),
    material_type: options(materialLabels),
    source_kind: options(sourceLabels),
    location_id:
      locations.state === "ready"
        ? locations.value.map((item) => ({
            value: item.id,
            label: item.display_path,
          }))
        : [],
    has_known_mother: options({
      true: t("cuttings.known"),
      false: t("cuttings.unknown"),
    }),
  };
  const shownFilters = (Object.keys(filters) as Filter[]).filter(
    (name) =>
      surface === "lots" || name === "lifecycle" || name === "location_id",
  );
  return (
    <DirectoryPage
      titleId="cuttings-title"
      className="cuttings-directory"
      header={
        <PageFrame
          titleId="cuttings-title"
          title={t("cuttings.cuttings")}
          eyebrow={t("cuttings.collection")}
          directory
          description={
            sourceId
              ? t("cuttings.materialAndRootingAttemptsFrom")
              : t("cuttings.manageVegetativeMaterialAndTrack")
          }
          tools={
            <DirectoryTools
              name={t("cuttings.cuttings")}
              search={
                <DirectorySearch
                  id="cutting-search"
                  label={t("cuttings.searchCuttings")}
                  hideLabel
                  placeholder={t("cuttings.searchCuttingsEllipsis")}
                  value={q}
                  maxLength={200}
                  onChange={(value) => {
                    directory.update("q", value);
                    setOffset(0);
                  }}
                />
              }
              presentation={
                <DirectoryViewSwitcher value={view} onChange={setView} />
              }
              surfaces={
                <div
                  className="directory-surfaces"
                  role="group"
                  aria-label={t("cuttings.cuttingsRecordType")}
                >
                  {(["lots", "attempts"] as const).map((item) => (
                    <button
                      key={item}
                      type="button"
                      className="button--secondary"
                      aria-pressed={surface === item}
                      onClick={() => {
                        if (surface === item) return;
                        directory.replace({
                          ...defaults.cuttings,
                          record_type: item,
                          q,
                          sort,
                        });
                        setOffset(0);
                      }}
                    >
                      {item === "lots"
                        ? t("cuttings.materialLots")
                        : t("cuttings.rootingAttempts")}
                    </button>
                  ))}
                </div>
              }
              sort={
                <DirectorySortSelect
                  value={sort}
                  dateLabel={
                    surface === "lots"
                      ? t("cuttings.takenOrAcquiredDate")
                      : t("cuttings.startDate")
                  }
                  onChange={(value: DirectorySort) => {
                    directory.update("sort", value);
                    setOffset(0);
                  }}
                />
              }
              savedViews={
                <SavedViews surface="cuttings" state={directory.savedState} />
              }
              actions={
                <WriteOnly>
                  <a
                    className="button-link button--primary"
                    ref={fallback}
                    data-collection-return="create"
                    href={
                      sourceId
                        ? `#/cuttings/new?sourceType=${sourceType ?? "plant"}&source=${sourceId}`
                        : "#/cuttings/new"
                    }
                  >
                    {t("cuttings.takeOrAddCuttings")}
                  </a>
                </WriteOnly>
              }
              filters={shownFilters.map((name) => (
                <DirectoryFilterSelect
                  key={name}
                  label={filters[name]}
                  value={selectedFilters[name]}
                  options={[
                    { value: "", label: t("cuttings.all") },
                    ...choices[name],
                  ]}
                  onChange={(value) => {
                    setFilter(name, value);
                  }}
                />
              ))}
              activeFilters={shownFilters.flatMap((name) =>
                selectedFilters[name]
                  ? [
                      {
                        label: filters[name],
                        value:
                          choices[name].find(
                            (choice) => choice.value === selectedFilters[name],
                          )?.label ?? t("cuttings.selected"),
                        onRemove: () => {
                          setFilter(name, "");
                        },
                      },
                    ]
                  : [],
              )}
              onReset={() => {
                directory.replace({
                  ...defaults.cuttings,
                  record_type: surface,
                  q,
                  sort,
                });
                setOffset(0);
              }}
            />
          }
        />
      }
      content={
        <>
          {data.state === "loading" && (
            <LoadingRegion label={t("cuttings.loadingCuttings")}>
              <DirectorySkeleton view={view} results="line" />
            </LoadingRegion>
          )}
          {data.state === "error" && (
            <ErrorState onRetry={retry}>
              {t("cuttings.couldNotLoadCuttings")}
            </ErrorState>
          )}
          {data.state === "ready" && data.failures && (
            <StaleNotice failures={data.failures} onRetry={retry} />
          )}
          {data.state === "ready" &&
            (rows.length === 0 ? (
              <EmptyState
                action={
                  hasFilters
                    ? {
                        label: tComponents("workspaceUI.clearSearchAndFilters"),
                        onClick: () => {
                          directory.replace({
                            ...defaults.cuttings,
                            record_type: surface,
                            sort,
                          });
                          setOffset(0);
                        },
                      }
                    : {
                        label: t("cuttings.addFirstCutting"),
                        writes: true,
                        variant: "primary",
                        href: sourceId
                          ? `#/cuttings/new?sourceType=${sourceType ?? "plant"}&source=${encodeURIComponent(sourceId)}`
                          : "#/cuttings/new",
                      }
                }
              >
                {hasFilters
                  ? t("cuttings.noCuttingRecordsMatchThese")
                  : surface === "lots"
                    ? t("cuttings.noMaterialLotsYetTake")
                    : t("cuttings.noRootingAttemptsYetStart")}
              </EmptyState>
            ) : (
              <>
                <DirectoryResults
                  count={rows.length}
                  loadedOnly={offset > 0 || rows.length === pageSize}
                  actions={
                    surface === "lots" ? (
                      <BulkSelect selection={bulk} visible={bulkChoices} />
                    ) : undefined
                  }
                />
                <BulkToolbar
                  selection={bulk}
                  visible={bulkChoices}
                  onSuccess={retry}
                />
                {quick.dialogs}
                <DirectoryRecords
                  view={view}
                  label={
                    surface === "lots"
                      ? t("cuttings.materialLots")
                      : t("cuttings.rootingAttempts")
                  }
                >
                  {rows.map((item) => {
                    const Item = view === "list" ? DirectoryRow : DirectoryCard;
                    const choice = bulkChoices.find(
                      (candidate) => candidate.id === item.id,
                    );
                    const href = `#/cuttings/${surface}/${item.id}`;
                    const content = (
                      <DirectoryRecordContent
                        visual={
                          view === "gallery" ? (
                            <RecordVisual
                              kind="cutting"
                              label={label(item)}
                              compact
                              showSource
                              identity={{
                                id: item.botanical_identity_id,
                                display_label: isLot(item)
                                  ? label(item)
                                  : item.botanical_display_label,
                              }}
                            />
                          ) : (
                            <Icon name="cutting" />
                          )
                        }
                        name={label(item)}
                        secondary={
                          <>
                            {detail(item)}
                            {isLot(item) && (
                              <WaitingMoveBadge
                                kind="vegetative_lot"
                                id={item.id}
                              />
                            )}
                          </>
                        }
                        status={<LifecycleStatus state={item.lifecycle} />}
                      />
                    );
                    return (
                      <Item
                        key={item.id}
                        selected={
                          choice && bulk.active
                            ? bulk.checked(choice)
                            : undefined
                        }
                        onClick={(event) => {
                          if (choice) bulk.recordClick(event, choice);
                        }}
                      >
                        {choice && (
                          <BulkCheckbox selection={bulk} choice={choice} />
                        )}
                        {choice && view === "list" && quick.rowActions(choice)}
                        {choice && bulk.active ? (
                          <DirectoryTrigger
                            aria-pressed={bulk.checked(choice)}
                            onClick={(event) => {
                              bulk.recordClick(event, choice);
                            }}
                          >
                            {content}
                          </DirectoryTrigger>
                        ) : (
                          <DirectoryTrigger
                            href={href}
                            aria-label={label(item)}
                            onClick={(event) => {
                              if (!isPlainLinkClick(event)) return;
                              event.preventDefault();
                              setRecordRoute(href);
                            }}
                          >
                            {content}
                          </DirectoryTrigger>
                        )}
                      </Item>
                    );
                  })}
                </DirectoryRecords>
              </>
            ))}
        </>
      }
      pagination={
        (offset > 0 || rows.length === pageSize) && (
          <div className="actions">
            <button
              type="button"
              className="button--secondary"
              disabled={offset === 0}
              onClick={() => {
                setOffset(offset - pageSize);
              }}
            >
              {t("cuttings.previousPage")}
            </button>
            <button
              type="button"
              className="button--secondary"
              disabled={rows.length !== pageSize}
              onClick={() => {
                setOffset(offset + pageSize);
              }}
            >
              {t("cuttings.nextPage")}
            </button>
          </div>
        )
      }
    />
  );
}
