import { useEffect, useState } from "react";

import { isExpectedAuthCancellation } from "../auth/api";
import { useOptionalAuth } from "../auth/context";
import { PageHeader } from "../components/ReferenceUI";
import { Page } from "../components/WorkspaceUI";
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
    name: "World Flora Online (WFO)",
    use: "Taxonomy: accepted names and classification",
    access:
      "Local reviewed snapshot; provisioned automatically in the background when enabled, or mounted manually",
    licence: "CC0",
    where: "#/taxonomy",
    website: "https://www.worldfloraonline.org/",
    dataset: "https://doi.org/10.5281/zenodo.20782718",
  },
  {
    name: "Kew WCVP",
    use: "Reviewable native-range proposals",
    access:
      "Local sealed index; provisioned automatically in the background when enabled, or mounted manually",
    licence: "CC BY 3.0",
    where: "#/native-ranges",
    website: "https://powo.science.kew.org/about-wcvp",
    dataset: "https://sftp.kew.org/pub/data-repositories/WCVP/",
  },
  {
    name: "GBIF",
    use: "Reference links on botanical identities and occurrence evidence for one identity at a time",
    access:
      "Online, only when you search, confirm or refresh a GBIF link, or press Load on a confirmed link",
    licence: "Per dataset",
    where: "#/species-distribution",
    website: "https://www.gbif.org/",
    dataset: "https://techdocs.gbif.org/en/openapi/",
  },
  {
    name: "Natural Earth",
    use: "Map boundaries for overview maps",
    access: "Bundled with Florabase, works offline",
    licence: "Public domain",
    where: "#/map",
    website: "https://www.naturalearthdata.com/",
    dataset:
      "https://www.naturalearthdata.com/downloads/110m-cultural-vectors/110m-admin-0-details/",
  },
  {
    name: "OpenStreetMap tiles",
    use: "Optional street-level basemap",
    access: "Off unless the operator enables it in runtime-config.js",
    licence: "ODbL, provider policy applies",
    where: "#/map",
    website: "https://www.openstreetmap.org/copyright",
    dataset: "https://operations.osmfoundation.org/policies/tiles/",
  },
  {
    name: "Your own data (CSV)",
    use: "Bulk import and export of collection records",
    access: "Guided import with preview; nothing is written before you confirm",
    licence: "Yours",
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
  const capability = auth?.capability;
  const [references, setReferences] = useState<SystemReferences | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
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
                    <dt>{t("dataSourcesScreen.worldFloraOnlineWfo2026")}</dt>
                    <dd>
                      <span
                        className={`reference-status-badge reference-status-badge--${statusTone(references.wfo)}`}
                      >
                        {references.wfo.status}
                      </span>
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
                          {t("dataSourcesScreen.website2")}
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
                            {t("dataSourcesScreen.dataSource2")}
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
    </Page>
  );
}
