import { PageHeader } from "../components/ReferenceUI";
import { Page } from "../components/WorkspaceUI";
import { workspaces } from "../shell/navigation";
import { sectionDescriptions } from "../shell/sectionDescriptions";
import { useReleaseDocs } from "./releaseDocs";
import "./settings.css";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

/** Settings → Help: what each workspace and page is for, built from the navigation itself. */
export function HelpScreen() {
  const { blobBase, tag } = useReleaseDocs();
  return (
    <Page className="settings-workspace" titleId="help-heading">
      <PageHeader
        title={t("helpScreen.help")}
        titleId="help-heading"
        eyebrow={t("helpScreen.settings")}
        description={t("helpScreen.whatEachPartOfFlorabase")}
      />
      <div className="settings-content help-content">
        <section className="settings-panel" aria-labelledby="help-user-guide">
          <h3 id="help-user-guide">{t("helpScreen.userGuideHeading")}</h3>
          <p>{t("helpScreen.userGuideDescription")}</p>
          <p>
            <a
              href={`${blobBase}/docs/user-guide/README.md`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("helpScreen.userGuideLink", { tag })}
            </a>
          </p>
        </section>
        <section className="settings-panel" aria-labelledby="help-concepts">
          <h3 id="help-concepts">{t("helpScreen.keyIdeas")}</h3>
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
        </section>
        {workspaces.map((workspace) => (
          <section
            key={workspace.id}
            className="settings-panel"
            aria-labelledby={`help-${workspace.id}`}
          >
            <h3 id={`help-${workspace.id}`}>{workspace.label}</h3>
            <p>{workspace.summary}</p>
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
          </section>
        ))}
      </div>
    </Page>
  );
}
