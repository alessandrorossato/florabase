import { useEffect, useState } from "react";

import { isExpectedAuthCancellation } from "../auth/api";
import { useOptionalAuth } from "../auth/context";
import { ActionButton } from "../components/Action";
import { PageHeader } from "../components/ReferenceUI";
import { Page } from "../components/WorkspaceUI";
import { TaxonomyRecheckDialog } from "../taxonomy/TaxonomyRecheckDialog";
import { AutomaticSourcesPanel } from "../enrichment-sources/AutomaticSourcesPanel";
import { CommonNamesLanguagePanel } from "./CommonNamesLanguagePanel";
import {
  getSystemReferences,
  type ReferenceSetupIndexStatus,
  type SystemReferences,
} from "./api";
import "./settings.css";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

const sources = [
  {
    name: t("dataSourcesScreen.worldFloraOnlineWfo"),
    use: t("dataSourcesScreen.taxonomyAcceptedNamesAndClassification"),
    access: t(
      "dataSourcesScreen.localReviewedSnapshotProvisionedAutomatically",
    ),
    licence: "CC0",
    where: "#/taxonomy",
    website: "https://www.worldfloraonline.org/",
    dataset: "https://doi.org/10.5281/zenodo.20782718",
  },
  {
    name: t("dataSourcesScreen.kewWcvp"),
    use: t("dataSourcesScreen.reviewableNativeRangeProposals"),
    access: t("dataSourcesScreen.localSealedIndexProvisionedAutomatically"),
    licence: "CC BY 3.0",
    where: "#/native-ranges",
    website: "https://powo.science.kew.org/about-wcvp",
    dataset: "https://sftp.kew.org/pub/data-repositories/WCVP/",
  },
  {
    name: "GBIF",
    use: t("dataSourcesScreen.referenceLinksOnBotanicalIdentities"),
    access: t("dataSourcesScreen.onlineOnlyWhenYouSearch"),
    licence: t("dataSourcesScreen.perDataset"),
    where: "#/species-distribution",
    website: "https://www.gbif.org/",
    dataset: "https://techdocs.gbif.org/en/openapi/",
  },
  {
    name: t("dataSourcesScreen.naturalEarth"),
    use: t("dataSourcesScreen.mapBoundariesForOverviewMaps"),
    access: t("dataSourcesScreen.bundledWithFlorabaseWorksOffline"),
    licence: t("dataSourcesScreen.publicDomain"),
    where: "#/map",
    website: "https://www.naturalearthdata.com/",
    dataset:
      "https://www.naturalearthdata.com/downloads/110m-cultural-vectors/110m-admin-0-details/",
  },
  {
    name: t("dataSourcesScreen.openstreetmapTiles"),
    use: t("dataSourcesScreen.optionalStreetLevelBasemap"),
    access: t("dataSourcesScreen.offUnlessTheOperatorEnables"),
    licence: t("dataSourcesScreen.odblProviderPolicyApplies"),
    where: "#/map",
    website: "https://www.openstreetmap.org/copyright",
    dataset: "https://operations.osmfoundation.org/policies/tiles/",
  },
  {
    name: t("dataSourcesScreen.yourOwnDataCsv"),
    use: t("dataSourcesScreen.bulkImportAndExportOf"),
    access: t("dataSourcesScreen.guidedImportWithPreviewNothing"),
    licence: t("dataSourcesScreen.yours"),
    where: "#/import-export",
  },
] as const;

function statusTone(index: ReferenceSetupIndexStatus): string {
  if (index.state === "ready" || (index.state === "manual" && index.available))
    return "ready";
  if (index.state === "preparing") return "preparing";
  if (index.state === "failed") return "failed";
  return "muted";
}

/** Settings → Data sources: what external data Florabase uses and the rules for adding more. */
export function DataSourcesScreen() {
  const auth = useOptionalAuth();
  const isAuthenticated = auth?.state.status === "authenticated";
  const demoReadOnly =
    auth?.state.status === "authenticated" && auth.state.session.demo_readonly;
  const capability = auth?.capability;
  const [references, setReferences] = useState<SystemReferences | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [recheckOpen, setRecheckOpen] = useState(false);
  const loadingStatus =
    isAuthenticated && references === null && statusError === null;

  useEffect(() => {
    if (!isAuthenticated || !capability?.isAuthorized()) return;
    const controller = new AbortController();
    void getSystemReferences(capability, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setReferences(data);
        setStatusError(null);
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(caught))
          return;
        setStatusError(t("dataSourcesScreen.couldNotLoadReferenceIndex"));
      });
    return () => {
      controller.abort();
    };
  }, [isAuthenticated, capability]);

  return (
    <Page className="settings-workspace" titleId="data-sources-heading">
      <PageHeader
        title={t("dataSourcesScreen.dataSources")}
        titleId="data-sources-heading"
        eyebrow={t("dataSourcesScreen.settings")}
        description={t("dataSourcesScreen.externalReferencesFlorabaseUsesHow")}
      />
      <div className="settings-content">
        {isAuthenticated && (
          <section
            className="settings-panel"
            aria-labelledby="sources-reference-status"
          >
            <h3 id="sources-reference-status">
              {t("dataSourcesScreen.referenceIndexStatus")}
            </h3>
            {loadingStatus && (
              <p role="status">
                {t("dataSourcesScreen.checkingReferenceIndexStatus")}
              </p>
            )}
            {statusError && <p role="alert">{statusError}</p>}
            {references && (
              <>
                <p className="reference-status-mode">
                  {t.rich("dataSourcesScreen.automaticBackgroundSetup", {
                    value: references.mode === "auto" ? "enabled" : "off",
                    strong: (chunks) => <strong>{chunks}</strong>,
                  })}
                </p>
                <dl className="reference-status-list">
                  <div className="reference-status-row">
                    <dt>{t("dataSourcesScreen.worldFloraOnlineWfoRelease")}</dt>
                    <dd className="reference-status-actions">
                      <span
                        className={`reference-status-badge reference-status-badge--${statusTone(references.wfo)}`}
                      >
                        {references.wfo.status}
                      </span>
                      {!demoReadOnly && references.wfo.available && (
                        <ActionButton
                          variant="secondary"
                          icon="refresh"
                          onClick={() => {
                            setRecheckOpen(true);
                          }}
                        >
                          {t("dataSourcesScreen.recheckAll")}
                        </ActionButton>
                      )}
                    </dd>
                  </div>
                  <div className="reference-status-row">
                    <dt>{t("dataSourcesScreen.kewWcvpV16")}</dt>
                    <dd>
                      <span
                        className={`reference-status-badge reference-status-badge--${statusTone(references.wcvp_v16)}`}
                      >
                        {references.wcvp_v16.status}
                      </span>
                    </dd>
                  </div>
                </dl>
              </>
            )}
          </section>
        )}
        <section className="settings-panel" aria-labelledby="sources-current">
          <h3 id="sources-current">{t("dataSourcesScreen.sourcesInUse")}</h3>
          <div className="data-sources-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("dataSourcesScreen.source")}</th>
                  <th scope="col">{t("dataSourcesScreen.usedFor")}</th>
                  <th scope="col">{t("dataSourcesScreen.howItIsReached")}</th>
                  <th scope="col">{t("dataSourcesScreen.licence")}</th>
                  <th scope="col">{t("dataSourcesScreen.links")}</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((source) => (
                  <tr key={source.name}>
                    <th scope="row">
                      <a href={source.where}>{source.name}</a>
                    </th>
                    <td>{source.use}</td>
                    <td>{source.access}</td>
                    <td>{source.licence}</td>
                    <td>
                      {"website" in source && (
                        <a
                          href={source.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={t("dataSourcesScreen.website", {
                            name: source.name,
                          })}
                        >
                          {t("dataSourcesScreen.websitePlain")}
                        </a>
                      )}
                      {"dataset" in source && (
                        <>
                          {" · "}
                          <a
                            href={source.dataset}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={t("dataSourcesScreen.dataSource", {
                              name: source.name,
                            })}
                          >
                            {t("dataSourcesScreen.dataSourcePlain")}
                          </a>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        {isAuthenticated && <AutomaticSourcesPanel readOnly={demoReadOnly} />}
        <CommonNamesLanguagePanel />
        <section className="settings-panel" aria-labelledby="sources-standard">
          <h3 id="sources-standard">
            {t("dataSourcesScreen.integrationStandardPlanned")}
          </h3>
          <p>{t("dataSourcesScreen.newReferencesAndBulkInput")}</p>
          <ul>
            <li>{t("dataSourcesScreen.localFirstAReviewedSnapshot")}</li>
            <li>{t("dataSourcesScreen.provenanceOnEveryValueWhich")}</li>
            <li>
              {t("dataSourcesScreen.explicitConfirmationASourceProposes")}
            </li>
            <li>{t("dataSourcesScreen.reversibleBulkInputPreviewValidate")}</li>
          </ul>
        </section>
      </div>
      {recheckOpen && !demoReadOnly && (
        <TaxonomyRecheckDialog
          scope="all"
          onClose={() => {
            setRecheckOpen(false);
          }}
        />
      )}
    </Page>
  );
}
