import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { InfoDisclosure } from "../components/ContextualHelp";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
  type FormErrorSpec,
} from "../components/form/formErrors";
import { partAreas } from "./nativeRangeCoverage";
import { NativeRangeAreas } from "./NativeRangeAreas";
import { NativeRangeEnrichmentPanel } from "./NativeRangeEnrichmentPanel";
import {
  listGeographicPlaces,
  type GeographicPlaceResponse,
} from "../geographic-places/api";
import {
  addBotanicalNativeRange,
  listBotanicalNativeRanges,
  removeBotanicalNativeRange,
  type BotanicalNativeRangeResponse,
} from "./api";
import { getWcvpKewData, type KewIdentityDataResponse } from "./enrichment-api";
import { getT } from "../i18n";
import { botanicalProfilesCatalog } from "../i18n/catalogs/botanicalProfiles";
const t = getT(botanicalProfilesCatalog);

function PartOfCountry({ areas }: { areas: string[] | null }) {
  if (!areas) return null;
  return (
    <small>
      {areas.length > 0
        ? t("nativeRange.partOfCountryAreas", { areas: areas.join(", ") })
        : t("nativeRange.partOfCountry")}
    </small>
  );
}

const rangeErrorSpec: FormErrorSpec = {
  codes: {
    botanical_native_range_exists: "geographic_place_id",
    geographic_place_not_found: "geographic_place_id",
  },
  codeMessages: {
    botanical_native_range_exists: t(
      "botanicalNativeRangeManager.thatGeographicPlaceIsAlready",
    ),
  },
  forbidden: t("botanicalNativeRangeManager.florabaseCouldNotAuthorizeThis"),
  fallback: t("botanicalNativeRangeManager.florabaseCouldNotAddThis"),
};

function sortedRanges(ranges: BotanicalNativeRangeResponse[]) {
  return ranges.sort((first, second) =>
    first.geographic_place_path.localeCompare(
      second.geographic_place_path,
      undefined,
      { sensitivity: "base" },
    ),
  );
}

type LoadState =
  | {
      status: "ready";
      ranges: BotanicalNativeRangeResponse[];
      places: GeographicPlaceResponse[];
    }
  | { status: "loading" | "error" };
type MutationState =
  | { status: "idle" | "saving" }
  | { status: "success" | "error"; message: string };

export function BotanicalNativeRangeManager({
  identityId,
  scientificName,
  reviewWcvp = false,
  onEditStateChange,
}: {
  identityId: string;
  /** Fills the Kew name search. */
  scientificName?: string;
  /** Start with the Kew name search open. */
  reviewWcvp?: boolean;
  onEditStateChange?: (dirty: boolean, pending: boolean) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [mutation, setMutation] = useState<MutationState>({ status: "idle" });
  const [errors, setErrors] = useState<FormError[]>([]);
  const [selectedPlaceId, setSelectedPlaceId] = useState("");
  const [managing, setManaging] = useState(false);
  const [areaPending, setAreaPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [focusPlaceId, setFocusPlaceId] = useState<string | null>(null);
  const [kewData, setKewData] = useState<KewIdentityDataResponse | null>(null);
  const [introducedExpandedId, setIntroducedExpandedId] = useState<
    string | null
  >(null);
  const introducedExpanded = introducedExpandedId === identityId;
  const focusSelector = () => {
    document.getElementById(`native-range-place-${identityId}`)?.focus();
  };
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const addedButtonRef = useRef<HTMLButtonElement>(null);
  const manageTriggerRef = useRef<HTMLButtonElement>(null);
  const doneButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void Promise.all([
      listBotanicalNativeRanges(identityId, capability, controller.signal),
      listGeographicPlaces(capability, controller.signal),
    ])
      .then(([ranges, places]) => {
        setLoad({ status: "ready", ranges, places });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setLoad({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, identityId, attempt]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getWcvpKewData(identityId, capability, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setKewData(data);
      })
      .catch(() => {
        // Failure here never hides the recorded native range.
        if (!controller.signal.aborted) setKewData(null);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, identityId, attempt]);

  useEffect(() => {
    if (mutation.status === "error") feedbackRef.current?.focus();
    if (mutation.status === "success" && focusPlaceId) {
      addedButtonRef.current?.focus();
    }
  }, [focusPlaceId, mutation]);

  const availablePlaces = useMemo(() => {
    if (load.status !== "ready") return [];
    const linked = new Set(load.ranges.map((item) => item.geographic_place_id));
    return load.places.filter(
      (place) => place.retired_at === null && !linked.has(place.id),
    );
  }, [load]);

  useEffect(() => {
    onEditStateChange?.(
      Boolean(selectedPlaceId),
      mutation.status === "saving" || areaPending,
    );
  }, [selectedPlaceId, mutation.status, areaPending, onEditStateChange]);

  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);
  const pending = mutation.status === "saving" || areaPending;
  const readOnly =
    auth.state.status !== "authenticated" ||
    !auth.state.session.owner ||
    auth.state.session.demo_readonly;

  async function addRange(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || load.status !== "ready" || !csrfToken) return;
    const found = collectErrors(event.currentTarget);
    setErrors(found);
    if (found.length) return;
    await addPlace(selectedPlaceId);
  }

  async function addPlace(placeId: string) {
    if (pending || load.status !== "ready" || !csrfToken) return;
    setMutation({ status: "saving" });
    try {
      const added = await addBotanicalNativeRange(
        identityId,
        placeId,
        csrfToken,
        capability,
      );
      setFocusPlaceId(added.geographic_place_id);
      setLoad({
        ...load,
        ranges: sortedRanges([...load.ranges, added]),
      });
      setSelectedPlaceId((current) => (current === placeId ? "" : current));
      setMutation({
        status: "success",
        message: t("botanicalNativeRangeManager.wasAddedToTheNative", {
          geographic_place_path: added.geographic_place_path,
        }),
      });
    } catch (error: unknown) {
      setMutation({ status: "idle" });
      if (error instanceof ApiError && error.status === 401) sessionExpired();
      else setErrors(formErrorsFrom(error, rangeErrorSpec));
    }
  }

  /** Adds the areas' countries one after another; says which were added and whether any failed. */
  async function addPlaces(
    placeIds: string[],
  ): Promise<{ added: string[]; failed: boolean }> {
    if (pending || load.status !== "ready" || !csrfToken)
      return { added: [], failed: true };
    setMutation({ status: "saving" });
    const added: BotanicalNativeRangeResponse[] = [];
    let failed = false;
    let alreadyRecorded = false;
    for (const placeId of placeIds) {
      try {
        added.push(
          await addBotanicalNativeRange(
            identityId,
            placeId,
            csrfToken,
            capability,
          ),
        );
      } catch (error: unknown) {
        if (error instanceof ApiError && error.status === 409) {
          // Recorded meanwhile, or by an answer that got lost: go on with the others.
          alreadyRecorded = true;
          continue;
        }
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        failed = true;
        break;
      }
    }
    setMutation({ status: "idle" });
    const ids = added.map((range) => range.geographic_place_id);
    if (added.length > 0) {
      setFocusPlaceId(null);
      setLoad((current) =>
        current.status === "ready"
          ? {
              ...current,
              ranges: sortedRanges([
                ...current.ranges.filter(
                  (range) => !ids.includes(range.geographic_place_id),
                ),
                ...added,
              ]),
            }
          : current,
      );
      setSelectedPlaceId((current) => (ids.includes(current) ? "" : current));
    }
    if (alreadyRecorded) setAttempt((value) => value + 1);
    return { added: ids, failed };
  }

  async function removeRange(range: BotanicalNativeRangeResponse) {
    if (pending || load.status !== "ready") return;
    setMutation({ status: "saving" });
    try {
      await removeBotanicalNativeRange(
        identityId,
        range.geographic_place_id,
        csrfToken,
        capability,
      );
      setLoad({
        ...load,
        ranges: load.ranges.filter(
          (item) => item.geographic_place_id !== range.geographic_place_id,
        ),
      });
      setFocusPlaceId(null);
      setMutation({
        status: "success",
        message: t("botanicalNativeRangeManager.wasRemovedFromTheNative", {
          geographic_place_path: range.geographic_place_path,
        }),
      });
      requestAnimationFrame(focusSelector);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401)
        auth.sessionExpired();
      else
        setMutation({
          status: "error",
          message: t("botanicalNativeRangeManager.florabaseCouldNotRemoveThis"),
        });
    }
  }

  return (
    <section className="native-range" aria-labelledby="native-range-title">
      <div>
        <h4 id="native-range-title">
          {t("botanicalNativeRangeManager.nativeRange")}
        </h4>
      </div>
      {load.status === "ready" && !readOnly && csrfToken && (
        <NativeRangeAreas
          identityId={identityId}
          csrfToken={csrfToken}
          capability={capability}
          recordedIds={load.ranges.map((range) => range.geographic_place_id)}
          disabled={pending}
          onAddPlaces={addPlaces}
          onPendingChange={setAreaPending}
          onSessionExpired={sessionExpired}
        />
      )}
      {/* Its Apply reloads the range, which must not cross the additions above. */}
      <div className="range-enrichment-slot" inert={pending}>
        <NativeRangeEnrichmentPanel
          key={`${identityId}:${scientificName ?? ""}`}
          identityId={identityId}
          scientificName={scientificName}
          startOpen={reviewWcvp}
          onApplied={() => {
            setLoad({ status: "loading" });
            setAttempt((value) => value + 1);
          }}
        />
      </div>
      {load.status === "loading" && (
        <p>{t("botanicalNativeRangeManager.loadingNativeRange")}</p>
      )}
      {load.status === "error" && (
        <div className="notice notice--error" role="alert">
          <p>{t("botanicalNativeRangeManager.florabaseCouldNotLoadThis")}</p>
          <button
            type="button"
            onClick={() => {
              setLoad({ status: "loading" });
              setAttempt((value) => value + 1);
            }}
          >
            {t("botanicalNativeRangeManager.retryNativeRange")}
          </button>
        </div>
      )}
      {load.status === "ready" && (
        <>
          {load.ranges.length === 0 ? (
            <p className="profile-empty">
              {t("botanicalNativeRangeManager.noStructuredNativeRangeRecorded")}
            </p>
          ) : (
            <ul className="native-range-list">
              {load.ranges.map((range) => (
                <li key={range.geographic_place_id}>
                  <div>
                    <strong>{range.geographic_place_name}</strong>
                    <small>{range.geographic_place_path}</small>
                    <PartOfCountry areas={partAreas(range)} />
                  </div>
                  {managing && (
                    <button
                      type="button"
                      className="button--secondary"
                      disabled={pending}
                      ref={
                        focusPlaceId === range.geographic_place_id
                          ? addedButtonRef
                          : undefined
                      }
                      aria-label={t(
                        "botanicalNativeRangeManager.removeFromNativeRange",
                        { geographic_place_name: range.geographic_place_name },
                      )}
                      onClick={() => {
                        void removeRange(range);
                      }}
                    >
                      {t("botanicalNativeRangeManager.remove")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!managing ? (
            <button
              className="button--secondary"
              type="button"
              ref={manageTriggerRef}
              onClick={() => {
                setManaging(true);
                requestAnimationFrame(() => {
                  if (availablePlaces.length > 0) focusSelector();
                  else doneButtonRef.current?.focus();
                });
              }}
            >
              {t("botanicalNativeRangeManager.manageNativeRange")}
            </button>
          ) : (
            <>
              <FormLayout
                errors={errors}
                pending={pending}
                onSubmit={(event) => void addRange(event)}
                cancel={
                  <button
                    className="button--secondary"
                    type="button"
                    ref={doneButtonRef}
                    disabled={pending}
                    onClick={() => {
                      setSelectedPlaceId("");
                      setErrors([]);
                      setMutation({ status: "idle" });
                      setManaging(false);
                      requestAnimationFrame(() =>
                        manageTriggerRef.current?.focus(),
                      );
                    }}
                  >
                    {t("botanicalNativeRangeManager.done")}
                  </button>
                }
                submit={
                  <button
                    className="button--primary"
                    type="submit"
                    disabled={pending || availablePlaces.length === 0}
                  >
                    {pending
                      ? t("botanicalNativeRangeManager.saving")
                      : t("botanicalNativeRangeManager.addPlace")}
                  </button>
                }
              >
                <ReferencePicker
                  id={`native-range-place-${identityId}`}
                  fieldName="geographic_place_id"
                  label={t("botanicalNativeRangeManager.geographicPlace")}
                  help={t.rich(
                    "botanicalNativeRangeManager.selectAnExactNamedArea",
                    { a: (chunks) => <a href="#/geography">{chunks}</a> },
                  )}
                  required
                  openOnFocus={false}
                  placeholder={t(
                    "botanicalNativeRangeManager.chooseAnExactNamedArea",
                  )}
                  disabled={pending || availablePlaces.length === 0}
                  choices={availablePlaces.map((place) => ({
                    id: place.id,
                    label: `${place.name} — ${place.display_path}`,
                  }))}
                  value={selectedPlaceId}
                  onChange={(id) => {
                    setSelectedPlaceId(id);
                    setMutation({ status: "idle" });
                  }}
                />
              </FormLayout>
            </>
          )}
          {(() => {
            const introducedCountries = kewData?.available
              ? (kewData.introduced_countries ?? [])
              : [];
            const unplacedIntroduced = kewData?.available
              ? (kewData.unplaced_introduced_areas ?? [])
              : [];
            if (
              !kewData?.available ||
              (introducedCountries.length === 0 &&
                unplacedIntroduced.length === 0)
            ) {
              return null;
            }
            return (
              <div className="introduced-range">
                <h5>
                  {t("nativeRange.introducedIn", {
                    count: introducedCountries.length,
                  })}
                </h5>
                {introducedCountries.length > 0 && (
                  <>
                    <ul className="introduced-range__list">
                      {(introducedExpanded
                        ? introducedCountries
                        : introducedCountries.slice(0, 12)
                      ).map((country) => (
                        <li key={country.geographic_place_id}>
                          <span>{country.geographic_place_path}</span>
                          {country.coverage === "part" && (
                            <>
                              {" "}
                              <PartOfCountry
                                areas={country.source_areas ?? null}
                              />
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                    {introducedCountries.length > 12 && (
                      <button
                        type="button"
                        className="ghost small"
                        aria-expanded={introducedExpanded}
                        onClick={() => {
                          setIntroducedExpandedId((prev) =>
                            prev === identityId ? null : identityId,
                          );
                        }}
                      >
                        {introducedExpanded
                          ? t("nativeRange.showFewerIntroduced")
                          : t("nativeRange.showAllIntroduced", {
                              count: introducedCountries.length,
                            })}
                      </button>
                    )}
                  </>
                )}
                {unplacedIntroduced.length > 0 && (
                  <p className="field-help">
                    {t("nativeRange.introducedUnplaced", {
                      areas: unplacedIntroduced
                        .map((item) => item.name)
                        .join(", "),
                    })}
                  </p>
                )}
                {kewData.source?.version && (
                  <p className="field-help">
                    {t("nativeRange.kewAttribution", {
                      version: kewData.source.version,
                    })}
                  </p>
                )}
              </div>
            );
          })()}
          <InfoDisclosure
            label={t("botanicalNativeRangeManager.aboutNativeRange")}
          >
            {t("botanicalNativeRangeManager.nativeRangeDescribesWhereThe")}
          </InfoDisclosure>
        </>
      )}
      {(mutation.status === "success" || mutation.status === "error") && (
        <p
          className={
            mutation.status === "error"
              ? "notice notice--error"
              : "notice notice--success"
          }
          role={mutation.status === "error" ? "alert" : "status"}
          ref={feedbackRef}
          tabIndex={mutation.status === "error" ? -1 : undefined}
        >
          {mutation.message}
        </p>
      )}
    </section>
  );
}
