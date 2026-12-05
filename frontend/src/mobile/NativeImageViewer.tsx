import { useEffect, useMemo, useRef, useState } from "react";

import { ActionButton } from "../components/Action";
import { useDismissable } from "../components/useDismissable";
import { shareNativeBlob, type NativeImageViewerRequest } from "./fileActions";
import { getT } from "../i18n";
import { mobileCatalog } from "../i18n/catalogs/mobile";
const t = getT(mobileCatalog);

export interface NativeImageViewerProps {
  request: NativeImageViewerRequest;
  onClose: () => void;
}

/**
 * Native-only full-screen viewer for protected original photos.
 * Revokes the object URL on close, auth capability invalidation, and unmount.
 * Reuses the already-fetched Blob bytes when sharing/saving (no duplicate fetch).
 */
export function NativeImageViewer({
  request,
  onClose,
}: NativeImageViewerProps) {
  const objectUrl = useMemo(
    () => URL.createObjectURL(request.blob),
    [request.blob],
  );
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  useEffect(() => {
    let revoked = false;
    const revoke = () => {
      if (revoked) return;
      revoked = true;
      URL.revokeObjectURL(objectUrl);
    };
    const unsubscribe = request.capability.subscribeInvalidation(() => {
      if (!request.capability.isAuthorized()) {
        revoke();
        onClose();
      }
    });
    return () => {
      unsubscribe();
      revoke();
    };
  }, [objectUrl, request.capability, onClose]);

  const viewerRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    returnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    return () => {
      if (returnFocus.current?.isConnected) returnFocus.current.focus();
    };
  }, []);

  useDismissable({
    open: true,
    containerRef: viewerRef,
    onClose,
    priority: 2,
    dismissOnOutsidePointer: false,
    dismissOnEscape: true,
    dismissOnRouteChange: true,
    restoreFocus: false,
  });

  async function handleShare() {
    if (sharing) return;
    setSharing(true);
    setShareError(null);
    try {
      await shareNativeBlob({
        blob: request.blob,
        filename: request.filename,
        contentType: request.contentType,
      });
    } catch (caught: unknown) {
      setShareError(
        caught instanceof Error
          ? caught.message
          : t("nativeImageViewer.couldNotShareThisImage"),
      );
    } finally {
      setSharing(false);
    }
  }

  return (
    <div
      ref={viewerRef}
      className="native-image-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={request.filename}
    >
      <div className="native-image-viewer__bar">
        <p className="native-image-viewer__title">{request.filename}</p>
        <div className="native-image-viewer__actions">
          <ActionButton
            type="button"
            disabled={sharing}
            onClick={() => {
              void handleShare();
            }}
          >
            {sharing
              ? t("nativeImageViewer.sharing")
              : t("nativeImageViewer.shareSave")}
          </ActionButton>
          <ActionButton type="button" variant="quiet" onClick={onClose}>
            {t("nativeImageViewer.close")}
          </ActionButton>
        </div>
      </div>
      {shareError !== null && (
        <p className="native-image-viewer__error" role="alert">
          {shareError}
        </p>
      )}
      <div className="native-image-viewer__stage">
        <img
          src={objectUrl}
          alt={request.filename}
          className="native-image-viewer__img"
        />
      </div>
    </div>
  );
}
