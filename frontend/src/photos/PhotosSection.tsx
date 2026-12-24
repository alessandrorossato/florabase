import { useCanWrite } from "../auth/useCanWrite";
import { ActionButton } from "../components/Action";
import "./compact-gallery.css";
import { DetailEmptyState } from "../components/DetailEmptyState";
import { FieldLabel } from "../components/FieldLabel";
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from "react";

import {
  ApiError,
  activeCsrfToken,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { PhotosDropZone } from "../components/detail";
import { TaskDialog } from "../components/TaskDialog";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import { OverflowMenu } from "../components/ReferenceUI";
import { saveLocalCopy } from "../media/api";
import { MediaPicker } from "../media/MediaPicker";
import { useAuth } from "../auth/context";
import { useProtectedImage } from "./useProtectedImage";
import {
  cleanupCapturedPhotoIfNative,
  validateImageFile,
  type ImageValidationError,
} from "./imageValidation";
import { resizePhoto } from "./resizePhoto";
import {
  clearPrimaryPhoto,
  createExternalImage,
  getPrimaryPhoto,
  listPhotos,
  removePhoto,
  setPrimaryPhoto,
  updateExternalImage,
  updateLocalPhoto,
  uploadPhoto,
  type CollectionPhoto,
  type ExternalImage,
  type PhotoTarget,
  type PrimaryPhoto,
} from "./api";
import { getT } from "../i18n";
import { photosCatalog } from "../i18n/catalogs/photos";
const t = getT(photosCatalog);

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; photos: CollectionPhoto[] };
type Editor = "local" | "external" | CollectionPhoto | null;

export function PhotoDialog({
  title,
  className = "",
  dismissOnBackdrop = false,
  onClose,
  children,
}: {
  title: string;
  className?: string;
  dismissOnBackdrop?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <TaskDialog
      title={title}
      className={`context-dialog ${className}`.trim()}
      dismissOnBackdrop={dismissOnBackdrop}
      onClose={onClose}
    >
      <h3 id={titleId}>{title}</h3>
      {children}
    </TaskDialog>
  );
}

function messageFor(error: unknown): string {
  if (error instanceof ApiError && error.status === 422)
    return t("photosSection.checkThePhotoDetailsExternal");
  if (error instanceof ApiError && error.status === 409)
    return t("photosSection.thePhotoChangedOrIs");
  return t("photosSection.florabaseCouldNotSaveThis");
}

function validationMessage(reason: ImageValidationError): string {
  if (reason === "too_large") return t("photosSection.photoTooLarge");
  if (reason === "unsupported_type")
    return t("photosSection.photoUnsupportedType");
  return t("photosSection.chooseAJpegPngOr");
}

function ProtectedSectionImage({
  rawUrl,
  alt,
  className,
  onBroken,
  wrapper = false,
  detailsHref,
}: {
  rawUrl: string;
  alt: string;
  className?: string;
  onBroken: () => void;
  wrapper?: boolean;
  detailsHref?: string;
}) {
  const [mediaTarget, media] = useProtectedImage({
    rawUrl,
    onError: () => {
      onBroken();
    },
  });
  const imageNode = media.src ? (
    <img
      alt={alt}
      className={className}
      decoding="async"
      loading="lazy"
      referrerPolicy={media.referrerPolicy}
      src={media.src}
      onError={onBroken}
    />
  ) : null;
  if (detailsHref) {
    return (
      <a
        ref={mediaTarget}
        href={detailsHref}
        aria-label={t("photosSection.openMediaDetailsFor", { alt })}
        className="gallery-image-link"
      >
        {imageNode}
        <span className="gallery-open-label" aria-hidden="true">
          {t("photosSection.open")}
        </span>
      </a>
    );
  }
  if (wrapper) {
    return <div ref={mediaTarget}>{imageNode}</div>;
  }
  return <span ref={mediaTarget}>{imageNode}</span>;
}

function ExternalPreview({
  photo,
  alt,
  compact = false,
  detailsHref,
  busy,
  onSave,
}: {
  photo: ExternalImage;
  alt: string;
  compact?: boolean;
  detailsHref?: string;
  /** Another action of the section is running. */
  busy: boolean;
  onSave: (mediaAssetId: string) => Promise<void>;
}) {
  const canWrite = useCanWrite();
  const [broken, setBroken] = useState(false);
  const [saving, setSaving] = useState(false);
  if (photo.thumbnail_url && broken)
    return <p role="status">{t("photosSection.theSavedLocalImageIs")}</p>;
  if (photo.thumbnail_url)
    return (
      <ProtectedSectionImage
        rawUrl={photo.thumbnail_url}
        alt={alt}
        className="collection-photo-image"
        detailsHref={detailsHref}
        onBroken={() => {
          setBroken(true);
        }}
      />
    );
  // Older references, and those whose download failed, hold only the link.
  const assetId = photo.media_asset_id;
  return (
    <div className="external-preview-disclosure">
      {compact && <strong>{t("photosSection.notStoredLocally")}</strong>}
      <span>{new URL(photo.image_url).hostname}</span>
      {canWrite && assetId && (
        <button
          type="button"
          className="button--secondary"
          disabled={busy || saving}
          aria-label={
            saving ? undefined : t("photosSection.saveLocalCopyOf", { alt })
          }
          onClick={() => {
            setSaving(true);
            void onSave(assetId).finally(() => {
              setSaving(false);
            });
          }}
        >
          {saving
            ? t("photosSection.saving")
            : t("photosSection.saveLocalCopy")}
        </button>
      )}
    </div>
  );
}

export function PhotosSection({
  target,
  targetId,
  targetLabel,
  primaryPhoto = null,
  onPrimaryChanged,
  presentation = "standard",
}: {
  target: PhotoTarget;
  targetId: string;
  targetLabel: string;
  primaryPhoto?: PrimaryPhoto | null;
  onPrimaryChanged?: (photo: PrimaryPhoto | null) => void;
  presentation?: "standard" | "compact";
}) {
  const auth = useAuth();
  const canWrite = useCanWrite();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const headingId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [capturedFile, setCapturedFile] = useState<File | null>(null);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [editor, setEditor] = useState<Editor>(null);
  const [editorChanged, setEditorChanged] = useState(false);
  if (!editor && editorChanged) setEditorChanged(false);
  // Only an open upload form needs the Settings → Media defaults.
  const [removing, setRemoving] = useState<CollectionPhoto | null>(null);
  const [pending, setPending] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedCopy, setFailedCopy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [brokenLocal, setBrokenLocal] = useState<Set<string>>(new Set());
  const [primaryOverride, setPrimaryOverride] = useState<
    PrimaryPhoto | null | undefined
  >(undefined);
  const currentPrimary =
    primaryOverride === undefined ? primaryPhoto : primaryOverride;
  const supportsPrimary =
    target === "seed_lot" ||
    target === "plant" ||
    target === "plant_group" ||
    target === "harvest" ||
    target === "supplier" ||
    target === "vegetative_lot" ||
    target === "propagation_attempt";

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listPhotos(target, targetId, capability, controller.signal)
      .then((photos) => {
        setState({ status: "ready", photos });
      })
      .catch((loadError: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(loadError))
          return;
        if (loadError instanceof ApiError && loadError.status === 401)
          sessionExpired();
        else setState({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [attempt, authorized, capability, sessionExpired, target, targetId]);

  const { dismiss, discardDialog } = useFormDismissal({
    busy: pending,
    onClose: closeEditor,
    isDirty: () => editorChanged || capturedFile !== null,
  });

  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);

  async function refresh(success: string, refreshPrimary = false) {
    const photos = await listPhotos(target, targetId, capability);
    setState({ status: "ready", photos });
    if (supportsPrimary && refreshPrimary) {
      const primary = await getPrimaryPhoto(target, targetId, capability);
      setPrimaryOverride(primary);
      onPrimaryChanged?.(primary);
    }
    setNotice(success);
  }

  async function choosePrimary(photo: CollectionPhoto | null) {
    if (!supportsPrimary || pending || !csrfToken) return;
    setPending(true);
    setError(null);
    try {
      const next = photo
        ? await setPrimaryPhoto(
            target,
            targetId,
            { kind: photo.kind, photo_id: photo.id },
            csrfToken,
            capability,
          )
        : (await clearPrimaryPhoto(target, targetId, csrfToken, capability),
          null);
      setPrimaryOverride(next);
      onPrimaryChanged?.(next);
      setNotice(
        photo
          ? t("photosSection.primaryPhotoWasChanged")
          : t("photosSection.primaryDesignationWasRemovedThe"),
      );
    } catch (primaryError: unknown) {
      if (isExpectedAuthCancellation(primaryError)) return;
      if (primaryError instanceof ApiError && primaryError.status === 401) {
        auth.sessionExpired();
        return;
      }
      setError(t("photosSection.florabaseCouldNotChangeThe"));
    } finally {
      setPending(false);
    }
  }

  function closeEditor() {
    cleanupCapturedPhotoIfNative(capturedFile);
    setCapturedFile(null);
    setEditor(null);
  }

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || pending || !csrfToken) return;
    const data = new FormData(event.currentTarget);
    const field = (name: string): string => {
      const value = data.get(name);
      return typeof value === "string" ? value : "";
    };
    const caption = field("caption");
    setPending(true);
    setError(null);
    try {
      if (editor === "local") {
        const chosen = capturedFile ?? fileInput.current?.files?.[0];
        if (!chosen) {
          setError(t("photosSection.chooseAJpegPngOr"));
          return;
        }
        const file = await resizePhoto(chosen);
        const check = validateImageFile(file);
        if (!check.ok) {
          setError(validationMessage(check.reason));
          return;
        }
        await uploadPhoto(
          target,
          targetId,
          file,
          {
            caption,
            attribution: "",
            licence_label: "",
            licence_url: "",
          },
          csrfToken,
          capability,
        );
        cleanupCapturedPhotoIfNative(capturedFile);
        setCapturedFile(null);
      } else if (editor === "external") {
        const reference = await createExternalImage(
          target,
          targetId,
          {
            image_url: field("image_url"),
            source_url: field("source_url"),
            caption: caption || null,
          },
          csrfToken,
          capability,
        );
        if (reference.media_asset_id) {
          try {
            await saveLocalCopy(
              reference.media_asset_id,
              csrfToken,
              capability,
            );
          } catch (failure) {
            setFailedCopy(reference.media_asset_id);
            setEditor(null);
            await refresh(t("photosSection.externalReferenceSaved"));
            if (failure instanceof ApiError && failure.status === 401)
              auth.sessionExpired();
            return;
          }
        }
      } else if (editor.kind === "local") {
        await updateLocalPhoto(
          editor.id,
          {
            caption: caption || null,
            display_order: Number(field("display_order")),
          },
          csrfToken,
          capability,
        );
      } else {
        await updateExternalImage(
          editor.id,
          {
            image_url: field("image_url"),
            source_url: field("source_url"),
            caption: caption || null,
            display_order: Number(field("display_order")),
          },
          csrfToken,
          capability,
        );
      }
      setEditor(null);
      try {
        await refresh(
          editor === "local" || editor === "external"
            ? t("photosSection.photoWasAdded")
            : t("photosSection.photoDetailsWereSaved"),
        );
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401)
          auth.sessionExpired();
        else setError(t("photosSection.photoWasSavedButPhotos"));
      }
    } catch (saveError: unknown) {
      if (saveError instanceof ApiError && saveError.status === 401) {
        auth.sessionExpired();
        return;
      }
      setError(messageFor(saveError));
    } finally {
      setPending(false);
    }
  }

  async function saveCopy(mediaAssetId: string) {
    if (pending || !csrfToken) return;
    setPending(true);
    setError(null);
    let saved = false;
    try {
      await saveLocalCopy(mediaAssetId, csrfToken, capability);
      saved = true;
      setFailedCopy((failed) => (failed === mediaAssetId ? null : failed));
      await refresh(t("photosSection.localCopySaved"), true);
    } catch (failure) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        auth.sessionExpired();
      else
        setError(
          saved
            ? t("photosSection.localCopySavedButPhotos")
            : t("photosSection.localCopyCouldNotBe"),
        );
    } finally {
      setPending(false);
    }
  }

  async function confirmRemove() {
    if (!removing || pending || !csrfToken) return;
    setPending(true);
    setError(null);
    let removed = false;
    try {
      await removePhoto(removing.kind, removing.id, csrfToken, capability);
      removed = true;
      if (
        currentPrimary?.kind === removing.kind &&
        currentPrimary.photo_id === removing.id
      ) {
        setPrimaryOverride(null);
        onPrimaryChanged?.(null);
      }
      setRemoving(null);
      await refresh(t("photosSection.mediaUnlinkedFromThisRecord"), true);
    } catch (removeError: unknown) {
      if (
        isExpectedAuthCancellation(removeError) ||
        isDemoReadOnlyError(removeError)
      )
        return;
      if (removeError instanceof ApiError && removeError.status === 401) {
        auth.sessionExpired();
        return;
      }
      if (removed) {
        setError(t("photosSection.mediaWasUnlinkedButPhotos"));
        return;
      }
      setError(
        removing.kind === "local"
          ? t("photosSection.florabaseCouldNotUnlinkThis")
          : t("photosSection.florabaseCouldNotRemoveThis"),
      );
      if (supportsPrimary) {
        try {
          const primary = await getPrimaryPhoto(target, targetId, capability);
          setPrimaryOverride(primary);
          onPrimaryChanged?.(primary);
          setState({
            status: "ready",
            photos: await listPhotos(target, targetId, capability),
          });
        } catch {
          // The removal error remains visible; retry refreshes the authoritative state.
        }
      }
    } finally {
      setPending(false);
    }
  }

  const MediaContainer = presentation === "compact" ? "div" : Fragment;
  const editing =
    editor && editor !== "local" && editor !== "external" ? editor : null;
  const externalEditor = editor === "external" || editing?.kind === "external";

  return (
    <section
      className={`photos-section${presentation === "compact" ? " photos-section--compact" : ""}`}
      aria-labelledby={headingId}
    >
      {presentation === "compact" ? (
        <>
          <h4 id={headingId} className="sr-only">
            {t("photosSection.photos")}
          </h4>
          {canWrite && (
            <PhotosDropZone
              onFilesDropped={(files) => {
                if (files.length === 0) return;
                const dropped = files[0];
                const check = validateImageFile(dropped);
                if (!check.ok) {
                  setError(validationMessage(check.reason));
                  return;
                }
                if (capturedFile) {
                  cleanupCapturedPhotoIfNative(capturedFile);
                }
                setCapturedFile(dropped);
                setError(null);
                setNotice(
                  files.length > 1
                    ? t("photosSection.multipleDroppedNotice", {
                        filename: dropped.name,
                        count: files.length - 1,
                      })
                    : null,
                );
                setEditor("local");
              }}
              onChooseFile={() => {
                if (capturedFile) {
                  cleanupCapturedPhotoIfNative(capturedFile);
                  setCapturedFile(null);
                }
                setEditor("local");
                setError(null);
              }}
              onPasteLink={() => {
                setEditor("external");
                setError(null);
              }}
              onFromLibrary={() => {
                setLinking(true);
              }}
            />
          )}
        </>
      ) : (
        <div className="photos-heading">
          <div>
            <p className="eyebrow">
              {target === "supplier"
                ? t("photosSection.supplierImagery")
                : t("photosSection.collectionEvidence")}
            </p>
            <h4 id={headingId}>{t("photosSection.photos")}</h4>
          </div>
          {canWrite && (
            <div className="actions">
              <button
                className="button--primary"
                type="button"
                onClick={() => {
                  setEditor("local");
                  setError(null);
                }}
              >
                {t("photosSection.addNewMedia")}
              </button>
              <button
                className="button--secondary"
                type="button"
                onClick={() => {
                  setLinking(true);
                }}
              >
                {t("photosSection.linkExistingMedia")}
              </button>
              <button
                className="button--secondary"
                type="button"
                onClick={() => {
                  setEditor("external");
                  setError(null);
                }}
              >
                {t("photosSection.addExternalImage")}
              </button>
            </div>
          )}
        </div>
      )}
      {presentation !== "compact" && (
        <p className="field-help">
          {t("photosSection.uploadedPhotosAndSavedLocal")}
        </p>
      )}
      {notice && (
        <p className="notice notice--success" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}
      {state.status === "loading" ? (
        <p role="status">{t("photosSection.loadingPhotos")}</p>
      ) : state.status === "error" ? (
        <div className="notice notice--error" role="alert">
          <p>{t("photosSection.florabaseCouldNotLoadPhotos")}</p>
          <button
            type="button"
            onClick={() => {
              setState({ status: "loading" });
              setAttempt((value) => value + 1);
            }}
          >
            {t("photosSection.retryPhotos")}
          </button>
        </div>
      ) : state.photos.length === 0 ? (
        <DetailEmptyState>{t("photosSection.noPhotosYet")}</DetailEmptyState>
      ) : (
        <div className="photo-gallery">
          {state.photos.map((photo) => {
            const alt =
              photo.caption ?? t("photosSection.photoFor", { targetLabel });
            return (
              <article className="photo-card" key={`${photo.kind}:${photo.id}`}>
                {presentation !== "compact" && (
                  <>
                    <p className="card-type">
                      {photo.kind === "local"
                        ? t("photosSection.uploadedPhoto")
                        : photo.content_url
                          ? t("photosSection.externalReferenceLocalCopySaved")
                          : t(
                              "photosSection.externalReferenceNotStoredLocally",
                            )}
                      {currentPrimary?.kind === photo.kind &&
                        currentPrimary.photo_id === photo.id && (
                          <span className="primary-photo-badge">
                            {t("photosSection.primary")}
                          </span>
                        )}
                    </p>
                  </>
                )}
                <MediaContainer
                  {...(presentation === "compact"
                    ? { className: "attached-media-preview" }
                    : {})}
                >
                  {photo.kind === "local" ? (
                    photo.deletion_pending ? (
                      <div className="notice notice--error">
                        <p>
                          {t("photosSection.deletionIsPendingTheProtected")}
                        </p>
                      </div>
                    ) : brokenLocal.has(photo.id) ? (
                      <div className="notice notice--error" role="alert">
                        {t("photosSection.theUploadedImageContentIs")}
                      </div>
                    ) : presentation === "compact" && photo.media_asset_id ? (
                      <ProtectedSectionImage
                        rawUrl={`/api/v1/media-assets/${photo.media_asset_id}/thumbnail`}
                        alt={alt}
                        className="collection-photo-image"
                        detailsHref={`#/media/${photo.media_asset_id}`}
                        onBroken={() => {
                          setBrokenLocal((ids) => new Set(ids).add(photo.id));
                        }}
                      />
                    ) : (
                      <ProtectedSectionImage
                        rawUrl={
                          photo.media_asset_id
                            ? `/api/v1/media-assets/${photo.media_asset_id}/thumbnail`
                            : `/api/v1/collection-photos/local/${photo.id}/thumbnail`
                        }
                        alt={alt}
                        className="collection-photo-image"
                        onBroken={() => {
                          setBrokenLocal((ids) => new Set(ids).add(photo.id));
                        }}
                      />
                    )
                  ) : (
                    <ExternalPreview
                      key={photo.thumbnail_url ?? photo.image_url}
                      photo={photo}
                      alt={alt}
                      compact={presentation === "compact"}
                      busy={pending}
                      onSave={saveCopy}
                      detailsHref={
                        presentation === "compact" && photo.media_asset_id
                          ? `#/media/${photo.media_asset_id}`
                          : undefined
                      }
                    />
                  )}
                </MediaContainer>
                <MediaContainer
                  {...(presentation === "compact"
                    ? { className: "attached-media-body" }
                    : {})}
                >
                  {presentation === "compact" && (
                    <>
                      <p className="card-type">
                        {photo.kind === "local"
                          ? t("photosSection.uploaded")
                          : t("photosSection.external")}
                        {photo.kind === "external" && photo.content_url && (
                          <span> {t("photosSection.localCopy")}</span>
                        )}
                        {currentPrimary?.kind === photo.kind &&
                          currentPrimary.photo_id === photo.id && (
                            <span className="primary-photo-badge">
                              {t("photosSection.primary")}
                            </span>
                          )}
                      </p>
                    </>
                  )}
                  {photo.caption && (
                    <p className="photo-caption">{photo.caption}</p>
                  )}
                  {presentation !== "compact" && photo.attribution && (
                    <p>
                      <strong>{t("photosSection.attribution")}</strong>{" "}
                      {photo.attribution}
                    </p>
                  )}
                  {presentation !== "compact" && photo.kind === "external" && (
                    <p>
                      <a
                        href={photo.source_url}
                        rel="noopener noreferrer"
                        target="_blank"
                      >
                        {t("photosSection.source", {
                          hostname: new URL(photo.source_url).hostname,
                        })}
                      </a>
                    </p>
                  )}
                  <div className="actions">
                    {presentation !== "compact" && photo.media_asset_id && (
                      <a href={`#/media/${photo.media_asset_id}`}>
                        {t("photosSection.openMediaDetails")}
                      </a>
                    )}
                    {presentation === "compact" ? (
                      <OverflowMenu
                        label="⋯"
                        ariaLabel={t("photosSection.actionsFor", { alt })}
                        disabled={pending}
                      >
                        {photo.media_asset_id && (
                          <a href={`#/media/${photo.media_asset_id}`}>
                            {t("photosSection.openMediaDetails")}
                          </a>
                        )}
                        {canWrite && (
                          <>
                            {supportsPrimary &&
                              (currentPrimary?.kind === photo.kind &&
                              currentPrimary.photo_id === photo.id ? (
                                <button
                                  className="button--secondary"
                                  type="button"
                                  disabled={pending}
                                  aria-label={t(
                                    "photosSection.removePrimaryDesignationFrom",
                                    {
                                      name:
                                        photo.caption ??
                                        t("photosSection.kindPhoto", {
                                          kind: photo.kind,
                                        }),
                                    },
                                  )}
                                  onClick={() => void choosePrimary(null)}
                                >
                                  {t("photosSection.removePrimary")}
                                </button>
                              ) : (
                                (photo.kind === "external" ||
                                  !photo.deletion_pending) && (
                                  <button
                                    className="button--secondary"
                                    type="button"
                                    disabled={pending}
                                    aria-label={t(
                                      "photosSection.setNameAsPrimary",
                                      {
                                        name:
                                          photo.caption ??
                                          t("photosSection.kindPhoto", {
                                            kind: photo.kind,
                                          }),
                                      },
                                    )}
                                    onClick={() => void choosePrimary(photo)}
                                  >
                                    {t("photosSection.setAsPrimary")}
                                  </button>
                                )
                              ))}
                            {(photo.kind === "external" ||
                              !photo.deletion_pending) && (
                              <ActionButton
                                icon="edit"
                                className="button--secondary"
                                type="button"
                                onClick={() => {
                                  setEditor(photo);
                                  setError(null);
                                }}
                              >
                                {t("photosSection.editDetails")}
                              </ActionButton>
                            )}
                            <button
                              className="button--danger"
                              type="button"
                              onClick={() => {
                                setRemoving(photo);
                                setError(null);
                              }}
                            >
                              {photo.kind === "local" && photo.deletion_pending
                                ? t("photosSection.unlinkUnavailableMedia")
                                : t("photosSection.unlinkFromThisRecord")}
                            </button>
                          </>
                        )}
                      </OverflowMenu>
                    ) : canWrite ? (
                      <>
                        {supportsPrimary &&
                          (currentPrimary?.kind === photo.kind &&
                          currentPrimary.photo_id === photo.id ? (
                            <button
                              className="button--secondary"
                              type="button"
                              disabled={pending}
                              aria-label={t(
                                "photosSection.removePrimaryDesignationFrom",
                                {
                                  name:
                                    photo.caption ??
                                    t("photosSection.kindPhoto", {
                                      kind: photo.kind,
                                    }),
                                },
                              )}
                              onClick={() => void choosePrimary(null)}
                            >
                              {t("photosSection.removePrimary")}
                            </button>
                          ) : (
                            (photo.kind === "external" ||
                              !photo.deletion_pending) && (
                              <button
                                className="button--secondary"
                                type="button"
                                disabled={pending}
                                aria-label={t(
                                  "photosSection.setNameAsPrimary",
                                  {
                                    name:
                                      photo.caption ??
                                      t("photosSection.kindPhoto", {
                                        kind: photo.kind,
                                      }),
                                  },
                                )}
                                onClick={() => void choosePrimary(photo)}
                              >
                                {t("photosSection.setAsPrimary")}
                              </button>
                            )
                          ))}
                        {(photo.kind === "external" ||
                          !photo.deletion_pending) && (
                          <ActionButton
                            icon="edit"
                            className="button--secondary"
                            type="button"
                            onClick={() => {
                              setEditor(photo);
                              setError(null);
                            }}
                          >
                            {t("photosSection.editDetails")}
                          </ActionButton>
                        )}
                        <button
                          className="button--danger"
                          type="button"
                          onClick={() => {
                            setRemoving(photo);
                            setError(null);
                          }}
                        >
                          {photo.kind === "local" && photo.deletion_pending
                            ? t("photosSection.unlinkUnavailableMedia")
                            : t("photosSection.unlinkFromThisRecord")}
                        </button>
                      </>
                    ) : null}
                  </div>
                </MediaContainer>
              </article>
            );
          })}
        </div>
      )}
      {linking && (
        <MediaPicker
          target={target}
          targetId={targetId}
          targetLabel={targetLabel}
          onClose={() => {
            setLinking(false);
          }}
          onLinked={() => {
            setLinking(false);
            void refresh(
              t("photosSection.mediaLinkedToThisRecord"),
              true,
            ).catch(() => {
              setError(t("photosSection.mediaWasLinkedButPhotos"));
            });
          }}
        />
      )}
      {failedCopy && (
        <div className="notice notice--error" role="alert">
          <p>{t("photosSection.externalReferenceSavedLocalCopy")}</p>
          <button
            type="button"
            className="button--secondary"
            disabled={pending}
            onClick={() => void saveCopy(failedCopy)}
          >
            {t("photosSection.retrySave")}
          </button>
        </div>
      )}
      {editor && (
        <PhotoDialog
          className="photo-dialog"
          title={
            editor === "local"
              ? t("photosSection.addNewMedia")
              : editor === "external"
                ? t("photosSection.addExternalImage")
                : t("photosSection.editPhotoDetails")
          }
          dismissOnBackdrop
          onClose={dismiss}
        >
          <form
            onSubmit={(event) => void submit(event)}
            onChange={() => {
              setEditorChanged(true);
            }}
          >
            {editor === "local" && (
              <>
                <label>
                  <FieldLabel as="span" required>
                    {t("photosSection.imageFile")}
                  </FieldLabel>
                  <input
                    ref={fileInput}
                    name="file"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    required={!capturedFile}
                    disabled={pending}
                    onChange={(event) => {
                      const picked = event.currentTarget.files?.[0];
                      if (capturedFile) {
                        cleanupCapturedPhotoIfNative(capturedFile);
                        setCapturedFile(null);
                      }
                      if (!picked) return;
                      const check = validateImageFile(picked);
                      if (!check.ok) {
                        setError(validationMessage(check.reason));
                        event.currentTarget.value = "";
                      } else {
                        setError(null);
                      }
                    }}
                  />
                </label>
                <div className="actions">
                  <button
                    type="button"
                    className="button--secondary"
                    disabled={pending}
                    onClick={() => {
                      cameraInput.current?.click();
                    }}
                  >
                    {t("photosSection.takePhoto")}
                  </button>
                  <input
                    ref={cameraInput}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="sr-only"
                    tabIndex={-1}
                    aria-label={t("photosSection.takePhoto")}
                    disabled={pending}
                    onChange={(event) => {
                      const captured = event.currentTarget.files?.[0];
                      if (!captured) return;
                      const check = validateImageFile(captured);
                      if (!check.ok) {
                        cleanupCapturedPhotoIfNative(captured);
                        setCapturedFile(null);
                        setError(validationMessage(check.reason));
                        event.currentTarget.value = "";
                        return;
                      }
                      if (capturedFile) {
                        cleanupCapturedPhotoIfNative(capturedFile);
                      }
                      if (fileInput.current) {
                        fileInput.current.value = "";
                      }
                      setCapturedFile(captured);
                      setError(null);
                    }}
                  />
                </div>
                {capturedFile && (
                  <p className="field-help">
                    {t("photosSection.photoSelected", {
                      filename: capturedFile.name,
                    })}
                  </p>
                )}
              </>
            )}
            {externalEditor && (
              <>
                <label>
                  <FieldLabel as="span" required>
                    {t("photosSection.httpsImageUrl")}
                  </FieldLabel>
                  <input
                    name="image_url"
                    type="url"
                    maxLength={2048}
                    defaultValue={
                      editing?.kind === "external" ? editing.image_url : ""
                    }
                    required
                  />
                </label>
                <label>
                  <FieldLabel as="span" required>
                    {t("photosSection.httpsSourcePageUrl")}
                  </FieldLabel>
                  <input
                    name="source_url"
                    type="url"
                    maxLength={2048}
                    defaultValue={
                      editing?.kind === "external" ? editing.source_url : ""
                    }
                    required
                  />
                </label>
              </>
            )}
            <label>
              {t("photosSection.caption")}
              <textarea
                name="caption"
                maxLength={2000}
                defaultValue={editing?.caption ?? ""}
              />
            </label>
            {editor === "external" && (
              <p className="field-help">
                {t("photosSection.externalSavedLocally")}
              </p>
            )}
            {editing && (
              <label>
                <FieldLabel as="span" required>
                  {t("photosSection.displayOrderForThisRecord")}
                </FieldLabel>
                <input
                  name="display_order"
                  type="number"
                  min={0}
                  max={2147483647}
                  required
                  defaultValue={editing.display_order}
                />
              </label>
            )}
            {editing && <p>{t("photosSection.captionAndOrderApplyOnly")}</p>}
            {error && (
              <p className="notice notice--error" role="alert">
                {error}
              </p>
            )}
            <div className="actions">
              <button disabled={pending} type="submit">
                {pending
                  ? t("photosSection.saving")
                  : editor === "external"
                    ? t("photosSection.addImage")
                    : t("photosSection.save")}
              </button>
              <button
                className="button--secondary"
                disabled={pending}
                type="button"
                onClick={dismiss}
              >
                {t("photosSection.cancel")}
              </button>
            </div>
          </form>
        </PhotoDialog>
      )}
      {discardDialog}
      {removing && (
        <ConfirmDialog
          title={
            removing.kind === "local"
              ? t("photosSection.unlinkUploadedPhoto")
              : t("photosSection.unlinkExternalImageReference")
          }
          description={t("photosSection.removeThisRecordSLink")}
          confirmLabel={t("photosSection.unlinkFromThisRecord")}
          pendingLabel={t("photosSection.unlinking")}
          cancelLabel={t("photosSection.cancel")}
          pending={pending}
          error={error}
          onConfirm={() => {
            void confirmRemove();
          }}
          onClose={() => {
            setRemoving(null);
          }}
        />
      )}
    </section>
  );
}
