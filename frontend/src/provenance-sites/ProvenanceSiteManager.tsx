import { SiteSourceRecords } from "../geography/SiteSourceRecords";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import "../geography/geography.css";
import { ActionButton } from "../components/Action";
import { FieldLabel } from "../components/FieldLabel";
import { DirectoryResults } from "../components/DirectoryResults";
import { CoordinateFields } from "./CoordinateFields";
import { FormSections } from "../components/FormSections";
import { firstValidationField } from "../components/formValidation";
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { FieldHelp } from "../components/ContextualHelp";
import { loadWorkspaceChunk } from "../components/workspaceChunk";
import {
  OverflowMenu,
  QuickPreview,
  StatStrip,
} from "../components/ReferenceUI";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { TaskDialog } from "../components/TaskDialog";
import type { GeographicPlaceResponse } from "../geographic-places/api";
import {
  createProvenanceSite,
  deleteProvenanceSite,
  listProvenanceSites,
  updateProvenanceSite,
  type ProvenanceSiteResponse,
} from "./api";
import { getT } from "../i18n";
import { provenanceSitesCatalog } from "../i18n/catalogs/provenanceSites";
const t = getT(provenanceSitesCatalog);

const ProvenanceMap = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("../provenance-map/ProvenanceMap");
    return { default: module.ProvenanceMap };
  }),
);

interface SiteForm {
  name: string;
  geographicPlaceId: string;
  latitude: string;
  longitude: string;
  accuracy: string;
  notes: string;
}

const blank: SiteForm = {
  name: "",
  geographicPlaceId: "",
  latitude: "",
  longitude: "",
  accuracy: "",
  notes: "",
};

/**
 * Scrolls only the site list (never the page) so a row chosen on the map is visible in it.
 */
function revealRow(row: HTMLElement | undefined) {
  const list = row?.closest("ul");
  if (!row || !list) return;
  const top =
    row.getBoundingClientRect().top -
    list.getBoundingClientRect().top +
    list.scrollTop;
  const bottom = top + row.offsetHeight;
  let target: number | null = null;
  if (top < list.scrollTop) target = top;
  else if (bottom > list.scrollTop + list.clientHeight)
    target = bottom - list.clientHeight;
  if (target === null) return;
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (typeof list.scrollTo === "function")
    list.scrollTo({ top: target, behavior: smooth ? "smooth" : "auto" });
  else list.scrollTop = target;
}

export function ProvenanceSiteManager({
  places,
  csrfToken,
  initialSiteId,
  placeId,
  mode = "browse",
  query = "",
  onPlaceSelect,
  startCreating = false,
  onCreationStarted,
  showCreateAction = true,
}: {
  startCreating?: boolean;
  onCreationStarted?: () => void;
  showCreateAction?: boolean;
  places: GeographicPlaceResponse[];
  csrfToken: string;
  initialSiteId?: string;
  placeId?: string;
  mode?: "browse" | "map";
  query?: string;
  onPlaceSelect?: (id: string) => void;
}) {
  const { state: authState, capability, sessionExpired } = useAuth();
  const authorized =
    authState.status === "authenticated" && capability.isAuthorized();
  const [sites, setSites] = useState<ProvenanceSiteResponse[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Directory rows by site, so a site chosen on the map is scrolled into view in the list.
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const [form, setForm] = useState<SiteForm>(blank);
  const [message, setMessage] = useState<string | null>(null);
  const [validationField, setValidationField] = useState<string | undefined>();
  const sectionError = useMemo(
    () =>
      message ? { messages: [message], field: validationField } : undefined,
    [message, validationField],
  );
  const [pending, setPending] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [editing, setEditing] = useState(startCreating);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);

  const [previousStartCreating, setPreviousStartCreating] =
    useState(startCreating);
  if (startCreating !== previousStartCreating) {
    setPreviousStartCreating(startCreating);
    if (startCreating) {
      setSelectedId(null);
      setForm(blank);
      setMessage(null);
      setValidationField(undefined);
      setEditing(true);
    }
  }
  useEffect(() => {
    if (startCreating) onCreationStarted?.();
  }, [startCreating, onCreationStarted]);

  async function refresh() {
    setSites(await listProvenanceSites(capability));
  }

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listProvenanceSites(capability, controller.signal)
      .then((loaded) => {
        setSites(loaded);
        setLoading(false);
        setLoadError(false);
        const initial = loaded.find(({ id }) => id === initialSiteId);
        if (initial) {
          setSelectedId(initial.id);
          setForm({
            name: initial.name,
            geographicPlaceId: initial.geographic_place_id ?? "",
            latitude: initial.latitude ?? "",
            longitude: initial.longitude ?? "",
            accuracy: initial.coordinate_accuracy_m ?? "",
            notes: initial.notes ?? "",
          });
        }
      })
      .catch((loadFailure: unknown) => {
        if (
          controller.signal.aborted ||
          isExpectedAuthCancellation(loadFailure)
        )
          return;
        if (loadFailure instanceof ApiError && loadFailure.status === 401) {
          sessionExpired();
          return;
        }
        setLoadError(true);
        setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, initialSiteId, sessionExpired]);

  function select(site: ProvenanceSiteResponse) {
    setSelectedId(site.id);
    setForm({
      name: site.name,
      geographicPlaceId: site.geographic_place_id ?? "",
      latitude: site.latitude ?? "",
      longitude: site.longitude ?? "",
      accuracy: site.coordinate_accuracy_m ?? "",
      notes: site.notes ?? "",
    });
    setMessage(null);
  }

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage(null);
    setValidationField(undefined);
    const payload = {
      name: form.name,
      geographic_place_id: form.geographicPlaceId || null,
      latitude: form.latitude || null,
      longitude: form.longitude || null,
      coordinate_accuracy_m: form.accuracy || null,
      notes: form.notes || null,
    };
    try {
      const saved = selectedId
        ? await updateProvenanceSite(selectedId, payload, csrfToken, capability)
        : await createProvenanceSite(payload, csrfToken, capability);
      await refresh();
      select(saved);
      setEditing(false);
      setMessage(t("provenanceSiteManager.wasSaved", { name: saved.name }));
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      if (error instanceof ApiError && error.status === 422)
        setValidationField(firstValidationField(error));
      setMessage(
        error instanceof ApiError && error.status === 422
          ? t("provenanceSiteManager.checkTheCoordinatePairAnd")
          : t("provenanceSiteManager.florabaseCouldNotSaveThis"),
      );
    } finally {
      setPending(false);
    }
  }

  const needle = query.trim().toLocaleLowerCase();
  const visible = useMemo(
    () =>
      sites.filter(
        (site) =>
          (!placeId || site.geographic_place_id === placeId) &&
          (!needle ||
            [site.name, site.geographic_place_path].some((value) =>
              value?.toLocaleLowerCase().includes(needle),
            )),
      ),
    [sites, needle, placeId],
  );
  const mapped = useMemo(
    () =>
      visible.filter(
        (
          site,
        ): site is ProvenanceSiteResponse & {
          latitude: string;
          longitude: string;
        } => site.latitude != null && site.longitude != null,
      ),
    [visible],
  );
  const mapPoints = useMemo(
    () =>
      mapped.map((site) => ({
        id: site.id,
        name: site.name,
        geographic_place_path: site.geographic_place_path,
        latitude: site.latitude,
        longitude: site.longitude,
        coordinate_accuracy_m: site.coordinate_accuracy_m,
      })),
    [mapped],
  );
  const listed = visible;
  const selected = listed.find((site) => site.id === selectedId) ?? null;

  return (
    <section
      aria-labelledby="provenance-sites-title"
      className="provenance-sites-workspace"
    >
      <header className="site-workspace-heading">
        <div>
          <h3 className="sr-only" id="provenance-sites-title">
            {t("provenanceSiteManager.provenanceSites")}
          </h3>
        </div>
        {showCreateAction && (
          <ActionButton
            icon="add"
            type="button"
            onClick={() => {
              setSelectedId(null);
              setForm(blank);
              setMessage(null);
              setEditing(true);
            }}
          >
            {t("provenanceSiteManager.newProvenanceSite")}
          </ActionButton>
        )}
      </header>
      <p className="field-help">
        {t.rich("provenanceSiteManager.manageRecordedSitesIncludingSites", {
          a: (chunks) => <a href="#/map">{chunks}</a>,
        })}
      </p>
      {placeId && (
        <p className="notice">
          {t("provenanceSiteManager.sitesDirectlyAssociatedWith")}{" "}
          {places.find((place) => place.id === placeId)?.display_path ??
            t("provenanceSiteManager.theSelectedGeographicPlace")}
          .{" "}
          <a href="#/geography?mode=sites">
            {t("provenanceSiteManager.showAllProvenanceSites")}
          </a>
        </p>
      )}
      {!editing && message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      {loading && (
        <p role="status" className="notice">
          {t("provenanceSiteManager.loadingProvenanceSites")}
        </p>
      )}
      {loadError && (
        <div role="alert" className="notice notice--error">
          <p>{t("provenanceSiteManager.florabaseCouldNotLoadProvenance")}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setLoadError(false);
              void refresh()
                .then(() => {
                  setLoading(false);
                })
                .catch(() => {
                  setLoadError(true);
                  setLoading(false);
                });
            }}
          >
            {t("provenanceSiteManager.retrySites")}
          </button>
        </div>
      )}
      {!loading && !loadError && !initialSiteId && listed.length === 0 && (
        <DirectoryResults count={0} />
      )}
      {!loading && !loadError && sites.length === 0 && (
        <p className="empty-state">
          {t("provenanceSiteManager.noProvenanceSitesRecorded")}
        </p>
      )}
      {!loading && !loadError && sites.length > 0 && listed.length === 0 && (
        <p className="empty-state" role="status">
          {t("provenanceSiteManager.noProvenanceSitesMatchThis")}
        </p>
      )}
      {listed.length > 0 && (
        <div className="provenance-selection" data-presentation={mode}>
          <div className="site-navigation-inspector">
            <div className="site-directory-column">
              <h4 className="sr-only">
                {t("provenanceSiteManager.siteDirectory")}
              </h4>
              {!initialSiteId && <DirectoryResults count={listed.length} />}
              <ul
                className="identity-list"
                aria-label={t("provenanceSiteManager.provenanceSites")}
              >
                {listed.map((site) => (
                  <li key={site.id}>
                    <button
                      ref={(element) => {
                        if (element) rowRefs.current.set(site.id, element);
                        else rowRefs.current.delete(site.id);
                      }}
                      type="button"
                      className="identity-list-item geography-directory-row"
                      aria-pressed={site.id === selectedId}
                      onClick={() => {
                        select(site);
                      }}
                    >
                      <span className="geography-row-title">
                        <strong>{site.name}</strong>
                        <span className="record-state">
                          {site.latitude != null && site.longitude != null
                            ? t("provenanceSiteManager.coordinatesRecorded")
                            : t("provenanceSiteManager.noCoordinatesRecorded")}
                        </span>
                      </span>
                      <small>
                        {site.geographic_place_path ??
                          t("provenanceSiteManager.noNamedGeographicPlace")}
                      </small>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <QuickPreview tabIndex={0}>
              {selected ? (
                <article className="record-inspector">
                  <p className="eyebrow">
                    {t("provenanceSiteManager.provenanceSite")}
                  </p>
                  <h3>{selected.name}</h3>
                  {selected.latitude == null || selected.longitude == null ? (
                    <p className="record-state">
                      {t("provenanceSiteManager.noCoordinatesRecorded")}
                    </p>
                  ) : null}
                  <div className="actions record-preview__actions">
                    {!initialSiteId && (
                      <a
                        className="button-link"
                        href={`#/geography/${selected.id}`}
                      >
                        {t("provenanceSiteManager.openDetails")}
                      </a>
                    )}
                    <ActionButton
                      icon="edit"
                      type="button"
                      className="button--secondary"
                      onClick={() => {
                        setEditing(true);
                      }}
                    >
                      {t("provenanceSiteManager.edit")}
                    </ActionButton>
                    <OverflowMenu
                      ariaLabel={t(
                        "provenanceSiteManager.moreProvenanceSiteActions",
                      )}
                    >
                      <button
                        type="button"
                        className="button--danger"
                        disabled={pending}
                        onClick={() => {
                          setConfirmingDelete(true);
                        }}
                      >
                        {t("provenanceSiteManager.deleteProvenanceSite")}
                      </button>
                    </OverflowMenu>
                    {confirmingDelete && (
                      <ConfirmDialog
                        title={t("provenanceSiteManager.deleteProvenanceSite")}
                        description={t("provenanceSiteManager.delete", {
                          name: selected.name,
                        })}
                        confirmLabel={t(
                          "provenanceSiteManager.deleteProvenanceSite",
                        )}
                        pending={pending}
                        onClose={() => {
                          setConfirmingDelete(false);
                        }}
                        onConfirm={() => {
                          setConfirmingDelete(false);
                          setPending(true);
                          void deleteProvenanceSite(
                            selected.id,
                            csrfToken,
                            capability,
                          )
                            .then(async () => {
                              await refresh();
                              setSelectedId(null);
                              setMessage(
                                t(
                                  "provenanceSiteManager.theProvenanceSiteWasDeleted",
                                ),
                              );
                            })
                            .catch((error: unknown) => {
                              if (isExpectedAuthCancellation(error)) return;
                              if (
                                error instanceof ApiError &&
                                error.status === 401
                              ) {
                                sessionExpired();
                                return;
                              }
                              setMessage(
                                error instanceof ApiError &&
                                  error.status === 409
                                  ? t(
                                      "provenanceSiteManager.thisProvenanceSiteIsUsed",
                                    )
                                  : t(
                                      "provenanceSiteManager.florabaseCouldNotDeleteThis",
                                    ),
                              );
                            })
                            .finally(() => {
                              setPending(false);
                            });
                        }}
                      />
                    )}
                  </div>
                  <dl className="record-facts">
                    <div>
                      <dt>{t("provenanceSiteManager.geographicPlace")}</dt>
                      <dd>
                        {selected.geographic_place_id && onPlaceSelect ? (
                          <button
                            type="button"
                            className="text-link"
                            onClick={() => {
                              if (selected.geographic_place_id)
                                onPlaceSelect(selected.geographic_place_id);
                            }}
                          >
                            {selected.geographic_place_path}
                          </button>
                        ) : (
                          (selected.geographic_place_path ??
                          t("provenanceSiteManager.noNamedGeographicPlace"))
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>{t("provenanceSiteManager.coordinates")}</dt>
                      <dd>
                        {selected.latitude != null && selected.longitude != null
                          ? `${selected.latitude}, ${selected.longitude}`
                          : t("provenanceSiteManager.notRecorded")}
                      </dd>
                    </div>
                    <div>
                      <dt>{t("provenanceSiteManager.accuracy")}</dt>
                      <dd>
                        {selected.coordinate_accuracy_m != null
                          ? t("provenanceSiteManager.m", {
                              coordinate_accuracy_m:
                                selected.coordinate_accuracy_m,
                            })
                          : t("provenanceSiteManager.notRecorded")}
                      </dd>
                    </div>
                    {initialSiteId && selected.notes && (
                      <div>
                        <dt>{t("provenanceSiteManager.notes")}</dt>
                        <dd className="preserve-lines">{selected.notes}</dd>
                      </div>
                    )}
                  </dl>
                  <StatStrip
                    label={t("provenanceSiteManager.directCollectionLinks")}
                    items={[
                      {
                        label: t("provenanceSiteManager.seedLots"),
                        value: selected.usage.seed_lots,
                      },
                      {
                        label: t("provenanceSiteManager.plants"),
                        value: selected.usage.plants,
                      },
                      {
                        label: t("provenanceSiteManager.plantGroups"),
                        value: selected.usage.plant_groups,
                      },
                      {
                        label: t("provenanceSiteManager.vegetativeLots"),
                        value: selected.usage.vegetative_lots,
                      },
                    ]}
                  />
                  {initialSiteId && (
                    <SiteSourceRecords
                      key={selected.id}
                      siteId={selected.id}
                      hasCoordinates={
                        selected.latitude != null && selected.longitude != null
                      }
                    />
                  )}
                </article>
              ) : (
                <div className="preview-empty">
                  <h3>{t("provenanceSiteManager.selectAProvenanceSite")}</h3>
                  <p>{t("provenanceSiteManager.chooseASiteFromThe")}</p>
                </div>
              )}
            </QuickPreview>
          </div>
          <div className="map-canvas-card site-map-panel">
            <Suspense
              fallback={
                <p role="status">{t("provenanceSiteManager.loadingMap")}</p>
              }
            >
              <ProvenanceMap
                sites={mapPoints}
                selectedId={
                  mapped.some((site) => site.id === selectedId)
                    ? selectedId
                    : null
                }
                onSelect={(id) => {
                  const site = mapped.find((item) => item.id === id);
                  if (!site) return;
                  select(site);
                  revealRow(rowRefs.current.get(id));
                }}
                label={t(
                  "provenanceSiteManager.geographyMapOfStoredProvenance",
                )}
              />
            </Suspense>
            {mapped.length === 0 && (
              <p className="notice">
                {t("provenanceSiteManager.noCoordinatesRecordedForThese")}
              </p>
            )}
          </div>
        </div>
      )}
      {editing && (
        <TaskDialog
          title={
            selectedId
              ? t("provenanceSiteManager.editProvenanceSite")
              : t("provenanceSiteManager.newProvenanceSite")
          }
          onClose={() => {
            setEditing(false);
          }}
        >
          <form
            className="identity-form"
            onSubmit={(event) => {
              void submit(event);
            }}
            aria-busy={pending}
          >
            <h4>
              {selectedId
                ? t("provenanceSiteManager.editProvenanceSite")
                : t("provenanceSiteManager.createProvenanceSite")}
            </h4>
            <FormSections
              mode={selectedId ? "edit" : "create"}
              disabled={pending}
              error={sectionError}
              errorFields={[
                {
                  match: /longitude/i,
                  selector: "#site-longitude, #site-longitude-degrees",
                },
                { match: /accuracy/i, selector: "#site-accuracy" },
                {
                  match: /coordinate|latitude/i,
                  selector: "#site-latitude, #site-latitude-degrees",
                },
                { match: /name/i, selector: "#site-name" },
                { match: /geographic place/i, selector: "#site-place" },
                { match: /notes/i, selector: "#site-notes" },
              ]}
              panels={[
                {
                  id: "essentials",
                  label: t("provenanceSiteManager.essentials"),
                  content: (
                    <>
                      <div className="field">
                        <FieldLabel required htmlFor="site-name">
                          {t("provenanceSiteManager.provenanceSiteName")}
                        </FieldLabel>
                        <input
                          aria-describedby="provenance-site-name-help"
                          id="site-name"
                          ref={nameInput}
                          disabled={pending}
                          required
                          maxLength={255}
                          value={form.name}
                          onChange={(event) => {
                            setForm({
                              ...form,
                              name: event.currentTarget.value,
                            });
                          }}
                        />
                        <FieldHelp id="provenance-site-name-help">
                          {t(
                            "provenanceSiteManager.aPrecisePlaceWhereBiological",
                          )}
                        </FieldHelp>
                      </div>
                      <ReferencePicker
                        id="site-place"
                        label={t("provenanceSiteManager.geographicPlace")}
                        placeholder={t("provenanceSiteManager.notRecorded")}
                        disabled={pending}
                        choices={places.map((place) => ({
                          id: place.id,
                          label: place.display_path,
                          retired: Boolean(place.retired_at),
                        }))}
                        value={form.geographicPlaceId}
                        onChange={(geographicPlaceId) => {
                          setForm({ ...form, geographicPlaceId });
                        }}
                      />
                    </>
                  ),
                },
                {
                  id: "coordinates",
                  label: t("provenanceSiteManager.coordinates"),
                  content: (
                    <>
                      <CoordinateFields
                        latitude={form.latitude}
                        longitude={form.longitude}
                        disabled={pending}
                        onChange={(latitude, longitude) => {
                          setForm((current) => ({
                            ...current,
                            latitude,
                            longitude,
                          }));
                        }}
                      />
                      <div className="field">
                        <label htmlFor="site-accuracy">
                          {t(
                            "provenanceSiteManager.coordinateAccuracyInMetres",
                          )}
                        </label>
                        <input
                          id="site-accuracy"
                          disabled={pending}
                          type="number"
                          step="0.001"
                          min="0"
                          value={form.accuracy}
                          onChange={(event) => {
                            setForm({
                              ...form,
                              accuracy: event.currentTarget.value,
                            });
                          }}
                        />
                      </div>
                    </>
                  ),
                },
                {
                  id: "notes",
                  label: t("provenanceSiteManager.notes"),
                  content: (
                    <>
                      <div className="field">
                        <label htmlFor="site-notes">
                          {t("provenanceSiteManager.notes")}
                        </label>
                        <textarea
                          id="site-notes"
                          disabled={pending}
                          maxLength={20000}
                          value={form.notes}
                          onChange={(event) => {
                            setForm({
                              ...form,
                              notes: event.currentTarget.value,
                            });
                          }}
                        />
                      </div>
                    </>
                  ),
                },
              ]}
              cancel={
                <button
                  type="button"
                  className="button--secondary"
                  disabled={pending}
                  onClick={() => {
                    setEditing(false);
                  }}
                >
                  {t("provenanceSiteManager.cancel")}
                </button>
              }
              submit={
                <button type="submit" disabled={pending}>
                  {pending
                    ? t("provenanceSiteManager.saving")
                    : t("provenanceSiteManager.saveProvenanceSite")}
                </button>
              }
            />
            {message && (
              <p role="status" className="notice">
                {message}
              </p>
            )}
          </form>
        </TaskDialog>
      )}
    </section>
  );
}
