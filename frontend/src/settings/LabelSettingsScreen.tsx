import { useState } from "react";

import { useAuth } from "../auth/context";
import { ActionButton, ActionLink } from "../components/Action";
import { AsyncBoundary } from "../components/async/AsyncBoundary";
import { useAsyncResource } from "../components/async/useAsyncResource";
import { getApplicationSettings } from "./api";
import { QrDestinationDialog } from "./QrDestinationDialog";
import {
  SettingRow,
  SettingRowsSkeleton,
  SettingsGroup,
  SettingsPage,
} from "./SettingsPage";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

/** Settings → QR destination: the address every printed or shown QR code opens. */
export function LabelSettingsScreen() {
  const { state: session } = useAuth();
  const demoReadOnly =
    session.status === "authenticated" && session.session.demo_readonly;
  const { state, reload, replace } = useAsyncResource<string | null>({
    resourceKey: "qr-destination",
    load: async (capability, signal) =>
      (await getApplicationSettings(capability, signal)).public_qr_base_url,
  });
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <SettingsPage
      title={t("labelSettingsScreen.qrDestination")}
      titleId="label-settings-heading"
      description={t("labelSettingsScreen.whereQrCodesLead")}
    >
      <SettingsGroup title={t("labelSettingsScreen.qrDestination")} hideTitle>
        <AsyncBoundary
          state={state}
          onRetry={reload}
          loadingLabel={t("labelSettingsScreen.loading")}
          skeleton={<SettingRowsSkeleton />}
          errorMessage={t("labelSettingsScreen.couldNotLoad")}
        >
          {(baseUrl) => (
            <SettingRow
              group
              label={t("labelSettingsScreen.publicAddress")}
              description={t("labelSettingsScreen.publicAddressHelp")}
              scope="server"
              status={saved && t("labelSettingsScreen.saved")}
            >
              {() => (
                <>
                  <p className={baseUrl ? "setting-row__value" : undefined}>
                    {baseUrl ?? t("labelSettingsScreen.notSet")}
                  </p>
                  {!demoReadOnly && (
                    <ActionButton
                      icon="edit"
                      variant="secondary"
                      onClick={() => {
                        setSaved(false);
                        setEditing(true);
                      }}
                    >
                      {t("labelSettingsScreen.edit")}
                    </ActionButton>
                  )}
                </>
              )}
            </SettingRow>
          )}
        </AsyncBoundary>
        <p>
          <ActionLink icon="print" variant="secondary" href="#/labels">
            {t("labelSettingsScreen.printLabels")}
          </ActionLink>
        </p>
      </SettingsGroup>
      {editing && state.status === "ready" && (
        <QrDestinationDialog
          value={state.value}
          onClose={() => {
            setEditing(false);
          }}
          onSaved={(settings) => {
            replace(settings.public_qr_base_url);
            setSaved(true);
          }}
        />
      )}
    </SettingsPage>
  );
}
