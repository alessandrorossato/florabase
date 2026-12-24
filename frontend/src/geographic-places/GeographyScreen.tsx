import { WriteOnly } from "../components/WriteOnly";
import { isLeavingPage } from "../shell/shownPage";
import { DirectorySkeleton, LoadingRegion } from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { keepAfterFailedRead } from "../components/async/asyncState";
import { HierarchyRow } from "../components/HierarchyRow";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  useCallback,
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
import { Field } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import "../components/hierarchy.css";
import { Icon } from "../components/Icon";
import "../geography/geography.css";
import { RecordFrame } from "../components/detail";
import { PageFrame } from "../components/PageFrame";
import { geographyPageMeta } from "../geography/routes";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { DetailLoading, DetailSummary } from "../components/CollectionUI";
import { DirectorySearch } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { useCreationDisclosure } from "../components/useCreationDisclosure";
import { ProvenanceSiteManager } from "../provenance-sites/ProvenanceSiteManager";
import {
  createGeographicPlace,
  deleteGeographicPlace,
  geographyErrorSpec,
  listGeographicPlaces,
  setGeographicPlaceRetired,
  updateGeographicPlace,
  type GeographicPlaceResponse,
} from "./api";
import { getT } from "../i18n";
import { geographicPlacesCatalog } from "../i18n/catalogs/geographicPlaces";
const t = getT(geographicPlacesCatalog);
const tComponents = getT(componentsCatalog);

type DirectoryState =
  | { status: "loading" }
  | { status: "ready"; places: GeographicPlaceResponse[]; failures?: number }
  | { status: "error" };
type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "success"; message: string }
  | { status: "error"; errors: FormError[] };

function ParentPlacePicker({
  initial,
  options,
  disabled,
}: {
  initial: string;
  options: { id: string; display_path: string }[];
  disabled: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <ReferencePicker
      id="edit-geographic-place-parent"
      name="parent_id"
      label={t("geographyScreen.parentGeographicPlace")}
      required
      help={t("geographyScreen.thisPlaceAndItsDescendants")}
      disabled={disabled}
      choices={options.map((place) => ({
        id: place.id,
        label: place.display_path,
      }))}
      value={value}
      onChange={setValue}
    />
  );
}

function formString(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}

function placeTypeLabel(
  type: GeographicPlaceResponse["place_type"],
  kind: GeographicPlaceResponse["place_kind"],
): string {
  switch (type) {
    case "city_town":
      return t("geographyScreen.cityOrTown");
    case "locality":
      return t("geographyScreen.locality");
    case "other_named_area":
      return t("geographyScreen.otherNamedArea");
    default:
      return kind === "canonical"
        ? t("geographyScreen.canonicalCldrPlace")
        : t("geographyScreen.localPlace");
  }
}

function descendantsOf(id: string, places: GeographicPlaceResponse[]) {
  const descendants = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const place of places) {
      if (
        place.parent_id &&
        (place.parent_id === id || descendants.has(place.parent_id)) &&
        !descendants.has(place.id)
      ) {
        descendants.add(place.id);
        changed = true;
      }
    }
  }
  return descendants;
}

/** Everything linked to the place itself, and to it with every place beneath it. */
function linkedCounts(place: GeographicPlaceResponse) {
  return {
    here:
      place.direct_usage_count +
      place.provenance_site_count +
      place.native_range_count +
      place.supplier_count,
    total:
      place.subtree_direct_usage_count +
      place.subtree_provenance_site_count +
      place.subtree_native_range_count +
      place.subtree_supplier_count,
  };
}

function PlaceCount({ place }: { place: GeographicPlaceResponse }) {
  const { here, total } = linkedCounts(place);
  if (total === 0)
    return (
      <span className="geography-row-count geography-row-count--empty">
        {t("geographyScreen.nothingYet")}
      </span>
    );
  return (
    <span className="geography-row-count">
      <span className="sr-only">
        {t("geographyScreen.linkedItems", { count: total })}
        {here !== total && `, ${t("geographyScreen.directlyHere", { here })}`}
      </span>
      <span aria-hidden="true">
        <strong>{total}</strong>
        {here !== total && ` · ${t("geographyScreen.here", { here })}`}
      </span>
    </span>
  );
}

/** "22 · 19 here": the total with the places beneath, then the place's own when it differs. */
function subtreeValue(total: number, here: number): string | number {
  return total === here
    ? total
    : `${String(total)} · ${t("geographyScreen.here", { here })}`;
}

const codeTypeLabels: Record<string, string> = {
  un_m49: "UN M49",
  iso_3166_1_alpha_2: "ISO 3166-1",
};

function PlaceButton({
  place,
  selectedId,
  onSelect,
  showPath = false,
}: {
  place: GeographicPlaceResponse;
  showPath?: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <HierarchyRow selected={selectedId === place.id}>
      <a
        href={`#/geography/places?place=${place.id}`}
        className="identity-list-item geography-directory-row ui-hierarchy-record"
        onClick={(event) => {
          if (!isPlainLinkClick(event)) return;
          event.preventDefault();
          onSelect(place.id);
        }}
      >
        <span className="geography-row-title">
          <strong>{place.name}</strong>
          {place.place_kind === "custom" && (
            <span className="record-state">{t("geographyScreen.local")}</span>
          )}
          {place.retired_at && <LifecycleStatus state="retired" />}
          <PlaceCount place={place} />
        </span>
        {showPath && <small>{place.display_path}</small>}
      </a>
    </HierarchyRow>
  );
}

function PlaceTree({
  places,
  parentId,
  selectedId,
  onSelect,
  expanded,
  onToggle,
  depth = 0,
}: {
  places: GeographicPlaceResponse[];
  parentId: string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  depth?: number;
}) {
  const children = places.filter((place) => place.parent_id === parentId);
  if (children.length === 0) return null;
  return (
    <ul
      tabIndex={parentId ? undefined : 0}
      className={
        parentId
          ? `location-tree location-tree--nested${depth >= 3 ? " location-tree--compact-depth" : ""}`
          : "location-tree"
      }
    >
      {children.map((place) => {
        const hasChildren = places.some((item) => item.parent_id === place.id);
        return (
          <li key={place.id}>
            <div className="location-tree-node">
              {hasChildren ? (
                <button
                  type="button"
                  className="location-tree-toggle"
                  aria-label={`${expanded.has(place.id) ? t("geographyScreen.collapse") : t("geographyScreen.expand")} ${place.name}`}
                  aria-expanded={expanded.has(place.id)}
                  onClick={() => {
                    onToggle(place.id);
                  }}
                >
                  <Icon name="chevron-down" />
                </button>
              ) : (
                <span className="location-tree-spacer" aria-hidden="true" />
              )}
              <PlaceButton
                place={place}
                selectedId={selectedId}
                onSelect={onSelect}
              />
            </div>
            {expanded.has(place.id) && (
              <PlaceTree
                places={places}
                parentId={place.id}
                depth={depth + 1}
                selectedId={selectedId}
                onSelect={onSelect}
                expanded={expanded}
                onToggle={onToggle}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function GeographyScreen({
  initialSiteId,
  initialPlaceId,
  startCreating = false,
}: {
  initialSiteId?: string;
  initialPlaceId?: string;
  startCreating?: boolean;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [directory, setDirectory] = useState<DirectoryState>({
    status: "loading",
  });
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialPlaceId ?? null,
  );
  // Keep URL listeners mounted while App handles the same hash navigation.
  const clearSelection = useCallback(() => {
    setSelectedId(null);
  }, []);
  const initialView = useMemo(
    () => ({ mode: initialSiteId ? ("sites" as const) : ("places" as const) }),
    [initialSiteId],
  );
  const view = useDirectoryView("geography", clearSelection, initialView);
  const filter = view.state.q;
  const setFilter = (value: string) => {
    view.update("q", value);
  };
  const mode = view.state.mode;
  const updateView = view.update;
  const setMode = useCallback(
    (value: "places" | "sites" | "map") => {
      updateView("mode", value);
    },
    [updateView],
  );

  const [createName, setCreateName] = useState("");
  const [createParentId, setCreateParentId] = useState("");
  const [createType, setCreateType] = useState<
    "city_town" | "locality" | "other_named_area"
  >("other_named_area");
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  const readPlaceEditHash = () => {
    const params = new URLSearchParams(
      window.location.hash.split("?", 2)[1] ?? "",
    );
    return params.get("tab") === "edit" || params.get("action") === "edit";
  };
  const [editing, setEditing] = useState(
    Boolean(initialPlaceId) && readPlaceEditHash(),
  );
  const editForm = useRef<HTMLFormElement>(null);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("geographyScreen.discardUnsavedLocalPlaceChanges"),
  });
  useEffect(() => {
    const syncEditRoute = () => {
      if (isLeavingPage()) return;
      const params = new URLSearchParams(
        window.location.hash.split("?", 2)[1] ?? "",
      );
      const placeId = params.get("place");
      const wantsEdit =
        params.get("tab") === "edit" || params.get("action") === "edit";
      if (placeId && wantsEdit) {
        setSelectedId(placeId);
        setEditing(true);
      } else if (!wantsEdit) {
        setEditing(false);
      }
    };
    window.addEventListener("hashchange", syncEditRoute);
    window.addEventListener("popstate", syncEditRoute);
    return () => {
      window.removeEventListener("hashchange", syncEditRoute);
      window.removeEventListener("popstate", syncEditRoute);
    };
  }, []);
  const [siteCreating, setSiteCreating] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const initialExpansionApplied = useRef(false);
  const createNameInput = useRef<HTMLInputElement>(null);
  const createInitialParent = useRef("");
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
    setMode("places");
    createInitialParent.current = "";
    setCreateType("other_named_area");
    setCreateName("");
    setCreateParentId("");
    setSave({ status: "idle" });
    openCreation();
  }, [directory.status, openCreation, setMode, startCreating]);
  const pending = save.status === "saving";
  const errors = save.status === "error" ? save.errors : undefined;

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listGeographicPlaces(capability, controller.signal)
      .then((places) => {
        setDirectory({ status: "ready", places });
        if (!initialExpansionApplied.current) {
          initialExpansionApplied.current = true;
          const initial = new Set(
            places
              .filter(
                (place) =>
                  place.place_kind === "canonical" &&
                  place.source_code === "001" &&
                  place.parent_id === null,
              )
              .map((place) => place.id),
          );
          const byId = new Map(places.map((place) => [place.id, place]));
          let parent = initialPlaceId
            ? byId.get(initialPlaceId)?.parent_id
            : null;
          while (parent) {
            initial.add(parent);
            parent = byId.get(parent)?.parent_id ?? null;
          }
          setExpanded(initial);
        }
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
  }, [authorized, capability, sessionExpired, attempt, initialPlaceId]);

  useEffect(() => {
    if (save.status === "error") feedback.current?.focus();
  }, [save]);

  const places = useMemo(
    () => (directory.status === "ready" ? directory.places : []),
    [directory],
  );
  const selected = places.find((place) => place.id === selectedId) ?? null;
  const matches = filter.trim()
    ? places.filter((place) =>
        [place.display_path, place.source_code].some((value) =>
          value
            ?.toLocaleLowerCase()
            .includes(filter.trim().toLocaleLowerCase()),
        ),
      )
    : places;

  const isEditDirty = () => {
    if (!selected || !editForm.current) return false;
    const data = new FormData(editForm.current);
    const nameVal = data.get("name");
    const typeVal = data.get("place_type");
    const parentVal = data.get("parent_id");
    return (
      (typeof nameVal === "string" ? nameVal : "") !== selected.name ||
      (typeof typeVal === "string" ? typeVal : "") !==
        (selected.place_type ?? "other_named_area") ||
      (typeof parentVal === "string" ? parentVal : "") !==
        (selected.parent_id ?? "")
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
    routeIsEdit: editing && selected?.place_kind === "custom",
    detailHash: selected
      ? `#/geography/places?place=${selected.id}`
      : undefined,
  });

  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);

  async function apply(
    action: () => Promise<GeographicPlaceResponse>,
    message: (place: GeographicPlaceResponse) => string,
  ) {
    if (!csrfToken) return;
    setSave({ status: "saving" });
    try {
      const place = await action();
      const refreshed = await listGeographicPlaces(capability);
      setDirectory({ status: "ready", places: refreshed });
      setExpanded((current) => {
        const next = new Set(current);
        const byId = new Map(refreshed.map((item) => [item.id, item]));
        let parentId = place.parent_id;
        while (parentId) {
          next.add(parentId);
          parentId = byId.get(parentId)?.parent_id ?? null;
        }
        return next;
      });
      setSelectedId(place.id);
      if (editing) edit.close(true);
      else setEditing(false);
      setSave({ status: "success", message: message(place) });
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        setSave({ status: "idle" });
        sessionExpired();
      } else
        setSave({
          status: "error",
          errors: formErrorsFrom(error, geographyErrorSpec),
        });
    }
  }

  function selectPlace(id: string) {
    setSelectedId(id);
    window.location.hash = `#/geography/places?place=${id}`;
    setExpanded((current) => {
      const next = new Set(current);
      const byId = new Map(places.map((place) => [place.id, place]));
      let parent = byId.get(id)?.parent_id;
      while (parent) {
        next.add(parent);
        parent = byId.get(parent)?.parent_id;
      }
      return next;
    });
    setEditing(false);
    setSave({ status: "idle" });
  }

  function beginCreate(parentId = "") {
    createInitialParent.current = parentId;
    setCreateName("");
    setCreateParentId(parentId);
    setCreateType("other_named_area");
    setSave({ status: "idle" });
    openCreation();
  }

  function dismissCreate() {
    if (pending) return;
    const dirty =
      createName !== "" ||
      createParentId !== createInitialParent.current ||
      createType !== "other_named_area";
    unsavedGuard.confirm(dirty, () => {
      setCreateName("");
      setCreateParentId("");
      setCreateType("other_named_area");
      setSave({ status: "idle" });
      closeCreation({ returnFocus: false });
    });
  }

  function submitCreate(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (pending) return;
    const found = collectErrors(event.currentTarget);
    if (found.length) {
      setSave({ status: "error", errors: found });
      return;
    }
    void apply(
      () =>
        createGeographicPlace(
          {
            name: createName,
            parent_id: createParentId,
            place_type: createType,
          },
          csrfToken,
          capability,
        ),
      (place) => {
        setCreateName("");
        setCreateParentId("");
        closeCreation({ returnFocus: false });
        window.location.hash = `#/geography/places?place=${place.id}`;
        return t("geographyScreen.wasCreatedAndSelected", {
          display_path: place.display_path,
        });
      },
    );
  }

  function submitUpdate(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (selected?.place_kind !== "custom" || pending) return;
    const found = collectErrors(event.currentTarget);
    if (found.length) {
      setSave({ status: "error", errors: found });
      return;
    }
    const data = new FormData(event.currentTarget);
    void apply(
      () =>
        updateGeographicPlace(
          selected.id,
          {
            name: formString(data, "name"),
            parent_id: formString(data, "parent_id"),
            place_type: formString(data, "place_type") as
              "city_town" | "locality" | "other_named_area",
          },
          csrfToken,
          capability,
        ),
      (place) =>
        t("geographyScreen.wasUpdated", { display_path: place.display_path }),
    );
  }

  const excluded = selected
    ? new Set([selected.id, ...descendantsOf(selected.id, places)])
    : new Set<string>();
  const parentOptions = places.filter(
    (place) => !place.retired_at && !excluded.has(place.id),
  );

  return (
    <section
      aria-labelledby={
        mode === "places" ? "geography-places-title" : "geography-sites-title"
      }
      className="workspace geography-workspace ui-hierarchy-workspace"
    >
      {initialPlaceId ? (
        <h2 className="sr-only" id="geography-places-title">
          {t("geographyScreen.geographicPlace")}
        </h2>
      ) : (
        <PageFrame
          {...geographyPageMeta(mode === "places" ? "places" : "sites")}
          directory={mode === "places" || mode === "sites"}
          description={
            mode === "places"
              ? t("geographyScreen.manageHierarchicalGeographicPlacesCanonical")
              : t("geographyScreen.managePreciseCollectionOriginSites")
          }
          actions={
            initialSiteId || initialPlaceId ? (
              <WriteOnly>
                {mode === "places" ? (
                  <ActionButton
                    icon="add"
                    type="button"
                    ref={creationTriggerRef}
                    aria-haspopup="dialog"
                    onClick={() => {
                      beginCreate();
                    }}
                  >
                    {t("geographyScreen.newLocalPlace")}
                  </ActionButton>
                ) : (
                  <ActionButton
                    icon="add"
                    type="button"
                    onClick={() => {
                      setSiteCreating(true);
                    }}
                  >
                    {t("geographyScreen.newProvenanceSite")}
                  </ActionButton>
                )}
              </WriteOnly>
            ) : undefined
          }
          tools={
            !initialSiteId &&
            !initialPlaceId && (
              <DirectoryTools
                name={t("geographyScreen.geography")}
                search={
                  <DirectorySearch
                    hideLabel={!initialSiteId && !initialPlaceId}
                    id="geography-filter"
                    label={
                      mode === "places"
                        ? t("geographyScreen.searchPlaces")
                        : t("geographyScreen.searchProvenanceSites")
                    }
                    placeholder={
                      mode === "places"
                        ? t("geographyScreen.placeOrPath")
                        : t("geographyScreen.provenanceSite")
                    }
                    value={filter}
                    onChange={setFilter}
                    className="geography-search"
                  />
                }
                savedViews={
                  <SavedViews surface="geography" state={view.savedState} />
                }
                actions={
                  <WriteOnly>
                    {mode === "places" ? (
                      <ActionButton
                        icon="add"
                        type="button"
                        ref={creationTriggerRef}
                        aria-haspopup="dialog"
                        onClick={() => {
                          beginCreate();
                        }}
                      >
                        {t("geographyScreen.newLocalPlace")}
                      </ActionButton>
                    ) : (
                      <ActionButton
                        icon="add"
                        type="button"
                        onClick={() => {
                          setSiteCreating(true);
                        }}
                      >
                        {t("geographyScreen.newProvenanceSite")}
                      </ActionButton>
                    )}
                  </WriteOnly>
                }
              />
            )
          }
        />
      )}

      {Boolean(initialSiteId) && (
        <DirectorySearch
          hideLabel={!initialSiteId && !initialPlaceId}
          id="geography-filter"
          label={
            mode === "places"
              ? t("geographyScreen.searchPlaces")
              : t("geographyScreen.searchProvenanceSites")
          }
          placeholder={
            mode === "places"
              ? t("geographyScreen.placeOrPath")
              : t("geographyScreen.provenanceSite")
          }
          value={filter}
          onChange={setFilter}
          className="geography-search"
        />
      )}
      {mode !== "places" && (
        <div
          className="geography-site-modes"
          role="group"
          aria-label={t("geographyScreen.provenanceSiteView")}
        >
          <button
            type="button"
            className="button--secondary"
            aria-pressed={mode === "sites"}
            onClick={() => {
              setMode("sites");
            }}
          >
            {t("geographyScreen.list")}
          </button>
          <button
            type="button"
            className="button--secondary"
            aria-pressed={mode === "map"}
            onClick={() => {
              setMode("map");
            }}
          >
            {t("geographyScreen.siteMap")}
          </button>
        </div>
      )}
      {directory.status === "ready" && directory.failures && (
        <StaleNotice
          failures={directory.failures}
          onRetry={() => {
            setAttempt((value) => value + 1);
          }}
        />
      )}
      {mode === "places" && (
        <>
          <div className="reference-split">
            {!initialPlaceId && (
              <div className="directory-column">
                <section
                  aria-labelledby="geography-directory-title"
                  className="identity-directory"
                >
                  <h3 className="sr-only" id="geography-directory-title">
                    {t("geographyScreen.geographyDirectory")}
                  </h3>
                  {directory.status === "ready" && !initialPlaceId && (
                    <DirectoryResults count={matches.length} />
                  )}
                  {directory.status === "loading" && (
                    <LoadingRegion
                      label={t("geographyScreen.loadingGeography")}
                    >
                      <DirectorySkeleton view="tree" results="line" />
                    </LoadingRegion>
                  )}
                  {directory.status === "error" && (
                    <div className="notice notice--error" role="alert">
                      <p>{t("geographyScreen.florabaseCouldNotLoadThe")}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setDirectory({ status: "loading" });
                          setAttempt((value) => value + 1);
                        }}
                      >
                        {t("geographyScreen.retryDirectory")}
                      </button>
                    </div>
                  )}
                  {directory.status === "ready" && places.length === 0 && (
                    <EmptyState
                      action={{
                        label: t("geographyScreen.newLocalPlace"),
                        writes: true,
                        variant: "primary",
                        onClick: () => {
                          beginCreate();
                        },
                      }}
                    >
                      {t(
                        "geographyScreen.noGeographicPlacesAvailableCanonical",
                      )}
                    </EmptyState>
                  )}
                  {directory.status === "ready" &&
                    filter.trim() &&
                    matches.length === 0 && (
                      <EmptyState
                        role="status"
                        action={{
                          label: tComponents(
                            "workspaceUI.clearSearchAndFilters",
                          ),
                          onClick: () => {
                            setFilter("");
                          },
                        }}
                      >
                        {t("geographyScreen.noGeographicPlacesMatchThis")}
                      </EmptyState>
                    )}
                  {directory.status === "ready" &&
                    (filter.trim() ? (
                      <ul
                        className="identity-list"
                        aria-label={t("geographyScreen.matchingPlaces")}
                        tabIndex={0}
                      >
                        {matches.map((place) => (
                          <li key={place.id} className="ui-hierarchy-match">
                            <PlaceButton
                              place={place}
                              selectedId={selectedId}
                              onSelect={selectPlace}
                              showPath
                            />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <PlaceTree
                        places={places}
                        parentId={null}
                        selectedId={selectedId}
                        onSelect={selectPlace}
                        expanded={expanded}
                        onToggle={(id) => {
                          setExpanded((current) => {
                            const next = new Set(current);
                            if (next.has(id)) next.delete(id);
                            else next.add(id);
                            return next;
                          });
                        }}
                      />
                    ))}
                </section>
              </div>
            )}
            {initialPlaceId && (
              <section
                aria-label={t("geographyScreen.geographicPlaceDetail")}
                className="collection-detail ui-detail-page record-detail-shell"
              >
                {selected ? (
                  <article
                    aria-label={t("geographyScreen.geographicPlaceRecord")}
                    className="geography-place-inspector"
                  >
                    <RecordFrame
                      breadcrumbs={[
                        {
                          label: t("geographyScreen.geography"),
                          href: "#/geography",
                        },
                        {
                          label: t("geographyScreen.places"),
                          href: `#/geography/places${filter ? `?q=${encodeURIComponent(filter)}` : ""}`,
                        },
                        { label: selected.name },
                      ]}
                      kindLabel={t("geographyScreen.geographicPlace")}
                      title={selected.name}
                      subtitle={
                        <span className="record-path">
                          {selected.display_path}
                        </span>
                      }
                      status={
                        <span className="record-badges">
                          <LifecycleStatus
                            state={selected.retired_at ? "retired" : "active"}
                          />
                          <span className="record-state">
                            {selected.place_kind === "canonical"
                              ? t("geographyScreen.canonical")
                              : t("geographyScreen.local")}
                          </span>
                        </span>
                      }
                      primaryAction={
                        !selected.retired_at ? (
                          <button
                            className="button--primary"
                            type="button"
                            onClick={() => {
                              beginCreate(selected.id);
                            }}
                          >
                            {t("geographyScreen.createLocalChild")}
                          </button>
                        ) : undefined
                      }
                      editLabel={t("geographyScreen.editGeographicPlace")}
                      onEdit={
                        selected.place_kind === "custom"
                          ? () => {
                              setEditing(true);
                              edit.open(
                                `#/geography/places?place=${selected.id}&tab=edit`,
                              );
                            }
                          : undefined
                      }
                      actions={[
                        {
                          id: "new-local-place",
                          icon: "add",
                          label: t("geographyScreen.newLocalPlace"),
                          onSelect: () => {
                            beginCreate();
                          },
                        },
                        ...(selected.place_kind === "custom"
                          ? [
                              {
                                id: "retire-toggle",
                                label: selected.retired_at
                                  ? t("geographyScreen.reactivateLocalPlace")
                                  : t("geographyScreen.retireLocalPlace"),
                                disabled: pending,
                                onSelect: () => {
                                  void apply(
                                    () =>
                                      setGeographicPlaceRetired(
                                        selected.id,
                                        !selected.retired_at,
                                        csrfToken,
                                        capability,
                                      ),
                                    (place) =>
                                      place.retired_at
                                        ? t("geographyScreen.wasRetired", {
                                            display_path: place.display_path,
                                          })
                                        : t("geographyScreen.wasReactivated", {
                                            display_path: place.display_path,
                                          }),
                                  );
                                },
                              },
                            ]
                          : []),
                      ]}
                      deleteAction={
                        selected.place_kind === "custom"
                          ? {
                              id: "delete-local-place",
                              label: t("geographyScreen.deleteLocalPlace"),
                              danger: true,
                              disabled: pending,
                              onSelect: () => {
                                if (!csrfToken) return;
                                setSave({ status: "saving" });
                                void deleteGeographicPlace(
                                  selected.id,
                                  csrfToken,
                                  capability,
                                )
                                  .then(async () => {
                                    const refreshed =
                                      await listGeographicPlaces(capability);
                                    setDirectory({
                                      status: "ready",
                                      places: refreshed,
                                    });
                                    setSelectedId(null);
                                    setSave({
                                      status: "success",
                                      message: t(
                                        "geographyScreen.theLocalGeographicPlaceWas",
                                      ),
                                    });
                                  })
                                  .catch((error: unknown) => {
                                    if (
                                      error instanceof ApiError &&
                                      error.status === 401
                                    ) {
                                      setSave({ status: "idle" });
                                      sessionExpired();
                                      return;
                                    }
                                    setSave({
                                      status: "error",
                                      errors: formErrorsFrom(error, {
                                        ...geographyErrorSpec,
                                        fallback: t(
                                          "geographyScreen.florabaseCouldNotDeleteThis",
                                        ),
                                      }),
                                    });
                                  });
                              },
                            }
                          : null
                      }
                    />
                    <div className="actions record-preview__actions">
                      {!initialPlaceId && (
                        <a
                          className="button-link button--secondary"
                          href={`#/geography?place=${selected.id}`}
                        >
                          {t("geographyScreen.openDetails")}
                        </a>
                      )}
                      <a href={`#/geography?mode=sites&place=${selected.id}`}>
                        {t("geographyScreen.associatedProvenanceSites", {
                          provenance_site_count: String(
                            selected.provenance_site_count,
                          ),
                        })}
                      </a>
                    </div>
                    <dl className="record-facts">
                      <div>
                        <dt>{t("geographyScreen.type")}</dt>
                        <dd>
                          {placeTypeLabel(
                            selected.place_type,
                            selected.place_kind,
                          )}
                        </dd>
                      </div>
                      {selected.parent_id && (
                        <div>
                          <dt>{t("geographyScreen.parent")}</dt>
                          <dd>
                            <button
                              type="button"
                              className="text-link"
                              onClick={() => {
                                if (selected.parent_id)
                                  selectPlace(selected.parent_id);
                              }}
                            >
                              {places.find(
                                (place) => place.id === selected.parent_id,
                              )?.name ??
                                t("geographyScreen.parentGeographicPlace")}
                            </button>
                          </dd>
                        </div>
                      )}
                      {selected.source_code && selected.source_code_type && (
                        <div>
                          <dt>{t("geographyScreen.referenceCode")}</dt>
                          <dd>
                            {codeTypeLabels[selected.source_code_type] ??
                              selected.source_code_type}{" "}
                            {selected.source_code}
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>{t("geographyScreen.childPlaces")}</dt>
                        <dd>
                          {
                            places.filter(
                              (place) => place.parent_id === selected.id,
                            ).length
                          }
                        </dd>
                      </div>
                    </dl>
                    {selected.retired_at && (
                      <p className="record-empty">
                        {t("geographyScreen.retiredPlaceRetainedForHistorical")}
                      </p>
                    )}
                    <DetailSummary
                      id="place-summary-title"
                      label={t("geographyScreen.linkedHereAndBeneath")}
                      metrics={[
                        {
                          label: t("geographyScreen.collectionReferences"),
                          value: subtreeValue(
                            selected.subtree_direct_usage_count,
                            selected.direct_usage_count,
                          ),
                        },
                        {
                          label: t("geographyScreen.provenanceSites"),
                          value: subtreeValue(
                            selected.subtree_provenance_site_count,
                            selected.provenance_site_count,
                          ),
                        },
                        {
                          label: t("geographyScreen.nativeRanges"),
                          value: subtreeValue(
                            selected.subtree_native_range_count,
                            selected.native_range_count,
                          ),
                        },
                        {
                          label: t("geographyScreen.suppliers"),
                          value: subtreeValue(
                            selected.subtree_supplier_count,
                            selected.supplier_count,
                          ),
                        },
                      ]}
                    />
                    {selected.place_kind === "canonical" && (
                      <p className="record-empty">
                        {t("geographyScreen.canonicalNamesAndAncestryAre")}
                      </p>
                    )}
                    {editing && selected.place_kind === "custom" && (
                      <TaskDialog
                        title={t("geographyScreen.editLocalPlace")}
                        dismissOnBackdrop
                        onClose={() => {
                          edit.close();
                        }}
                      >
                        <FormLayout
                          formRef={editForm}
                          key={`${selected.id}-${selected.updated_at}`}
                          onSubmit={submitUpdate}
                          errors={errors}
                          pending={pending}
                          submit={
                            <button type="submit" disabled={pending}>
                              {t("geographyScreen.saveLocalPlace")}
                            </button>
                          }
                          cancel={
                            <button
                              className="button--secondary"
                              type="button"
                              disabled={pending}
                              onClick={() => {
                                edit.close();
                              }}
                            >
                              {t("geographyScreen.cancel")}
                            </button>
                          }
                          header={
                            <h4>{t("geographyScreen.editLocalPlace")}</h4>
                          }
                        >
                          <Field
                            name="name"
                            id="edit-geographic-place-name"
                            label={t("geographyScreen.name")}
                            required
                          >
                            {(control) => (
                              <input
                                {...control}
                                maxLength={255}
                                defaultValue={selected.name}
                                disabled={pending}
                              />
                            )}
                          </Field>
                          <Field
                            name="place_type"
                            id="edit-geographic-place-type"
                            label={t("geographyScreen.localPlaceType")}
                          >
                            {(control) => (
                              <select
                                {...control}
                                defaultValue={
                                  selected.place_type ?? "other_named_area"
                                }
                                disabled={pending}
                              >
                                <option value="city_town">
                                  {t("geographyScreen.cityOrTown")}
                                </option>
                                <option value="locality">
                                  {t("geographyScreen.locality")}
                                </option>
                                <option value="other_named_area">
                                  {t("geographyScreen.otherNamedArea")}
                                </option>
                              </select>
                            )}
                          </Field>
                          <ParentPlacePicker
                            key={selected.id}
                            initial={selected.parent_id ?? ""}
                            options={parentOptions}
                            disabled={pending}
                          />
                        </FormLayout>
                      </TaskDialog>
                    )}
                  </article>
                ) : directory.status === "loading" ? (
                  <DetailLoading
                    eyebrow={t("geographyScreen.geographicPlace")}
                    label={t("geographyScreen.loadingGeographicPlace")}
                    parents={[
                      {
                        label: t("geographyScreen.geography"),
                        href: "#/geography",
                      },
                      {
                        label: t("geographyScreen.places"),
                        href: "#/geography/places",
                      },
                    ]}
                    visual={false}
                  />
                ) : (
                  <div className="empty-state">
                    {directory.status === "error" ? (
                      <div role="alert">
                        <h3>
                          {t("geographyScreen.couldNotLoadGeographicPlace")}
                        </h3>
                        <button
                          type="button"
                          onClick={() => {
                            setDirectory({ status: "loading" });
                            setAttempt((value) => value + 1);
                          }}
                        >
                          {t("geographyScreen.retryPlace")}
                        </button>
                      </div>
                    ) : (
                      <h3>{t("geographyScreen.geographicPlaceNotFound")}</h3>
                    )}
                    <p>
                      <a
                        href={`#/geography/places${filter ? `?q=${encodeURIComponent(filter)}` : ""}`}
                      >
                        {t("geographyScreen.places")}
                      </a>
                    </p>
                  </div>
                )}
              </section>
            )}
          </div>
          {creationExpanded && (
            <TaskDialog
              title={t("geographyScreen.newLocalPlace")}
              dismissOnBackdrop
              onClose={dismissCreate}
            >
              <div ref={creationPanelRef}>
                <FormLayout
                  className="identity-form"
                  onSubmit={submitCreate}
                  errors={errors}
                  pending={pending}
                  submit={
                    <button type="submit" disabled={pending}>
                      {pending
                        ? t("geographyScreen.savingLocalPlace")
                        : t("geographyScreen.createLocalPlace")}
                    </button>
                  }
                  cancel={
                    <button
                      type="button"
                      className="button--secondary"
                      disabled={pending}
                      onClick={dismissCreate}
                    >
                      {t("geographyScreen.cancel")}
                    </button>
                  }
                  header={
                    <>
                      <h3>{t("geographyScreen.createALocalPlace")}</h3>
                      <p>
                        {t("geographyScreen.localPlacesExtendCldrReference")}
                      </p>
                    </>
                  }
                >
                  <Field
                    name="name"
                    id="new-geographic-place-name"
                    label={t("geographyScreen.name")}
                    required
                  >
                    {(control) => (
                      <input
                        {...control}
                        maxLength={255}
                        disabled={pending}
                        ref={createNameInput}
                        value={createName}
                        onChange={(event) => {
                          setCreateName(event.currentTarget.value);
                        }}
                      />
                    )}
                  </Field>
                  <Field
                    name="place_type"
                    id="new-geographic-place-type"
                    label={t("geographyScreen.localPlaceType")}
                  >
                    {(control) => (
                      <select
                        {...control}
                        value={createType}
                        disabled={pending}
                        onChange={(event) => {
                          setCreateType(
                            event.currentTarget.value as typeof createType,
                          );
                        }}
                      >
                        <option value="city_town">
                          {t("geographyScreen.cityOrTown")}
                        </option>
                        <option value="locality">
                          {t("geographyScreen.locality")}
                        </option>
                        <option value="other_named_area">
                          {t("geographyScreen.otherNamedArea")}
                        </option>
                      </select>
                    )}
                  </Field>
                  <ReferencePicker
                    id="new-geographic-place-parent"
                    fieldName="parent_id"
                    label={t("geographyScreen.parentGeographicPlace")}
                    required
                    openOnFocus={false}
                    placeholder={t("geographyScreen.chooseAParent")}
                    disabled={pending}
                    choices={places
                      .filter((place) => !place.retired_at)
                      .map((place) => ({
                        id: place.id,
                        label: place.display_path,
                      }))}
                    value={createParentId}
                    onChange={setCreateParentId}
                  />
                </FormLayout>
              </div>
            </TaskDialog>
          )}
          <div aria-live="polite">
            {save.status === "saving" && (
              <p className="notice">
                {t("geographyScreen.savingTheGeographicPlace")}
              </p>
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
                {save.errors.map(({ message }) => message).join(" ")}
              </div>
            )}
          </div>
        </>
      )}
      {mode !== "places" && directory.status !== "ready" && (
        <div
          className={
            directory.status === "error" ? "notice notice--error" : "notice"
          }
          role={directory.status === "error" ? "alert" : "status"}
        >
          <p>
            {directory.status === "loading"
              ? t("geographyScreen.loadingGeography")
              : t("geographyScreen.florabaseCouldNotLoadGeographic")}
          </p>
          {directory.status === "error" && (
            <button
              type="button"
              onClick={() => {
                setDirectory({ status: "loading" });
                setAttempt((value) => value + 1);
              }}
            >
              {t("geographyScreen.retryDirectory")}
            </button>
          )}
        </div>
      )}
      {directory.status === "ready" && mode !== "places" && (
        <ProvenanceSiteManager
          startCreating={siteCreating}
          onCreationStarted={() => {
            setSiteCreating(false);
          }}
          showCreateAction={false}
          places={places}
          csrfToken={csrfToken}
          initialSiteId={initialSiteId}
          placeId={initialPlaceId}
          mode={mode === "map" ? "map" : "browse"}
          query={filter}
          onPlaceSelect={(id) => {
            window.location.hash = `#/geography/places?place=${id}`;
          }}
        />
      )}
      {unsavedGuard.dialog}
    </section>
  );
}
