import { WriteOnly } from "../components/WriteOnly";
import { DirectorySkeleton, LoadingRegion } from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { PageFrame } from "../components/PageFrame";
import { RecordNotFound } from "../components/RecordNotFound";
import { useContext, useEffect, useId, useRef, useState } from "react";
import {
  activeCsrfToken,
  ApiError,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ActionButton } from "../components/Action";
import { Breadcrumbs, DetailLoading } from "../components/CollectionUI";
import {
  CountSlot,
  FactsList,
  NotRecordedInline,
  RecordFrame,
  RecordTable,
  replaceTabInHash,
  resolveTabAlias,
} from "../components/detail";
import { EmptyState, LifecycleStatus } from "../components/WorkspaceUI";
import {
  DirectoryRecordContent,
  DirectoryTrigger,
  DirectoryWorkspace,
} from "../components/DirectoryPage";
import { DirectoryResults } from "../components/DirectoryResults";
import { DirectoryTools } from "../components/DirectoryTools";
import { BotanicalName, DirectorySearch } from "../components/ReferenceUI";
import { ConfirmDialog } from "../components/ConfirmDialog";
import "../components/collection-page.css";
import {
  closeCollectionPage,
  collectionPageParent,
  isPlainLinkClick,
  openCollectionPage,
  setRecordRoute,
} from "../components/recordNavigation";
import { RecordIdentities } from "../components/recordPresentation";
import { useRecordDetailFocus } from "../components/useRecordDetailFocus";
import { useCollectionPageReturnFocus } from "../components/useCollectionPageReturnFocus";
import { useDirectoryPagination } from "../components/useDirectoryPagination";
import { DirectorySortSelect } from "../components/DirectorySort";
import type { DirectorySort } from "../components/directorySort";
import { sortDirectory } from "../components/directorySort";
import { useEditRoute } from "../components/useEditRoute";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import { componentsCatalog } from "../i18n/catalogs/components";
import { formatPartialDate } from "../events/eventData";
import { LineagePanel } from "../lineage/LineagePanel";
import {
  ancestryHref,
  type AncestryChildren,
} from "../lineage/useRecordedLineage";
import { PhotosSection } from "../photos/PhotosSection";
import { RecordVisual } from "../photos/RecordVisual";
import { usePhotoCount } from "../photos/usePhotoCount";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { defaultState, scheduleHash } from "../schedule/state";
import type { ReferenceChoice } from "../seed-lots/ReferencePicker";
import { RecordAlmanac } from "../timeline/RecordAlmanac";
import { BotanicalIdentityFilter } from "./BotanicalIdentityFilter";
import { HarvestForm, type HarvestFormGuardState } from "./HarvestForm";
import {
  StoredMaterialDirectory,
  StoredMaterialSection,
} from "./StoredMaterial";
import {
  deleteHarvest,
  getHarvest,
  identityChoices,
  listHarvests,
  materialSummary,
  materials,
  type Harvest,
} from "./api";
import { listConversions, type Conversion } from "./conversionApi";
import { countedConversions, uniqueConversions } from "./harvestConversions";
import "../components/collection-directory.css";
import "../components/collection-visual.css";
import "./collection-visual.css";
import "./directory.css";
import {
  inventoryError,
  inventoryList,
  remainingLabel,
  type Inventory,
} from "./inventoryApi";
import { getT } from "../i18n";
import { harvestsCatalog } from "../i18n/catalogs/harvests";
const t = getT(harvestsCatalog);
const tComponents = getT(componentsCatalog);

function directoryMaterialSummary(harvest: Harvest): string {
  const labels = materialSummary(harvest).split(" · ");
  return labels.length > 2
    ? t("harvestScreen.more", {
        join: labels.slice(0, 2).join(" · "),
        value: String(labels.length - 2),
      })
    : labels.join(" · ");
}
function sourceHref(harvest: Harvest): string {
  return `#/${harvest.source.type === "plant" ? "plants" : "plant-groups"}/${harvest.source.id}`;
}
function Visual({
  harvest,
  compact = false,
}: {
  harvest: Harvest;
  compact?: boolean;
}) {
  return (
    <RecordVisual
      photo={harvest.primary_photo}
      identity={harvest.source.botanical_identity}
      kind="harvest"
      label={harvest.display_title}
      compact={compact}
      showSource
    />
  );
}
export function HarvestScreen({
  initialId,
  initialTab,
  startCreating = false,
  sourceType,
  sourceId,
}: {
  initialId?: string;
  initialTab?: string;
  startCreating?: boolean;
  sourceType?: "plant" | "plant_group";
  sourceId?: string;
}) {
  const creating = startCreating;
  const storedMode = !initialId && initialTab === "stored-material";
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const recordIdentities = useContext(RecordIdentities);
  const headingId = useId();
  const directoryList = useRef<HTMLUListElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const [records, setRecords] = useState<Harvest[] | null>(null);
  const [detail, setDetail] = useState<Harvest | null>(null);
  /** The routed harvest that answered 404 (deleted, or a stale link). */
  const [missingId, setMissingId] = useState<string | null>(null);
  const [, setSelectedId] = useState<string | null>(null);
  const [editor, setEditor] = useState<Harvest | null>(null);
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [lastInitialId, setLastInitialId] = useState(initialId);
  if (lastInitialId !== initialId) {
    setLastInitialId(initialId);
    setDeleting(false);
  }
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const view = useDirectoryView("harvests", () => {
    setSelectedId(null);
  });
  const query = view.state.q;
  const setQuery = (value: string) => {
    view.update("q", value);
  };
  const material = view.state.material;
  const setMaterial = (value: string) => {
    view.update("material", value);
  };
  const type = view.state.source_type;
  const setType = (value: string) => {
    view.update("source_type", value);
  };
  const identity = view.state.identity_id;
  const setIdentity = (value: string) => {
    view.update("identity_id", value);
  };

  const [identities, setIdentities] = useState<ReferenceChoice[]>([]);
  // A failed read belongs to the record or list it was for; a value already on screen stays.
  const readKey = initialId ?? `list:${identity}`;
  const [readFailure, setReadFailure] = useState<{
    key: string;
    count: number;
  } | null>(null);
  useEffect(() => {
    if (storedMode || !authorized) return;
    const controller = new AbortController();
    const request = initialId
      ? getHarvest(initialId, capability, controller.signal)
      : listHarvests(capability, controller.signal, identity);
    void request
      .then((result) => {
        if (controller.signal.aborted) return;
        setReadFailure(null);
        if (Array.isArray(result)) {
          setRecords(result);
          if (!identity)
            setIdentities(
              identityChoices(result.map((record) => record.source)),
            );
        } else setDetail(result);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else if (
          initialId &&
          failure instanceof ApiError &&
          failure.status === 404
        )
          setMissingId(initialId);
        else
          setReadFailure((previous) => ({
            key: readKey,
            count: previous?.key === readKey ? previous.count + 1 : 1,
          }));
      });
    return () => {
      controller.abort();
    };
  }, [
    initialId,
    storedMode,
    attempt,
    identity,
    authorized,
    capability,
    readKey,
    sessionExpired,
  ]);
  const failedRead = readFailure?.key === readKey ? readFailure : null;
  const hasValue = initialId ? detail?.id === initialId : Boolean(records);
  const filtered = records?.filter(
    (record) =>
      (!identity || record.source.botanical_identity.id === identity) &&
      (!type || record.source.type === type) &&
      (!material ||
        record.items.some((item) => item.material_kind === material)) &&
      `${record.display_title} ${record.source.display_name} ${record.source.botanical_identity.display_label}`
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
  );
  const matching = filtered ?? [];
  const ordered = sortDirectory(
    matching,
    view.state.sort,
    (record) => record.display_title,
    (record) => record.occurred_on,
  );
  const pageFilterKey = JSON.stringify([
    query,
    identity,
    type,
    material,
    view.state.sort,
  ]);

  const pagination = useDirectoryPagination(ordered, pageFilterKey);
  const { visible: pageRecords } = pagination;
  useCollectionPageReturnFocus(Boolean(records) && !creating && !initialId);
  const editGuardRef = useRef<HarvestFormGuardState | null>(null);
  const directEditHandled = useRef(false);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("harvestForm.discardUnsavedHarvestChanges"),
  });
  const edit = useEditRoute({
    routeIsEdit: Boolean(editor) || initialTab === "edit",
    canClose: () => !(editGuardRef.current?.isPending() ?? false),
    isDirty: () => editGuardRef.current?.isDirty() ?? false,
    requestDiscard: (proceed, cancel) => {
      unsavedGuard.confirm(true, proceed, { onCancel: cancel });
    },
    onDismiss: () => {
      setEditor(null);
    },
    detailHash: initialId ? `#/harvests/${initialId}` : undefined,
  });
  useEffect(() => {
    if (initialTab !== "edit") directEditHandled.current = false;
    else if (detail?.id === initialId && !directEditHandled.current) {
      directEditHandled.current = true;
      setEditor(detail);
    }
  }, [initialTab, detail, initialId]);
  function openEditor(
    record: Harvest | "new",
    trigger?: HTMLButtonElement | null,
  ) {
    setError(null);
    if (record === "new") openCollectionPage("#/harvests?action=create");
    else {
      if (trigger) moreTrigger.current = trigger;
      directEditHandled.current = true;
      setEditor(record);
      edit.open(`#/harvests/${record.id}?action=edit`);
    }
  }
  const displayId = initialId;
  const harvestTabs = ["overview", "lots", "photos", "lineage"] as const;
  type HarvestTab = (typeof harvestTabs)[number];
  const routeTab: HarvestTab = resolveTabAlias(
    initialTab,
    harvestTabs,
    { conversions: "lots", "seed-lots": "lots" },
    "overview",
  );
  const [detailTab, setDetailTab] = useState<HarvestTab>(routeTab);
  // Each record opens on the tab its route names (a new record or a later ?tab= change).
  const tabRoute = `${initialId ?? ""}:${routeTab}`;
  const [lastTabRoute, setLastTabRoute] = useState(tabRoute);
  if (lastTabRoute !== tabRoute) {
    setLastTabRoute(tabRoute);
    setDetailTab(routeTab);
  }
  const selectDetailTab = (next: HarvestTab) => {
    setDetailTab(next);
    replaceTabInHash(next, "overview");
  };
  const [inventoriesState, setInventoriesState] = useState<{
    harvestId: string;
    rows: Inventory[];
  } | null>(null);
  const [conversionsState, setConversionsState] = useState<{
    key: string;
    rows: Conversion[];
  } | null>(null);
  const [dispositionRequest, setDispositionRequest] = useState<{
    seq: number;
    inventoryId: string;
  } | null>(null);

  const activeDetail = detail && detail.id === displayId ? detail : null;
  const detailId = activeDetail?.id ?? null;
  const detailUpdatedAt = activeDetail?.updated_at ?? null;
  useEffect(() => {
    if (!authorized || !detailId) return;
    const controller = new AbortController();
    void inventoryList(capability, controller.signal, detailId)
      .then((rows) => {
        if (!controller.signal.aborted && Array.isArray(rows)) {
          setInventoriesState({ harvestId: detailId, rows });
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, detailId, detailUpdatedAt, sessionExpired]);

  const harvestInventories =
    detailId && inventoriesState?.harvestId === detailId
      ? inventoriesState.rows
      : null;
  const conversionKey = harvestInventories
    ? `${detailId ?? ""}:${harvestInventories
        .filter((inv) => inv.has_dispositions)
        .map((inv) => `${inv.id}:${inv.updated_at}`)
        .join(",")}`
    : "";
  useEffect(() => {
    if (!authorized || !harvestInventories) return;
    const withDispositions = harvestInventories.filter(
      (inv) => inv.has_dispositions,
    );
    if (!withDispositions.length) return;
    const controller = new AbortController();
    void Promise.all(
      withDispositions.map((inv) =>
        listConversions("inventory_id", inv.id, capability, controller.signal)
          .then((list) => (Array.isArray(list) ? list : []))
          .catch(() => [] as Conversion[]),
      ),
    ).then((batches) => {
      if (!controller.signal.aborted) {
        setConversionsState({
          key: conversionKey,
          rows: uniqueConversions(batches.flat()),
        });
      }
    });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, conversionKey, harvestInventories]);

  const harvestConversions =
    conversionKey && conversionsState?.key === conversionKey
      ? conversionsState.rows
      : [];
  const harvestDescendants: AncestryChildren = {
    total: harvestConversions.length,
    offset: 0,
    limit: 25,
    items: harvestConversions.map((conv) => ({
      record: {
        kind: "seed_lot" as const,
        id: conv.seed_lot_id,
        label: conv.seed_lot_label ?? null,
        lifecycle: conv.status === "reversed" ? "reversed" : "active",
        botanical_identity: activeDetail?.source.botanical_identity ?? {
          id: "",
          display_label: "",
        },
      },
      origin: null,
      harvest_conversion: null,
      descendant_count: 0,
    })),
  };
  // Reversed conversions stay visible in the Lineage tab but are not counted as descendants.
  const activeConversions = countedConversions(harvestConversions);
  // Conversions load after the stored material; until then the count is not known.
  const conversionsReady =
    harvestInventories !== null &&
    (!harvestInventories.some((inv) => inv.has_dispositions) ||
      conversionsState?.key === conversionKey);
  const activeInventories =
    harvestInventories?.filter((inv) => inv.state === "active") ?? null;
  const harvestPhotoCount = usePhotoCount("harvest", detailId, detailTab);
  const firstActiveInventory =
    harvestInventories?.find((inv) => inv.state === "active") ?? null;
  const harvestStatus = firstActiveInventory
    ? {
        state: t("harvestScreen.active"),
        label: t("harvestScreen.activeCapitalized"),
      }
    : harvestInventories && harvestInventories.length > 0
      ? {
          state: t("harvestScreen.depleted"),
          label: t("harvestScreen.depletedCapitalized"),
        }
      : {
          state: t("harvestScreen.completed"),
          label: t("harvestScreen.recorded"),
        };
  useRecordDetailFocus({
    recordKey: displayId ?? null,
    detailReady: Boolean(detail && detail.id === displayId),
    directoryReady: Boolean(records),
    paused: Boolean(editor) || creating || storedMode,
    headingRef: detailHeading,
    directoryRef: directoryList,
    fallbackId: `${headingId}-search`,
  });
  if (creating)
    return (
      <section className="harvest-workspace harvest-create-workspace">
        <Breadcrumbs
          items={[
            {
              label: sourceId
                ? t("harvestScreen.source")
                : t("harvestScreen.harvests"),
              href: collectionPageParent(window.location.hash) ?? "#/harvests",
            },
            { label: t("harvestScreen.newHarvest") },
          ]}
        />
        <PageFrame
          eyebrow={t("harvestScreen.collection")}
          titleId={headingId}
          title={t("harvestScreen.newHarvest")}
          description={t("harvestScreen.recordMaterialCollectedOnOne")}
        />
        <div className="seed-creation-panel">
          <HarvestForm
            sourceType={sourceType}
            sourceId={sourceId}
            onClose={() => {
              closeCollectionPage(
                collectionPageParent(window.location.hash) ?? "#/harvests",
              );
            }}
            onSaved={(record) => {
              setRecordRoute(`#/harvests/${record.id}`, true);
            }}
          />
        </div>
      </section>
    );
  async function remove() {
    const csrfToken = activeCsrfToken(auth.state);
    if (!detail || pending || !csrfToken) return;
    setPending(true);
    setError(null);
    try {
      await deleteHarvest(detail.id, csrfToken, capability);
      window.location.assign("#/harvests");
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure) || isDemoReadOnlyError(failure))
        return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else
        setError(
          failure instanceof ApiError && failure.status === 409
            ? inventoryError(failure)
            : t("harvestScreen.couldNotDeleteTheHarvest"),
        );
    } finally {
      setPending(false);
    }
  }
  // Same place in both views: under the search toolbar, like Cuttings.
  const surfaces = (
    <nav
      className="directory-surfaces"
      aria-label={t("harvestScreen.harvestViews")}
    >
      <button
        type="button"
        className="button--secondary"
        aria-pressed={!storedMode}
        onClick={() => {
          window.location.assign("#/harvests");
        }}
      >
        {t("harvestScreen.harvests")}
      </button>
      <button
        type="button"
        className="button--secondary"
        aria-pressed={storedMode}
        onClick={() => {
          window.location.assign("#/harvests?tab=stored-material");
        }}
      >
        {t("harvestScreen.storedMaterial")}
      </button>
    </nav>
  );
  return (
    <section className="harvest-workspace" aria-labelledby={headingId}>
      {displayId ? (
        <span className="sr-only" id={headingId}>
          {t("harvestScreen.harvests")}
        </span>
      ) : (
        <PageFrame
          eyebrow={t("harvestScreen.collection")}
          title={t("harvestScreen.harvests")}
          titleId={headingId}
          description={t("harvestScreen.harvestsFromYourCollection")}
          directory
        />
      )}
      {!displayId && !storedMode && (
        <DirectoryTools
          surfaces={surfaces}
          context={
            identity ? (
              <a href={`#/identities/${identity}?tab=overview`}>
                {t("harvestScreen.returnToBotanicalIdentity")}
              </a>
            ) : undefined
          }
          onReset={() => {
            view.replace({
              ...view.state,
              material: "",
              source_type: "",
              identity_id: "",
            });
          }}
          name={t("harvestScreen.harvests")}
          search={
            <DirectorySearch
              hideLabel
              id={`${headingId}-search`}
              label={t("harvestScreen.searchHarvests")}
              value={query}
              onChange={setQuery}
              placeholder={t("harvestScreen.sourceTitleOrBotanicalIdentity")}
            />
          }
          sort={
            <DirectorySortSelect
              value={view.state.sort}
              dateLabel={t("harvestScreen.harvestDate")}
              onChange={(value: DirectorySort) => {
                view.update("sort", value);
              }}
            />
          }
          savedViews={<SavedViews surface="harvests" state={view.savedState} />}
          actions={
            !displayId && (
              <WriteOnly>
                <button
                  className="button--primary"
                  type="button"
                  data-collection-return="create"
                  onClick={() => {
                    openEditor("new");
                  }}
                >
                  {t("harvestScreen.recordHarvest")}
                </button>
              </WriteOnly>
            )
          }
          filters={
            <>
              <BotanicalIdentityFilter
                choices={identities}
                value={identity}
                onChange={setIdentity}
              />
              <div className="field">
                <label htmlFor={`${headingId}-material`}>
                  {t("harvestScreen.material")}
                </label>
                <select
                  id={`${headingId}-material`}
                  value={material}
                  onChange={(event) => {
                    setMaterial(event.currentTarget.value);
                  }}
                >
                  <option value="">{t("harvestScreen.allMaterials")}</option>
                  {materials.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor={`${headingId}-type`}>
                  {t("harvestScreen.sourceType")}
                </label>
                <select
                  id={`${headingId}-type`}
                  value={type}
                  onChange={(event) => {
                    setType(event.currentTarget.value);
                  }}
                >
                  <option value="">{t("harvestScreen.allSources")}</option>
                  <option value="plant">{t("harvestScreen.plant")}</option>
                  <option value="plant_group">
                    {t("harvestScreen.plantGroup")}
                  </option>
                </select>
              </div>
            </>
          }
          activeFilters={[
            ...(identity
              ? [
                  {
                    label: t("harvestScreen.botanicalIdentity"),
                    value:
                      identities.find((item) => item.id === identity)?.label ??
                      t("harvestScreen.selectedIdentity"),
                    onRemove: () => {
                      setIdentity("");
                    },
                  },
                ]
              : []),
            ...(material
              ? [
                  {
                    label: t("harvestScreen.material"),
                    value:
                      materials.find((item) => item.id === material)?.label ??
                      material,
                    onRemove: () => {
                      setMaterial("");
                    },
                  },
                ]
              : []),
            ...(type
              ? [
                  {
                    label: t("harvestScreen.sourceType"),
                    value:
                      type === "plant"
                        ? t("harvestScreen.plant")
                        : t("harvestScreen.plantGroup"),
                    onRemove: () => {
                      setType("");
                    },
                  },
                ]
              : []),
          ]}
        />
      )}

      {failedRead && hasValue && !storedMode && (
        <StaleNotice
          failures={failedRead.count}
          onRetry={() => {
            setAttempt((value) => value + 1);
          }}
        />
      )}
      {(error ?? (failedRead && !hasValue)) && (
        <div className="notice notice--error" role="alert">
          <p>{error ?? t("harvestScreen.couldNotLoadHarvestsPlease")}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            {t("harvestScreen.retry")}
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="notice notice--success">
          {notice}
        </p>
      )}
      {displayId ? (
        detail?.id === displayId ? (
          <article className="collection-detail ui-detail-page harvest-detail record-detail-shell">
            <RecordFrame
              breadcrumbs={[
                { label: t("harvestScreen.collection"), href: "#/dashboard" },
                { label: t("harvestScreen.harvests"), href: "#/harvests" },
                { label: detail.display_title },
              ]}
              kindLabel={t("harvestScreen.harvest")}
              title={detail.display_title}
              headingRef={detailHeading}
              thumbnail={
                detail.primary_photo ? <Visual harvest={detail} /> : undefined
              }
              onAddPhoto={
                !detail.primary_photo
                  ? () => {
                      selectDetailTab("photos");
                    }
                  : undefined
              }
              scientificName={
                <a
                  href={`#/identities/${detail.source.botanical_identity.id}?tab=harvests`}
                >
                  <BotanicalName
                    label={detail.source.botanical_identity.display_label}
                    scientificName={
                      recordIdentities.get(detail.source.botanical_identity.id)
                        ?.scientific_name
                    }
                  />
                </a>
              }
              status={
                <LifecycleStatus state={harvestStatus.state}>
                  {harvestStatus.label}
                </LifecycleStatus>
              }
              primaryAction={
                firstActiveInventory ? (
                  <button
                    className="button--primary"
                    type="button"
                    onClick={() => {
                      selectDetailTab("overview");
                      setDispositionRequest((current) => ({
                        seq: (current?.seq ?? 0) + 1,
                        inventoryId: firstActiveInventory.id,
                      }));
                    }}
                  >
                    {t("harvestScreen.recordDisposition")}
                  </button>
                ) : undefined
              }
              editLabel={t("harvestScreen.editHarvest")}
              onEdit={(trigger) => {
                openEditor(detail, trigger);
              }}
              actions={[]}
              deleteAction={{
                id: "delete",
                label: t("harvestScreen.deleteHarvest"),
                danger: true,
                onSelect: (trigger) => {
                  moreTrigger.current = trigger;
                  setDeleting(true);
                },
              }}
              stats={[
                {
                  id: "held",
                  label: t("harvestScreen.held"),
                  value:
                    activeInventories === null ? (
                      <CountSlot value={null} />
                    ) : activeInventories.length === 1 ? (
                      remainingLabel(activeInventories[0])
                    ) : activeInventories.length === 0 ? (
                      t("harvestScreen.nothingHeld")
                    ) : (
                      t("harvestScreen.materialsCount", {
                        count: activeInventories.length,
                      })
                    ),
                },
                {
                  id: "materials",
                  label: t("harvestScreen.materialsCollected", {
                    count: detail.items.length,
                  }),
                  value: String(detail.items.length),
                },
                {
                  id: "seed-lots",
                  label: t("harvestScreen.seedLotsConverted", {
                    count: activeConversions.length,
                  }),
                  value: (
                    <CountSlot
                      value={conversionsReady ? activeConversions.length : null}
                    />
                  ),
                  onClick: () => {
                    selectDetailTab("lots");
                  },
                },
              ]}

              tabs={[
                { id: "overview", label: t("harvestScreen.overview") },
                {
                  id: "lots",
                  label: t("harvestScreen.convertedLots"),
                  count: conversionsReady ? activeConversions.length : null,
                },
                {
                  id: "photos",
                  label: t("harvestScreen.photos"),
                  count: harvestPhotoCount,
                },
                { id: "lineage", label: t("harvestScreen.lineage") },
              ]}
              activeTab={detailTab}
              onSelectTab={setDetailTab}
            />
            {detailTab === "overview" && (
              <div
                id="panel-overview"
                role="tabpanel"
                aria-labelledby="tab-overview"
                className="detail-tab-panel record-overview-grid"
              >
                <div>
                  <FactsList
                    headingId="harvest-overview-details"
                    showEmptySectionsHint={
                      harvestPhotoCount === 0 && activeConversions.length === 0
                    }
                    rows={[
                      {
                        id: "occurred",
                        label: t("harvestScreen.occurrenceDate"),
                        value: formatPartialDate(detail.occurred_on),
                      },
                      {
                        id: "materials",
                        label: t("harvestScreen.materials"),
                        value: materialSummary(detail),
                      },
                      {
                        id: "source",
                        label: t("harvestScreen.source"),
                        value: (
                          <a href={sourceHref(detail)}>
                            {detail.source.display_name}
                          </a>
                        ),
                      },
                      {
                        id: "notes",
                        label: t("harvestScreen.notes"),
                        value: detail.notes ? (
                          <span className="preserve-lines">{detail.notes}</span>
                        ) : (
                          <NotRecordedInline />
                        ),
                      },
                    ]}
                  />
                  <div style={{ marginTop: "var(--space-4)" }}>
                    <StoredMaterialSection
                      harvest={detail}
                      dispositionRequest={dispositionRequest}
                      onInventoriesLoaded={(rows) => {
                        setInventoriesState({ harvestId: detail.id, rows });
                      }}
                    />
                  </div>
                </div>
                <RecordAlmanac
                  kind="harvest"
                  id={detail.id}
                  occurredOn={detail.occurred_on}
                  eventId={detail.event_id}
                  sourceHref={sourceHref(detail)}
                  sourceLabel={detail.source.display_name}
                  sourceScheduleHref={scheduleHash({
                    ...defaultState,
                    target_kind: [detail.source.type],
                    target_id: detail.source.id,
                  })}
                />
              </div>
            )}
            {detailTab === "lots" && (
              <div
                id="panel-lots"
                role="tabpanel"
                aria-labelledby="tab-lots"
                className="detail-tab-panel"
              >
                <RecordTable
                  summary={t("harvestScreen.seedLots", {
                    count: activeConversions.length,
                  })}
                  emptyMessage={t("harvestScreen.noConvertedLotsYet")}
                  rows={harvestConversions}
                  getStatus={(conv) =>
                    conv.status === "reversed" ? "reversed" : "active"
                  }
                  columns={[
                    {
                      id: "seed-lot",
                      header: t("harvestScreen.convertedLots"),
                      render: (conv) => (
                        <a href={`#/seeds/${conv.seed_lot_id}`}>
                          {conv.seed_lot_label ??
                            t("harvestScreen.seedLotFallback")}
                        </a>
                      ),
                    },
                    {
                      id: "status",
                      header: t("harvestScreen.status"),
                      render: (conv) => (
                        <LifecycleStatus
                          state={
                            conv.status === "reversed" ? "reversed" : "active"
                          }
                        >
                          {conv.status === "reversed"
                            ? t("harvestScreen.reversed")
                            : t("harvestScreen.activeCapitalized")}
                        </LifecycleStatus>
                      ),
                    },
                  ]}
                />
              </div>
            )}
            {detailTab === "photos" && (
              <div
                id="panel-photos"
                role="tabpanel"
                aria-labelledby="tab-photos"
                className="detail-tab-panel"
              >
                <PhotosSection
                  key={detail.id}
                  target="harvest"
                  targetId={detail.id}
                  targetLabel={detail.display_title}
                  primaryPhoto={detail.primary_photo}
                  onPrimaryChanged={(photo) => {
                    setDetail((current) =>
                      current ? { ...current, primary_photo: photo } : current,
                    );
                  }}
                />
              </div>
            )}
            {detailTab === "lineage" && (
              <div
                id="panel-lineage"
                role="tabpanel"
                aria-labelledby="tab-lineage"
                className="detail-tab-panel"
              >
                <LineagePanel
                  key={detail.updated_at}
                  kind={
                    detail.source.type === "plant" ? "plants" : "plant-groups"
                  }
                  id={detail.source.id}
                  includeSubject
                  subject={{
                    kind: "harvest",
                    id: detail.id,
                    label: detail.display_title,
                    lifecycle: harvestStatus.state,
                  }}
                  descendantsOverride={harvestDescendants}
                  explorerHref={ancestryHref(
                    detail.source.type,
                    detail.source.id,
                  )}
                />
              </div>
            )}
          </article>
        ) : missingId === displayId ? (
          <RecordNotFound
            kind="harvest"
            directoryHref="#/harvests"
            directoryLabel={t("harvestScreen.harvests")}
            headingRef={detailHeading}
          />
        ) : (
          !error &&
          !failedRead && (
            <DetailLoading
              eyebrow={t("harvestScreen.harvest")}
              label={t("harvestScreen.loadingHarvestDetail")}
              parents={[
                { label: t("harvestScreen.harvests"), href: "#/harvests" },
              ]}
              className="harvest-detail"
            />
          )
        )
      ) : storedMode ? (
        <StoredMaterialDirectory
          surfaces={surfaces}
          actions={
            <WriteOnly>
              <ActionButton
                icon="add"
                data-collection-return="create"
                onClick={() => {
                  openEditor("new");
                }}
              >
                {t("harvestScreen.recordHarvest")}
              </ActionButton>
            </WriteOnly>
          }
        />
      ) : (
        <>
          {!records && !error && !failedRead && (
            <LoadingRegion label={t("harvestScreen.loadingHarvests")}>
              <DirectorySkeleton />
            </LoadingRegion>
          )}
          {filtered && (
            <DirectoryWorkspace>
              <DirectoryResults
                count={matching.length}
                total={records?.length ?? 0}
                pagination={matching.length > 0 ? pagination : undefined}
              />
              <div className="harvest-directory-results">
                {matching.length === 0 ? (
                  <EmptyState
                    action={
                      identity || records?.length
                        ? {
                            label: tComponents(
                              "workspaceUI.clearSearchAndFilters",
                            ),
                            onClick: () => {
                              view.replace({
                                ...view.state,
                                q: "",
                                material: "",
                                source_type: "",
                                identity_id: "",
                              });
                            },
                          }
                        : {
                            label: t("harvestScreen.recordFirstHarvest"),
                            writes: true,
                            variant: "primary",
                            onClick: () => {
                              openEditor("new");
                            },
                          }
                    }
                  >
                    {identity || records?.length
                      ? t("harvestScreen.noHarvestsMatchTheseFilters")
                      : t("harvestScreen.noHarvestsRecordedYetRecord")}
                  </EmptyState>
                ) : (
                  <ul
                    ref={directoryList}
                    tabIndex={0}
                    className="harvest-directory ui-directory-records ui-directory-records--list"
                    aria-label={t("harvestScreen.harvestDirectory")}
                  >
                    {pageRecords.map((record) => (
                      <li
                        key={record.id}
                        data-preview-id={record.id}
                        className="ui-directory-row ui-directory-row--composed"
                      >
                        <DirectoryTrigger
                          href={`#/harvests/${record.id}`}
                          onClick={(event) => {
                            if (!isPlainLinkClick(event)) return;
                            event.preventDefault();
                            setRecordRoute(`#/harvests/${record.id}`);
                          }}
                        >
                          <DirectoryRecordContent
                            visual={<Visual harvest={record} />}
                            name={record.display_title}
                            secondary={
                              <BotanicalName
                                label={
                                  record.source.botanical_identity.display_label
                                }
                                scientificName={
                                  recordIdentities.get(
                                    record.source.botanical_identity.id,
                                  )?.scientific_name
                                }
                              />
                            }
                            summary={
                              <>
                                <time>
                                  {formatPartialDate(record.occurred_on)}
                                </time>
                                <small>
                                  {directoryMaterialSummary(record)}
                                </small>
                              </>
                            }
                          />
                        </DirectoryTrigger>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </DirectoryWorkspace>
          )}
        </>
      )}
      {editor && (
        <HarvestForm
          harvest={editor}
          sourceType={sourceType}
          sourceId={sourceId}
          guardRef={editGuardRef}
          returnFocusTo={moreTrigger}
          onClose={() => {
            edit.close();
          }}
          onSaved={(record) => {
            edit.close(true);
            setNotice(t("harvestScreen.harvestSaved"));
            setDetail(record);
            setSelectedId(record.id);
            setAttempt((value) => value + 1);
            if (!initialId || record.id !== initialId)
              window.location.assign(`#/harvests/${record.id}`);
          }}
        />
      )}
      {unsavedGuard.dialog}
      {deleting && detail && (
        <ConfirmDialog
          title={t("harvestScreen.deleteHarvest")}
          heading={t("harvestScreen.deleteHarvestQuestion")}
          description={t("harvestScreen.thisRemovesTheStructuredHarvest")}
          confirmLabel={t("harvestScreen.deleteHarvestAndEvent")}
          pendingLabel={t("harvestScreen.deleting")}
          cancelLabel={t("harvestScreen.cancel")}
          pending={pending}
          error={error}
          returnFocusTo={moreTrigger}
          onConfirm={() => {
            void remove();
          }}
          onClose={() => {
            setDeleting(false);
          }}
        />
      )}
    </section>
  );
}
