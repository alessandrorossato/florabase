import { WriteOnly } from "../components/WriteOnly";
import { isLeavingPage } from "../shell/shownPage";
import { DirectorySkeleton, LoadingRegion } from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { keepAfterFailedRead } from "../components/async/asyncState";
import { PageFrame } from "../components/PageFrame";
import { RecordNotFound } from "../components/RecordNotFound";
import { HierarchyRow } from "../components/HierarchyRow";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import { ActionButton } from "../components/Action";
import { EmptyState, LifecycleStatus } from "../components/WorkspaceUI";
import { isPlainLinkClick } from "../components/recordNavigation";
import { useEditRoute } from "../components/useEditRoute";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import { componentsCatalog } from "../i18n/catalogs/components";
import { DirectoryResults } from "../components/DirectoryResults";
import { DirectoryTools } from "../components/DirectoryTools";
import { Field, FieldGroup } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import "../components/hierarchy.css";
import { Icon } from "../components/Icon";
import "../components/collection-directory.css";
import "../components/collection-visual.css";
import "../harvests/collection-visual.css";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { ReferencePicker } from "../seed-lots/ReferencePicker";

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
import { DetailLoading } from "../components/CollectionUI";
import { FactsList, RecordFrame, replaceTabInHash } from "../components/detail";
import { RecordAlmanac } from "../timeline/RecordAlmanac";
import { DirectorySearch } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { useCreationDisclosure } from "../components/useCreationDisclosure";
import { BulkCareDialog, BulkCareSuccessNotice } from "../bulk/BulkCare";
import type { CareResult } from "../bulk/careApi";
import { useLookOnly } from "../components/lookOnly";
import { useActionSaver } from "../offline-actions/useActions";
import {
  createLocation,
  deleteLocation,
  listLocations,
  locationErrorSpec,
  locationDeleteBlockers,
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
const tComponents = getT(componentsCatalog);

type DirectoryState =
  | { status: "loading" }
  | { status: "ready"; locations: LocationResponse[]; failures?: number }
  | { status: "error" };
type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "success"; message: string }
  | { status: "error"; errors: FormError[] };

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

function scopeErrors(form: HTMLFormElement): FormError[] {
  return new FormData(form).has("usage_scopes")
    ? []
    : [
        {
          field: "usage_scopes",
          message: t("locationScreen.chooseAtLeastOneUse"),
        },
      ];
}

function ScopeFields({
  selected,
  disabled,
}: {
  selected?: LocationResponse;
  disabled: boolean;
}) {
  const selectedScopes = selected ? scopesOf(selected) : allScopes;
  return (
    <FieldGroup
      name="usage_scopes"
      label={t("locationScreen.usedFor")}
      help={t("locationScreen.chooseAtLeastOneScopes")}
      required
      className="scope-fields"
    >
      {allScopes.map((scope) => (
        <label key={scope}>
          <input
            type="checkbox"
            name="usage_scopes"
            value={scope}
            disabled={disabled}
            defaultChecked={selectedScopes.includes(scope)}
          />{" "}
          {scopeLabels[scope]}
        </label>
      ))}
    </FieldGroup>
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
          fieldName="parent_id"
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
                <a
                  href={`#/locations/${location.id}`}
                  className="identity-list-item location-directory-row ui-hierarchy-record"
                  title={location.display_path}
                  onClick={(event) => {
                    if (!isPlainLinkClick(event)) return;
                    event.preventDefault();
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
                </a>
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

function isLocationEditHash(hash: string) {
  const [pathname, query = ""] = hash.replace(/^#/, "").split("?", 2);
  const params = new URLSearchParams(query);
  return (
    params.get("tab") === "edit" ||
    params.get("action") === "edit" ||
    /^\/locations\/[^/]+\/edit$/.test(pathname)
  );
}

export function LocationScreen({
  initialId,
  initialEdit = false,
  startCreating = false,
}: {
  initialId?: string;
  initialEdit?: boolean;
  startCreating?: boolean;
} = {}) {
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
      (initialEdit || isLocationEditHash(window.location.hash)),
  );
  const lookOnly = useLookOnly();
  const canQueue = useActionSaver() !== null;
  const [careDialogForId, setCareDialogForId] = useState<string | null>(null);
  const [careResult, setCareResult] = useState<{
    locationId: string;
    response: CareResult;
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
      if (isLeavingPage()) return;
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
  const errors = save.status === "error" ? save.errors : undefined;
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
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("locationScreen.discardUnsavedLocationChanges"),
  });
  function dismissCreate() {
    if (pending) return;
    const isDirty = Boolean(
      createForm.current &&
      JSON.stringify(payloadFrom(createForm.current)) !==
        createBaseline.current,
    );
    unsavedGuard.confirm(isDirty, () => {
      setCreateNameValue("");
      setCreateParentId("");
      setSave({ status: "idle" });
      closeCreation({ returnFocus: false });
    });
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
        else setDirectory(keepAfterFailedRead);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, attempt]);

  useEffect(() => {
    if (save.status === "error") feedback.current?.focus();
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

  const isEditDirty = () => {
    if (!selected || !editForm.current) return false;
    const payload = payloadFrom(editForm.current);
    return (
      payload.name !== selected.name ||
      (payload.parent_id ?? "") !== (selected.parent_id ?? "") ||
      [...(payload.usage_scopes ?? [])].sort().join(",") !==
        [...selected.usage_scopes].sort().join(",")
    );
  };
  const edit = useEditRoute({
    canClose: () => !pending,
    isDirty: isEditDirty,
    requestDiscard: (proceed, cancel) => {
      unsavedGuard.confirm(true, proceed, { onCancel: cancel });
    },
    onDismiss: () => {
      setEditing(false);
    },
    routeIsEdit: editing && Boolean(selected),
    detailHash: selected ? `#/locations/${selected.id}` : undefined,
  });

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
      if (editing) edit.close(true);
      else setEditing(false);
      setSave({ status: "success", message: success(location) });
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setSave({ status: "idle" });
      } else if (error instanceof ApiError && error.status === 401) {
        setSave({ status: "idle" });
        sessionExpired();
      } else
        setSave({
          status: "error",
          errors: formErrorsFrom(error, locationErrorSpec),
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
          formErrorsFrom(error, {
            ...locationErrorSpec,
            fallback: t("locationScreen.thisLocationCannotBeDeleted"),
          })
            .map(({ message }) => message)
            .join(" "),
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
    const found = collectErrors(form, scopeErrors(form));
    if (found.length) {
      setSave({ status: "error", errors: found });
      return;
    }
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
    edit.close();
  }

  function submitUpdate(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (!selected || pending) return;
    const found = collectErrors(event.currentTarget, [
      ...(new FormData(event.currentTarget).get("parent_choice")
        ? []
        : [
            {
              field: "parent_id",
              message: t("locationScreen.chooseAParentLocationOr"),
            },
          ]),
      ...scopeErrors(event.currentTarget),
    ]);
    if (found.length) {
      setSave({
        status: "error",
        errors: found,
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
        <PageFrame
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
                <SavedViews surface="locations" state={view.savedState} />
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
                <WriteOnly>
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
                </WriteOnly>
              }
            />
          }
        />
      )}
      {directory.status === "ready" && directory.failures && (
        <StaleNotice
          failures={directory.failures}
          onRetry={() => {
            setAttempt((value) => value + 1);
          }}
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
                <LoadingRegion label={t("locationScreen.loadingLocations")}>
                  <DirectorySkeleton view="tree" results="line" />
                </LoadingRegion>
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
                <EmptyState
                  action={{
                    label: t("locationScreen.addFirstLocation"),
                    writes: true,
                    variant: "primary",
                    onClick: () => {
                      setCreateNameValue("");
                      setCreateParentId("");
                      setSave({ status: "idle" });
                      openCreation();
                    },
                  }}
                >
                  {t("locationScreen.noLocationsYet")}
                </EmptyState>
              )}
              {locations.length > 0 && matching.length === 0 && (
                <EmptyState
                  role="status"
                  action={{
                    label: tComponents("workspaceUI.clearSearchAndFilters"),
                    onClick: () => {
                      view.replace({
                        ...view.state,
                        q: "",
                        state: "all",
                        scope: "all",
                      });
                    },
                  }}
                >
                  {t("locationScreen.noLocationsMatchThisSearch")}
                </EmptyState>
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
              <article
                aria-label={t("locationScreen.locationDetail")}
                className="collection-detail ui-detail-page location-detail record-detail-shell"
              >
                <RecordFrame
                  breadcrumbs={[
                    {
                      label: t("locationScreen.locations"),
                      href: "#/locations",
                    },
                    { label: selected.name },
                  ]}
                  kindLabel={t("locationScreen.location")}
                  title={selected.name}
                  subtitle={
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
                  primaryAction={
                    !selected.retired_at ? (
                      <button
                        className="button--primary"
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
                  onEdit={(trigger) => {
                    moreTrigger.current = trigger;
                    setEditing(true);
                    edit.open(`#/locations/${selected.id}?tab=edit`);
                  }}
                  editLabel={t("locationScreen.editLocation")}
                  actions={[
                    ...(!selected.retired_at
                      ? [
                          {
                            id: "care",
                            label: t("locationScreen.logCareForEverythingHere"),
                            disabled: pending,
                            onSelect: () => {
                              setCareResult(null);
                              setCareDialogForId(selected.id);
                            },
                          },
                        ]
                      : []),
                    {
                      id: "retire",
                      label: selected.retired_at
                        ? t("locationScreen.reactivateLocation")
                        : t("locationScreen.retireLocation"),
                      disabled: pending,
                      onSelect: () => {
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
                        );
                      },
                    },
                  ]}
                  deleteAction={{
                    id: "delete",
                    label: t("locationScreen.deleteLocation"),
                    danger: true,
                    disabled: pending,
                    onSelect: (trigger) => {
                      moreTrigger.current = trigger;
                      setDeleteError(null);
                      setDeleteBlockers([]);
                      setConfirmingDelete(true);
                    },
                  }}
                  stats={[
                    {
                      id: "plants",
                      label: t("locationScreen.activePlantRecordsHere"),
                      value: String(
                        (selected.direct_usage.plants?.active ?? 0) +
                          (selected.direct_usage.plant_groups?.active ?? 0),
                      ),
                      onClick: () => {
                        setDetailTab("contents");
                        replaceTabInHash("contents", "overview");
                      },
                    },
                    {
                      id: "sowings",
                      label: t("locationScreen.activeSowingsHere"),
                      value: String(selected.direct_usage.sowings?.active ?? 0),
                      onClick: () => {
                        setDetailTab("contents");
                        replaceTabInHash("contents", "overview");
                      },
                    },
                    {
                      id: "children",
                      label: t("locationScreen.childLocations"),
                      value: String(
                        locations.filter(
                          (location) => location.parent_id === selected.id,
                        ).length,
                      ),
                    },
                  ]}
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
                  activeTab={detailTab}
                  onSelectTab={setDetailTab}
                />
                {selected.retired_at && (
                  <p className="record-empty">
                    {t("locationScreen.retiredLocationRemainsAvailableFor")}
                  </p>
                )}
                {lookOnly && canQueue && !selected.retired_at && (
                  <button
                    type="button"
                    className="button--secondary"
                    onClick={() => {
                      setCareResult(null);
                      setCareDialogForId(selected.id);
                    }}
                  >
                    {t("locationScreen.logCareForEverythingHere")}
                  </button>
                )}
                {careResult?.locationId === selected.id && (
                  <BulkCareSuccessNotice
                    result={careResult.response}
                    onDismiss={() => {
                      setCareResult(null);
                    }}
                  />
                )}
                {detailTab === "overview" && (
                  <div
                    id="panel-overview"
                    role="tabpanel"
                    aria-labelledby="tab-overview"
                    className="detail-tab-panel record-overview-grid"
                  >
                    <div>
                      <FactsList
                        headingId="location-hierarchy-title"
                        rows={[
                          {
                            id: "state",
                            label: t("locationScreen.state"),
                            value: selected.retired_at
                              ? t("locationScreen.retired")
                              : t("locationScreen.active"),
                          },
                          {
                            id: "parent",
                            label: t("locationScreen.parent"),
                            value: selected.parent_id ? (
                              <a href={`#/locations/${selected.parent_id}`}>
                                {locations.find(
                                  (location) =>
                                    location.id === selected.parent_id,
                                )?.name ?? t("locationScreen.parentLocation")}
                              </a>
                            ) : (
                              t("locationScreen.rootLocation")
                            ),
                          },
                          {
                            id: "full-path",
                            label: t("locationScreen.fullPath"),
                            value: selected.display_path,
                          },
                          {
                            id: "scopes",
                            label: t("locationScreen.enabledScopes"),
                            value: (
                              <>
                                <span>
                                  {selected.usage_scopes
                                    .map((scope) => scopeLabels[scope])
                                    .join(" · ")}
                                </span>
                                <span
                                  className="field-help"
                                  style={{ display: "block" }}
                                >
                                  {t(
                                    "locationScreen.explicitAssignmentScopesScopesDo",
                                  )}
                                </span>
                              </>
                            ),
                          },
                        ]}
                      />
                      <section className="facts-section">
                        <h2 className="facts-section__heading">
                          {t("locationScreen.childLocationsLength", {
                            length: String(
                              locations.filter(
                                (location) =>
                                  location.parent_id === selected.id,
                              ).length,
                            ),
                          })}
                        </h2>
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
                                    {child.usage_scopes.length > 0 &&
                                    child.retired_at
                                      ? " · "
                                      : ""}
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
                    </div>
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
                                    replaceTabInHash("contents", "overview");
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
              </article>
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
            ) : directory.status === "error" ? (
              <div className="empty-state">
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
                <a href="#/locations">
                  {t("locationScreen.returnToLocations")}
                </a>
              </div>
            ) : (
              <RecordNotFound
                kind="location"
                directoryHref="#/locations"
                directoryLabel={t("locationScreen.locations")}
              />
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
          returnFocusTo={moreTrigger}
          dismissOnBackdrop
          onClose={() => {
            dismissEdit();
          }}
        >
          <FormLayout
            formRef={editForm}
            className="location-edit-form"
            key={`${selected.id}-${selected.updated_at}`}
            onSubmit={submitUpdate}
            errors={errors}
            pending={pending}
            submit={
              <button type="submit" disabled={pending}>
                {t("locationScreen.saveLocation")}
              </button>
            }
            cancel={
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
            }
            header={<h4>{t("locationScreen.editLocation")}</h4>}
          >
            <Field
              name="name"
              id="edit-location-name"
              label={t("locationScreen.name")}
              required
            >
              {(control) => (
                <input
                  {...control}
                  maxLength={255}
                  disabled={pending}
                  defaultValue={selected.name}
                />
              )}
            </Field>
            <ParentField
              id="edit-location-parent"
              locations={locations}
              selected={selected}
              disabled={pending}
            />
            <ScopeFields selected={selected} disabled={pending} />
          </FormLayout>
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
          dismissOnBackdrop
          onClose={dismissCreate}
        >
          <div ref={creationPanelRef}>
            <FormLayout
              formRef={createForm}
              className="identity-form"
              onSubmit={submitCreate}
              errors={errors}
              pending={pending}
              submit={
                <button type="submit" disabled={pending}>
                  {pending
                    ? t("locationScreen.savingLocation")
                    : t("locationScreen.createLocation")}
                </button>
              }
              cancel={
                <button
                  type="button"
                  className="button--secondary"
                  disabled={pending}
                  onClick={dismissCreate}
                >
                  {t("locationScreen.cancel")}
                </button>
              }
              header={<h3>{t("locationScreen.createALocation")}</h3>}
            >
              <Field
                name="name"
                id="new-location-name"
                label={t("locationScreen.name")}
                required
              >
                {(control) => (
                  <input
                    {...control}
                    maxLength={255}
                    disabled={pending}
                    ref={createName}
                    value={createNameValue}
                    onChange={(event) => {
                      setCreateNameValue(event.currentTarget.value);
                    }}
                  />
                )}
              </Field>
              <ParentField
                id="new-location-parent"
                locations={locations.filter((location) => !location.retired_at)}
                value={createParentId}
                disabled={pending}
                onChange={setCreateParentId}
              />
              <ScopeFields disabled={pending} />
            </FormLayout>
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
        {!creationExpanded && !editing && save.status === "error" && (
          <div
            className="notice notice--error"
            role="alert"
            ref={feedback}
            tabIndex={-1}
          >
            <p>{save.errors.map(({ message }) => message).join(" ")}</p>
          </div>
        )}
      </div>
      {unsavedGuard.dialog}
    </section>
  );
}
