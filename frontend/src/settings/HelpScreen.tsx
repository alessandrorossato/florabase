import { useOptionalAuth } from "../auth/context";
import { visibleWorkspace, workspaces } from "../shell/navigation";
import { sectionDescriptions } from "../shell/sectionDescriptions";
import { requestStartTour } from "../shell/tour/tourTrigger";
import { useReleaseDocs } from "./releaseDocs";
import { SettingsGroup, SettingsPage } from "./SettingsPage";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

/** Settings → Help: what each workspace and page is for, built from the navigation itself. */
export function HelpScreen({ onStartTour }: { onStartTour?: () => void } = {}) {
  const { blobBase, tag } = useReleaseDocs();
  const auth = useOptionalAuth();
  const demoReadOnly =
    auth?.state.status === "authenticated" && auth.state.session.demo_readonly;
  return (
    <SettingsPage
      title={t("helpScreen.help")}
      titleId="help-heading"
      description={t("helpScreen.whatEachPartOfFlorabase")}
    >
      <SettingsGroup
        title={t("helpScreen.guidedTourHeading")}
        description={t("helpScreen.guidedTourDescription")}
      >
        <p>
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              if (onStartTour) onStartTour();
              else requestStartTour();
            }}
          >
            {t("helpScreen.startGuidedTour")}
          </button>
        </p>
      </SettingsGroup>
      <SettingsGroup
        title={t("helpScreen.userGuideHeading")}
        description={t("helpScreen.userGuideDescription")}
      >
        <p>
          <a
            href={`${blobBase}/docs/user-guide/README.md`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("helpScreen.userGuideLink", { tag })}
          </a>
        </p>
      </SettingsGroup>
      <SettingsGroup title={t("helpScreen.keyIdeas")}>
        <dl className="help-concepts">
          <dt>{t("helpScreen.botanicalIdentity")}</dt>
          <dd>{t("helpScreen.theNameAPlantIs")}</dd>
          <dt>{t("helpScreen.collectionRecords")}</dt>
          <dd>{t("helpScreen.seedLotsSowingsPlantsAnd")}</dd>
          <dt>{t("helpScreen.lineage")}</dt>
          <dd>{t("helpScreen.onlyRelationshipsYouRecordSown")}</dd>
          <dt>{t("helpScreen.journalHistoryAndSchedule")}</dt>
          <dd>{t("helpScreen.theJournalIsWhatYou")}</dd>
          <dt>{t("helpScreen.collectionAndExplore")}</dt>
          <dd>{t("helpScreen.collectionPagesShowOneRecord")}</dd>
        </dl>
      </SettingsGroup>
      {workspaces
        .map((item) => visibleWorkspace(item, demoReadOnly))
        .map((workspace) => (
          <SettingsGroup
            key={workspace.id}
            title={workspace.label}
            description={workspace.summary}
          >
            <dl className="help-sections">
              {workspace.destinations.map((item) => (
                <div key={item.section}>
                  <dt>
                    <a href={`#/${item.section}`}>{item.label}</a>
                    {item.children?.map((child) => (
                      <span key={child.href}>
                        {" · "}
                        <a href={child.href}>{child.label}</a>
                      </span>
                    ))}
                  </dt>
                  {sectionDescriptions[item.section] && (
                    <dd>{sectionDescriptions[item.section]}</dd>
                  )}
                </div>
              ))}
            </dl>
          </SettingsGroup>
        ))}
    </SettingsPage>
  );
}
