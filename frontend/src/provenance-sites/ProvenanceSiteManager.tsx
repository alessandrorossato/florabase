import { useCanWrite } from "../auth/useCanWrite";
import { SiteSourceRecords } from "../geography/SiteSourceRecords";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import { Field } from "../components/form/Field";
import { FormLayout, FormSection } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { CoordinateFields } from "./CoordinateFields";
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
import { loadWorkspaceChunk } from "../components/workspaceChunk";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { TaskDialog } from "../components/TaskDialog";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import type { GeographicPlaceResponse } from "../geographic-places/api";
import {
  createProvenanceSite,
  deleteProvenanceSite,
  listProvenanceSites,
  updateProvenanceSite,
  provenanceSiteErrorSpec,
  type ProvenanceSiteResponse,
} from "./api";
import {
  hasCoordinates,
  linkedItems,
  matchesFilter,
  type SiteFilter,
} from "./model";
import { SitePanel } from "./SitePanel";
import { MapFrame, MapMessage } from "../maps/MapFrame";
import { MapMetrics } from "../maps/MapMetrics";
import { MapWorkspace } from "../maps/MapWorkspace";
import { getT } from "../i18n";
import { provenanceSitesCatalog } from "../i18n/catalogs/provenanceSites";
const t = getT(provenanceSitesCatalog);

const ProvenanceMap = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("../provenance-map/ProvenanceMap");
    return { default: module.ProvenanceMap };
  }),
);

const PointPicker = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./PointPicker");
    return { default: module.PointPicker };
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
  onModeChange,
}: {
  startCreating?: boolean;
  onCreationStarted?: () => void;
  places: GeographicPlaceResponse[];
  csrfToken: string;
  initialSiteId?: string;
  placeId?: string;
  /** On a phone: the list of sites, or the map. */
  mode?: "browse" | "map";
  onModeChange?: (mode: "browse" | "map") => void;
  query?: string;
  onPlaceSelect?: (id: string) => void;
}) {
  const canWrite = useCanWrite();
  const { state: authState, capability, sessionExpired } = useAuth();
  const authorized =
    authState.status === "authenticated" && capability.isAuthorized();
  const [sites, setSites] = useState<ProvenanceSiteResponse[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<SiteFilter>("all");
  const [form, setForm] = useState<SiteForm>(blank);
  const [message, setMessage] = useState<string | null>(null);
  // Remounts the typed fields when the map sets the values they were showing.
  const [picks, setPicks] = useState(0);
  const [errors, setErrors] = useState<FormError[]>([]);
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
      setErrors([]);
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
    if (pending) return;
    const own: FormError[] = [];
    if (Boolean(form.latitude) !== Boolean(form.longitude))
      own.push({
        field: form.latitude ? "longitude" : "latitude",
        message: t("provenanceSiteManager.latitudeAndLongitudeTogether"),
      });
    else if (form.accuracy && !form.latitude)
      own.push({
        field: "coordinate_accuracy_m",
        message: t("provenanceSiteManager.accuracyNeedsCoordinates"),
      });
    const found = collectErrors(event.currentTarget, own);
    setErrors(found);
    if (found.length) return;
    setPending(true);
    setMessage(null);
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
      // One update, so the saved site stays in the panel and keeps the focus.
      const loaded = await listProvenanceSites(capability);
      setSites(loaded);
      select(saved);
      if (!matchesFilter(saved, filter)) setFilter("all");
      setEditing(false);
      setMessage(t("provenanceSiteManager.wasSaved", { name: saved.name }));
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setErrors(formErrorsFrom(error, provenanceSiteErrorSpec));
    } finally {
      setPending(false);
    }
  }

  const [opened, setOpened] = useState<SiteForm | null>(null);
  if (editing !== (opened !== null)) setOpened(editing ? form : null);
  const { dismiss, discardDialog } = useFormDismissal({
    busy: pending,
    isDirty: () => JSON.stringify(form) !== JSON.stringify(opened),
    onClose: () => {
      // The next Edit starts from the saved values, not from the discarded ones.
      if (opened) setForm(opened);
      setErrors([]);
      setEditing(false);
    },
  });

  const needle = query.trim().toLocaleLowerCase();
  const found = useMemo(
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
  const listed = useMemo(
    () => found.filter((site) => matchesFilter(site, filter)),
    [found, filter],
  );
  const mapPoints = useMemo(
    () =>
      listed.filter(hasCoordinates).map((site) => ({
        id: site.id,
        name: site.name,
        geographic_place_path: site.geographic_place_path,
        latitude: site.latitude,
        longitude: site.longitude,
        coordinate_accuracy_m: site.coordinate_accuracy_m,
        usage: { total: linkedItems(site) },
      })),
    [listed],
  );
  const selected = listed.find((site) => site.id === selectedId) ?? null;
  const ready = !loading && !loadError;
  const mapLabel = t("provenanceSiteManager.geographyMapOfStoredProvenance");
  const card = (kind: SiteFilter, label: string, context: string) => ({
    label,
    context,
    value: ready
      ? found.filter((site) => matchesFilter(site, kind)).length
      : undefined,
    // The page of one site shows the numbers only: its address names that site.
    ...(ready &&
      !initialSiteId && {
        pressed: filter === kind,
        onClick: () => {
          // A second press on the same card shows every site again.
          setFilter(filter === kind ? "all" : kind);
          setSelectedId(null);
        },
      }),
  });

  function remove(site: ProvenanceSiteResponse) {
    setConfirmingDelete(false);
    setPending(true);
    void deleteProvenanceSite(site.id, csrfToken, capability)
      .then(async () => {
        await refresh();
        setSelectedId(null);
        setMessage(t("provenanceSiteManager.theProvenanceSiteWasDeleted"));
      })
      .catch((error: unknown) => {
        if (isExpectedAuthCancellation(error)) return;
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
          return;
        }
        setMessage(
          error instanceof ApiError && error.status === 409
            ? t("provenanceSiteManager.thisProvenanceSiteIsUsed")
            : t("provenanceSiteManager.florabaseCouldNotDeleteThis"),
        );
      })
      .finally(() => {
        setPending(false);
      });
  }

  return (
    <>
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
      <MapMetrics
        label={t("provenanceSiteManager.siteCounts")}
        failed={loadError}
        items={[
          card(
            "all",
            t("provenanceSiteManager.provenanceSites"),
            t("provenanceSiteManager.everyRecordedSite"),
          ),
          card(
            "mapped",
            t("provenanceSiteManager.onTheMap"),
            t("provenanceSiteManager.withCoordinates"),
          ),
          card(
            "unmapped",
            t("provenanceSiteManager.withoutCoordinates"),
            t("provenanceSiteManager.toPlaceOnTheMap"),
          ),
          card(
            "unlinked",
            t("provenanceSiteManager.notUsedYet"),
            t("provenanceSiteManager.noLinkedCollectionItems"),
          ),
        ]}
      />
      <MapWorkspace
        label={mapLabel}
        showStyleControl
        browserLabel={t("provenanceSiteManager.sites")}
        // Loading, a failed read and "no sites" are messages in the place of the map.
        pane={
          mode === "map" || !ready || sites.length === 0 ? "map" : "browser"
        }
        onPaneChange={(pane) => {
          onModeChange?.(pane === "map" ? "map" : "browse");
        }}
        browser={
          ready &&
          sites.length > 0 && (
            <SitePanel
              sites={listed}
              total={sites.length}
              selected={selected}
              canWrite={canWrite}
              pending={pending}
              detailsPage={selected?.id === initialSiteId}
              onSelect={select}
              onClear={() => {
                setSelectedId(null);
                // The page of one site gives way to the page of all sites.
                if (initialSiteId) window.location.hash = "#/geography/sites";
              }}
              onEdit={() => {
                setErrors([]);
                setEditing(true);
              }}
              onDelete={() => {
                setConfirmingDelete(true);
              }}
              onPlaceSelect={onPlaceSelect}
            >
              {selected && selected.id === initialSiteId && (
                <SiteSourceRecords
                  key={selected.id}
                  siteId={selected.id}
                  hasCoordinates={hasCoordinates(selected)}
                />
              )}
            </SitePanel>
          )
        }
      >
        {!ready || sites.length === 0 ? (
          <MapFrame label={mapLabel}>
            <MapMessage>
              {loading ? (
                <p role="status">
                  {t("provenanceSiteManager.loadingProvenanceSites")}
                </p>
              ) : loadError ? (
                <div role="alert" className="notice notice--error">
                  <p>
                    {t("provenanceSiteManager.florabaseCouldNotLoadProvenance")}
                  </p>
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
              ) : (
                <>
                  <h3>
                    {t("provenanceSiteManager.noProvenanceSitesRecorded")}
                  </h3>
                  <p>
                    {t("provenanceSiteManager.aPrecisePlaceWhereBiological")}
                  </p>
                </>
              )}
            </MapMessage>
          </MapFrame>
        ) : (
          <Suspense
            fallback={
              <MapFrame label={mapLabel}>
                <MapMessage>
                  <p role="status">{t("provenanceSiteManager.loadingMap")}</p>
                </MapMessage>
              </MapFrame>
            }
          >
            <ProvenanceMap
              wheelZoom
              sites={mapPoints}
              selectedId={selected?.id ?? null}
              onSelect={(id) => {
                const site = listed.find((item) => item.id === id);
                if (!site) return;
                select(site);
                // On a phone the chosen site is in the other pane.
                if (mode === "map") {
                  onModeChange?.("browse");
                  requestAnimationFrame(() => {
                    document.getElementById("site-panel-title")?.focus();
                  });
                }
              }}
              label={mapLabel}
              note={
                mapPoints.length === 0 &&
                t("provenanceSiteManager.noCoordinatesRecordedForThese")
              }
            />
          </Suspense>
        )}
      </MapWorkspace>
      {confirmingDelete && selected && (
        <ConfirmDialog
          title={t("provenanceSiteManager.deleteProvenanceSite")}
          description={t("provenanceSiteManager.delete", {
            name: selected.name,
          })}
          confirmLabel={t("provenanceSiteManager.deleteProvenanceSite")}
          pending={pending}
          onClose={() => {
            setConfirmingDelete(false);
          }}
          onConfirm={() => {
            remove(selected);
          }}
        />
      )}
      {editing && (
        <TaskDialog
          title={
            selectedId
              ? t("provenanceSiteManager.editProvenanceSite")
              : t("provenanceSiteManager.newProvenanceSite")
          }
          dismissOnBackdrop
          onClose={dismiss}
        >
          <FormLayout
            className="identity-form"
            errors={errors}
            pending={pending}
            resetKey={selectedId ?? "new"}
            onSubmit={(event) => void submit(event)}
            header={
              <h2>
                {selectedId
                  ? t("provenanceSiteManager.editProvenanceSite")
                  : t("provenanceSiteManager.createProvenanceSite")}
              </h2>
            }
            cancel={
              <button
                type="button"
                className="button--secondary"
                disabled={pending}
                onClick={dismiss}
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
          >
            <FormSection
              id="essentials"
              title={t("provenanceSiteManager.essentials")}
            >
              <Field
                name="name"
                id="site-name"
                label={t("provenanceSiteManager.provenanceSiteName")}
                required
                help={t("provenanceSiteManager.aPrecisePlaceWhereBiological")}
              >
                {(control) => (
                  <input
                    {...control}
                    ref={nameInput}
                    disabled={pending}

                    maxLength={255}
                    value={form.name}
                    onChange={(event) => {
                      setForm({
                        ...form,
                        name: event.currentTarget.value,
                      });
                    }}
                  />
                )}
              </Field>
              <ReferencePicker
                id="site-place"
                fieldName="geographic_place_id"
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
            </FormSection>
            <FormSection
              id="coordinates"
              title={t("provenanceSiteManager.whereIsIt")}
            >
              <Suspense
                fallback={
                  <p role="status">{t("provenanceSiteManager.loadingMap")}</p>
                }
              >
                <PointPicker
                  latitude={form.latitude}
                  longitude={form.longitude}
                  accuracy={form.accuracy}
                  disabled={pending}
                  onPick={(point) => {
                    setForm((current) => ({
                      ...current,
                      latitude: point.latitude,
                      longitude: point.longitude,
                      accuracy:
                        point.accuracyM === null ? "" : String(point.accuracyM),
                    }));
                    setPicks((value) => value + 1);
                  }}
                  onClear={() => {
                    setForm((current) => ({
                      ...current,
                      latitude: "",
                      longitude: "",
                      accuracy: "",
                    }));
                    setPicks((value) => value + 1);
                  }}
                />
              </Suspense>
              <details className="site-coordinates">
                <summary>{t("provenanceSiteManager.enterCoordinates")}</summary>
                <CoordinateFields
                  key={picks}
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
                <Field
                  name="coordinate_accuracy_m"
                  id="site-accuracy"
                  label={t("provenanceSiteManager.coordinateAccuracyInMetres")}
                >
                  {(control) => (
                    <input
                      {...control}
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
                  )}
                </Field>
              </details>
            </FormSection>
            <FormSection id="notes" title={t("provenanceSiteManager.notes")}>
              <Field
                name="notes"
                id="site-notes"
                label={t("provenanceSiteManager.notes")}
              >
                {(control) => (
                  <textarea
                    {...control}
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
                )}
              </Field>
            </FormSection>
          </FormLayout>
        </TaskDialog>
      )}
      {discardDialog}
    </>
  );
}
