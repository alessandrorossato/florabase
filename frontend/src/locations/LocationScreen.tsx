import { HierarchyRow } from "../components/HierarchyRow";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import { ActionButton, ActionLink } from "../components/Action";
import { LifecycleStatus } from "../components/WorkspaceUI";
import { DirectoryResults } from "../components/DirectoryResults";
import { DirectoryTools } from "../components/DirectoryTools";
import { FieldLabel } from "../components/FieldLabel";
import "../components/hierarchy.css";
import { Icon } from "../components/Icon";
import "../harvests/collection-visual.css";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import "./hierarchy.css";

import {
  ApiError,
  activeCsrfToken,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ConfirmDialog } from "../components/ConfirmDialog";
import type { DeleteRefusalBlocker } from "../components/deleteRefusal";
import {
  Breadcrumbs,
  DetailHeader,
  DetailPage,
  DetailLoading,
  DetailTabs,
  RecordOverview,
  SpecimenLabel,
} from "../components/CollectionUI";
import { RecordAlmanac } from "../timeline/RecordAlmanac";
import {
  DirectorySearch,
  OverflowMenu,
  PageHeader,
} from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { useCreationDisclosure } from "../components/useCreationDisclosure";
import { BulkCareDialog, BulkCareSuccessNotice } from "../bulk/BulkCare";
import type { BulkCareApplyResponse } from "../bulk/careApi";
import {
  createLocation,
  deleteLocation,
  listLocations,
  locationConflictMessage,
  locationDeleteBlockers,
  locationValidationMessages,
  setLocationRetired,
  updateLocation,
  type LocationCreate,
  type LocationResponse,
  type LocationUpdate,
  type LocationUsageScope,
} from "./api";
import { getT } from "../i18n";
import { locationsCatalog } from "../i18n/catalogs/locations";
const t = getT(locationsCatalog);

type DirectoryState =
  | { status: "loading" }
  | { status: "ready"; locations: LocationResponse[] }
  | { status: "error" };
type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "success"; message: string }
  | { status: "validation"; messages: string[] }
  | { status: "error"; message: string };

function payloadFrom(form: HTMLFormElement): LocationCreate {
  const data = new FormData(form);
  const name = data.get("name");
  const parentId = data.get("parent_id");
  const usageScopes = data
    .getAll("usage_scopes")
    .filter(
      (value): value is LocationUsageScope =>
        value === "plants" ||
        value === "sowings" ||
        value === "seed_lots" ||
        value === "harvest_inventory" ||
        value === "vegetative_lots" ||
        value === "propagation_attempts",
    );
  return {
    name: typeof name === "string" ? name : "",
    parent_id: typeof parentId === "string" && parentId ? parentId : undefined,
    usage_scopes: usageScopes,
  };
}

const scopeLabels: Record<LocationUsageScope, string> = {
  plants: t("locationScreen.plants"),
  sowings: t("locationScreen.sowings"),
  seed_lots: t("locationScreen.seedLots"),
  harvest_inventory: t("locationScreen.storedMaterial"),
  vegetative_lots: t("locationScreen.vegetativeLots"),
  propagation_attempts: t("locationScreen.rootingAttempts"),
};

const allScopes: LocationUsageScope[] = [
  "plants",
  "sowings",
  "seed_lots",
  "harvest_inventory",
  "vegetative_lots",
  "propagation_attempts",
];

const recordKinds = [
  "plants",
  "plant_groups",
  "sowings",
  "seed_lots",
  "harvest_inventory",
  "vegetative_lots",
  "propagation_attempts",
] as const;
const recordLabels = {
  plants: t("locationScreen.plants"),
  plant_groups: t("locationScreen.plantGroups"),
  sowings: t("locationScreen.sowings"),
  seed_lots: t("locationScreen.seedLots"),
  harvest_inventory: t("locationScreen.storedMaterial"),
  vegetative_lots: t("locationScreen.vegetativeLots"),
  propagation_attempts: t("locationScreen.rootingAttempts"),
};

function CompactUsage({
  location,
  comparison = false,
}: {
  location: LocationResponse;
  comparison?: boolean;
}) {
  const occupied = recordKinds.filter(
    (kind) => (location.usage_including_descendants[kind]?.total ?? 0) > 0,
  );
  return (
    <span className="location-compact-usage">
      {occupied.length === 0 ? (
        <small>{t("locationScreen.noCollectionRecords")}</small>
      ) : (
        occupied.map((kind) => {
          const direct = location.direct_usage[kind]?.total ?? 0;
          const inclusive =
            location.usage_including_descendants[kind]?.total ?? 0;
          return (
            <span
              key={kind}
              aria-label={t(
                "locationScreen.includingSublocationsDirectlyHere",
                {
                  value: recordLabels[kind],
                  inclusive: String(inclusive),
                  direct: String(direct),
                },
              )}
            >
              {recordLabels[kind]} <strong>{inclusive}</strong>
              {inclusive !== direct && ` ${t("locationScreen.incl")}`}
              {comparison && (
                <small>
                  {" "}
                  {t("locationScreen.directlyHere", { direct: String(direct) })}
                </small>
              )}
            </span>
          );
        })
      )}
    </span>
  );
}

function CollectionUsage({ location }: { location: LocationResponse }) {
  return (
    <section className="record-section" aria-labelledby="location-usage-title">
      <h4 id="location-usage-title">{t("locationScreen.collectionUsage")}</h4>
      <p className="field-help">
        {t("locationScreen.recordCountsTotalsIncludeRetained")}
      </p>
      <table className="location-usage-table">
        <thead>
          <tr>
            <th scope="col">{t("locationScreen.recordType")}</th>
            <th scope="col">{t("locationScreen.directlyHerePlain")}</th>
            <th scope="col">{t("locationScreen.includingSublocations")}</th>
          </tr>
        </thead>
        <tbody>
          {recordKinds.map((kind) => (
            <tr key={kind}>
              <th scope="row">{recordLabels[kind]}</th>
              {[
                location.direct_usage,
                location.usage_including_descendants,
              ].map((usage, index) => (
                <td key={index}>
                  {t("locationScreen.totalActive", {
                    value: String(usage[kind]?.total ?? 0),
                    value2: String(usage[kind]?.active ?? 0),
                  })}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="field-help">
        {t("locationScreen.includingSublocationsCountsThisLocation")}
      </p>
      <div className="actions">
        <a href="#/plants">{t("locationScreen.browsePlantsAndGroups")}</a>
        <a href="#/sowings">{t("locationScreen.browseSowings")}</a>
        <a href="#/seeds">{t("locationScreen.browseSeedLots")}</a>
        <a href="#/harvests?tab=stored-material">
          {t("locationScreen.browseStoredMaterial")}
        </a>
      </div>
    </section>
  );
}

function scopesOf(location: LocationResponse): LocationUsageScope[] {
  return location.usage_scopes;
}

function ScopeFields({
  selected,
  disabled,
}: {
  selected?: LocationResponse;
  disabled: boolean;
}) {
  const selectedScopes = selected ? scopesOf(selected) : allScopes;
  const helpId = useId();
  return (
    <fieldset
      className="scope-fields"
      disabled={disabled}
      aria-describedby={helpId}
    >
      <FieldLabel as="legend" required>
        {t("locationScreen.usedFor")}
      </FieldLabel>
      <p className="field-help" id={helpId}>
        {t("locationScreen.chooseAtLeastOneScopes")}
      </p>
      {allScopes.map((scope) => (
        <label key={scope}>
          <input
            type="checkbox"
            name="usage_scopes"
            value={scope}
            defaultChecked={selectedScopes.includes(scope)}
          />{" "}
          {scopeLabels[scope]}
        </label>
      ))}
    </fieldset>
  );
}

function descendantsOf(id: string, locations: LocationResponse[]): Set<string> {
  const descendants = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const location of locations) {
      if (
        location.parent_id &&
        (location.parent_id === id || descendants.has(location.parent_id)) &&
        !descendants.has(location.id)
      ) {
        descendants.add(location.id);
        changed = true;
      }
    }
  }
  return descendants;
}

function ParentField({
  id,
  locations,
  selected,
  value,
  disabled,
  onChange,
}: {
  id: string;
  locations: LocationResponse[];
  selected?: LocationResponse;
  value?: string;
  disabled: boolean;
  onChange?: (value: string) => void;
}) {
  const [parentValue, setParentValue] = useState(selected?.parent_id ?? "root");
  const excluded = selected
    ? new Set([selected.id, ...descendantsOf(selected.id, locations)])
    : new Set<string>();
  const candidates = locations.filter(
    (location) =>
      !excluded.has(location.id) &&
      (selected?.retired_at ? true : !location.retired_at),
  );
  if (selected)
    return (
      <div className="location-parent-field">
        <input
          type="hidden"
          name="parent_id"
          value={parentValue === "root" ? "" : parentValue}
        />
        <input type="hidden" name="parent_choice" value={parentValue} />
        <ReferencePicker
          label={t("locationScreen.parentLocation")}
          choices={[
            { id: "root", label: t("locationScreen.noParentRootLocation") },
            ...candidates.map((location) => ({
              id: location.id,
              label: `${location.display_path}${location.retired_at ? t("locationScreen.retiredSuffixAlt") : ""}`,
            })),
          ]}
          value={parentValue}
          onChange={setParentValue}
          disabled={disabled}
          help={t("locationScreen.thisLocationAndItsDescendants")}
        />
      </div>
    );
  return (
    <ReferencePicker
      id={id}
      name="parent_id"
      label={t("locationScreen.parentLocation")}
      openOnFocus={false}
      placeholder={t("locationScreen.noParentRootLocation")}
      choices={candidates.map((location) => ({
        id: location.id,
        label: location.display_path,
      }))}
      value={value ?? ""}
      onChange={(next) => onChange?.(next)}
      disabled={disabled}
    />
  );
}

function LocationTree({
  locations,
  parentId,
  selectedId,
  onSelect,
  expanded,
  onToggle,
  depth = 0,
}: {
  locations: LocationResponse[];
  parentId: string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  depth?: number;
}) {
  const children = locations.filter(
    (location) => location.parent_id === parentId,
  );
  if (children.length === 0) return null;
  return (
    <ul
      tabIndex={parentId ? undefined : 0}
      aria-label={parentId ? undefined : t("locationScreen.locationHierarchy")}
      className={
        !parentId
          ? "location-tree"
          : `location-tree location-tree--nested${depth >= 3 ? " location-tree--compact-depth" : ""}`
      }
    >
      {children.map((location) => {
        const hasChildren = locations.some(
          (item) => item.parent_id === location.id,
        );
        const isExpanded = expanded.has(location.id);
        return (
          <li key={location.id}>
            <div className="location-tree-node">
              {hasChildren ? (
                <button
                  type="button"
                  className="location-tree-toggle"
                  aria-label={`${isExpanded ? t("locationScreen.collapse") : t("locationScreen.expand")} ${location.name}`}
                  aria-expanded={isExpanded}
                  onClick={() => {
                    onToggle(location.id);
                  }}
                >
                  <Icon name="chevron-down" />
                </button>
              ) : (
                <span className="location-tree-spacer" aria-hidden="true" />
              )}
              <HierarchyRow selected={selectedId === location.id}>
                <button
                  type="button"
                  className="identity-list-item location-directory-row ui-hierarchy-record"
                  title={location.display_path}
                  aria-pressed={selectedId === location.id}
                  onClick={() => {
                    onSelect(location.id);
                  }}
                >
                  <span>
                    <strong className="location-record-name">
                      {location.name}
                    </strong>
                    <LifecycleStatus
                      state={location.retired_at ? "retired" : "active"}
                    />
                  </span>
                  {depth >= 3 && (
                    <small
                      className="location-path"
                      title={location.display_path}
                    >
                      {t("locationScreen.within")}{" "}
                      {
                        locations.find((item) => item.id === location.parent_id)
                          ?.name
                      }
                    </small>
                  )}
                  <CompactUsage location={location} />
                </button>
                <div className="ui-hierarchy-record-actions">
                  <ActionLink
                    className="ui-directory-quick-action"
                    icon="document"
                    title={t("locationScreen.openDetails")}
                    aria-label={t("locationScreen.openDetailsName", {
                      name: location.name,
                    })}
                    href={`#/locations/${location.id}`}
                  >
                    <span className="sr-only">
                      {t("locationScreen.openDetails")}
                    </span>
                  </ActionLink>
                  <ActionLink
                    className="ui-directory-quick-action"
                    icon="edit"
                    title={t("locationScreen.edit")}
                    aria-label={t("locationScreen.editName", {
                      name: location.name,
                    })}
                    href={`#/locations/${location.id}?tab=edit`}
                  >
                    <span className="sr-only">{t("locationScreen.edit")}</span>
                  </ActionLink>
                </div>
              </HierarchyRow>
            </div>
            {hasChildren && isExpanded && (
              <LocationTree
                locations={locations}
                parentId={location.id}
                selectedId={selectedId}
                onSelect={onSelect}
                expanded={expanded}
                onToggle={onToggle}
                depth={depth + 1}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function LocationScreen({
  initialId,
  startCreating = false,
}: { initialId?: string; startCreating?: boolean } = {}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [directory, setDirectory] = useState<DirectoryState>({
    status: "loading",
  });
  const [selectedId, setSelectedId] = useState<string | null>(
    initialId ?? null,
  );
  const [createNameValue, setCreateNameValue] = useState("");
  const [createParentId, setCreateParentId] = useState("");
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(
    Boolean(initialId) &&
      new URLSearchParams(window.location.hash.split("?", 2)[1] ?? "").get(
        "tab",
      ) === "edit",
  );
  const [careDialogForId, setCareDialogForId] = useState<string | null>(null);
  const [careResult, setCareResult] = useState<{
    locationId: string;
    response: BulkCareApplyResponse;
  } | null>(null);
  const readLocationTab = (): "overview" | "contents" =>
    new URLSearchParams(window.location.hash.split("?", 2)[1] ?? "").get(
      "tab",
    ) === "contents"
      ? "contents"
      : "overview";
  const [detailTab, setDetailTab] = useState<"overview" | "contents">(
    readLocationTab,
  );
  const locationTabKey = `${initialId ?? ""}:${readLocationTab()}`;
  const [lastLocationTabKey, setLastLocationTabKey] = useState(locationTabKey);
  if (lastLocationTabKey !== locationTabKey) {
    setLastLocationTabKey(locationTabKey);
    setDetailTab(readLocationTab());
  }
  useEffect(() => {
    const sync = () => {
      const next = readLocationTab();
      setDetailTab(next);
      setLastLocationTabKey(`${initialId ?? ""}:${next}`);
    };
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
    };
  }, [initialId]);
  const view = useDirectoryView("locations", () => {
    setSelectedId(null);
  });
  const query = view.state.q;
  const setQuery = (value: string) => {
    view.update("q", value);
  };
  const stateFilter = view.state.state;
  const scopeFilter = view.state.scope;
  const setScopeFilter = (value: LocationUsageScope | "all") => {
    view.update("scope", value);
  };

  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [filterExpansion, setFilterExpansion] = useState<{
    key: string;
    overrides: Map<string, boolean>;
  }>({ key: "", overrides: new Map() });
  const createName = useRef<HTMLInputElement>(null);
  const editForm = useRef<HTMLFormElement>(null);
  const createForm = useRef<HTMLFormElement>(null);
  const createBaseline = useRef("");
  const feedback = useRef<HTMLDivElement>(null);
  const {
    expanded: creationExpanded,
    triggerRef: creationTriggerRef,
    panelRef: creationPanelRef,
    open: openCreation,
    close: closeCreation,
  } = useCreationDisclosure();
  const dashboardCreationStarted = useRef(false);
  useEffect(() => {
    if (
      !startCreating ||
      directory.status !== "ready" ||
      dashboardCreationStarted.current
    )
      return;
    dashboardCreationStarted.current = true;
    setCreateNameValue("");
    setCreateParentId("");
    setSave({ status: "idle" });
    openCreation();
  }, [directory.status, openCreation, startCreating]);
  const pending = save.status === "saving";
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBlockers, setDeleteBlockers] = useState<DeleteRefusalBlocker[]>(
    [],
  );
  const moreTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (creationExpanded && createForm.current)
      createBaseline.current = JSON.stringify(payloadFrom(createForm.current));
  }, [creationExpanded]);
  function dismissCreate() {
    if (pending) return;
    if (
      createForm.current &&
      JSON.stringify(payloadFrom(createForm.current)) !==
        createBaseline.current &&
      !window.confirm(t("locationScreen.discardUnsavedLocationChanges"))
    )
      return;
    setCreateNameValue("");
    setCreateParentId("");
    setSave({ status: "idle" });
    closeCreation({ returnFocus: false });
  }

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listLocations(capability, controller.signal)
      .then((locations) => {
        setDirectory({ status: "ready", locations });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setDirectory({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, attempt]);

  useEffect(() => {
    if (save.status === "validation" || save.status === "error")
      feedback.current?.focus();
  }, [save]);

  const locations = useMemo(
    () => (directory.status === "ready" ? directory.locations : []),
    [directory],
  );
  const search = query.trim().toLocaleLowerCase();
  const matching = locations.filter(
    (location) =>
      (stateFilter === "all" ||
        Boolean(location.retired_at) === (stateFilter === "retired")) &&
      (scopeFilter === "all" || location.usage_scopes.includes(scopeFilter)) &&
      (!search ||
        location.name.toLocaleLowerCase().includes(search) ||
        location.display_path.toLocaleLowerCase().includes(search)),
  );
  const hierarchyFilter = Boolean(search || scopeFilter !== "all");
  const filterActive = hierarchyFilter || stateFilter !== "all";
  const autoExpandMatches = hierarchyFilter || stateFilter === "retired";
  const filterKey = `${stateFilter}:${scopeFilter}:${search}`;
  const byId = new Map(locations.map((location) => [location.id, location]));
  const visibleIds = new Set(matching.map((location) => location.id));
  const revealedAncestors = new Set<string>();
  if (filterActive) {
    for (const match of matching) {
      let parentId = match.parent_id;
      while (parentId) {
        visibleIds.add(parentId);
        revealedAncestors.add(parentId);
        parentId = byId.get(parentId)?.parent_id ?? null;
      }
    }
  }
  const shownLocations = filterActive
    ? locations.filter((location) => visibleIds.has(location.id))
    : locations;
  const selected =
    locations.find(
      ({ id }) =>
        id === selectedId && (Boolean(initialId) || visibleIds.has(id)),
    ) ?? null;
  const effectiveExpanded = autoExpandMatches
    ? new Set(revealedAncestors)
    : expanded;
  if (autoExpandMatches && filterExpansion.key === filterKey) {
    for (const [id, isOpen] of filterExpansion.overrides) {
      if (isOpen) effectiveExpanded.add(id);
      else effectiveExpanded.delete(id);
    }
  }

  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);

  async function apply(
    action: () => Promise<LocationResponse>,
    success: (location: LocationResponse) => string,
  ) {
    if (!csrfToken) return;
    setSave({ status: "saving" });
    try {
      const location = await action();
      const refreshed = await listLocations(capability);
      setDirectory({ status: "ready", locations: refreshed });
      setSelectedId(location.id);
      setEditing(false);
      setSave({ status: "success", message: success(location) });
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setSave({ status: "idle" });
      } else if (error instanceof ApiError && error.status === 401) {
        setSave({ status: "idle" });
        sessionExpired();
      } else if (error instanceof ApiError && error.status === 422)
        setSave({
          status: "validation",
          messages: locationValidationMessages(error),
        });
      else if (error instanceof ApiError && error.status === 409)
        setSave({
          status: "error",
          message:
            locationConflictMessage(error) ??
            t("locationScreen.florabaseCouldNotApplyThat"),
        });
      else if (error instanceof ApiError && error.status === 403)
        setSave({
          status: "error",
          message: t("locationScreen.florabaseCouldNotAuthorizeThis"),
        });
      else
        setSave({
          status: "error",
          message: t("locationScreen.florabaseCouldNotSaveOr"),
        });
    }
  }

  async function removeSelected() {
    if (!selected || pending || !csrfToken) return;
    setSave({ status: "saving" });
    setDeleteError(null);
    setDeleteBlockers([]);
    try {
      await deleteLocation(selected.id, csrfToken, capability);
      const refreshed = await listLocations(capability);
      setDirectory({ status: "ready", locations: refreshed });
      setConfirmingDelete(false);
      setSelectedId(null);
      setEditing(false);
      setSave({
        status: "success",
        message: t("locationScreen.wasDeleted", {
          display_path: selected.display_path,
        }),
      });
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error) || isDemoReadOnlyError(error)) {
        setSave({ status: "idle" });
      } else if (error instanceof ApiError && error.status === 401) {
        setSave({ status: "idle" });
        sessionExpired();
      } else if (error instanceof ApiError && error.status === 409) {
        setSave({ status: "idle" });
        setDeleteError(
          locationConflictMessage(error) ??
            t("locationScreen.thisLocationCannotBeDeleted"),
        );
        setDeleteBlockers(locationDeleteBlockers(error));
      } else {
        setSave({ status: "idle" });
        setDeleteError(t("locationScreen.florabaseCouldNotDeleteThis"));
      }
    }
  }

  function submitCreate(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    void apply(
      () => createLocation(payloadFrom(form), csrfToken, capability),
      (location) => {
        setCreateNameValue("");
        setCreateParentId("");
        closeCreation({ returnFocus: false });
        window.location.hash = `#/locations/${location.id}`;
        return t("locationScreen.wasCreatedAndSelected", {
          display_path: location.display_path,
        });
      },
    );
  }

  function dismissEdit() {
    if (pending) return;
    if (selected && editForm.current) {
      const payload = payloadFrom(editForm.current);
      const dirty =
        payload.name !== selected.name ||
        (payload.parent_id ?? "") !== (selected.parent_id ?? "") ||
        [...(payload.usage_scopes ?? [])].sort().join(",") !==
          [...selected.usage_scopes].sort().join(",");
      if (
        dirty &&
        !window.confirm(t("locationScreen.discardUnsavedLocationChanges"))
      )
        return;
    }
    setEditing(false);
  }

  function submitUpdate(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (!selected || pending) return;
    if (!new FormData(event.currentTarget).get("parent_choice")) {
      setSave({
        status: "validation",
        messages: [t("locationScreen.chooseAParentLocationOr")],
      });
      return;
    }
    const payload: LocationUpdate = payloadFrom(event.currentTarget);
    void apply(
      () => updateLocation(selected.id, payload, csrfToken, capability),
      (location) =>
        t("locationScreen.wasUpdated", { display_path: location.display_path }),
    );
  }

  return (
    <section
      aria-labelledby={initialId ? undefined : "locations-title"}
      className="workspace locations-workspace ui-hierarchy-workspace"
    >
      {!initialId && (
        <PageHeader
          title={t("locationScreen.locations")}
          titleId="locations-title"
          eyebrow={t("locationScreen.collection")}
          directory
          description={t("locationScreen.whereYourCollectionLives")}
          tools={
            <DirectoryTools
              onReset={() => {
                view.replace({ ...view.state, state: "all", scope: "all" });
              }}
              name={t("locationScreen.locations")}
              search={
                <DirectorySearch
                  hideLabel
                  id="location-search"
                  label={t("locationScreen.searchLocations")}
                  placeholder={t("locationScreen.nameOrPath")}
                  value={query}
                  onChange={setQuery}
                />
              }
              savedViews={
                <SavedViews
                  presentation="dialog"
                  surface="locations"
                  state={view.savedState}
                />
              }
              filters={
                <>
                  <div className="field">
                    <label htmlFor="location-state">
                      {t("locationScreen.state")}
                    </label>
                    <select
                      id="location-state"
                      value={stateFilter}
                      onChange={(event) => {
                        view.update(
                          "state",
                          event.currentTarget.value as typeof stateFilter,
                        );
                      }}
                    >
                      <option value="active">
                        {t("locationScreen.active")}
                      </option>
                      <option value="retired">
                        {t("locationScreen.retired")}
                      </option>
                      <option value="all">{t("locationScreen.all")}</option>
                    </select>
                  </div>
                  <div className="field location-scope-filter">
                    <label htmlFor="location-scope">
                      {t("locationScreen.usageScope")}
                    </label>
                    <select
                      id="location-scope"
                      value={scopeFilter}
                      onChange={(event) => {
                        setScopeFilter(
                          event.currentTarget.value as typeof scopeFilter,
                        );
                      }}
                    >
                      <option value="all">
                        {t("locationScreen.allLocations")}
                      </option>
                      <option value="seed_lots">
                        {t("locationScreen.seeds")}
                      </option>
                      <option value="sowings">
                        {t("locationScreen.sowings")}
                      </option>
                      <option value="plants">
                        {t("locationScreen.plants")}
                      </option>
                      <option value="harvest_inventory">
                        {t("locationScreen.storedMaterial")}
                      </option>
                      <option value="vegetative_lots">
                        {t("locationScreen.vegetativeLots")}
                      </option>
                      <option value="propagation_attempts">
                        {t("locationScreen.rootingAttempts")}
                      </option>
                    </select>
                  </div>
                </>
              }
              activeFilters={[
                ...(stateFilter !== "all"
                  ? [
                      {
                        label: t("locationScreen.state"),
                        value:
                          stateFilter === "active"
                            ? t("locationScreen.active")
                            : t("locationScreen.retired"),
                        onRemove: () => {
                          view.update("state", "all");
                        },
                      },
                    ]
                  : []),
                ...(scopeFilter !== "all"
                  ? [
                      {
                        label: t("locationScreen.usageScope"),
                        value: {
                          seed_lots: t("locationScreen.seeds"),
                          sowings: t("locationScreen.sowings"),
                          plants: t("locationScreen.plants"),
                          harvest_inventory: t("locationScreen.storedMaterial"),
                          vegetative_lots: t("locationScreen.vegetativeLots"),
                          propagation_attempts: t(
                            "locationScreen.rootingAttempts",
                          ),
                        }[scopeFilter],
                        onRemove: () => {
                          setScopeFilter("all");
                        },
                      },
                    ]
                  : []),
              ]}
              actions={
                <ActionButton
                  icon="add"
                  type="button"
                  ref={creationTriggerRef}
                  aria-haspopup="dialog"
                  onClick={() => {
                    setCreateNameValue("");
                    setCreateParentId("");
                    setSave({ status: "idle" });
                    openCreation();
                  }}
                >
                  {t("locationScreen.newLocation")}
                </ActionButton>
              }
            />
          }
        />
      )}
      <div className={initialId ? "location-detail-layout" : "reference-split"}>
        {!initialId && (
          <div className="directory-column">
            <section
              aria-labelledby="location-directory-title"
              className="identity-directory"
            >
              <h3 className="sr-only" id="location-directory-title">
                {t("locationScreen.locationDirectory")}
              </h3>

              {directory.status === "ready" && (
                <DirectoryResults count={matching.length} />
              )}
              {directory.status === "loading" && (
                <p aria-live="polite" className="notice">
                  {t("locationScreen.loadingLocations")}
                </p>
              )}
              {directory.status === "error" && (
                <div className="notice notice--error" role="alert">
                  <p>{t("locationScreen.florabaseCouldNotLoadThe")}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setDirectory({ status: "loading" });
                      setAttempt((value) => value + 1);
                    }}
                  >
                    {t("locationScreen.retryDirectory")}
                  </button>
                </div>
              )}
              {directory.status === "ready" && locations.length === 0 && (
                <div className="empty-state">
                  <p>{t("locationScreen.noLocationsYet")}</p>
                </div>
              )}
              {locations.length > 0 && matching.length === 0 && (
                <p role="status" className="empty-state">
                  {t("locationScreen.noLocationsMatchThisSearch")}
                </p>
              )}
              {locations.length > 0 && matching.length > 0 && (
                <LocationTree
                  locations={shownLocations}
                  parentId={null}
                  selectedId={selectedId}
                  onSelect={(id) => {
                    setSelectedId(id);
                    window.location.hash = `#/locations/${id}`;
                    setEditing(false);
                    setSave({ status: "idle" });
                  }}
                  expanded={effectiveExpanded}
                  onToggle={(id) => {
                    if (autoExpandMatches) {
                      const wasOpen = effectiveExpanded.has(id);
                      setFilterExpansion((current) => {
                        const overrides = new Map(
                          current.key === filterKey
                            ? current.overrides
                            : undefined,
                        );
                        overrides.set(id, !wasOpen);
                        return { key: filterKey, overrides };
                      });
                    } else {
                      setExpanded((current) => {
                        const next = new Set(current);
                        if (next.has(id)) next.delete(id);
                        else next.add(id);
                        return next;
                      });
                    }
                  }}
                />
              )}
            </section>
          </div>
        )}
        {initialId && (
          <div className="record-detail-container" aria-live="polite">
            {selected ? (
              <DetailPage
                aria-label={t("locationScreen.locationDetail")}
                className="location-detail"
              >
                <Breadcrumbs
                  items={[
                    {
                      label: t("locationScreen.locations"),
                      href: "#/locations",
                    },
                    { label: selected.name },
                  ]}
                />
                <DetailHeader
                  label={
                    <SpecimenLabel
                      kind={t("locationScreen.location")}
                      name={t("locationScreen.locationOverview")}
                      rows={[
                        {
                          label: t("locationScreen.state"),
                          value: selected.retired_at
                            ? t("locationScreen.retired")
                            : t("locationScreen.active"),
                        },
                        {
                          label: t("locationScreen.parent"),
                          value: selected.parent_id ? (
                            <a href={`#/locations/${selected.parent_id}`}>
                              {
                                locations.find(
                                  (location) =>
                                    location.id === selected.parent_id,
                                )?.name
                              }
                            </a>
                          ) : (
                            t("locationScreen.rootLocation")
                          ),
                        },
                        {
                          label: t("locationScreen.children"),
                          value: locations.filter(
                            (location) => location.parent_id === selected.id,
                          ).length,
                        },
                      ]}
                    />
                  }
                  eyebrow={t("locationScreen.location")}
                  keyFacts={[
                    {
                      label: t("locationScreen.activePlantRecordsHere"),
                      value: String(
                        (selected.direct_usage.plants?.active ?? 0) +
                          (selected.direct_usage.plant_groups?.active ?? 0),
                      ),
                    },
                    {
                      label: t("locationScreen.activeSowingsHere"),
                      value: String(selected.direct_usage.sowings?.active ?? 0),
                    },
                    {
                      label: t("locationScreen.childLocations"),
                      value: String(
                        locations.filter(
                          (location) => location.parent_id === selected.id,
                        ).length,
                      ),
                    },
                  ]}
                  title={selected.name}
                  secondary={
                    selected.display_path !== selected.name ? (
                      <span className="record-path">
                        {selected.display_path}
                      </span>
                    ) : undefined
                  }
                  status={
                    <LifecycleStatus
                      state={selected.retired_at ? "retired" : "active"}
                    >
                      {selected.retired_at
                        ? t("locationScreen.retired")
                        : t("locationScreen.active")}
                    </LifecycleStatus>
                  }
                  primaryActions={
                    !selected.retired_at ? (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => {
                          setCreateParentId(selected.id);
                          setSave({ status: "idle" });
                          if (creationExpanded) createName.current?.focus();
                          else openCreation();
                        }}
                      >
                        {t("locationScreen.createChild")}
                      </button>
                    ) : undefined
                  }
                  secondaryActions={
                    !selected.retired_at ? (
                      <button
                        type="button"
                        className="button--secondary"
                        disabled={pending}
                        onClick={() => {
                          setCareResult(null);
                          setCareDialogForId(selected.id);
                        }}
                      >
                        {t("locationScreen.logCareForEverythingHere")}
                      </button>
                    ) : undefined
                  }
                  editLabel={t("locationScreen.editLocation")}
                  onEdit={() => {
                    setEditing(true);
                  }}
                  overflow={
                    <OverflowMenu
                      ariaLabel={t("locationScreen.moreLocationActions")}
                      triggerRef={moreTrigger}
                    >
                      <div className="overflow-actions">
                        <button
                          className="button--secondary"
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            void apply(
                              () =>
                                setLocationRetired(
                                  selected.id,
                                  !selected.retired_at,
                                  csrfToken,
                                  capability,
                                ),
                              (location) =>
                                location.retired_at
                                  ? t("locationScreen.wasRetired", {
                                      display_path: location.display_path,
                                    })
                                  : t("locationScreen.wasReactivated", {
                                      display_path: location.display_path,
                                    }),
                            )
                          }
                        >
                          {selected.retired_at
                            ? t("locationScreen.reactivateLocation")
                            : t("locationScreen.retireLocation")}
                        </button>
                        <button
                          className="button--danger"
                          type="button"
                          disabled={pending}
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteBlockers([]);
                            setConfirmingDelete(true);
                          }}
                        >
                          {t("locationScreen.deleteLocation")}
                        </button>
                      </div>
                    </OverflowMenu>
                  }
                />
                {selected.retired_at && (
                  <p className="record-empty">
                    {t("locationScreen.retiredLocationRemainsAvailableFor")}
                  </p>
                )}
                {careResult?.locationId === selected.id && (
                  <BulkCareSuccessNotice
                    result={careResult.response}
                    onDismiss={() => {
                      setCareResult(null);
                    }}
                  />
                )}
                <DetailTabs
                  tabs={[
                    { id: "overview", label: t("locationScreen.overview") },
                    {
                      id: "contents",
                      label: t("locationScreen.contents"),
                      count: recordKinds.reduce(
                        (sum, kind) =>
                          sum + (selected.direct_usage[kind]?.total ?? 0),
                        0,
                      ),
                    },
                  ]}
                  selected={detailTab}
                  onSelect={(next) => {
                    setDetailTab(next);
                    window.history.replaceState(
                      null,
                      "",
                      `#/locations/${selected.id}${next === "overview" ? "" : `?tab=${next}`}`,
                    );
                  }}
                />
                {detailTab === "overview" && (
                  <div
                    id="panel-overview"
                    role="tabpanel"
                    aria-labelledby="tab-overview"
                    className="detail-tab-panel"
                  >
                    <RecordOverview
                      facts={
                        <>
                          <section
                            className="record-section"
                            aria-labelledby="location-hierarchy-title"
                          >
                            <h4 id="location-hierarchy-title">
                              {t("locationScreen.hierarchy")}
                            </h4>
                            <dl className="record-facts">
                              <div>
                                <dt>{t("locationScreen.parent")}</dt>
                                <dd>
                                  {selected.parent_id ? (
                                    <a
                                      href={`#/locations/${selected.parent_id}`}
                                    >
                                      {locations.find(
                                        (location) =>
                                          location.id === selected.parent_id,
                                      )?.name ??
                                        t("locationScreen.parentLocation")}
                                    </a>
                                  ) : (
                                    t("locationScreen.rootLocation")
                                  )}
                                </dd>
                              </div>
                              <div>
                                <dt>{t("locationScreen.fullPath")}</dt>
                                <dd>{selected.display_path}</dd>
                              </div>
                            </dl>
                            <h5>
                              {t("locationScreen.childLocationsLength", {
                                length: String(
                                  locations.filter(
                                    (location) =>
                                      location.parent_id === selected.id,
                                  ).length,
                                ),
                              })}
                            </h5>
                            {locations.some(
                              (location) => location.parent_id === selected.id,
                            ) ? (
                              <ul className="record-link-list">
                                {locations
                                  .filter(
                                    (location) =>
                                      location.parent_id === selected.id,
                                  )
                                  .map((child) => (
                                    <li key={child.id}>
                                      <a href={`#/locations/${child.id}`}>
                                        {child.name}
                                      </a>
                                      <span className="record-list-meta">
                                        {child.usage_scopes
                                          .map((scope) => scopeLabels[scope])
                                          .join(" · ")}
                                        {child.retired_at
                                          ? t("locationScreen.retiredSuffix")
                                          : ""}
                                      </span>
                                    </li>
                                  ))}
                              </ul>
                            ) : (
                              <p className="record-empty">
                                {t("locationScreen.noChildLocations")}
                              </p>
                            )}
                          </section>
                          <section className="record-section location-enabled-scopes">
                            <h4>{t("locationScreen.enabledScopes")}</h4>
                            <p>
                              {selected.usage_scopes
                                .map((scope) => scopeLabels[scope])
                                .join(" · ")}
                            </p>
                            <p className="field-help">
                              {t(
                                "locationScreen.explicitAssignmentScopesScopesDo",
                              )}
                            </p>
                          </section>
                        </>
                      }
                      almanac={
                        <RecordAlmanac
                          kind="location"
                          id={selected.id}
                          current={!selected.retired_at}
                          recordedElsewhere={
                            <>
                              {t.rich(
                                "locationScreen.collectionRecordsPlacedHereAre",
                                {
                                  a: (chunks) => (
                                    <a
                                      href={`#/locations/${selected.id}?tab=contents`}
                                      onClick={(event) => {
                                        event.preventDefault();
                                        setDetailTab("contents");
                                        window.history.replaceState(
                                          null,
                                          "",
                                          `#/locations/${selected.id}?tab=contents`,
                                        );
                                      }}
                                    >
                                      {chunks}
                                    </a>
                                  ),
                                },
                              )}
                            </>
                          }
                        />
                      }
                    />
                  </div>
                )}
                {detailTab === "contents" && (
                  <div
                    id="panel-contents"
                    role="tabpanel"
                    aria-labelledby="tab-contents"
                    className="detail-tab-panel"
                  >
                    <CollectionUsage location={selected} />
                  </div>
                )}
              </DetailPage>
            ) : directory.status === "loading" ? (
              <DetailLoading
                eyebrow={t("locationScreen.location")}
                label={t("locationScreen.loadingLocationDetail")}
                parents={[
                  { label: t("locationScreen.locations"), href: "#/locations" },
                ]}
                className="location-detail"
                visual={false}
              />
            ) : (
              <div className="empty-state">
                {directory.status === "error" ? (
                  <div role="alert">
                    <h3>{t("locationScreen.couldNotLoadLocation")}</h3>
                    <button
                      type="button"
                      onClick={() => {
                        setDirectory({ status: "loading" });
                        setAttempt((value) => value + 1);
                      }}
                    >
                      {t("locationScreen.retryLocation")}
                    </button>
                  </div>
                ) : (
                  <h3>{t("locationScreen.locationNotFound")}</h3>
                )}
                <a href="#/locations">
                  {t("locationScreen.returnToLocations")}
                </a>
              </div>
            )}
          </div>
        )}
      </div>
      {selected && !selected.retired_at && careDialogForId === selected.id && (
        <BulkCareDialog
          targets={{
            mode: "location",
            locationId: selected.id,
            locationLabel: selected.display_path,
          }}
          onClose={() => {
            setCareDialogForId(null);
          }}
          onSuccess={(result) => {
            setCareDialogForId(null);
            setCareResult({ locationId: selected.id, response: result });
          }}
        />
      )}
      {editing && selected && (
        <TaskDialog
          title={t("locationScreen.editLocation")}
          dismissOnBackdrop
          onClose={() => {
            dismissEdit();
          }}
        >
          <form
            ref={editForm}
            className="location-edit-form"
            key={`${selected.id}-${selected.updated_at}`}
            onSubmit={submitUpdate}
          >
            <h4>{t("locationScreen.editLocation")}</h4>
            <div className="field">
              <FieldLabel required htmlFor="edit-location-name">
                {t("locationScreen.name")}
              </FieldLabel>
              <input
                id="edit-location-name"
                name="name"
                required
                maxLength={255}
                disabled={pending}
                defaultValue={selected.name}
              />
            </div>
            <ParentField
              id="edit-location-parent"
              locations={locations}
              selected={selected}
              disabled={pending}
            />
            <ScopeFields selected={selected} disabled={pending} />
            {save.status === "validation" && (
              <div
                className="notice notice--error"
                role="alert"
                ref={feedback}
                tabIndex={-1}
              >
                <h4>{t("locationScreen.checkTheLocation")}</h4>
                <ul>
                  {save.messages.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              </div>
            )}
            {save.status === "error" && (
              <div
                className="notice notice--error"
                role="alert"
                ref={feedback}
                tabIndex={-1}
              >
                {save.message}
              </div>
            )}
            <div className="actions">
              <button type="submit" disabled={pending}>
                {t("locationScreen.saveLocation")}
              </button>
              <button
                className="button--secondary"
                type="button"
                disabled={pending}
                onClick={() => {
                  dismissEdit();
                }}
              >
                {t("locationScreen.cancel")}
              </button>
            </div>
          </form>
        </TaskDialog>
      )}
      {confirmingDelete && selected && (
        <ConfirmDialog
          title={t("locationScreen.deleteLocation")}
          description={t("locationScreen.deleteThisCannotBeUndone", {
            display_path: selected.display_path,
          })}
          confirmLabel={t("locationScreen.deleteLocation")}
          pendingLabel={t("locationScreen.deleting")}
          cancelLabel={t("locationScreen.cancel")}
          pending={pending}
          error={deleteError}
          blockers={deleteBlockers}
          returnFocusTo={moreTrigger}
          onConfirm={() => {
            void removeSelected();
          }}
          onClose={() => {
            setConfirmingDelete(false);
          }}
        />
      )}
      {creationExpanded && (
        <TaskDialog
          title={
            createParentId
              ? t("locationScreen.newChildLocation")
              : t("locationScreen.newLocation")
          }
          onClose={dismissCreate}
        >
          <div ref={creationPanelRef}>
            <form
              ref={createForm}
              className="identity-form"
              aria-busy={pending}
              onSubmit={submitCreate}
            >
              <h3>{t("locationScreen.createALocation")}</h3>
              <div className="field">
                <FieldLabel required htmlFor="new-location-name">
                  {t("locationScreen.name")}
                </FieldLabel>
                <input
                  id="new-location-name"
                  name="name"
                  required
                  maxLength={255}
                  disabled={pending}
                  ref={createName}
                  value={createNameValue}
                  onChange={(event) => {
                    setCreateNameValue(event.currentTarget.value);
                  }}
                />
              </div>
              <ParentField
                id="new-location-parent"
                locations={locations.filter((location) => !location.retired_at)}
                value={createParentId}
                disabled={pending}
                onChange={setCreateParentId}
              />
              <ScopeFields disabled={pending} />
              {save.status === "validation" && (
                <div
                  className="notice notice--error"
                  role="alert"
                  ref={feedback}
                  tabIndex={-1}
                >
                  <h4>{t("locationScreen.checkTheLocation")}</h4>
                  <ul>
                    {save.messages.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                </div>
              )}
              {save.status === "error" && (
                <div
                  className="notice notice--error"
                  role="alert"
                  ref={feedback}
                  tabIndex={-1}
                >
                  {save.message}
                </div>
              )}
              <div className="actions">
                <button type="submit" disabled={pending}>
                  {pending
                    ? t("locationScreen.savingLocation")
                    : t("locationScreen.createLocation")}
                </button>
                <button
                  type="button"
                  className="button--secondary"
                  disabled={pending}
                  onClick={dismissCreate}
                >
                  {t("locationScreen.cancel")}
                </button>
              </div>
            </form>
          </div>
        </TaskDialog>
      )}
      <div aria-live="polite">
        {save.status === "saving" && (
          <p className="notice">{t("locationScreen.savingTheLocation")}</p>
        )}
        {save.status === "success" && (
          <p className="notice notice--success">{save.message}</p>
        )}
        {!creationExpanded && !editing && save.status === "validation" && (
          <div
            className="notice notice--error"
            role="alert"
            ref={feedback}
            tabIndex={-1}
          >
            <h3>{t("locationScreen.checkTheLocation")}</h3>
            <ul>
              {save.messages.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        )}
        {!creationExpanded && !editing && save.status === "error" && (
          <div
            className="notice notice--error"
            role="alert"
            ref={feedback}
            tabIndex={-1}
          >
            <p>{save.message}</p>
          </div>
        )}
      </div>
    </section>
  );
}
