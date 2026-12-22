import { useAnnounce } from "../components/announcer/context";
import { LoadingRegion } from "../components/async/Skeleton";
import { useEffect, useState, type SyntheticEvent } from "react";

import type { components } from "../api/schema";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
  requestJson,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FieldLabel } from "../components/FieldLabel";
import { SettingsGroup, SettingsListSkeleton } from "./SettingsPage";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
import { formatDateTime } from "../i18n/format";

const t = getT(settingsCatalog);
const TOKENS_PATH = "/api/v1/auth/tokens";

type ApiTokenItem = components["schemas"]["ApiTokenItem"];
type ApiTokenListResponse = components["schemas"]["ApiTokenListResponse"];
type ApiTokenCreateResponse = components["schemas"]["ApiTokenCreateResponse"];
type Scope = ApiTokenItem["scope"];
const EXPIRY_CHOICES = ["30", "90", "365", "never"] as const;
type Expiry = (typeof EXPIRY_CHOICES)[number];

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return formatDateTime(
    date,
    { year: "numeric", month: "short", day: "numeric" },
    "device",
  );
}

function expiryText(item: ApiTokenItem): string {
  if (item.expires_at === null) return t("apiTokensPanel.neverExpires");
  if (new Date(item.expires_at).getTime() <= Date.now()) {
    return t("apiTokensPanel.expired");
  }
  return t("apiTokensPanel.expiresOn", { date: formatDate(item.expires_at) });
}

/** Settings → Account → API tokens (API-001). Cookie sessions only: tokens never manage tokens. */
export function ApiTokensPanel() {
  const { state, capability, sessionExpired } = useAuth();
  const [tokens, setTokens] = useState<ApiTokenItem[]>([]);
  const [loadedKey, setLoadedKey] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<Scope>("read");
  const [expiry, setExpiry] = useState<Expiry>("90");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<ApiTokenCreateResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<ApiTokenItem | null>(null);
  const [revokePending, setRevokePending] = useState(false);
  const announce = useAnnounce();

  useEffect(() => {
    if (!capability.isAuthorized()) return;
    const controller = new AbortController();
    const requestKey = reload;
    void requestJson<ApiTokenListResponse>(TOKENS_PATH, {
      capability,
      signal: controller.signal,
    })
      .then((response) => {
        if (controller.signal.aborted) return;
        setTokens(Array.isArray(response.items) ? response.items : []);
        setError(null);
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(caught)) {
          return;
        }
        if (caught instanceof ApiError && caught.status === 401) {
          sessionExpired();
          return;
        }
        setError(t("apiTokensPanel.couldNotLoad"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadedKey(requestKey);
      });
    return () => {
      controller.abort();
    };
  }, [capability, reload, sessionExpired]);

  function failure(caught: unknown, fallback: string): void {
    if (isExpectedAuthCancellation(caught)) return;
    if (caught instanceof ApiError && caught.status === 401) {
      sessionExpired();
      return;
    }
    if (caught instanceof ApiError && caught.status === 409) {
      setError(t("apiTokensPanel.tooManyTokens"));
      return;
    }
    setError(fallback);
  }

  async function create(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating || !capability.isAuthorized()) return;
    if (name.trim() === "") {
      setError(t("apiTokensPanel.giveTheTokenAName"));
      return;
    }
    setCreating(true);
    setError(null);
    setStatus(null);
    setCopied(false);
    try {
      const token = await requestJson<ApiTokenCreateResponse>(TOKENS_PATH, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": activeCsrfToken(state),
        },
        body: JSON.stringify({
          name: name.trim(),
          scope,
          expires_in_days: expiry === "never" ? null : Number(expiry),
        }),
        capability,
      });
      setCreated(token);
      setName("");
      setReload((count) => count + 1);
    } catch (caught: unknown) {
      failure(caught, t("apiTokensPanel.couldNotCreate"));
    } finally {
      setCreating(false);
    }
  }

  async function revoke() {
    if (revoking === null || revokePending) return;
    setRevokePending(true);
    setError(null);
    try {
      await requestJson<undefined>(
        `${TOKENS_PATH}/${encodeURIComponent(revoking.id)}`,
        {
          method: "DELETE",
          headers: { "X-CSRF-Token": activeCsrfToken(state) },
          capability,
        },
      );
      setTokens((current) => current.filter((item) => item.id !== revoking.id));
      const done = t("apiTokensPanel.revoked", { name: revoking.name });
      setStatus(done);
      announce(done);
      setRevoking(null);
    } catch (caught: unknown) {
      failure(caught, t("apiTokensPanel.couldNotRevoke"));
    } finally {
      setRevokePending(false);
    }
  }

  function copySecret(secret: string) {
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (!clipboard) return;
    void clipboard.writeText(secret).then(
      () => {
        setCopied(true);
      },
      () => {
        setCopied(false);
      },
    );
  }

  const loading = loadedKey !== reload;
  return (
    <SettingsGroup
      id="api-tokens-heading"
      title={t("apiTokensPanel.apiTokens")}
      description={t("apiTokensPanel.tokensLetScriptsUse")}
      scope="account"
    >
      {error && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}
      {status && <p>{status}</p>}
      {created && (
        <div className="notice api-token-secret" role="status">
          <p>
            <strong>{t("apiTokensPanel.copyItNow")}</strong>
          </p>
          <label className="sr-only" htmlFor="api-token-secret">
            {t("apiTokensPanel.newToken", { name: created.name })}
          </label>
          <input
            id="api-token-secret"
            readOnly
            value={created.token}
            onFocus={(event) => {
              event.currentTarget.select();
            }}
          />
          <div className="api-token-secret__actions">
            <button
              type="button"
              onClick={() => {
                copySecret(created.token);
              }}
            >
              {copied ? t("apiTokensPanel.copied") : t("apiTokensPanel.copy")}
            </button>
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setCreated(null);
              }}
            >
              {t("apiTokensPanel.done")}
            </button>
          </div>
        </div>
      )}
      <form
        className="api-token-form"
        aria-labelledby="api-tokens-heading"
        noValidate
        onSubmit={(event) => void create(event)}
      >
        <div className="field">
          <FieldLabel required htmlFor="api-token-name">
            {t("apiTokensPanel.name")}
          </FieldLabel>
          <input
            id="api-token-name"
            value={name}
            maxLength={120}
            required
            disabled={creating}
            onChange={(event) => {
              setName(event.currentTarget.value);
            }}
          />
        </div>
        <div className="field">
          <FieldLabel htmlFor="api-token-scope">
            {t("apiTokensPanel.access")}
          </FieldLabel>
          <select
            id="api-token-scope"
            value={scope}
            disabled={creating}
            onChange={(event) => {
              setScope(event.currentTarget.value as Scope);
            }}
          >
            <option value="read">{t("apiTokensPanel.readOnly")}</option>
            <option value="read_write">
              {t("apiTokensPanel.readAndWrite")}
            </option>
          </select>
        </div>
        <div className="field">
          <FieldLabel htmlFor="api-token-expiry">
            {t("apiTokensPanel.expiry")}
          </FieldLabel>
          <select
            id="api-token-expiry"
            value={expiry}
            disabled={creating}
            aria-describedby={
              expiry === "never" ? "api-token-never-warning" : undefined
            }
            onChange={(event) => {
              setExpiry(event.currentTarget.value as Expiry);
            }}
          >
            {EXPIRY_CHOICES.map((choice) => (
              <option key={choice} value={choice}>
                {choice === "never"
                  ? t("apiTokensPanel.never")
                  : t("apiTokensPanel.days", { days: Number(choice) })}
              </option>
            ))}
          </select>
          {expiry === "never" && (
            <p id="api-token-never-warning" className="notice">
              {t("apiTokensPanel.neverWarning")}
            </p>
          )}
        </div>
        <button type="submit" disabled={creating}>
          {creating
            ? t("apiTokensPanel.creating")
            : t("apiTokensPanel.createToken")}
        </button>
      </form>
      {loading ? (
        <LoadingRegion label={t("apiTokensPanel.loading")}>
          <SettingsListSkeleton />
        </LoadingRegion>
      ) : tokens.length === 0 ? (
        <p className="device-sessions-empty">{t("apiTokensPanel.noTokens")}</p>
      ) : (
        <ul className="device-sessions-list">
          {tokens.map((item) => (
            <li key={item.id} className="device-sessions-item">
              <div className="device-sessions-meta">
                <div className="device-sessions-title">
                  <strong>{item.name}</strong>
                  <span className="device-sessions-badge">
                    {item.scope === "read_write"
                      ? t("apiTokensPanel.readAndWrite")
                      : t("apiTokensPanel.readOnly")}
                  </span>
                </div>
                <span className="device-sessions-dates">
                  <code>{item.token_hint}…</code> ·{" "}
                  {t("apiTokensPanel.createdOn", {
                    date: formatDate(item.created_at),
                  })}{" "}
                  · {expiryText(item)} ·{" "}
                  {item.last_used_at === null
                    ? t("apiTokensPanel.neverUsed")
                    : t("apiTokensPanel.lastUsed", {
                        date: formatDate(item.last_used_at),
                      })}
                </span>
              </div>
              <button
                type="button"
                className="button--danger"
                aria-label={t("apiTokensPanel.revokeNamed", {
                  name: item.name,
                })}
                onClick={() => {
                  setRevoking(item);
                }}
              >
                {t("apiTokensPanel.revoke")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {revoking && (
        <ConfirmDialog
          title={t("apiTokensPanel.revokeToken")}
          description={t("apiTokensPanel.revokeDescription", {
            name: revoking.name,
          })}
          confirmLabel={t("apiTokensPanel.revoke")}
          pendingLabel={t("apiTokensPanel.revoking")}
          pending={revokePending}
          error={error}
          onConfirm={() => {
            void revoke();
          }}
          onClose={() => {
            setRevoking(null);
          }}
        />
      )}
    </SettingsGroup>
  );
}
