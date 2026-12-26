import { AppearanceModeControl } from "../appearance/AppearanceModeControl";
import { Icon, type IconName } from "../components/Icon";
import { getT } from "../i18n";
import { fieldCaptureCatalog } from "../i18n/catalogs/fieldCapture";
import { settingsCatalog } from "../i18n/catalogs/settings";
import { shellCatalog } from "../i18n/catalogs/shell";
import { isNativeShell } from "../mobile/runtime";
import { OfflinePackSettings } from "../offline-pack/OfflinePackSettings";
import {
  outboxHref,
  useConnectionState,
  type Connection,
} from "../shell/useConnectionState";
import { SettingsGroup, SettingsPage } from "./SettingsPage";

const t = getT(settingsCatalog);
const tShell = getT(shellCatalog);
const tFieldCapture = getT(fieldCaptureCatalog);

/**
 * SHELL-NAV-001, `#/you`: how the app is connected, what waits to be sent, light or dark, the
 * way to Settings and sign out. It reads nothing from the server, so it also opens without one.
 */
export function YouScreen({
  signedInAs,
  demoReadOnly,
  signingOut,
  signOutDisabled,
  onSignOut,
  connection,
}: {
  signedInAs: string;
  demoReadOnly: boolean;
  signingOut: boolean;
  signOutDisabled: boolean;
  onSignOut: () => void;
  connection: Connection;
}) {
  const links: { href: string; label: string; icon: IconName }[] = [
    ...(isNativeShell() && !demoReadOnly
      ? [
          {
            href: "#/account",
            label: t("youScreen.reminders"),
            icon: "calendar" as const,
          },
        ]
      : []),
    {
      href: "#/settings-overview",
      label: t("youScreen.allSettings"),
      icon: "gear",
    },
    { href: "#/help", label: t("youScreen.help"), icon: "document" },
  ];
  return (
    <SettingsPage
      title={t("youScreen.title")}
      titleId="you-heading"
      description={
        demoReadOnly
          ? t("youScreen.readOnlyVisitor", { signedInAs })
          : t("youScreen.signedInAs", { signedInAs })
      }
      className="you-screen"
    >
      {!demoReadOnly && <ConnectionGroup connection={connection} />}
      {!demoReadOnly && isNativeShell() && <OfflinePackSettings />}
      <SettingsGroup id="you-appearance" title={t("youScreen.appearance")}>
        <AppearanceModeControl labelledBy="you-appearance" />
      </SettingsGroup>
      <nav aria-label={t("youScreen.goTo")}>
        <ul className="you-links">
          {links.map((link) => (
            <li key={link.href}>
              <a href={link.href}>
                <Icon name={link.icon} />
                <span>{link.label}</span>
                <Icon name="chevron-right" />
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {!demoReadOnly && (
        <div className="you-sign-out">
          <button
            type="button"
            className="button--secondary"
            disabled={signingOut || signOutDisabled}
            aria-describedby={
              connection.problem === "limited" ? "you-sign-out-help" : undefined
            }
            onClick={onSignOut}
          >
            {signingOut ? t("youScreen.signingOut") : t("youScreen.signOut")}
          </button>
          {connection.problem === "limited" && (
            <p id="you-sign-out-help">
              {t("youScreen.signOutNeedsConnection")}
            </p>
          )}
        </div>
      )}
    </SettingsPage>
  );
}

function ConnectionGroup({ connection }: { connection: Connection }) {
  const { offline, waiting, sending, problemText, pausedText } =
    useConnectionState(connection);
  const mode = offline ? "offline" : sending ? "sending" : "connected";
  const explanation = problemText ?? pausedText;
  return (
    <SettingsGroup title={tShell("connectionStatus.connection")}>
      <p className="you-connection" data-connection={mode}>
        <Icon
          name={
            mode === "offline"
              ? "offline"
              : mode === "sending"
                ? "refresh"
                : "check"
          }
        />
        <strong>
          {mode === "offline"
            ? tShell("connectionStatus.offline")
            : mode === "sending"
              ? tShell("connectionStatus.sending")
              : tShell("connectionStatus.connected")}
        </strong>
      </p>
      {explanation && <p>{explanation}</p>}
      {offline && (
        <button
          type="button"
          className="button--secondary you-retry"
          aria-disabled={connection.checking || undefined}
          onClick={() => {
            if (!connection.checking) connection.onRetry();
          }}
        >
          {connection.checking
            ? tShell("connectionStatus.checking")
            : t("youScreen.tryAgain")}
        </button>
      )}
      {waiting > 0 ? (
        <ul className="you-links">
          <li>
            <a href={outboxHref}>
              <Icon name="clock" />
              <span>
                {tShell("connectionStatus.waitingToSend", { count: waiting })}
              </span>
              <Icon name="chevron-right" />
            </a>
          </li>
        </ul>
      ) : (
        sending && <p>{tFieldCapture("fieldCaptureOutbox.sendingNow")}</p>
      )}
    </SettingsGroup>
  );
}
