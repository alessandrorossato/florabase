import { useEffect, useState, useRef, type MouseEvent } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import {
  getIdentityCollection,
  type BotanicalIdentityCollectionResponse,
} from "../collection/api";
import { TaskDialog } from "../components/TaskDialog";
import { openCollectionPage } from "../components/recordNavigation";
import { IconButton } from "../components/Action";
import type { IconName } from "../components/Icon";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
const t = getT(botanicalIdentitiesCatalog);

/** Source choices use the same eligibility as the existing Sowing and Harvest forms. */
export function IdentitySourceAction({
  identityId,
  kind,
  dialogOnly = false,
  onDismiss,
  triggerIcon,
  triggerLabel,
}: {
  identityId: string;
  kind: "sowing" | "harvest";
  dialogOnly?: boolean;
  onDismiss?: () => void;
  triggerIcon?: IconName;
  triggerLabel?: string;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(dialogOnly);
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<
    | { status: "loading" | "error" }
    | { status: "ready"; value: BotanicalIdentityCollectionResponse }
  >({ status: "loading" });
  const title =
    kind === "sowing"
      ? t("identitySourceAction.startSowing")
      : t("identitySourceAction.recordHarvest");
  useEffect(() => {
    if (!authorized || !open) return;
    const controller = new AbortController();
    void getIdentityCollection(identityId, capability, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setLoad({ status: "ready", value });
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
  }, [authorized, capability, identityId, open, attempt, sessionExpired]);
  const choices =
    load.status !== "ready"
      ? []
      : kind === "sowing"
        ? load.value.seed_lots
            .filter((lot) => lot.lifecycle === "active")
            .map((lot) => ({
              id: lot.id,
              label: lot.label ?? t("identitySourceAction.unlabelledSeedLot"),
              context: t("identitySourceAction.activeSeedLot", {
                value:
                  lot.location?.display_path ??
                  t("identitySourceAction.locationNotRecorded"),
                slice: lot.id.slice(-8),
              }),
              href: `#/sowings?action=start&seedLot=${lot.id}`,
            }))
        : [
            ...load.value.plants.map((plant) => ({
              ...plant,
              type: "plant" as const,
            })),
            ...load.value.plant_groups.map((group) => ({
              ...group,
              type: "plant_group" as const,
            })),
          ].map((source) => ({
            id: source.id,
            label: source.label ?? source.botanical_identity.display_label,
            context: `${source.type === "plant" ? t("identitySourceAction.plant") : t("identitySourceAction.plantGroup")} · ${source.lifecycle} · ${source.location?.display_path ?? t("identitySourceAction.locationNotRecorded")} · ${source.id.slice(-8)}`,
            href: `#/harvests?action=create&sourceType=${source.type}&source=${source.id}`,
          }));
  function launch(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    event.preventDefault();
    setOpen(false);
    onDismiss?.();
    openCollectionPage(href, window.location.hash);
  }
  return (
    <>
      {!dialogOnly &&
        (triggerIcon ? (
          <IconButton
            ref={trigger}
            icon={triggerIcon}
            label={triggerLabel ?? title}
            visibleLabel={title}
            tooltip={title}
            className="ui-directory-quick-action"
            onClick={() => {
              setLoad({ status: "loading" });
              setOpen(true);
            }}
          />
        ) : (
          <button
            ref={trigger}
            type="button"
            className="button--secondary"
            onClick={() => {
              setLoad({ status: "loading" });
              setOpen(true);
            }}
          >
            {title}
          </button>
        ))}
      {open && (
        <TaskDialog
          returnFocusTo={trigger}
          title={title}
          onClose={() => {
            setOpen(false);
            onDismiss?.();
          }}
        >
          <h3>{title}</h3>
          <p>
            {kind === "sowing"
              ? t("identitySourceAction.chooseAnActiveSeedLot")
              : t("identitySourceAction.chooseThePlantOrPlant")}
          </p>
          {load.status === "loading" && (
            <p role="status">
              {t("identitySourceAction.loadingEligibleSources")}
            </p>
          )}
          {load.status === "error" && (
            <div role="alert">
              <p>{t("identitySourceAction.florabaseCouldNotLoadSource")}</p>
              <button
                type="button"
                onClick={() => {
                  setLoad({ status: "loading" });
                  setAttempt((n) => n + 1);
                }}
              >
                {t("identitySourceAction.retrySources")}
              </button>
            </div>
          )}
          {load.status === "ready" &&
            (choices.length ? (
              <ul className="identity-source-choices">
                {choices.map((choice) => (
                  <li key={choice.id}>
                    <a
                      href={choice.href}
                      onClick={(event) => {
                        launch(event, choice.href);
                      }}
                    >
                      {choice.label}
                    </a>
                    <small>{choice.context}</small>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="detail-empty-message">
                <p>
                  {kind === "sowing"
                    ? t("identitySourceAction.noActiveSeedLotsAre")
                    : t("identitySourceAction.noPlantsOrPlantGroups")}
                </p>
                <a
                  className="button-link button--secondary"
                  href={
                    kind === "sowing"
                      ? `#/seeds?action=create&identity=${identityId}`
                      : `#/plants?action=create&identity=${identityId}&kind=plant`
                  }
                  onClick={(event) => {
                    launch(event, event.currentTarget.hash);
                  }}
                >
                  {kind === "sowing"
                    ? t("identitySourceAction.createSeedLot")
                    : t("identitySourceAction.addSourcePlant")}
                </a>
                {kind === "harvest" && (
                  <a
                    href={`#/plants?action=create&identity=${identityId}&kind=group`}
                    onClick={(event) => {
                      launch(event, event.currentTarget.hash);
                    }}
                  >
                    {t("identitySourceAction.addSourcePlantGroup")}
                  </a>
                )}
              </div>
            ))}
          <div className="form-actions">
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setOpen(false);
                onDismiss?.();
              }}
            >
              {t("identitySourceAction.cancel")}
            </button>
          </div>
        </TaskDialog>
      )}
    </>
  );
}
