import { ApiError } from "../auth/api";
import { getT } from "../i18n";
import { mediaCatalog } from "../i18n/catalogs/media";
import type { MediaAsset } from "./api";
const t = getT(mediaCatalog);

export function mediaError(error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body as { detail?: { message?: string } } | undefined;
    if (typeof body?.detail?.message === "string") return body.detail.message;
    if (error.status === 422) return t("helpers.checkTheMediaDetailsImage");
    if (error.status === 403) return t("helpers.thisChangeIsNotPermitted");
  }
  return t("helpers.florabaseCouldNotCompleteThis");
}

export function formText(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export function mediaTitle(asset: MediaAsset): string {
  return (
    asset.title ??
    asset.original_filename ??
    asset.attribution ??
    t("mediaScreen.externalImage")
  );
}
