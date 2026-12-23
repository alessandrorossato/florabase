import { useEffect, useRef, useState } from "react";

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
  rangeKey,
  disabled,
  onAddPlace,
  onPendingChange,
  onSessionExpired,
}: {
  identityId: string;
  csrfToken: string;
  capability: ProtectedRequestCapability;
  /** Changes with the recorded range, which decides what is still open. */
  rangeKey: string;
  disabled: boolean;
  /** Resolves to whether the country was recorded. */
  onAddPlace: (placeId: string) => Promise<boolean>;
  onPendingChange: (pending: boolean) => void;
  onSessionExpired: () => void;
}) {
  const [areas, setAreas] = useState<RangeArea[]>([]);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const writes = useRef(0);
  const noticeRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const startedAt = writes.current;
    listRangeAreas(identityId, capability, controller.signal)
      .then((value) => {
        // A choice made meanwhile has its own, newer answer.
        if (Array.isArray(value) && writes.current === startedAt)
          setAreas(value);
      })
      // Without WCVP there is no area to show; the range below still works.
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, [identityId, capability, rangeKey, attempt]);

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
      setAreas(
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

  async function add(country: RangeArea["countries"][number]) {
    setFailed(false);
    setNotice(null);
    if (await onAddPlace(country.place_id))
      setNotice(t("nativeRangeAreas.added", { country: country.name }));
    else setFailed(true);
  }

  const open = areas.filter((area) => !area.accepted);
  const accepted = areas.filter((area) => area.accepted);
  const busy = disabled || saving;
  if (areas.length === 0 && !notice && !failed) return null;
  return (
    <section
      className="range-areas"
      aria-labelledby={`range-areas-${identityId}`}
    >
      <h5 id={`range-areas-${identityId}`}>
        {t("nativeRangeAreas.title", { count: open.length })}
      </h5>
      {notice && (
        <p role="status" ref={noticeRef} tabIndex={-1}>
          {notice}
        </p>
      )}
      {failed && <p role="alert">{t("nativeRangeAreas.failed")}</p>}
      {open.length > 0 && (
        <>
          <p className="field-help">{t("nativeRangeAreas.help")}</p>
          <ul>
            {open.map((area) => (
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
                        void add(country);
                      }}
                    >
                      {t("nativeRangeAreas.add", { country: country.name })}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="button--secondary"
                    disabled={busy}
                    aria-label={t("nativeRangeAreas.leaveLabel", {
                      area: area.name,
                    })}
                    onClick={() => {
                      void decide(area, true);
                    }}
                  >
                    {t("nativeRangeAreas.leave")}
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
