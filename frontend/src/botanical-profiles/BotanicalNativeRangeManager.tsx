import { ActionButton } from "../components/Action";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { FieldHelp, InfoDisclosure } from "../components/ContextualHelp";
import { NativeRangeEnrichmentPanel } from "./NativeRangeEnrichmentPanel";
import {
  listGeographicPlaces,
  type GeographicPlaceResponse,
} from "../geographic-places/api";
import {
  addBotanicalNativeRange,
  listBotanicalNativeRanges,
  removeBotanicalNativeRange,
  type BotanicalNativeRangeResponse,
} from "./api";
import { getT } from "../i18n";
import { botanicalProfilesCatalog } from "../i18n/catalogs/botanicalProfiles";
const t = getT(botanicalProfilesCatalog);

type LoadState =
  | {
      status: "ready";
      ranges: BotanicalNativeRangeResponse[];
      places: GeographicPlaceResponse[];
    }
  | { status: "loading" | "error" };
type MutationState =
  | { status: "idle" | "saving" }
  | { status: "success" | "error"; message: string };

export function BotanicalNativeRangeManager({
  identityId,
  onEditStateChange,
}: {
  identityId: string;
  onEditStateChange?: (dirty: boolean, pending: boolean) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [mutation, setMutation] = useState<MutationState>({ status: "idle" });
  const [selectedPlaceId, setSelectedPlaceId] = useState("");
  const [managing, setManaging] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [focusPlaceId, setFocusPlaceId] = useState<string | null>(null);
  const focusSelector = () => {
    document.getElementById(`native-range-place-${identityId}`)?.focus();
  };
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const addedButtonRef = useRef<HTMLButtonElement>(null);
  const manageTriggerRef = useRef<HTMLButtonElement>(null);
  const doneButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void Promise.all([
      listBotanicalNativeRanges(identityId, capability, controller.signal),
      listGeographicPlaces(capability, controller.signal),
    ])
      .then(([ranges, places]) => {
        setLoad({ status: "ready", ranges, places });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setLoad({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, identityId, attempt]);

  useEffect(() => {
    if (mutation.status === "error") feedbackRef.current?.focus();
    if (mutation.status === "success" && focusPlaceId) {
      addedButtonRef.current?.focus();
    }
  }, [focusPlaceId, mutation]);

  const availablePlaces = useMemo(() => {
    if (load.status !== "ready") return [];
    const linked = new Set(load.ranges.map((item) => item.geographic_place_id));
    return load.places.filter(
      (place) => place.retired_at === null && !linked.has(place.id),
    );
  }, [load]);

  useEffect(() => {
    onEditStateChange?.(Boolean(selectedPlaceId), mutation.status === "saving");
  }, [selectedPlaceId, mutation.status, onEditStateChange]);

  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);
  const pending = mutation.status === "saving";

  async function addRange() {
    if (!selectedPlaceId || pending || load.status !== "ready" || !csrfToken)
      return;
    setMutation({ status: "saving" });
    try {
      const added = await addBotanicalNativeRange(
        identityId,
        selectedPlaceId,
        csrfToken,
        capability,
      );
      setFocusPlaceId(added.geographic_place_id);
      setLoad({
        ...load,
        ranges: [...load.ranges, added].sort((first, second) =>
          first.geographic_place_path.localeCompare(
            second.geographic_place_path,
            undefined,
            { sensitivity: "base" },
          ),
        ),
      });
      setSelectedPlaceId("");
      setMutation({
        status: "success",
        message: t("botanicalNativeRangeManager.wasAddedToTheNative", {
          geographic_place_path: added.geographic_place_path,
        }),
      });
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        setMutation({ status: "idle" });
        sessionExpired();
      } else if (error instanceof ApiError && error.status === 409)
        setMutation({
          status: "error",
          message: t(
            "botanicalNativeRangeManager.thatGeographicPlaceIsAlready",
          ),
        });
      else if (error instanceof ApiError && error.status === 403)
        setMutation({
          status: "error",
          message: t(
            "botanicalNativeRangeManager.florabaseCouldNotAuthorizeThis",
          ),
        });
      else
        setMutation({
          status: "error",
          message: t("botanicalNativeRangeManager.florabaseCouldNotAddThis"),
        });
    }
  }

  async function removeRange(range: BotanicalNativeRangeResponse) {
    if (pending || load.status !== "ready") return;
    setMutation({ status: "saving" });
    try {
      await removeBotanicalNativeRange(
        identityId,
        range.geographic_place_id,
        csrfToken,
        capability,
      );
      setLoad({
        ...load,
        ranges: load.ranges.filter(
          (item) => item.geographic_place_id !== range.geographic_place_id,
        ),
      });
      setFocusPlaceId(null);
      setMutation({
        status: "success",
        message: t("botanicalNativeRangeManager.wasRemovedFromTheNative", {
          geographic_place_path: range.geographic_place_path,
        }),
      });
      requestAnimationFrame(focusSelector);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401)
        auth.sessionExpired();
      else
        setMutation({
          status: "error",
          message: t("botanicalNativeRangeManager.florabaseCouldNotRemoveThis"),
        });
    }
  }

  return (
    <section className="native-range" aria-labelledby="native-range-title">
      <div>
        <h4 id="native-range-title">
          {t("botanicalNativeRangeManager.nativeRange")}
        </h4>
      </div>
      <NativeRangeEnrichmentPanel
        key={identityId}
        identityId={identityId}
        onApplied={() => {
          setLoad({ status: "loading" });
          setAttempt((value) => value + 1);
        }}
      />
      {load.status === "loading" && (
        <p>{t("botanicalNativeRangeManager.loadingNativeRange")}</p>
      )}
      {load.status === "error" && (
        <div className="notice notice--error" role="alert">
          <p>{t("botanicalNativeRangeManager.florabaseCouldNotLoadThis")}</p>
          <button
            type="button"
            onClick={() => {
              setLoad({ status: "loading" });
              setAttempt((value) => value + 1);
            }}
          >
            {t("botanicalNativeRangeManager.retryNativeRange")}
          </button>
        </div>
      )}
      {load.status === "ready" && (
        <>
          {load.ranges.length === 0 ? (
            <p className="profile-empty">
              {t("botanicalNativeRangeManager.noStructuredNativeRangeRecorded")}
            </p>
          ) : (
            <ul className="native-range-list">
              {load.ranges.map((range) => (
                <li key={range.geographic_place_id}>
                  <div>
                    <strong>{range.geographic_place_name}</strong>
                    <small>{range.geographic_place_path}</small>
                  </div>
                  {managing && (
                    <button
                      type="button"
                      className="button--secondary"
                      disabled={pending}
                      ref={
                        focusPlaceId === range.geographic_place_id
                          ? addedButtonRef
                          : undefined
                      }
                      aria-label={t(
                        "botanicalNativeRangeManager.removeFromNativeRange",
                        { geographic_place_name: range.geographic_place_name },
                      )}
                      onClick={() => {
                        void removeRange(range);
                      }}
                    >
                      {t("botanicalNativeRangeManager.remove")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!managing ? (
            <button
              className="button--secondary"
              type="button"
              ref={manageTriggerRef}
              onClick={() => {
                setManaging(true);
                requestAnimationFrame(() => {
                  if (availablePlaces.length > 0) focusSelector();
                  else doneButtonRef.current?.focus();
                });
              }}
            >
              {t("botanicalNativeRangeManager.manageNativeRange")}
            </button>
          ) : (
            <>
              <div className="native-range-add">
                <ReferencePicker
                  id={`native-range-place-${identityId}`}
                  label={t("botanicalNativeRangeManager.geographicPlace")}
                  describedBy={`native-range-help-${identityId}`}
                  openOnFocus={false}
                  placeholder={t(
                    "botanicalNativeRangeManager.chooseAnExactNamedArea",
                  )}
                  disabled={pending || availablePlaces.length === 0}
                  choices={availablePlaces.map((place) => ({
                    id: place.id,
                    label: `${place.name} — ${place.display_path}`,
                  }))}
                  value={selectedPlaceId}
                  onChange={(id) => {
                    setSelectedPlaceId(id);
                    setMutation({ status: "idle" });
                  }}
                />
                <div className="actions">
                  <ActionButton
                    variant="secondary"
                    className="button--secondary"
                    type="button"
                    ref={doneButtonRef}
                    disabled={pending}
                    onClick={() => {
                      setSelectedPlaceId("");
                      setMutation({ status: "idle" });
                      setManaging(false);
                      requestAnimationFrame(() =>
                        manageTriggerRef.current?.focus(),
                      );
                    }}
                  >
                    {t("botanicalNativeRangeManager.done")}
                  </ActionButton>
                  <button
                    type="button"
                    disabled={pending || !selectedPlaceId}
                    onClick={() => {
                      void addRange();
                    }}
                  >
                    {pending
                      ? t("botanicalNativeRangeManager.saving")
                      : t("botanicalNativeRangeManager.addPlace")}
                  </button>
                </div>
              </div>
              <FieldHelp id={`native-range-help-${identityId}`}>
                {t.rich("botanicalNativeRangeManager.selectAnExactNamedArea", {
                  a: (chunks) => <a href="#/geography">{chunks}</a>,
                })}
              </FieldHelp>
            </>
          )}
          <InfoDisclosure
            label={t("botanicalNativeRangeManager.aboutNativeRange")}
          >
            {t("botanicalNativeRangeManager.nativeRangeDescribesWhereThe")}
          </InfoDisclosure>
        </>
      )}
      {(mutation.status === "success" || mutation.status === "error") && (
        <p
          className={
            mutation.status === "error"
              ? "notice notice--error"
              : "notice notice--success"
          }
          role={mutation.status === "error" ? "alert" : "status"}
          ref={feedbackRef}
          tabIndex={mutation.status === "error" ? -1 : undefined}
        >
          {mutation.message}
        </p>
      )}
    </section>
  );
}
