import { useState } from "react";

import { ActionButton } from "../components/Action";
import {
  ApiError,
  downloadProtectedFile,
  isExpectedAuthCancellation,
  NativeFileActionUnavailableError,
  requestJson,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { isNativeBearerTransport } from "../auth/transport";
import type { components } from "../api/schema";
import { useReleaseDocs } from "../settings/releaseDocs";
import { photosTooLargeForApp } from "./fullExportLimits";
import { getT } from "../i18n";
import { importExportCatalog } from "../i18n/catalogs/importExport";
const t = getT(importExportCatalog);

type FullExportSummary = components["schemas"]["FullExportSummary"];

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024)
    return `${String(Math.max(1, Math.ceil(bytes / 1024)))} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** DATA-EXPORT-001: one ZIP with every collection record as CSV, photos optional. */
export function FullExportCard() {
  const { blobBase } = useReleaseDocs();
  const backupGuideUrl = `${blobBase}/docs/operate/installation.md#paired-backup`;
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const demo =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;
  const [includeFiles, setIncludeFiles] = useState(false);
  const [summary, setSummary] = useState<FullExportSummary | null>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filesAllowed = !demo && summary?.files_allowed !== false;
  const tooLargeForApp = photosTooLargeForApp(
    isNativeBearerTransport(),
    summary?.attachment_bytes,
  );

  async function loadSummary() {
    if (demo || summary || !authorized) return;
    setSummaryError(false);
    try {
      setSummary(
        await requestJson<FullExportSummary>("/api/v1/exports/full/summary", {
          capability,
        }),
      );
    } catch (caught: unknown) {
      if (isExpectedAuthCancellation(caught)) return;
      setSummaryError(true);
    }
  }

  async function download() {
    if (demo || busy || !authorized) return;
    setBusy(true);
    setError(null);
    try {
      const files = includeFiles && filesAllowed && !tooLargeForApp;
      await downloadProtectedFile({
        path: `/api/v1/exports/full.zip?include_files=${String(files)}`,
        capability,
        fallbackFilename: "florabase-export.zip",
        accept: "application/zip",
      });
    } catch (caught: unknown) {
      if (isExpectedAuthCancellation(caught)) return;
      if (caught instanceof ApiError && caught.status === 401) {
        sessionExpired();
        return;
      }
      if (caught instanceof NativeFileActionUnavailableError) {
        setError(caught.message);
        return;
      }
      setError(t("fullExportCard.couldNotDownloadTheExport"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="card import-workspace__primary"
      aria-labelledby="full-export-heading"
    >
      <h3 id="full-export-heading">{t("fullExportCard.exportAllData")}</h3>
      <p>{t("fullExportCard.downloadEveryCollectionRecordAs")}</p>
      {filesAllowed ? (
        <div className="field">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={includeFiles && !tooLargeForApp}
              disabled={busy || tooLargeForApp}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setIncludeFiles(checked);
                if (checked) void loadSummary();
              }}
            />
            {t("fullExportCard.includePhotosAndFiles")}
          </label>
          {includeFiles && summary && tooLargeForApp && (
            <p className="field-help" role="status">
              {t("fullExportCard.aboutOfPhotosIsToo", {
                bytes: formatBytes(summary.attachment_bytes),
              })}
            </p>
          )}
          {includeFiles && summary && !tooLargeForApp && (
            <p className="field-help" role="status">
              {summary.attachments === 0
                ? t("fullExportCard.noPhotosStoredYet")
                : t("fullExportCard.aboutInTotal", {
                    attachments: String(summary.attachments),
                    value: t("fullExportCard.files", {
                      count: summary.attachments,
                    }),
                    bytes: formatBytes(summary.attachment_bytes),
                  })}
            </p>
          )}
          {includeFiles && summaryError && (
            <p className="field-help">
              {t("fullExportCard.sizeEstimateUnavailable")}
            </p>
          )}
        </div>
      ) : (
        <p className="field-help">
          {t("fullExportCard.photosAreNotIncludedIn")}
        </p>
      )}
      <div className="actions">
        <ActionButton
          icon="download"
          disabled={demo || busy || !authorized}
          onClick={() => void download()}
        >
          {busy
            ? t("fullExportCard.preparingExport")
            : t("fullExportCard.exportAllData")}
        </ActionButton>
      </div>
      {error && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}
      <p>
        {t.rich("fullExportCard.thisIsNotABackup", {
          strong: (chunks) => <strong>{chunks}</strong>,
          a: (chunks) => (
            <a href={backupGuideUrl} target="_blank" rel="noopener noreferrer">
              {chunks}
            </a>
          ),
        })}
      </p>
    </section>
  );
}
