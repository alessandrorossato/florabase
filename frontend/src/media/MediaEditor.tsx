import { FieldLabel } from "../components/FieldLabel";
import { useRef, useState, type SyntheticEvent } from "react";
import { ExternalCopyChoice } from "./ExternalCopyChoice";
import { useMediaDefaults } from "./useMediaDefaults";
import { PhotoDialog } from "../photos/PhotosSection";
import { useAuth } from "../auth/context";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { formText, mediaError } from "./helpers";
import {
  createExternalMedia,
  saveLocalCopy,
  updateMedia,
  uploadMedia,
  type MediaAsset,
} from "./api";
import { getT } from "../i18n";
import { mediaCatalog } from "../i18n/catalogs/media";
const t = getT(mediaCatalog);

export function MediaEditor({
  asset,
  onClose,
  onSaved,
}: {
  asset?: MediaAsset;
  onClose: () => void;
  onSaved: (asset: MediaAsset) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const fileInput = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<"local" | "external">(
    asset?.kind ?? "local",
  );
  const [pending, setPending] = useState(false);
  const [createdReference, setCreatedReference] = useState<MediaAsset | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const token = activeCsrfToken(auth.state);
  const defaults = useMediaDefaults(!asset);
  // Settings → Media defaults prefill only the owner's own new uploads, never external credit.
  const ownUpload = !asset && kind === "local";
  const prefill = (value: string | null | undefined) =>
    (ownUpload ? value : null) ?? "";
  const prefillKey = `${kind}:${defaults ? "configured" : "built-in"}`;
  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const text = (key: string) => formText(form, key);
    setPending(true);
    setError(null);
    try {
      const metadata = {
        title: text("title") || null,
        attribution: text("attribution") || null,
        licence_label: text("licence_label") || null,
        licence_url: text("licence_url") || null,
      };
      let result: MediaAsset;
      if (asset)
        result = await updateMedia(asset.id, metadata, token, capability);
      else if (kind === "external") {
        result = await createExternalMedia(
          {
            ...metadata,
            attribution: text("attribution"),
            image_url: text("image_url"),
            source_url: text("source_url"),
          },
          token,
          capability,
        );
        if (form.get("save_local_copy") === "on") {
          setCreatedReference(result);
          result = await saveLocalCopy(result.id, token, capability);
        }
      } else {
        const file = fileInput.current?.files?.[0];
        if (!(file instanceof File) || file.size === 0) {
          setError(t("mediaEditor.chooseAJpegPngOr"));
          return;
        }
        result = await uploadMedia(
          file,
          {
            title: text("title"),
            attribution: text("attribution"),
            licence_label: text("licence_label"),
            licence_url: text("licence_url"),
          },
          token,
          capability,
        );
      }
      onSaved(result);
    } catch (failure) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else setError(mediaError(failure));
    } finally {
      setPending(false);
    }
  }
  if (createdReference && error)
    return (
      <PhotoDialog
        title={t("mediaEditor.externalReferenceSaved")}
        onClose={() => {
          if (!pending) onSaved(createdReference);
        }}
      >
        <p role="alert">{t("mediaEditor.localCopyCouldNotBe")}</p>
        <div className="actions">
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setPending(true);
              void saveLocalCopy(createdReference.id, token, capability)
                .then(onSaved)
                .catch((failure: unknown) => {
                  if (isExpectedAuthCancellation(failure)) return;
                  if (failure instanceof ApiError && failure.status === 401)
                    sessionExpired();
                  else setError(mediaError(failure));
                })
                .finally(() => {
                  setPending(false);
                });
            }}
          >
            {pending ? t("mediaEditor.saving") : t("mediaEditor.retrySave")}
          </button>
          <button
            type="button"
            className="button--secondary"
            disabled={pending}
            onClick={() => {
              onSaved(createdReference);
            }}
          >
            {t("mediaEditor.keepReferenceOnly")}
          </button>
        </div>
      </PhotoDialog>
    );
  return (
    <PhotoDialog
      title={
        asset ? t("mediaEditor.editMediaDetails") : t("mediaEditor.addNewMedia")
      }
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <form onSubmit={(event) => void submit(event)}>
        {!asset && (
          <fieldset className="media-kind-choice">
            <legend>{t("mediaEditor.mediaSource")}</legend>
            <label>
              <input
                type="radio"
                name="kind"
                checked={kind === "local"}
                onChange={() => {
                  setKind("local");
                }}
                disabled={pending}
              />{" "}
              {t("mediaEditor.localImage")}
            </label>
            <label>
              <input
                type="radio"
                name="kind"
                checked={kind === "external"}
                onChange={() => {
                  setKind("external");
                }}
                disabled={pending}
              />{" "}
              {t("mediaEditor.externalReference")}
            </label>
          </fieldset>
        )}
        <div className="field">
          <label htmlFor="media-title">{t("mediaEditor.title")}</label>
          <input
            id="media-title"
            name="title"
            maxLength={2000}
            defaultValue={asset?.title ?? ""}
            disabled={pending}
          />
        </div>
        {!asset && kind === "local" && (
          <div className="field">
            <FieldLabel required htmlFor="media-file">
              {t("mediaEditor.imageFile")}
            </FieldLabel>
            <input
              ref={fileInput}
              id="media-file"
              name="file"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              required
              disabled={pending}
            />
            <p>{t("mediaEditor.jpegPngOrWebpUp")}</p>
          </div>
        )}
        {!asset && kind === "external" && (
          <>
            <div className="field">
              <FieldLabel required htmlFor="media-image-url">
                {t("mediaEditor.imageUrl")}
              </FieldLabel>
              <input
                id="media-image-url"
                name="image_url"
                type="url"
                required
                maxLength={2048}
                disabled={pending}
              />
            </div>
            <div className="field">
              <FieldLabel required htmlFor="media-source-url">
                {t("mediaEditor.sourcePageUrl")}
              </FieldLabel>
              <input
                id="media-source-url"
                name="source_url"
                type="url"
                required
                maxLength={2048}
                disabled={pending}
              />
            </div>
            <ExternalCopyChoice disabled={pending} />
          </>
        )}
        <div className="field">
          <FieldLabel
            required={kind === "external"}
            htmlFor="media-attribution"
          >
            {t("mediaEditor.attribution")}
          </FieldLabel>
          <textarea
            key={prefillKey}
            id="media-attribution"
            name="attribution"
            maxLength={2000}
            required={kind === "external"}
            defaultValue={
              asset?.attribution ?? prefill(defaults?.media_default_attribution)
            }
            disabled={pending}
          />
        </div>
        <div className="field">
          <label htmlFor="media-licence">{t("mediaEditor.licenceLabel")}</label>
          <input
            key={prefillKey}
            id="media-licence"
            name="licence_label"
            maxLength={2000}
            defaultValue={
              asset?.licence_label ??
              prefill(defaults?.media_default_licence_label)
            }
            disabled={pending}
          />
        </div>
        <div className="field">
          <label htmlFor="media-licence-url">
            {t("mediaEditor.licenceUrl")}
          </label>
          <input
            key={prefillKey}
            id="media-licence-url"
            name="licence_url"
            type="url"
            maxLength={2048}
            defaultValue={
              asset?.licence_url ?? prefill(defaults?.media_default_licence_url)
            }
            disabled={pending}
          />
        </div>
        {asset && <p>{t("mediaEditor.assetDetailsApplyEverywhereThis")}</p>}
        {error && (
          <p className="notice notice--error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button disabled={pending}>
            {pending ? t("mediaEditor.saving") : t("mediaEditor.saveMedia")}
          </button>
          <button
            type="button"
            className="button--secondary"
            onClick={onClose}
            disabled={pending}
          >
            {t("mediaEditor.cancel")}
          </button>
        </div>
      </form>
    </PhotoDialog>
  );
}
