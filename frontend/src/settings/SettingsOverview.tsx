import { useAuth } from "../auth/context";
import { Icon } from "../components/Icon";
import { useMediaQuery } from "../components/useMediaQuery";
import { TABLET_QUERY } from "../components/usePhoneWidth";
import { visibleWorkspace, workspaces, youPage } from "../shell/navigation";
import { sectionDescriptions } from "../shell/sectionDescriptions";
import { SettingsGroup, SettingsPage } from "./SettingsPage";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

/** The page behind the Settings rail item: every Settings page, by group. */
export function SettingsOverview() {
  const auth = useAuth();
  const tablet = useMediaQuery(TABLET_QUERY);
  const settings = workspaces.find((item) => item.id === "settings");
  if (!settings) return null;
  const demoReadOnly =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;
  const {
    label,
    summary,
    groups = [],
  } = visibleWorkspace(settings, demoReadOnly);
  return (
    <SettingsPage
      title={label}
      titleId="settings-overview-heading"
      eyebrow={t("settingsOverview.overview")}
      description={summary}
      className="settings-content--overview"
    >
      {/* On a tablet the side panel, which holds sign out, starts closed (SHELL-NAV-001). */}
      {tablet && (
        <ul className="you-links">
          <li>
            <a href={youPage.href}>
              <Icon name={youPage.icon} />
              <span>
                {youPage.label}
                <small>{t("settingsOverview.youAndThisAppHelp")}</small>
              </span>
              <Icon name="chevron-right" />
            </a>
          </li>
        </ul>
      )}
      {groups.map((group) => (
        <SettingsGroup key={group.id} title={group.label}>
          <ul className="settings-links">
            {group.destinations.map((item) => (
              <li key={item.section}>
                <a href={`#/${item.section}`}>
                  <Icon name={item.icon} />
                  <span>{item.label}</span>
                </a>
                <p>{sectionDescriptions[item.section]}</p>
              </li>
            ))}
          </ul>
        </SettingsGroup>
      ))}
    </SettingsPage>
  );
}
