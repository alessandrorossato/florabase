import { useEffect, useRef, useState, type RefObject } from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { LoadingRegion } from "../components/async/Skeleton";
import { ActionButton, ActionLink } from "../components/Action";
import { TaskDialog } from "../components/TaskDialog";
import { getT } from "../i18n";
import { labelsCatalog } from "../i18n/catalogs/labels";
import { getApplicationSettings } from "../settings/api";
import { LabelQr } from "./LabelQr";
import {
  labelComposerHref,
  labelPresets,
  labelTypeNames,
  type LabelKind,
} from "./labelData";
import "./label-qr-dialog.css";

const t = getT(labelsCatalog);

type Destination =
  { status: "loading" | "error" } | { status: "ready"; baseUrl: string | null };

/** The label QR code of one record on screen, to scan it without printing (LABEL-002). */
export function LabelQrDialog({
  kind,
  id,
  harvestId,
  name,
  onClose,
  returnFocusTo,
}: {
  kind: LabelKind;
  id: string;
  harvestId?: string;
  name: string;
  onClose: () => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const { capability, sessionExpired } = useAuth();
  const [destination, setDestination] = useState<Destination>({
    status: "loading",
  });
  const [attempt, setAttempt] = useState(0);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void getApplicationSettings(capability, controller.signal)
      .then((settings) => {
        if (!controller.signal.aborted)
          setDestination({
            status: "ready",
            baseUrl: settings.public_qr_base_url,
          });
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setDestination({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [capability, sessionExpired, attempt]);

  return (
    <TaskDialog
      title={t("labelQrDialog.qrCode")}
      className="label-qr-dialog"
      dismissOnBackdrop
      dismissOnRouteChange
      returnFocusTo={returnFocusTo}
      onClose={onClose}
    >
      <h3>{t("labelQrDialog.qrCode")}</h3>
      {destination.status === "loading" && (
        <LoadingRegion label={t("labelQrDialog.loading")}>
          <span className="label-qr-dialog__skeleton" />
        </LoadingRegion>
      )}
      {destination.status === "error" && (
        <div role="alert">
          <p>{t("labelQrDialog.couldNotLoad")}</p>
        </div>
      )}
      {destination.status === "ready" &&
        (destination.baseUrl === null ? (
          <p>{t("labelQrDialog.setTheAddressFirst")}</p>
        ) : (
          <>
            <LabelQr
              record={{
                kind,
                id,
                harvestId,
                botanicalName: name,
                cultivar: null,
                commonName: null,
                context: null,
                metadata: [],
              }}
              baseUrl={destination.baseUrl}
              preset={labelPresets.large}
            />
            <p className="label-qr-dialog__name">
              <strong>{name}</strong>
              <span>{labelTypeNames[kind]}</span>
            </p>
          </>
        ))}
      <div className="label-qr-dialog__actions">
        <ActionButton ref={closeButton} variant="secondary" onClick={onClose}>
          {t("labelQrDialog.close")}
        </ActionButton>
        {destination.status === "error" && (
          <ActionButton
            onClick={() => {
              // This button disappears while loading: keep the focus in the dialog.
              closeButton.current?.focus();
              setDestination({ status: "loading" });
              setAttempt(attempt + 1);
            }}
          >
            {t("labelQrDialog.tryAgain")}
          </ActionButton>
        )}
        {destination.status === "ready" &&
          (destination.baseUrl === null ? (
            <ActionLink variant="primary" href="#/labels?qr=edit">
              {t("labelQrDialog.setQrDestination")}
            </ActionLink>
          ) : (
            <ActionLink
              icon="print"
              variant="secondary"
              href={labelComposerHref(kind, id)}
            >
              {t("labelQrDialog.printLabel")}
            </ActionLink>
          ))}
      </div>
    </TaskDialog>
  );
}
