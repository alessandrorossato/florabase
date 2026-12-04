import { useEffect, useState } from "react";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { listTargets, type Target, type TargetPage } from "./api";
import type { TargetKind } from "./state";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
const t = getT(scheduleCatalog);

export function ScheduleTargetPicker({
  kind,
  value,
  selected,
  onChange,
  allowInactive = false,
}: {
  kind: TargetKind;
  value: string;
  selected: Target | null;
  onChange: (id: string) => void;
  allowInactive?: boolean;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [remembered, setRemembered] = useState<Target | null>(selected);
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    page: TargetPage | null;
    error: boolean;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([kind, q, offset, attempt]);
  const current = result?.key === key ? result : null;
  const page = current?.page;
  const error = current?.error ?? false;
  useEffect(() => {
    if (!authorized) return;
    const c = new AbortController();
    void listTargets(kind, q, offset, capability, c.signal)
      .then((p) => {
        if (!c.signal.aborted) setResult({ key, page: p, error: false });
      })
      .catch((e: unknown) => {
        if (c.signal.aborted || isExpectedAuthCancellation(e)) return;
        if (e instanceof ApiError && e.status === 401) sessionExpired();
        else setResult({ key, page: null, error: true });
      });
    return () => {
      c.abort();
    };
  }, [kind, q, offset, key, authorized, capability, sessionExpired]);
  const choices = page?.items ?? [];
  const retained =
    remembered?.id === value
      ? remembered
      : selected?.id === value
        ? selected
        : null;
  const all =
    retained && !choices.some((c) => c.id === retained.id)
      ? [retained, ...choices]
      : choices;
  return (
    <div
      className="schedule-target-picker"
      role="group"
      aria-label={t("scheduleTargetPicker.targetRecord")}
    >
      <label className="field">
        {t("scheduleTargetPicker.findCollectionRecord")}
        <input
          type="search"
          value={q}
          maxLength={200}
          onChange={(e) => {
            setQ(e.target.value);
            setOffset(0);
          }}
        />
      </label>
      {error ? (
        <p role="alert">
          {t("scheduleTargetPicker.couldNotLoadCollectionRecords")}{" "}
          <button
            type="button"
            onClick={() => {
              setAttempt((a) => a + 1);
            }}
          >
            {t("scheduleTargetPicker.retryRecords")}
          </button>
        </p>
      ) : page ? (
        <>
          <ReferencePicker
            label={t("scheduleTargetPicker.targetRecord")}
            choices={all.map((c) => ({
              id: c.id,
              label: `${c.label}${allowInactive && c.lifecycle && c.lifecycle !== "active" ? ` (${c.lifecycle})` : ""}`,
              retired:
                !allowInactive &&
                c.lifecycle !== null &&
                c.lifecycle !== "active",
              ...(c.lifecycle ? { inactiveLabel: c.lifecycle } : {}),
            }))}
            value={value}
            onChange={(id) => {
              setRemembered(all.find((c) => c.id === id) ?? null);
              onChange(id);
            }}
            required
          />
          <div className="schedule-target-results">
            <span>
              {t("scheduleTargetPicker.matching", {
                total: String(page.total),
                value: t("scheduleTargetPicker.records", { count: page.total }),
              })}
            </span>
            {page.total > 50 && (
              <nav
                className="schedule-compact-nav"
                aria-label={t("scheduleTargetPicker.targetRecordPages")}
              >
                <button
                  type="button"
                  className="button--secondary"
                  aria-label={t("scheduleTargetPicker.previousRecords")}
                  disabled={!offset}
                  onClick={() => {
                    setOffset((o) => Math.max(0, o - 50));
                  }}
                >
                  <span aria-hidden="true">‹</span>
                </button>
                <span>
                  {t("scheduleTargetPicker.page", {
                    value: String(Math.floor(offset / 50) + 1),
                  })}
                </span>
                <button
                  type="button"
                  className="button--secondary"
                  aria-label={t("scheduleTargetPicker.nextRecords")}
                  disabled={offset + 50 >= page.total}
                  onClick={() => {
                    setOffset((o) => o + 50);
                  }}
                >
                  <span aria-hidden="true">›</span>
                </button>
              </nav>
            )}
          </div>
        </>
      ) : (
        <p role="status">
          {t("scheduleTargetPicker.loadingCollectionRecords")}
        </p>
      )}
    </div>
  );
}
