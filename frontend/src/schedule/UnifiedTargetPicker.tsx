import { useEffect, useId, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { Icon } from "../components/Icon";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
import { listTargets, type Target } from "./api";
import { ScheduleTargetLabel } from "./ScheduleTargetLabel";
import { targetLabels, type TargetKind } from "./state";

const t = getT(scheduleCatalog);

const ALL_TARGET_KINDS: TargetKind[] = [
  "plant",
  "plant_group",
  "location",
  "sowing",
  "propagation_attempt",
  "seed_lot",
  "vegetative_lot",
  "botanical_identity",
];

/**
 * Single search across all schedulable record types, plus "Whole collection" (SCHEDULE-003).
 *
 * When a record is already selected, shows a compact summary pill with a "Change" button
 * (mockup image 1). Clicking "Change" opens the unified search across all record kinds.
 */
export function UnifiedTargetPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: Target | null;
  onChange: (target: Target | null) => void;
  disabled?: boolean;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const inputId = useId();
  const [searching, setSearching] = useState(false);
  const [returned, setReturned] = useState(false);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Target[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!searching || !authorized) return;
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        setLoading(true);
        setFailed(false);
        void Promise.all(
          ALL_TARGET_KINDS.map((kind) =>
            listTargets(kind, q.trim(), 0, capability, controller.signal).then(
              (page) => page.items.slice(0, 6),
            ),
          ),
        )
          .then((groups) => {
            if (controller.signal.aborted) return;
            const active = groups
              .flat()
              .filter(
                (item) =>
                  item.lifecycle === null || item.lifecycle === "active",
              );
            setResults(active);
            setLoading(false);
          })
          .catch((err: unknown) => {
            if (controller.signal.aborted || isExpectedAuthCancellation(err))
              return;
            if (err instanceof ApiError && err.status === 401) sessionExpired();
            else {
              setFailed(true);
              setLoading(false);
            }
          });
      },
      q.trim() ? 150 : 0,
    );

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searching, q, authorized, capability, sessionExpired]);

  if (!searching) {
    return (
      <div className="unified-target-summary">
        <div className="unified-target-summary__info">
          <Icon name={value?.kind === "location" ? "pin" : "sprout"} />
          {value ? (
            <span className="unified-target-summary__text">
              <strong>
                <ScheduleTargetLabel target={value} />
              </strong>
              <span className="unified-target-summary__kind">
                {targetLabels[value.kind]}
                {value.lifecycle && value.lifecycle !== "active"
                  ? ` (${value.lifecycle})`
                  : ""}
              </span>
            </span>
          ) : (
            <span className="unified-target-summary__text">
              <strong>{t("scheduleScreen.wholeCollectionChoice")}</strong>
            </span>
          )}
        </div>
        <button
          type="button"
          className="button--quiet"
          disabled={disabled}
          // After a choice the focus comes back here, not to the start of the page.
          autoFocus={returned}
          onClick={() => {
            setReturned(true);
            setSearching(true);
            setQ("");
          }}
        >
          {t("scheduleScreen.changeTarget")}
        </button>
      </div>
    );
  }

  return (
    <div
      className="unified-target-picker"
      role="group"
      aria-label={t("scheduleScreen.for")}
    >
      <div className="unified-target-picker__input-row">
        <input
          id={inputId}
          type="search"
          autoFocus
          value={q}
          maxLength={200}
          disabled={disabled}
          placeholder={t("scheduleScreen.searchAllRecords")}
          aria-label={t("scheduleScreen.searchAllRecords")}
          onChange={(e) => {
            setQ(e.target.value);
          }}
          onKeyDown={(e) => {
            // Enter searches; it must not save the form around this field.
            if (e.key === "Enter") e.preventDefault();
          }}
        />
        <button
          type="button"
          className="button--quiet"
          disabled={disabled}
          onClick={() => {
            setSearching(false);
          }}
        >
          {t("scheduleScreen.cancel")}
        </button>
      </div>
      <ul className="unified-target-picker__list">
        <li>
          <button
            type="button"
            aria-pressed={value === null}
            className={`unified-target-picker__option${value === null ? " unified-target-picker__option--selected" : ""}`}
            onClick={() => {
              onChange(null);
              setSearching(false);
            }}
          >
            <strong>{t("scheduleScreen.wholeCollectionChoice")}</strong>
          </button>
        </li>
        {failed && (
          <li className="unified-target-picker__status" role="alert">
            {t("scheduleTargetPicker.couldNotLoadCollectionRecords")}
          </li>
        )}
        {loading && (
          <li className="unified-target-picker__status" role="status">
            {t("scheduleTargetPicker.loadingCollectionRecords")}
          </li>
        )}
        {!loading &&
          !failed &&
          results.map((item) => (
            <li key={`${item.kind}:${item.id}`}>
              <button
                type="button"
                aria-pressed={value?.kind === item.kind && value.id === item.id}
                className={`unified-target-picker__option${
                  value?.kind === item.kind && value.id === item.id
                    ? " unified-target-picker__option--selected"
                    : ""
                }`}
                onClick={() => {
                  onChange(item);
                  setSearching(false);
                }}
              >
                <span className="unified-target-picker__label">
                  <ScheduleTargetLabel target={item} />
                </span>
                <span className="unified-target-picker__kind">
                  {targetLabels[item.kind]}
                </span>
              </button>
            </li>
          ))}
      </ul>
    </div>
  );
}
