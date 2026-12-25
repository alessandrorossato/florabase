import { clearReadCache } from "../cache/readCache";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { App } from "../App";
import { useAuth } from "../auth/context";
import {
  clearNativeBearerToken,
  configureNativeBearerTransport,
  resetAuthTransport,
} from "../auth/transport";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { dispatchOutboxResumeEvent } from "../field-capture/outbox/context";
import {
  clearCachedReferencesForServer,
  clearOfflineSessionMeta,
  countWaitingOutboxEntriesForServer,
  loadReadyOfflineSessionMeta,
  updateOfflineSessionServerInfo,
} from "../field-capture/outbox/db";
import { fieldCaptureCatalog } from "../i18n/catalogs/fieldCapture";
import {
  applyMapRuntimeConfig,
  resetMapRuntimeConfig,
} from "../provenance-map/config";
import { onScheduleChanged } from "../schedule/changes";
import {
  applyServerCapabilities,
  resetServerCapabilities,
} from "./capabilities";
import {
  cleanupNativeSharedCache,
  registerNativeImageViewerHandler,
  type NativeImageViewerRequest,
} from "./fileActions";
import type { HttpGetFn } from "./healthProbe";
import { clearPendingShare } from "./incomingShare";
import { NativeImageViewer } from "./NativeImageViewer";
import { NativeServerOnboarding } from "./NativeServerOnboarding";
import { NativeUpdateBanner } from "./NativeUpdateBanner";
import { createServerUrlStore, type ServerUrlStore } from "./preferences";
import {
  createReminderCoordinator,
  registerActiveReminderCoordinator,
  subscribeAppResume,
  subscribeNotificationTap,
  type ReminderCoordinator,
} from "./reminders";
import { getDeviceTimeZone } from "./remindersPlan";
import { isNativeDebugBuild } from "./runtime";
import { createSecureTokenStore, type SecureTokenStore } from "./secureToken";
import { validateServerUrl } from "./serverUrl";
import {
  checkServerCompatibility,
  getAppVersion,
  onboardingErrorHeading,
  type OnboardingError,
  type SystemInfo,
} from "./systemInfo";
import { getT } from "../i18n";
import { mobileCatalog } from "../i18n/catalogs/mobile";
const t = getT(mobileCatalog);
const tFieldCapture = getT(fieldCaptureCatalog);

type NativeShellState =
  | { status: "booting" }
  // MOBILE-UX-001: first boot with no signal and nothing cached to start offline from.
  | { status: "unreachable"; serverUrl: string }
  | {
      status: "onboarding";
      initialServerUrl: string | null;
      initialError: OnboardingError | null;
    }
  | {
      status: "ready";
      serverUrl: string;
      info: SystemInfo;
      sessionKey: number;
    };

export interface NativeAppProps {
  allowDebugHttp?: boolean;
  urlStore?: ServerUrlStore;
  tokenStore?: SecureTokenStore;
  httpGet?: HttpGetFn;
  appVersion?: string;
  reminderCoordinator?: ReminderCoordinator;
}

function applyDeepLinkRoute(route: string): void {
  if (window.location.hash === route) {
    window.dispatchEvent(new Event("hashchange"));
    return;
  }
  window.location.hash = route;
}

function NativeReminderBridge({
  coordinator,
}: {
  coordinator: ReminderCoordinator;
}) {
  const { state, capability } = useAuth();
  const authorized =
    state.status === "authenticated" && capability.isAuthorized();
  const lastTimeZoneRef = useRef<string>(getDeviceTimeZone());

  useEffect(() => {
    if (!authorized) return;

    const triggerSync = () => {
      const currentTimeZone = getDeviceTimeZone();
      lastTimeZoneRef.current = currentTimeZone;
      void coordinator.syncNow(capability, { timeZone: currentTimeZone });
    };

    triggerSync();
    const unsubSchedule = onScheduleChanged(triggerSync);
    const unsubResume = subscribeAppResume(() => {
      const nextTimeZone = getDeviceTimeZone();
      if (nextTimeZone !== lastTimeZoneRef.current) {
        lastTimeZoneRef.current = nextTimeZone;
      }
      void coordinator.syncNow(capability, { timeZone: nextTimeZone });
    });

    return () => {
      unsubSchedule();
      unsubResume();
    };
  }, [authorized, capability, coordinator]);

  return null;
}

export function NativeApp({
  allowDebugHttp = isNativeDebugBuild(),
  urlStore,
  tokenStore,
  httpGet,
  appVersion,
  reminderCoordinator,
}: NativeAppProps) {
  const resolvedUrlStore = useMemo<ServerUrlStore>(
    () => urlStore ?? createServerUrlStore(),
    [urlStore],
  );
  const resolvedTokenStore = useMemo<SecureTokenStore>(
    () => tokenStore ?? createSecureTokenStore(),
    [tokenStore],
  );
  const resolvedReminderCoordinator = useMemo<ReminderCoordinator>(
    () => reminderCoordinator ?? createReminderCoordinator(),
    [reminderCoordinator],
  );
  const [shellState, setShellState] = useState<NativeShellState>({
    status: "booting",
  });
  // Retry on the "Can't reach your server" screen runs the boot again.
  const [bootAttempt, setBootAttempt] = useState(0);
  const [viewerRequest, setViewerRequest] =
    useState<NativeImageViewerRequest | null>(null);
  const [confirmServerChange, setConfirmServerChange] = useState<{
    serverUrl: string;
    waitingCount: number;
  } | null>(null);
  const activeServerUrlRef = useRef<string | null>(null);
  const shellReadyRef = useRef(false);
  const pendingDeepLinkRef = useRef<string | null>(null);
  const resolvedAppVersion = appVersion ?? getAppVersion();

  const closeImageViewer = useCallback(() => {
    setViewerRequest(null);
  }, []);

  useEffect(() => {
    shellReadyRef.current = shellState.status === "ready";
    if (shellState.status === "ready" && pendingDeepLinkRef.current !== null) {
      const pending = pendingDeepLinkRef.current;
      pendingDeepLinkRef.current = null;
      applyDeepLinkRoute(pending);
    }
  }, [shellState.status]);

  useEffect(() => {
    void cleanupNativeSharedCache();
    registerActiveReminderCoordinator(resolvedReminderCoordinator);
    registerNativeImageViewerHandler((request) => {
      setViewerRequest(request);
    });
    const unsubTap = subscribeNotificationTap((route) => {
      if (shellReadyRef.current) {
        applyDeepLinkRoute(route);
      } else {
        pendingDeepLinkRef.current = route;
      }
    });
    return () => {
      unsubTap();
      registerNativeImageViewerHandler(null);
      registerActiveReminderCoordinator(null);
    };
  }, [resolvedReminderCoordinator]);

  const executeChangeServer = useCallback((currentUrl: string) => {
    void clearReadCache();
    void Promise.allSettled([
      clearNativeBearerToken(),
      clearPendingShare(),
      clearOfflineSessionMeta(currentUrl),
      clearCachedReferencesForServer(currentUrl),
    ]).finally(() => {
      setConfirmServerChange(null);
      setViewerRequest(null);
      resetServerCapabilities();
      resetMapRuntimeConfig();
      resetAuthTransport();
      setShellState({
        status: "onboarding",
        initialServerUrl: currentUrl,
        initialError: null,
      });
    });
  }, []);

  const handleChangeServer = useCallback(
    (currentUrl: string) => {
      void countWaitingOutboxEntriesForServer(currentUrl)
        .then((waitingCount) => {
          if (waitingCount > 0) {
            setConfirmServerChange({ serverUrl: currentUrl, waitingCount });
            return;
          }
          executeChangeServer(currentUrl);
        })
        .catch(() => {
          executeChangeServer(currentUrl);
        });
    },
    [executeChangeServer],
  );

  const activateServer = useCallback(
    async (
      serverUrl: string,
      info: SystemInfo,
      options: { fromOfflineCache?: boolean } = {},
    ) => {
      if (
        activeServerUrlRef.current !== null &&
        activeServerUrlRef.current !== serverUrl
      ) {
        const previousUrl = activeServerUrlRef.current;
        void clearReadCache();
        await resolvedTokenStore.clear();
        await resolvedReminderCoordinator.clearOnTrustLoss();
        await clearPendingShare().catch(() => undefined);
        await clearOfflineSessionMeta(previousUrl).catch(() => undefined);
        await clearCachedReferencesForServer(previousUrl).catch(
          () => undefined,
        );
      }
      activeServerUrlRef.current = serverUrl;
      const storedToken = await resolvedTokenStore.get();
      if (!options.fromOfflineCache) {
        void updateOfflineSessionServerInfo(serverUrl, info);
      }
      applyServerCapabilities({
        capabilities: info.capabilities,
        serverVersion: info.serverVersion,
      });
      applyMapRuntimeConfig(info.runtimeConfig);
      configureNativeBearerTransport({
        serverUrl,
        initialToken: storedToken,
        saveToken: (token) => resolvedTokenStore.set(token),
        clearToken: () => resolvedTokenStore.clear(),
        getDefaultDeviceLabel: () => resolvedTokenStore.getDeviceLabel(),
        onChangeServer: () => {
          handleChangeServer(serverUrl);
        },
        onTrustLost: async () => {
          await resolvedReminderCoordinator.clearOnTrustLoss();
          await clearPendingShare().catch(() => undefined);
          await clearOfflineSessionMeta(serverUrl).catch(() => undefined);
        },
      });
      setShellState((previous) => ({
        status: "ready",
        serverUrl,
        info,
        sessionKey: previous.status === "ready" ? previous.sessionKey + 1 : 1,
      }));
    },
    [handleChangeServer, resolvedReminderCoordinator, resolvedTokenStore],
  );

  useEffect(() => {
    const controller = new AbortController();
    const isAborted = (): boolean => controller.signal.aborted;
    async function boot() {
      const saved = await resolvedUrlStore.load();
      if (isAborted()) return;
      activeServerUrlRef.current = saved;
      if (saved === null) {
        await resolvedReminderCoordinator.clearOnTrustLoss();
        if (isAborted()) return;
        setShellState({
          status: "onboarding",
          initialServerUrl: null,
          initialError: null,
        });
        return;
      }

      const validation = validateServerUrl(saved, { allowDebugHttp });
      if (!validation.ok) {
        await resolvedReminderCoordinator.clearOnTrustLoss();
        if (isAborted()) return;
        setShellState({
          status: "onboarding",
          initialServerUrl: saved,
          initialError: {
            category: "invalid-url",
            heading: onboardingErrorHeading("invalid-url"),
            message: validation.error,
          },
        });
        return;
      }

      const compatibility = await checkServerCompatibility(
        validation.normalizedUrl,
        {
          httpGet,
          allowDebugHttp,
          appVersion,
        },
      );
      if (isAborted()) return;
      if (!compatibility.ok) {
        if (compatibility.kind === "unreachable") {
          // Ruling #4 & #10: cold start offline using cached non-secret session & server metadata
          // ONLY when a bearer token is already stored and /system/info failed with a network error.
          const [storedToken, cachedMeta] = await Promise.all([
            resolvedTokenStore.get(),
            loadReadyOfflineSessionMeta(validation.normalizedUrl),
          ]);
          if (isAborted()) return;
          if (
            storedToken !== null &&
            storedToken !== "" &&
            cachedMeta !== null
          ) {
            await activateServer(
              validation.normalizedUrl,
              {
                serverVersion: cachedMeta.serverVersion,
                apiVersion: cachedMeta.apiVersion,
                minClientVersion: cachedMeta.minClientVersion,
                capabilities: [...cachedMeta.capabilities],
                runtimeConfig: { ...cachedMeta.runtimeConfig },
              },
              { fromOfflineCache: true },
            );
            return;
          }
          setShellState({
            status: "unreachable",
            serverUrl: validation.normalizedUrl,
          });
          return;
        } else {
          await resolvedReminderCoordinator.clearOnTrustLoss();
          await clearOfflineSessionMeta(validation.normalizedUrl).catch(
            () => undefined,
          );
          if (isAborted()) return;
        }
        setShellState({
          status: "onboarding",
          initialServerUrl: validation.normalizedUrl,
          initialError: {
            category: compatibility.kind,
            heading: onboardingErrorHeading(compatibility.kind),
            message: compatibility.message,
          },
        });
        return;
      }

      await activateServer(compatibility.serverUrl, compatibility.info);
    }

    void boot();
    return () => {
      controller.abort();
      resetServerCapabilities();
      resetMapRuntimeConfig();
      resetAuthTransport();
    };
  }, [
    activateServer,
    allowDebugHttp,
    appVersion,
    bootAttempt,
    httpGet,
    resolvedReminderCoordinator,
    resolvedTokenStore,
    resolvedUrlStore,
  ]);

  const readyServerUrl =
    shellState.status === "ready" ? shellState.serverUrl : null;

  // Refresh /api/v1/system/info on foreground resume and reconnect so a server
  // upgrade is picked up without reinstalling or forcing a full session reload.
  useEffect(() => {
    if (readyServerUrl === null) return;
    const serverUrl = readyServerUrl;
    let cancelled = false;
    let inFlight = false;

    const refresh = () => {
      if (cancelled || inFlight || activeServerUrlRef.current !== serverUrl) {
        return;
      }
      inFlight = true;
      void checkServerCompatibility(serverUrl, {
        httpGet,
        allowDebugHttp,
        appVersion,
      })
        .then((result) => {
          if (
            cancelled ||
            !result.ok ||
            activeServerUrlRef.current !== serverUrl
          ) {
            return;
          }
          void updateOfflineSessionServerInfo(serverUrl, result.info);
          applyServerCapabilities({
            capabilities: result.info.capabilities,
            serverVersion: result.info.serverVersion,
          });
          applyMapRuntimeConfig(result.info.runtimeConfig);
          setShellState((previous) => {
            if (
              previous.status !== "ready" ||
              previous.serverUrl !== serverUrl
            ) {
              return previous;
            }
            const sameVersion =
              previous.info.serverVersion === result.info.serverVersion;
            const sameCapabilities =
              previous.info.capabilities.length ===
                result.info.capabilities.length &&
              previous.info.capabilities.every(
                (value, index) => value === result.info.capabilities[index],
              );
            const sameRuntimeConfig =
              previous.info.runtimeConfig.mapOnlineEnabled ===
                result.info.runtimeConfig.mapOnlineEnabled &&
              (previous.info.runtimeConfig.mapSatelliteEnabled !== false) ===
                (result.info.runtimeConfig.mapSatelliteEnabled !== false) &&
              previous.info.runtimeConfig.mapTileUrl ===
                result.info.runtimeConfig.mapTileUrl &&
              previous.info.runtimeConfig.mapAttribution ===
                result.info.runtimeConfig.mapAttribution;
            if (sameVersion && sameCapabilities && sameRuntimeConfig) {
              return previous;
            }
            return {
              ...previous,
              info: result.info,
            };
          });
        })
        .finally(() => {
          inFlight = false;
        });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refresh();
      }
    };

    const unsubResume = subscribeAppResume(() => {
      refresh();
      dispatchOutboxResumeEvent();
    });
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", refresh);

    return () => {
      cancelled = true;
      unsubResume();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", refresh);
    };
  }, [allowDebugHttp, appVersion, httpGet, readyServerUrl]);

  if (shellState.status === "booting") {
    return (
      <main className="mobile-onboarding">
        <section aria-labelledby="mobile-boot-title" className="card">
          <p className="eyebrow">{t("nativeApp.florabaseAndroid")}</p>
          <h1 id="mobile-boot-title">Florabase</h1>
          <p aria-live="polite" className="notice">
            {t("nativeApp.connectingToYourServer")}
          </p>
        </section>
      </main>
    );
  }

  if (shellState.status === "unreachable") {
    const { serverUrl } = shellState;
    return (
      <main className="mobile-onboarding">
        <section aria-labelledby="mobile-unreachable-title" className="card">
          <p className="eyebrow">{t("nativeApp.florabaseAndroid")}</p>
          <h1 id="mobile-unreachable-title">
            {t("nativeApp.cantReachYourServer")}
          </h1>
          <p>{t("nativeApp.cantReachYourServerDetail", { serverUrl })}</p>
          <div className="actions">
            <button
              type="button"
              onClick={() => {
                setShellState({ status: "booting" });
                setBootAttempt((value) => value + 1);
              }}
            >
              {t("nativeApp.retry")}
            </button>
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setShellState({
                  status: "onboarding",
                  initialServerUrl: serverUrl,
                  initialError: null,
                });
              }}
            >
              {t("nativeApp.changeServer")}
            </button>
          </div>
        </section>
      </main>
    );
  }

  if (shellState.status === "onboarding") {
    return (
      <NativeServerOnboarding
        allowDebugHttp={allowDebugHttp}
        store={resolvedUrlStore}
        httpGet={httpGet}
        appVersion={appVersion}
        initialServerUrl={shellState.initialServerUrl}
        initialError={shellState.initialError}
        onConnected={(serverUrl, info) => {
          void activateServer(serverUrl, info);
        }}
        onForgetServer={() => {
          void resolvedReminderCoordinator.clearOnTrustLoss();
          void clearPendingShare().catch(() => undefined);
          void clearReadCache();
          if (shellState.initialServerUrl) {
            void clearOfflineSessionMeta(shellState.initialServerUrl);
            void clearCachedReferencesForServer(shellState.initialServerUrl);
          }
        }}
      />
    );
  }

  return (
    <>
      <App
        key={`${shellState.serverUrl}#${String(shellState.sessionKey)}`}
        nativeChildren={
          <NativeReminderBridge coordinator={resolvedReminderCoordinator} />
        }
      />
      <NativeUpdateBanner
        key={shellState.info.serverVersion}
        serverVersion={shellState.info.serverVersion}
        appVersion={resolvedAppVersion}
      />
      {viewerRequest !== null && (
        <NativeImageViewer request={viewerRequest} onClose={closeImageViewer} />
      )}
      {confirmServerChange !== null && (
        <ConfirmDialog
          title={tFieldCapture("fieldCaptureOutbox.serverChangeTitle")}
          description={tFieldCapture("fieldCaptureOutbox.serverChangeWarning", {
            count: confirmServerChange.waitingCount,
            serverUrl: confirmServerChange.serverUrl,
          })}
          confirmLabel={tFieldCapture("fieldCaptureOutbox.serverChangeConfirm")}
          onConfirm={() => {
            executeChangeServer(confirmServerChange.serverUrl);
          }}
          onClose={() => {
            setConfirmServerChange(null);
          }}
        />
      )}
    </>
  );
}
