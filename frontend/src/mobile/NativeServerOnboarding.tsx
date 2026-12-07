import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import { ConfirmDialog } from "../components/ConfirmDialog";
import { FieldLabel } from "../components/FieldLabel";
import { countWaitingOutboxEntriesForServer } from "../field-capture/outbox/db";
import { fieldCaptureCatalog } from "../i18n/catalogs/fieldCapture";
import type { HttpGetFn } from "./healthProbe";
import { createServerUrlStore, type ServerUrlStore } from "./preferences";
import { isNativeDebugBuild } from "./runtime";
import { validateServerUrl } from "./serverUrl";
import {
  checkServerCompatibility,
  onboardingErrorHeading,
  type OnboardingError,
  type SystemInfo,
} from "./systemInfo";
import "./native-onboarding.css";
import { getT } from "../i18n";
import { mobileCatalog } from "../i18n/catalogs/mobile";
const t = getT(mobileCatalog);
const tFieldCapture = getT(fieldCaptureCatalog);

interface ConnectedServerState {
  serverUrl: string;
  info: SystemInfo;
}

export interface NativeServerOnboardingProps {
  allowDebugHttp?: boolean;
  store?: ServerUrlStore;
  httpGet?: HttpGetFn;
  appVersion?: string;
  initialServerUrl?: string | null;
  initialError?: OnboardingError | null;
  onConnected?: (serverUrl: string, info: SystemInfo) => void;
  onForgetServer?: () => void;
}

export function NativeServerOnboarding({
  allowDebugHttp = isNativeDebugBuild(),
  store,
  httpGet,
  appVersion,
  initialServerUrl = null,
  initialError = null,
  onConnected,
  onForgetServer,
}: NativeServerOnboardingProps) {
  const storeRef = useRef<ServerUrlStore>(store ?? createServerUrlStore());
  const errorRef = useRef<HTMLDivElement>(null);

  const [serverUrlInput, setServerUrlInput] = useState(initialServerUrl ?? "");
  const [savedUrl, setSavedUrl] = useState<string | null>(initialServerUrl);
  const [loadingSaved, setLoadingSaved] = useState(initialServerUrl === null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<OnboardingError | null>(initialError);
  const [connected, setConnected] = useState<ConnectedServerState | null>(null);
  const [confirmForget, setConfirmForget] = useState<{
    serverUrl: string;
    waitingCount: number;
  } | null>(null);

  useEffect(() => {
    if (initialServerUrl !== null) return;
    let active = true;
    void storeRef.current
      .load()
      .then((persisted) => {
        if (!active) return;
        if (persisted !== null) {
          setSavedUrl(persisted);
          setServerUrlInput(persisted);
        }
      })
      .finally(() => {
        if (active) setLoadingSaved(false);
      });
    return () => {
      active = false;
    };
  }, [initialServerUrl]);

  useEffect(() => {
    if (error !== null) {
      errorRef.current?.focus();
    }
  }, [error]);

  async function handleSubmit(
    event: SyntheticEvent<HTMLFormElement, SubmitEvent>,
  ) {
    event.preventDefault();
    setError(null);

    const validation = validateServerUrl(serverUrlInput, { allowDebugHttp });
    if (!validation.ok) {
      setConnected(null);
      setError({
        category: "invalid-url",
        heading: onboardingErrorHeading("invalid-url"),
        message: validation.error,
      });
      return;
    }

    setChecking(true);
    try {
      const result = await checkServerCompatibility(validation.normalizedUrl, {
        httpGet,
        allowDebugHttp,
        appVersion,
      });
      if (!result.ok) {
        setConnected(null);
        setError({
          category: result.kind,
          heading: onboardingErrorHeading(result.kind),
          message: result.message,
        });
        return;
      }

      await storeRef.current.save(result.serverUrl);
      setSavedUrl(result.serverUrl);
      setServerUrlInput(result.serverUrl);
      setConnected({
        serverUrl: result.serverUrl,
        info: result.info,
      });
      onConnected?.(result.serverUrl, result.info);
    } finally {
      setChecking(false);
    }
  }

  async function performForgetSaved() {
    await storeRef.current.clear();
    onForgetServer?.();
    setConfirmForget(null);
    setSavedUrl(null);
    setConnected(null);
    setError(null);
    setServerUrlInput("");
  }

  async function handleForgetSaved() {
    if (savedUrl !== null) {
      const waitingCount = await countWaitingOutboxEntriesForServer(
        savedUrl,
      ).catch(() => 0);
      if (waitingCount > 0) {
        setConfirmForget({ serverUrl: savedUrl, waitingCount });
        return;
      }
    }
    await performForgetSaved();
  }

  return (
    <main className="mobile-onboarding">
      <section aria-labelledby="mobile-onboarding-title" className="card">
        <p className="eyebrow">
          {t("nativeServerOnboarding.florabaseAndroid")}
        </p>
        <h1 id="mobile-onboarding-title">
          {t("nativeServerOnboarding.connectToYourServer")}
        </h1>
        <p className="intro">{t("nativeServerOnboarding.enterTheUrlOfYour")}</p>

        <form
          aria-busy={checking}
          noValidate
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <div className="field">
            <FieldLabel required htmlFor="mobile-server-url">
              {t("nativeServerOnboarding.serverUrl")}
            </FieldLabel>
            <input
              id="mobile-server-url"
              name="server_url"
              type="url"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="url"
              spellCheck={false}
              required
              disabled={checking || loadingSaved}
              placeholder={
                allowDebugHttp
                  ? t("nativeServerOnboarding.serverUrlPlaceholderDebug", {
                      secure: "https://florabase.example.com",
                      local: "http://10.0.2.2:5173",
                    })
                  : "https://florabase.example.com"
              }
              value={serverUrlInput}
              onChange={(event) => {
                setServerUrlInput(event.currentTarget.value);
              }}
            />
            <p className="mobile-onboarding__hint">
              {allowDebugHttp
                ? t("nativeServerOnboarding.debugBuildHttpsUrlsAnd")
                : t("nativeServerOnboarding.requiresAnHttpsUrlPrivate")}
            </p>
          </div>

          {error !== null && (
            <div
              className="notice notice--error"
              role="alert"
              ref={errorRef}
              tabIndex={-1}
              data-error-category={error.category}
            >
              <strong>{error.heading}:</strong> {error.message}
            </div>
          )}

          <div className="mobile-onboarding__actions">
            <button type="submit" disabled={checking || loadingSaved}>
              {checking
                ? t("nativeServerOnboarding.checkingServer")
                : t("nativeServerOnboarding.connect")}
            </button>
            {savedUrl !== null && (
              <button
                type="button"
                className="button--secondary"
                disabled={checking}
                onClick={() => {
                  void handleForgetSaved();
                }}
              >
                {t("nativeServerOnboarding.forgetSavedUrl")}
              </button>
            )}
          </div>
        </form>

        {savedUrl !== null && connected === null && !checking && (
          <p className="mobile-onboarding__hint" role="status">
            {t("nativeServerOnboarding.savedServerUrl", { savedUrl })}
          </p>
        )}

        {connected !== null && onConnected === undefined && (
          <section
            aria-label={t("nativeServerOnboarding.serverConnectionResult")}
            className="mobile-onboarding__result"
            role="status"
          >
            <h2>{t("nativeServerOnboarding.serverCompatible")}</h2>
            <dl className="mobile-onboarding__meta">
              <div className="mobile-onboarding__meta-row">
                <dt>{t("nativeServerOnboarding.serverUrl")}</dt>
                <dd>{connected.serverUrl}</dd>
              </div>
              <div className="mobile-onboarding__meta-row">
                <dt>{t("nativeServerOnboarding.serverVersion")}</dt>
                <dd>{connected.info.serverVersion}</dd>
              </div>
              <div className="mobile-onboarding__meta-row">
                <dt>{t("nativeServerOnboarding.apiVersion")}</dt>
                <dd>{connected.info.apiVersion}</dd>
              </div>
            </dl>
          </section>
        )}
      </section>
      {confirmForget !== null && (
        <ConfirmDialog
          title={tFieldCapture("fieldCaptureOutbox.serverChangeTitle")}
          description={tFieldCapture("fieldCaptureOutbox.serverChangeWarning", {
            count: confirmForget.waitingCount,
            serverUrl: confirmForget.serverUrl,
          })}
          confirmLabel={tFieldCapture("fieldCaptureOutbox.forgetServerConfirm")}
          onConfirm={() => {
            void performForgetSaved();
          }}
          onClose={() => {
            setConfirmForget(null);
          }}
        />
      )}
    </main>
  );
}
