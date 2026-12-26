import { useCallback, useEffect, useRef, useState } from "react";

import {
  ApiError,
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../auth/api";
import { getT } from "../i18n";
import { botanicalProfilesCatalog } from "../i18n/catalogs/botanicalProfiles";
import {
  acceptRangeArea,
  listRangeAreas,
  type RangeArea,
} from "./enrichment-api";
import "./native-range-enrichment.css";
const t = getT(botanicalProfilesCatalog);

/** The WCVP areas that are not on one country: add the right one, or leave the area as it is. */
export function NativeRangeAreas({
  identityId,
  csrfToken,
  capability,
  recordedIds,
  disabled,
  onAddPlaces,
  onPendingChange,
  onSessionExpired,
}: {
  identityId: string;
  csrfToken: string;
  capability: ProtectedRequestCapability;
  /** The places of the recorded range, which decides what is still open. */
  recordedIds: readonly string[];
  disabled: boolean;
  /** Adds the countries; the ones already recorded are neither added nor failed. */
  onAddPlaces: (
    placeIds: string[],
  ) => Promise<{ added: string[]; failed: boolean }>;
  onPendingChange: (pending: boolean) => void;
  onSessionExpired: () => void;
}) {
  const [areas, setAreas] = useState<RangeArea[]>([]);
  /** Every area seen open here: one country closes it, but the plant may need more of them. */
  const [seen, setSeen] = useState<RangeArea[]>([]);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const writes = useRef(0);
  const rangeKey = recordedIds.join();
  const noticeRef = useRef<HTMLParagraphElement>(null);

  const receive = useCallback((value: RangeArea[]) => {
    setAreas(value);
    setSeen((current) => [
      ...current.filter((area) => value.every((item) => item.key !== area.key)),
      ...value.filter((area) => !area.accepted),
    ]);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const startedAt = writes.current;
    listRangeAreas(identityId, capability, controller.signal)
      .then((value) => {
        // A choice made meanwhile has its own, newer answer.
        if (Array.isArray(value) && writes.current === startedAt)
          receive(value);
      })
      // Without WCVP there is no area to show; the range below still works.
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, [identityId, capability, rangeKey, attempt, receive]);

  // The pressed button leaves with its row, so the result takes the focus.
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  async function decide(area: RangeArea, accepted: boolean) {
    writes.current += 1;
    setSaving(true);
    onPendingChange(true);
    setFailed(false);
    setNotice(null);
    try {
      receive(
        await acceptRangeArea(
          identityId,
          area.key,
          accepted,
          csrfToken,
          capability,
        ),
      );
      setNotice(
        t(accepted ? "nativeRangeAreas.left" : "nativeRangeAreas.reopened", {
          area: area.name,
        }),
      );
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) onSessionExpired();
      else {
        setFailed(true);
        setAttempt((value) => value + 1);
      }
    } finally {
      setSaving(false);
      onPendingChange(false);
    }
  }

  function finish(area: RangeArea) {
    setSeen((current) => current.filter((item) => item.key !== area.key));
    setNotice(t("nativeRangeAreas.finished", { area: area.name }));
  }

  async function add(countries: RangeArea["countries"]) {
    setFailed(false);
    setNotice(null);
    setAdding(countries.length > 1);
    const result = await onAddPlaces(countries.map((item) => item.place_id));
    setAdding(false);
    const added = countries.filter((item) =>
      result.added.includes(item.place_id),
    );
    if (added.length > 0)
      setNotice(
        t("nativeRangeAreas.added", {
          count: added.length,
          countries: added.map((item) => item.name).join(", "),
        }),
      );
    if (result.failed) setFailed(true);
  }

  /** The list answer may be older than the recorded range: move what was added since. */
  const current = (area: RangeArea): RangeArea => {
    const added = area.countries.filter((country) =>
      recordedIds.includes(country.place_id),
    );
    return {
      ...area,
      countries: area.countries.filter((country) => !added.includes(country)),
      recorded: [...area.recorded, ...added.map((country) => country.name)],
    };
  };
  const open = areas.filter((area) => !area.accepted);
  const accepted = areas.filter((area) => area.accepted);
  // Areas closed by a country added here, kept while there are others to add.
  const settled = seen
    .filter((area) => areas.every((item) => item.key !== area.key))
    .map(current)
    .filter((area) => area.countries.length > 0 && area.recorded.length > 0);
  const rows = [
    ...open.map((area) => ({ area: current(area), closed: false })),
    ...settled.map((area) => ({ area, closed: true })),
  ].sort((a, b) => a.area.name.localeCompare(b.area.name));
  // Not the areas already answered with some of their countries. Two may name the same country.
  const everyCountry = [
    ...new Map(
      open
        .flatMap((area) => current(area).countries)
        .map((country) => [country.place_id, country]),
    ).values(),
  ];
  const busy = disabled || saving;
  if (areas.length === 0 && rows.length === 0 && !notice && !failed)
    return null;
  return (
    <section
      className="range-areas"
      aria-labelledby={`range-areas-${identityId}`}
    >
      <h5 id={`range-areas-${identityId}`}>
        {t("nativeRangeAreas.title", { count: rows.length })}
      </h5>
      {adding && <p role="status">{t("nativeRangeAreas.adding")}</p>}
      {notice && (
        <p role="status" ref={noticeRef} tabIndex={-1}>
          {notice}
        </p>
      )}
      {failed && <p role="alert">{t("nativeRangeAreas.failed")}</p>}
      {rows.length > 0 && (
        <>
          <p className="field-help">{t("nativeRangeAreas.help")}</p>
          {open.length > 1 && everyCountry.length > 1 && (
            <div className="range-areas__actions">
              <button
                type="button"
                className="button--secondary"
                disabled={busy}
                onClick={() => {
                  void add(everyCountry);
                }}
              >
                {t("nativeRangeAreas.addEvery", { count: everyCountry.length })}
              </button>
            </div>
          )}
          <ul>
            {rows.map(({ area, closed }) => (
              <li key={area.key}>
                <strong>{area.name}</strong>
                {area.recorded.length > 0 && (
                  <small>
                    {t("nativeRangeAreas.recorded", {
                      countries: area.recorded.join(", "),
                    })}
                  </small>
                )}
                <div className="range-areas__actions">
                  {area.countries.map((country) => (
                    <button
                      key={country.place_id}
                      type="button"
                      className="button--secondary"
                      disabled={busy}
                      onClick={() => {
                        void add([country]);
                      }}
                    >
                      {t("nativeRangeAreas.add", { country: country.name })}
                    </button>
                  ))}
                  {area.countries.length > 1 && (
                    <button
                      type="button"
                      className="button--secondary"
                      disabled={busy}
                      aria-label={t("nativeRangeAreas.addAllLabel", {
                        area: area.name,
                      })}
                      onClick={() => {
                        void add(area.countries);
                      }}
                    >
                      {t("nativeRangeAreas.addAll")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button--secondary"
                    disabled={busy}
                    aria-label={t(
                      closed
                        ? "nativeRangeAreas.doneLabel"
                        : "nativeRangeAreas.leaveLabel",
                      { area: area.name },
                    )}
                    onClick={() => {
                      if (closed) finish(area);
                      else void decide(area, true);
                    }}
                  >
                    {t(
                      closed
                        ? "nativeRangeAreas.done"
                        : "nativeRangeAreas.leave",
                    )}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {accepted.length > 0 && (
        <ul aria-label={t("nativeRangeAreas.leftTitle")}>
          {accepted.map((area) => (
            <li key={area.key}>
              <span>{t("nativeRangeAreas.leftRow", { area: area.name })}</span>
              <div className="range-areas__actions">
                <button
                  type="button"
                  className="button--secondary"
                  disabled={busy}
                  aria-label={t("nativeRangeAreas.undoLabel", {
                    area: area.name,
                  })}
                  onClick={() => {
                    void decide(area, false);
                  }}
                >
                  {t("nativeRangeAreas.undo")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
