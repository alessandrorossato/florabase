import "../geography/geography.css";
import { PageFrame } from "../components/PageFrame";
import { geographyPageMeta } from "../geography/routes";
import { ActionButton } from "../components/Action";
import {
  DirectoryFilterSelect,
  DirectoryTools,
} from "../components/DirectoryTools";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { BotanicalName, DirectorySearch } from "../components/ReferenceUI";
import { MapFrame, MapMessage, MapPanel } from "../maps/MapFrame";
import { MapMetrics } from "../maps/MapMetrics";
import { comparedSpecies, forgetComparison } from "../maps/chosenSpecies";
import { MapSwitch } from "../maps/MapSwitch";
import { MapWorkspace } from "../maps/MapWorkspace";
import { OccurrenceMapPanel } from "../occurrence-map/OccurrenceMapPanel";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import {
  getRepresentedIdentity,
  listRepresentedIdentities,
  type IdentityPage,
  type RepresentedIdentity,
  type Scope,
} from "./api";
import "./species-distribution.css";
import { getT } from "../i18n";
import { speciesDistributionCatalog } from "../i18n/catalogs/speciesDistribution";
const t = getT(speciesDistributionCatalog);

const scopes: { value: Scope; label: string }[] = [
  { value: "all", label: t("speciesDistributionScreen.allRepresented") },
  { value: "living", label: t("speciesDistributionScreen.living") },
  { value: "current", label: t("speciesDistributionScreen.current") },
  { value: "historical", label: t("speciesDistributionScreen.historical") },
];
const eligibility = {
  available: t("speciesDistributionScreen.occurrenceMapAvailable"),
  not_linked: t("speciesDistributionScreen.externalTaxonNotLinked"),
  needs_review: t("speciesDistributionScreen.externalLinkNeedsReview"),
  incompatible: t(
    "speciesDistributionScreen.externalLinkUnavailableIncompatible",
  ),
};

function Representation({ identity }: { identity: RepresentedIdentity }) {
  return (
    <span className="distribution-context">
      <strong>
        {identity.representation === "living"
          ? t("speciesDistributionScreen.living")
          : identity.representation === "current"
            ? t("speciesDistributionScreen.current")
            : t("speciesDistributionScreen.historical")}
      </strong>
      <span>
        {t("speciesDistributionScreen.currentRetainedRecords", {
          current_records: String(identity.current_records),
          retained_records: identity.retained_records,
        })}
      </span>
    </span>
  );
}

/** The map's place while there is no map to draw. */
function DistributionMessage({ children }: { children: ReactNode }) {
  return (
    <MapFrame
      label={t("speciesDistributionScreen.occurrenceDensityMap")}
      footer={
        <p className="map-frame__note">
          {t("speciesDistributionScreen.occurrenceRecordsShowObservedPresence")}
        </p>
      }
    >
      <MapMessage>{children}</MapMessage>
    </MapFrame>
  );
}

function SelectedIdentity({
  id,
  scope,
  onClear,
}: {
  id: string;
  scope: Scope;
  onClear: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [identity, setIdentity] = useState<RepresentedIdentity | null>(null);
  const [error, setError] = useState<"missing" | "error" | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getRepresentedIdentity(id, scope, capability, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setIdentity(value);
          setError(null);
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else
          setError(
            failure instanceof ApiError && failure.status === 404
              ? "missing"
              : "error",
          );
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, id, scope, attempt, sessionExpired]);
  if (error)
    return (
      <DistributionMessage>
        <div role="alert" className="notice notice--error">
          <p>
            {error === "missing"
              ? t("speciesDistributionScreen.theSelectedIdentityIsMissing")
              : t("speciesDistributionScreen.couldNotLoadTheSelected")}
          </p>
          <p className="field-help">
            {t("speciesDistributionScreen.selectedIdentity", { id })}
          </p>
          <ActionButton
            icon="clear-selection"
            type="button"
            className="button--secondary"
            onClick={onClear}
          >
            {t("speciesDistributionScreen.clearSelection")}
          </ActionButton>
          {error === "error" && (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setAttempt((value) => value + 1);
              }}
            >
              {t("speciesDistributionScreen.retrySelectedIdentity")}
            </button>
          )}
        </div>
      </DistributionMessage>
    );
  if (!identity)
    return (
      <DistributionMessage>
        <p role="status">
          {t("speciesDistributionScreen.loadingSelectedSpecies")}
        </p>
      </DistributionMessage>
    );
  const inspector = (
    <section
      className="map-panel-selected"
      aria-label={t("speciesDistributionScreen.selectedSpecies")}
    >
      <p className="map-panel-selected__eyebrow">
        {t("speciesDistributionScreen.selectedSpecies")}
      </p>
      <h3>
        <BotanicalName
          label={identity.display_label}
          scientificName={identity.scientific_name}
        />
      </h3>
      {identity.common_name && <p>{identity.common_name}</p>}
      <Representation identity={identity} />
      <p>
        <a href={`#/identities/${identity.id}?tab=reference`}>
          {t("speciesDistributionScreen.botanicalIdentityDetailsAndExternal")}
        </a>
      </p>

      <p className="field-help">
        {identity.external_taxon_id ? (
          <>
            {t("speciesDistributionScreen.linkedGbifTaxon")}{" "}
            <code>{identity.external_taxon_id}</code>
          </>
        ) : (
          eligibility[identity.occurrence_eligibility]
        )}
      </p>
      <ActionButton
        icon="clear-selection"
        type="button"
        className="button--secondary"
        onClick={onClear}
      >
        {t("speciesDistributionScreen.clearSelection")}
      </ActionButton>
    </section>
  );
  if (!identity.matches_scope)
    return (
      <>
        <MapPanel>{inspector}</MapPanel>
        <DistributionMessage>
          <p role="status">
            {t("speciesDistributionScreen.theSelectedIdentityNoLonger")}
          </p>
        </DistributionMessage>
      </>
    );
  if (identity.occurrence_eligibility !== "available")
    return (
      <>
        <MapPanel>{inspector}</MapPanel>
        <DistributionMessage>
          <h3>{eligibility[identity.occurrence_eligibility]}</h3>
          <p>
            {t(
              "speciesDistributionScreen.occurrenceDistributionIsUnavailableUntil",
            )}
          </p>
          <a
            className="button-link button--secondary"
            href={`#/identities/${identity.id}?tab=source`}
          >
            {t("speciesDistributionScreen.linkBotanicalSource")}
          </a>
        </DistributionMessage>
      </>
    );
  return (
    <OccurrenceMapPanel
      wheelZoom
      key={`${identity.id}:${identity.external_taxon_id ?? ""}`}
      identityId={identity.id}
      identityLabel={
        <BotanicalName
          label={identity.display_label}
          scientificName={identity.scientific_name}
        />
      }
      link={{ provider: "gbif", external_id: identity.external_taxon_id ?? "" }}
      inspector={inspector}
    />
  );
}

export function SpeciesDistributionScreen() {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [offset, setOffset] = useState(0);
  const [navigation, setNavigation] = useState(0);
  const reset = useCallback(() => {
    setOffset(0);
    setNavigation((value) => value + 1);
  }, []);
  const view = useDirectoryView("species_distribution", reset);
  const { q, scope, identity: selectedId } = view.state;
  const [result, setResult] = useState<{
    key: string;
    page: IdentityPage;
  } | null>(null);
  const [failedQuery, setFailedQuery] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const queryKey = JSON.stringify([q, scope, offset, navigation, attempt]);
  const page = result?.key === queryKey ? result.page : null;
  const failed = failedQuery === queryKey;
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void listRepresentedIdentities(
        q,
        scope,
        offset,
        capability,
        controller.signal,
      )
        .then((value) => {
          if (!controller.signal.aborted) {
            setResult({ key: queryKey, page: value });
            setFailedQuery(null);
          }
        })
        .catch((failure: unknown) => {
          if (controller.signal.aborted || isExpectedAuthCancellation(failure))
            return;
          if (failure instanceof ApiError && failure.status === 401)
            sessionExpired();
          else setFailedQuery(queryKey);
        });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [authorized, capability, q, scope, offset, queryKey, sessionExpired]);
  // The inspector (and this list with it) remounts while a selection loads, so the list
  // scrolls its selected species into view, and returns focus to it after a keyboard or
  // pointer choice, every time it mounts or its page changes.
  const focusAfterChoice = useRef<string | null>(null);
  const placeSelection = useCallback((list: HTMLUListElement | null) => {
    if (!list) return;
    const chosen = list.querySelector<HTMLButtonElement>(
      '.distribution-choice[aria-pressed="true"]',
    );
    if (!chosen) return;
    list.scrollTop = Math.max(0, chosen.offsetTop - list.clientHeight / 2);
    const active = document.activeElement;
    if (
      focusAfterChoice.current === chosen.dataset.identityId &&
      (!active || active === document.body || !active.isConnected)
    )
      chosen.focus({ preventScroll: true });
  }, []);
  function search(id: string, label: string): ReactNode {
    return (
      <DirectorySearch
        id={id}
        label={label}
        hideLabel
        placeholder={t("speciesDistributionScreen.scientificNameCommonNameOr")}
        value={q}
        onChange={(value) => {
          setOffset(0);
          view.update("q", Array.from(value).slice(0, 200).join(""));
        }}
      />
    );
  }
  const clearSpecies = () => {
    forgetComparison();
    view.update("identity", "");
  };
  const chooser = (
    <section
      className="distribution-browser"
      aria-labelledby="represented-title"
    >
      <div className="distribution-browser__heading">
        <h3 id="represented-title">{t("speciesDistributionScreen.species")}</h3>
      </div>
      {failed ? (
        <p className="field-help">
          {t("speciesDistributionScreen.theSpeciesListIsUnavailable")}
        </p>
      ) : !page ? (
        <p role="status">
          {t("speciesDistributionScreen.loadingRepresentedIdentities")}
        </p>
      ) : !page.items.length ? (
        <p className="empty-state">
          {t("speciesDistributionScreen.noRepresentedIdentitiesMatchThese")}
        </p>
      ) : (
        <>
          <ul
            className="distribution-identities map-panel-list map-panel-list--scroll"
            ref={placeSelection}
            key={`${String(offset)}:${selectedId}`}
          >
            {page.items.map((identity) => (
              <li key={identity.id}>
                <button
                  type="button"
                  className="distribution-choice map-panel-row"
                  aria-pressed={selectedId === identity.id}
                  data-identity-id={identity.id}
                  onClick={() => {
                    focusAfterChoice.current = identity.id;
                    forgetComparison(identity.id);
                    view.update("identity", identity.id);
                  }}
                >
                  <span className="map-panel-row__name">
                    <BotanicalName
                      label={identity.display_label}
                      scientificName={identity.scientific_name}
                    />
                  </span>
                  <span
                    className="map-panel-row__meta"
                    data-ready={identity.occurrence_eligibility === "available"}
                  >
                    {eligibility[identity.occurrence_eligibility]}
                  </span>
                  {identity.common_name && (
                    <span className="map-panel-row__detail">
                      {identity.common_name}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          {(offset > 0 || offset + page.items.length < page.total) && (
            <nav
              className="actions"
              aria-label={t(
                "speciesDistributionScreen.representedIdentityPages",
              )}
            >
              <button
                type="button"
                className="button--secondary"
                disabled={offset === 0}
                onClick={() => {
                  setOffset((value) => Math.max(0, value - 50));
                }}
              >
                {t("speciesDistributionScreen.previous")}
              </button>
              <span>
                {t("speciesDistributionScreen.page", {
                  value: String(Math.floor(offset / 50) + 1),
                })}
              </span>
              <button
                type="button"
                className="button--secondary"
                disabled={
                  offset + page.items.length >= page.total || offset >= 100000
                }
                onClick={() => {
                  setOffset((value) => value + 50);
                }}
              >
                {t("speciesDistributionScreen.next")}
              </button>
            </nav>
          )}
        </>
      )}
      <p className="field-help">
        {t("speciesDistributionScreen.oneSpeciesAtATime")}
      </p>
    </section>
  );
  return (
    <section
      className="workspace geography-map species-distribution"
      aria-labelledby="geography-species-distribution-title"
    >
      <PageFrame
        {...geographyPageMeta("species-distribution")}
        directory
        description={t(
          "speciesDistributionScreen.observedOccurrenceEvidenceForYour",
        )}
        siblings={
          <MapSwitch
            current="species-distribution"
            species={comparedSpecies(selectedId)}
            onClearSpecies={clearSpecies}
          />
        }
        tools={
          <DirectoryTools
            name={t("speciesDistributionScreen.speciesDistribution")}
            search={search(
              "distribution-search",
              t("speciesDistributionScreen.searchSpecies"),
            )}
            savedViews={
              <SavedViews
                surface="species_distribution"
                state={view.savedState}
              />
            }
            activeFilters={
              scope === "all"
                ? []
                : [
                    {
                      label: t("speciesDistributionScreen.representation"),
                      value:
                        scopes.find((item) => item.value === scope)?.label ??
                        scope,
                      onRemove: () => {
                        setOffset(0);
                        view.update("scope", "all");
                      },
                    },
                  ]
            }
            filters={
              <>
                <DirectoryFilterSelect
                  label={t(
                    "speciesDistributionScreen.collectionRepresentation",
                  )}
                  value={scope}
                  options={scopes}
                  onChange={(value) => {
                    setOffset(0);
                    view.update("scope", value);
                  }}
                />
                <p className="field-help">
                  {t("speciesDistributionScreen.livingIncludesActivePlantsAnd")}
                </p>
              </>
            }
          />
        }
      />
      <MapMetrics
        label={t("speciesDistributionScreen.collectionOccurrenceReadiness")}
        failed={failed}
        items={[
          {
            label: t("speciesDistributionScreen.representedIdentities"),
            value: page?.total,
            context: `${scopes.find((item) => item.value === scope)?.label ?? scope}${
              q ? t("speciesDistributionScreen.matching", { q }) : ""
            }`,
          },
          {
            label: t("speciesDistributionScreen.eligibleGbifLinks"),
            value: page?.occurrence_ready,
            context: t("speciesDistributionScreen.canBeMapped"),
          },
          {
            label: t("speciesDistributionScreen.withoutEligibleLink"),
            value: page ? page.total - page.occurrence_ready : undefined,
            context: t("speciesDistributionScreen.cannotBeMappedYet"),
          },
        ]}
      />
      {failed && (
        <p role="alert">
          {t("speciesDistributionScreen.couldNotLoadRepresentedIdentities")}{" "}
          <button
            type="button"
            onClick={() => {
              setFailedQuery(null);
              setAttempt((value) => value + 1);
            }}
          >
            {t("speciesDistributionScreen.retryIdentities")}
          </button>
        </p>
      )}
      <MapWorkspace
        label={t("speciesDistributionScreen.occurrenceDensityMap")}
        showStyleControl
        browserLabel={t("speciesDistributionScreen.inspector")}
        browser={chooser}
        revealMapFor={selectedId}
      >
        {selectedId ? (
          <SelectedIdentity
            key={`${selectedId}:${scope}:${q}:${String(navigation)}`}
            id={selectedId}
            scope={scope}
            onClear={clearSpecies}
          />
        ) : (
          <DistributionMessage>
            <h3>{t("speciesDistributionScreen.selectASpecies")}</h3>
            <p>
              {t(
                "speciesDistributionScreen.chooseARepresentedBotanicalIdentity",
              )}
            </p>
          </DistributionMessage>
        )}
      </MapWorkspace>
    </section>
  );
}
