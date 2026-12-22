import { useAuth } from "../auth/context";
import { Icon } from "../components/Icon";
import { visibleWorkspace, workspaces } from "../shell/navigation";
import { sectionDescriptions } from "../shell/sectionDescriptions";
import { SettingsGroup, SettingsPage } from "./SettingsPage";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

/** The page behind the Settings rail item: every Settings page, by group. */
export function SettingsOverview() {
  const auth = useAuth();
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
