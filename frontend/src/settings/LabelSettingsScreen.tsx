import { useEffect, useState } from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { ActionButton, ActionLink } from "../components/Action";
import { ErrorState, LoadingState } from "../components/WorkspaceUI";
import { getApplicationSettings } from "./api";
import { QrDestinationDialog } from "./QrDestinationDialog";
import { SettingRow, SettingsGroup, SettingsPage } from "./SettingsPage";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

type Destination =
  { status: "loading" | "error" } | { status: "ready"; baseUrl: string | null };

/** Settings → QR destination: the address every printed or shown QR code opens. */
export function LabelSettingsScreen() {
  const { state, capability, sessionExpired } = useAuth();
  const authorized =
    state.status === "authenticated" && capability.isAuthorized();
  const demoReadOnly =
    state.status === "authenticated" && state.session.demo_readonly;
  const [destination, setDestination] = useState<Destination>({
    status: "loading",
  });
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getApplicationSettings(capability, controller.signal)
      .then((settings) => {
        if (!controller.signal.aborted)
          setDestination({
            status: "ready",
            baseUrl: settings.public_qr_base_url,
          });
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setDestination({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, attempt]);

  const baseUrl = destination.status === "ready" ? destination.baseUrl : null;
  return (
    <SettingsPage
      title={t("labelSettingsScreen.qrDestination")}
      titleId="label-settings-heading"
      description={t("labelSettingsScreen.whereQrCodesLead")}
    >
      <SettingsGroup title={t("labelSettingsScreen.qrDestination")} hideTitle>
        {destination.status === "loading" ? (
          <LoadingState>{t("labelSettingsScreen.loading")}</LoadingState>
        ) : destination.status === "error" ? (
          <ErrorState
            onRetry={() => {
              setDestination({ status: "loading" });
              setAttempt((value) => value + 1);
            }}
          >
            {t("labelSettingsScreen.couldNotLoad")}
          </ErrorState>
        ) : (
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
        <p>
          <ActionLink icon="print" variant="secondary" href="#/labels">
            {t("labelSettingsScreen.printLabels")}
          </ActionLink>
        </p>
      </SettingsGroup>
      {editing && destination.status === "ready" && (
        <QrDestinationDialog
          value={baseUrl}
          onClose={() => {
            setEditing(false);
          }}
          onSaved={(settings) => {
            setDestination({
              status: "ready",
              baseUrl: settings.public_qr_base_url,
            });
            setSaved(true);
          }}
        />
      )}
    </SettingsPage>
  );
}
