import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";

import {
  activeCsrfToken,
  ApiError,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
  listDeviceSessions,
  revokeAllDeviceSessions,
  revokeDeviceSession,
  type DeviceSessionItem,
} from "../auth/api";
import { PasswordChangeContext, useAuth } from "../auth/context";
import { isNativeBearerTransport } from "../auth/transport";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import { FieldLabel } from "../components/FieldLabel";
import { PageHeader } from "../components/ReferenceUI";
import { Page } from "../components/WorkspaceUI";
import { isRecordTaskNavigation } from "../components/recordNavigation";
import { isNativeShell } from "../mobile/runtime";
import { ApiTokensPanel } from "./ApiTokensPanel";
import "./settings.css";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
import { formatDateTime } from "../i18n/format";
const t = getT(settingsCatalog);

const NativeRemindersSettings = lazy(() =>
  import("../mobile/NativeRemindersSettings").then((module) => ({
    default: module.NativeRemindersSettings,
  })),
);

interface BrowserNavigation extends EventTarget {
  currentEntry?: { index: number };
}

interface BrowserNavigateEvent extends Event {
  destination: { url: string; sameDocument: boolean };
  hashChange: boolean;
  navigationType: string;
}

type ErrorField = "current" | "new" | "confirm";
interface FormError {
  message: string;
  field?: ErrorField;
}

function changeError(error: unknown): FormError {
  if (error instanceof ApiError) {
    const body = error.body as { detail?: { code?: string } } | null;
    if (
      error.status === 403 &&
      body?.detail?.code === "invalid_current_password"
    ) {
      return {
        field: "current",
        message: t("accountScreen.currentPasswordIsIncorrect"),
      };
    }
    if (error.status === 403) {
      return {
        message: t("accountScreen.refreshThisPageToRestore"),
      };
    }
    if (error.status === 422) {
      return {
        field: "new",
        message:
          body?.detail?.code === "password_unchanged"
            ? t("accountScreen.chooseADifferentPassword")
            : t("accountScreen.checkThePasswordFieldsAnd"),
      };
    }
    if (error.status === 429) {
      const seconds = Number(error.retryAfter);
      return {
        message:
          Number.isSafeInteger(seconds) && seconds > 0
            ? t("accountScreen.tooManyAttemptsTryAgain", {
                seconds,
              })
            : t("accountScreen.tooManyAttemptsWaitBefore"),
      };
    }
  }
  return {
    message: t("accountScreen.thePasswordChangeCouldNot"),
  };
}

function formatDeviceTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return formatDateTime(
    date,
    {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    },
    "device",
  );
}

export function AccountScreen({
  registerFormDeparture,
  clearFormChanged,
}: {
  registerFormDeparture: (guard: (proceed: () => void) => void) => () => void;
  clearFormChanged: () => void;
}) {
  const { state, capability, sessionExpired } = useAuth();
  const nativeMode = isNativeBearerTransport();
  const passwordChange = useContext(PasswordChangeContext);
  const currentInput = useRef<HTMLInputElement>(null);
  const newInput = useRef<HTMLInputElement>(null);
  const confirmInput = useRef<HTMLInputElement>(null);
  const revokeTokensInput = useRef<HTMLInputElement>(null);
  const notice = useRef<HTMLParagraphElement>(null);
  const dirty = useRef(false);
  const submitting = useRef(false);
  const [error, setError] = useState<FormError>();
  const [success, setSuccess] = useState(false);
  const [devices, setDevices] = useState<DeviceSessionItem[]>([]);
  const [devicesLoadedKey, setDevicesLoadedKey] = useState<number | null>(null);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  const [devicesStatus, setDevicesStatus] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);
  const [confirmingRevokeAll, setConfirmingRevokeAll] = useState(false);
  const [devicesReload, setDevicesReload] = useState(0);

  const isAuthenticated = state.status === "authenticated";
  const authenticatedOwner = isAuthenticated && state.session.owner;
  const devicesLoading = isAuthenticated && devicesLoadedKey !== devicesReload;

  useEffect(() => {
    if (!isAuthenticated || !capability.isAuthorized()) return;
    const controller = new AbortController();
    const requestKey = devicesReload;
    void listDeviceSessions(capability, controller.signal)
      .then((response: unknown) => {
        if (controller.signal.aborted) return;
        const record =
          typeof response === "object" && response !== null
            ? (response as { items?: unknown })
            : null;
        const items = Array.isArray(record?.items)
          ? (record.items as DeviceSessionItem[])
          : [];
        setDevices(items);
        setDevicesError(null);
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(caught)) {
          return;
        }
        if (caught instanceof ApiError && caught.status === 401) {
          sessionExpired();
          return;
        }
        setDevicesError(t("accountScreen.couldNotLoadConnectedDevices"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setDevicesLoadedKey(requestKey);
      });
    return () => {
      controller.abort();
    };
  }, [capability, devicesReload, isAuthenticated, sessionExpired]);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("accountScreen.discardTheEnteredPasswords"),
  });
  const requestLeave = useCallback(
    (proceed: () => void) => {
      if (submitting.current) return;
      unsavedGuard.confirm(dirty.current, () => {
        dirty.current = false;
        clearFormChanged();
        proceed();
      });
    },
    [clearFormChanged, unsavedGuard],
  );

  useEffect(() => {
    const unregister = registerFormDeparture(requestLeave);
    const navigation = (window as Window & { navigation?: BrowserNavigation })
      .navigation;
    const sourceHash = window.location.hash;
    const sourceIndex = navigation?.currentEntry?.index;
    let restoring = false;
    function nativeNavigation(event: Event) {
      const next = event as BrowserNavigateEvent;
      if (
        restoring ||
        !next.cancelable ||
        !next.destination.sameDocument ||
        (!next.hashChange && next.navigationType !== "traverse") ||
        new URL(next.destination.url).hash === sourceHash
      )
        return;
      if (submitting.current) {
        event.preventDefault();
        return;
      }
      if (!dirty.current) {
        clearFormChanged();
        return;
      }
      event.preventDefault();
      const targetHash = new URL(next.destination.url).hash;
      requestLeave(() => {
        window.location.hash = targetHash;
      });
    }
    function guardTraversal(event: Event) {
      if (isRecordTaskNavigation(event)) return;
      if (window.location.hash === sourceHash) {
        restoring = false;
        return;
      }
      if (!restoring && !submitting.current && !dirty.current) {
        clearFormChanged();
        return;
      }
      const targetHash = window.location.hash;
      event.stopImmediatePropagation();
      if (restoring) return;
      const index = navigation?.currentEntry?.index;
      if (
        index !== undefined &&
        sourceIndex !== undefined &&
        sourceIndex !== index
      ) {
        restoring = true;
        window.history.go(sourceIndex - index);
      } else {
        window.history.replaceState(window.history.state, "", sourceHash);
      }
      if (!submitting.current && dirty.current) {
        requestLeave(() => {
          window.location.hash = targetHash;
        });
      }
    }
    navigation?.addEventListener("navigate", nativeNavigation);
    window.addEventListener("popstate", guardTraversal, true);
    window.addEventListener("hashchange", guardTraversal, true);
    return () => {
      unregister();
      clearFormChanged();
      navigation?.removeEventListener("navigate", nativeNavigation);
      window.removeEventListener("popstate", guardTraversal, true);
      window.removeEventListener("hashchange", guardTraversal, true);
    };
  }, [clearFormChanged, registerFormDeparture, requestLeave]);

  const [hasInput, setHasInput] = useState(false);
  const pending = passwordChange?.pending ?? false;
  useEffect(() => {
    if (!hasInput && !pending) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [hasInput, pending]);

  useEffect(() => {
    if (!error) return;
    if (error.field === "current") currentInput.current?.focus();
    else if (error.field === "new") newInput.current?.focus();
    else if (error.field === "confirm") confirmInput.current?.focus();
    else notice.current?.focus();
  }, [error]);

  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (!passwordChange || submitting.current || pending) return;
    const current = currentInput.current?.value ?? "";
    const next = newInput.current?.value ?? "";
    const revokeApiTokens = revokeTokensInput.current?.checked ?? false;
    const currentLength = Array.from(current).length;
    if (currentLength < 1 || currentLength > 1024) {
      setError({
        field: "current",
        message: t("accountScreen.enterYourCurrentPassword"),
      });
      return;
    }
    const newLength = Array.from(next).length;
    if (newLength < 12 || newLength > 1024) {
      setError({
        field: "new",
        message: t("accountScreen.use12To1024Characters"),
      });
      return;
    }
    if (next !== confirmInput.current?.value) {
      setError({
        field: "confirm",
        message: t("accountScreen.theNewPasswordsDoNot"),
      });
      return;
    }
    submitting.current = true;
    event.currentTarget.reset();
    dirty.current = false;
    setHasInput(false);
    clearFormChanged();
    setError(undefined);
    setSuccess(false);
    try {
      const changed = await passwordChange.submit({
        current_password: current,
        new_password: next,
        revoke_api_tokens: revokeApiTokens,
      });
      setSuccess(changed);
      if (changed) {
        setDevicesReload((count) => count + 1);
      }
    } catch (failure: unknown) {
      setError(changeError(failure));
    } finally {
      submitting.current = false;
    }
  }

  async function handleRevokeDevice(item: DeviceSessionItem) {
    if (revokingId !== null || revokingAll || !capability.isAuthorized()) {
      return;
    }
    setRevokingId(item.id);
    setDevicesError(null);
    setDevicesStatus(null);
    try {
      await revokeDeviceSession(item.id, activeCsrfToken(state), capability);
      if (item.current) {
        sessionExpired();
        return;
      }
      setDevices((current) => current.filter((entry) => entry.id !== item.id));
      setDevicesStatus(
        t("accountScreen.revoked", { device_label: item.device_label }),
      );
    } catch (caught: unknown) {
      if (isExpectedAuthCancellation(caught)) return;
      if (caught instanceof ApiError && caught.status === 401) {
        sessionExpired();
        return;
      }
      setDevicesError(t("accountScreen.couldNotRevokeThatDevice"));
    } finally {
      setRevokingId(null);
    }
  }

  async function handleRevokeAllDevices() {
    if (revokingId !== null || revokingAll || !capability.isAuthorized()) {
      return;
    }
    const includesCurrent = devices.some((item) => item.current);
    setRevokingAll(true);
    setDevicesError(null);
    setDevicesStatus(null);
    try {
      await revokeAllDeviceSessions(activeCsrfToken(state), capability);
      setConfirmingRevokeAll(false);
      if (includesCurrent) {
        sessionExpired();
        return;
      }
      setDevices([]);
      setDevicesStatus(t("accountScreen.allConnectedDevicesWereRevoked"));
    } catch (caught: unknown) {
      if (isExpectedAuthCancellation(caught) || isDemoReadOnlyError(caught))
        return;
      if (caught instanceof ApiError && caught.status === 401) {
        sessionExpired();
        return;
      }
      setDevicesError(t("accountScreen.couldNotRevokeConnectedDevices"));
    } finally {
      setRevokingAll(false);
    }
  }

  return (
    <Page className="settings-workspace" titleId="account-heading">
      <PageHeader
        title={t("accountScreen.account")}
        titleId="account-heading"
        eyebrow={t("accountScreen.settings")}
      />
      <div className="settings-content">
        {authenticatedOwner && (
          <section
            className="settings-panel"
            aria-labelledby="change-password-heading"
          >
            <h3 id="change-password-heading">
              {t("accountScreen.changePassword")}
            </h3>
            {nativeMode ? (
              <p>{t("accountScreen.changeYourPasswordInThe")}</p>
            ) : (
              <>
                <p>{t("accountScreen.otherBrowserSessionsAndConnected")}</p>
                <form
                  aria-labelledby="change-password-heading"
                  aria-busy={pending}
                  noValidate
                  onSubmit={(event) => void submit(event)}
                  onChange={() => {
                    dirty.current = [currentInput, newInput, confirmInput].some(
                      (input) => Boolean(input.current?.value),
                    );
                    setHasInput(dirty.current);
                  }}
                >
                  {(
                    [
                      [
                        "current",
                        t("accountScreen.currentPassword"),
                        currentInput,
                        "current-password",
                      ],
                      [
                        "new",
                        t("accountScreen.newPassword"),
                        newInput,
                        "new-password",
                      ],
                      [
                        "confirm",
                        t("accountScreen.confirmNewPassword"),
                        confirmInput,
                        "new-password",
                      ],
                    ] as const
                  ).map(([field, label, ref, autoComplete]) => (
                    <div className="field" key={field}>
                      <FieldLabel
                        required
                        htmlFor={`account-password-${field}`}
                      >
                        {label}
                      </FieldLabel>
                      <input
                        id={`account-password-${field}`}
                        ref={ref}
                        name={`account-password-${field}`}
                        type="password"
                        autoComplete={autoComplete}
                        disabled={pending}
                        required
                        aria-invalid={error?.field === field || undefined}
                        aria-describedby={
                          [
                            field === "new" ? "account-password-policy" : "",
                            error?.field === field
                              ? "account-password-error"
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" ") || undefined
                        }
                      />
                      {field === "new" && (
                        <p id="account-password-policy">
                          {t("accountScreen.n12To1024Characters")}
                        </p>
                      )}
                    </div>
                  ))}
                  <div className="field">
                    <label className="checkbox-label">
                      <input
                        ref={revokeTokensInput}
                        type="checkbox"
                        name="account-password-revoke-tokens"
                        disabled={pending}
                        aria-describedby="account-password-tokens-note"
                      />{" "}
                      {t("accountScreen.alsoRevokeApiTokens")}
                    </label>
                    <p id="account-password-tokens-note">
                      {t("accountScreen.apiTokensKeepWorking")}
                    </p>
                  </div>
                  {error && (
                    <p
                      id="account-password-error"
                      className="notice notice--error"
                      role="alert"
                      ref={notice}
                      tabIndex={-1}
                    >
                      {error.message}
                    </p>
                  )}
                  {success && (
                    <p role="status">{t("accountScreen.passwordChanged")}</p>
                  )}
                  <button type="submit" disabled={pending}>
                    {pending
                      ? t("accountScreen.changingPassword")
                      : t("accountScreen.changePassword")}
                  </button>
                </form>
              </>
            )}
          </section>
        )}

        {authenticatedOwner && !nativeMode && <ApiTokensPanel />}

        {isAuthenticated && (
          <section
            className="settings-panel"
            aria-labelledby="connected-devices-heading"
          >
            <div className="device-sessions-header">
              <h3 id="connected-devices-heading">
                {t("accountScreen.connectedDevices")}
              </h3>
              {devices.length > 0 && (
                <button
                  type="button"
                  className="button--danger"
                  disabled={revokingAll || revokingId !== null}
                  onClick={() => {
                    setConfirmingRevokeAll(true);
                  }}
                >
                  {revokingAll
                    ? t("accountScreen.revoking")
                    : t("accountScreen.revokeAllDevices")}
                </button>
              )}
            </div>
            <p>{t("accountScreen.signedInAndroidAppSessions")}</p>
            {devicesError && (
              <p className="notice notice--error" role="alert">
                {devicesError}
              </p>
            )}
            {devicesStatus && <p role="status">{devicesStatus}</p>}
            {devicesLoading ? (
              <p aria-live="polite">
                {t("accountScreen.loadingConnectedDevices")}
              </p>
            ) : devices.length === 0 ? (
              <p className="device-sessions-empty">
                {t("accountScreen.noMobileDevicesAreCurrently")}
              </p>
            ) : (
              <ul className="device-sessions-list">
                {devices.map((item) => (
                  <li key={item.id} className="device-sessions-item">
                    <div className="device-sessions-meta">
                      <div className="device-sessions-title">
                        <strong>{item.device_label}</strong>
                        {item.current && (
                          <span className="device-sessions-badge">
                            {t("accountScreen.thisDevice")}
                          </span>
                        )}
                      </div>
                      <span className="device-sessions-dates">
                        {t("accountScreen.signedInLastSeen", {
                          deviceTimestamp: formatDeviceTimestamp(
                            item.created_at,
                          ),
                          deviceTimestamp2: formatDeviceTimestamp(
                            item.last_seen_at,
                          ),
                        })}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="button--danger"
                      disabled={revokingAll || revokingId !== null}
                      aria-label={t("accountScreen.revoke", {
                        device_label: item.device_label,
                      })}
                      onClick={() => {
                        void handleRevokeDevice(item);
                      }}
                    >
                      {revokingId === item.id
                        ? t("accountScreen.revoking")
                        : t("accountScreen.revokePlain")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {isAuthenticated && isNativeShell() && (
          <Suspense fallback={null}>
            <NativeRemindersSettings />
          </Suspense>
        )}
        {confirmingRevokeAll && (
          <ConfirmDialog
            title={t("accountScreen.revokeAllDevices")}
            description={t("accountScreen.revokeAllConnectedMobileDevices")}
            confirmLabel={t("accountScreen.revokeAllDevices")}
            pendingLabel={t("accountScreen.revoking")}
            pending={revokingAll}
            error={devicesError}
            onConfirm={() => {
              void handleRevokeAllDevices();
            }}
            onClose={() => {
              setConfirmingRevokeAll(false);
            }}
          />
        )}
        {unsavedGuard.dialog}
      </div>
    </Page>
  );
}
