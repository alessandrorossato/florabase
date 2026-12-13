import { useEffect, useMemo, useState } from "react";

import { ActionButton } from "../components/Action";
import { PageHeader } from "../components/ReferenceUI";
import { Page } from "../components/WorkspaceUI";
import { PROJECT_URL, useReleaseDocs } from "./releaseDocs";
import { WHATS_NEW_RELEASES } from "../whats-new/releases";
import {
  resolveWhatsNewVersion,
  selectLatestWhatsNewReleases,
} from "../whats-new/state";
import {
  createWhatsNewStore,
  subscribeWhatsNewSettingsChanged,
} from "../whats-new/storage";
import { WhatsNewDialog } from "../whats-new/WhatsNewDialog";
import "./settings.css";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
import { whatsNewCatalog } from "../i18n/catalogs/whatsNew";
const t = getT(settingsCatalog);
const tWhatsNew = getT(whatsNewCatalog);

export { PROJECT_URL };

/** Same short form as the container startup banner. */
function shortRevision(revision: string): string {
  return /^[0-9a-f]{8,64}$/i.test(revision)
    ? revision.slice(0, 7).toLowerCase()
    : revision || t("aboutScreen.notRecorded");
}

/** Settings → About: running release, changelog, licence and project link. */
export function AboutScreen() {
  const { release, version, project, tag, blobBase } = useReleaseDocs();
  const whatsNewStore = useMemo(() => createWhatsNewStore(), []);
  const [whatsNewEnabled, setWhatsNewEnabled] = useState(true);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const syncEnabled = () => {
      void whatsNewStore.getEnabled().then((enabled) => {
        if (active) setWhatsNewEnabled(enabled);
      });
    };
    syncEnabled();
    const unsub = subscribeWhatsNewSettingsChanged(syncEnabled);
    return () => {
      active = false;
      unsub();
    };
  }, [whatsNewStore]);

  const latestWhatsNew = useMemo(
    () =>
      selectLatestWhatsNewReleases(
        WHATS_NEW_RELEASES,
        resolveWhatsNewVersion(),
      ),
    [],
  );

  return (
    <Page className="settings-workspace" titleId="about-heading">
      <PageHeader
        title={t("aboutScreen.about")}
        titleId="about-heading"
        eyebrow={t("aboutScreen.settings")}
        description={t("aboutScreen.whichFlorabaseReleaseIsRunning")}
      />
      <div className="settings-content">
        <section className="settings-panel" aria-labelledby="about-release">
          <h3 id="about-release">{t("aboutScreen.release")}</h3>
          <dl className="help-concepts">
            <dt>{t("aboutScreen.version")}</dt>
            <dd>{t("aboutScreen.florabase", { version })}</dd>
            <dt>{t("aboutScreen.imageRevision")}</dt>
            <dd>
              {release === undefined ? (
                <span role="status">{t("aboutScreen.checking")}</span>
              ) : release === null ? (
                t("aboutScreen.developmentBuildNoReleaseMetadata")
              ) : (
                <code>{shortRevision(release.revision)}</code>
              )}
            </dd>
            <dt>{t("aboutScreen.project")}</dt>
            <dd>
              <a href={project} target="_blank" rel="noopener noreferrer">
                {project}
              </a>
            </dd>
          </dl>
        </section>
        <section className="settings-panel" aria-labelledby="about-changes">
          <h3 id="about-changes">{t("aboutScreen.whatChanged")}</h3>
          <ul>
            <li>
              <a
                href={`${blobBase}/CHANGELOG.md`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("aboutScreen.changelogFor", { tag })}
              </a>
            </li>
            <li>
              <a
                href={`${project}/releases/tag/${tag}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("aboutScreen.releaseNotesFor", { tag })}
              </a>
            </li>
          </ul>
          <div className="whats-new-about-controls">
            <label className="whats-new-about-toggle">
              <input
                type="checkbox"
                checked={whatsNewEnabled}
                onChange={(event) => {
                  const next = event.currentTarget.checked;
                  setWhatsNewEnabled(next);
                  void whatsNewStore.setEnabled(next);
                }}
              />
              <span>{tWhatsNew("settingsToggleLabel")}</span>
            </label>
            <p className="whats-new-about-hint">
              {tWhatsNew("settingsToggleHint")}
            </p>
            <div className="whats-new-about-actions">
              <ActionButton
                type="button"
                variant="secondary"
                onClick={() => {
                  setWhatsNewOpen(true);
                }}
              >
                {tWhatsNew("viewWhatsNew")}
              </ActionButton>
            </div>
          </div>
        </section>
        <section className="settings-panel" aria-labelledby="about-licence">
          <h3 id="about-licence">{t("aboutScreen.licence")}</h3>
          <p>{t("aboutScreen.florabaseIsFreeSoftwareUnder")}</p>
          <ul>
            <li>
              <a href="/LICENSE" target="_blank" rel="noopener noreferrer">
                {t("aboutScreen.licenceText")}
              </a>
            </li>
            <li>
              <a
                href="/THIRD_PARTY_NOTICES.txt"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("aboutScreen.thirdPartyNotices")}
              </a>
            </li>
          </ul>
        </section>
      </div>
      {whatsNewOpen && (
        <WhatsNewDialog
          releases={latestWhatsNew.releases}
          extraCount={latestWhatsNew.extraCount}
          projectUrl={project}
          onClose={() => {
            setWhatsNewOpen(false);
          }}
        />
      )}
    </Page>
  );
}
