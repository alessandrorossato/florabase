import { ActionButton } from "../components/Action";
import { TaskDialog } from "../components/TaskDialog";
import { getT } from "../i18n";
import { whatsNewCatalog } from "../i18n/catalogs/whatsNew";
import type { WhatsNewRelease } from "./releases";
import "./whats-new.css";

const t = getT(whatsNewCatalog);

export const DEFAULT_PROJECT_URL =
  "https://github.com/alessandrorossato/florabase";

export interface WhatsNewDialogProps {
  releases: readonly WhatsNewRelease[];
  extraCount?: number;
  projectUrl?: string;
  showOptOut?: boolean;
  optedOut?: boolean;
  onToggleOptOut?: (optedOut: boolean) => void;
  onClose: () => void;
}

function releaseNotesHref(
  projectUrl: string,
  topRelease: WhatsNewRelease | undefined,
): string {
  const base = projectUrl.replace(/\/+$/, "");
  if (!topRelease) {
    return `${base}/blob/main/CHANGELOG.md`;
  }
  return `${base}/blob/v${topRelease.version}/CHANGELOG.md`;
}

/**
 * Post-update highlights popup.
 * Renders as a centred TaskDialog on desktop (> 48rem) and a bottom sheet on
 * phones (<= 48rem). Uses <h2> so the underlying page preserves its single <h1>.
 */
export function WhatsNewDialog({
  releases,
  extraCount = 0,
  projectUrl = DEFAULT_PROJECT_URL,
  showOptOut = false,
  optedOut = false,
  onToggleOptOut,
  onClose,
}: WhatsNewDialogProps) {
  const topRelease = releases.at(0);
  const multipleReleases = releases.length > 1;
  const notesHref = releaseNotesHref(projectUrl, topRelease);

  return (
    <TaskDialog
      id="whats-new-dialog"
      title={t("dialogTitle")}
      className="whats-new-dialog"
      dismissOnBackdrop
      onClose={onClose}
    >
      <div className="whats-new-dialog__handle" aria-hidden="true" />
      <header className="whats-new-dialog__header">
        <div className="whats-new-dialog__heading-group">
          {topRelease !== undefined && !multipleReleases && (
            <div className="whats-new-dialog__meta">
              <span className="whats-new-dialog__badge">
                {t("versionTag", { version: topRelease.version })}
              </span>
              {topRelease.date !== "" && (
                <span className="whats-new-dialog__date">
                  {topRelease.date}
                </span>
              )}
            </div>
          )}
          <h2 className="whats-new-dialog__title">{t("dialogTitle")}</h2>
        </div>
        <button
          type="button"
          className="whats-new-dialog__close"
          aria-label={t("close")}
          onClick={onClose}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </header>

      <div className="whats-new-dialog__body">
        {releases.length === 0 ? (
          <p className="whats-new-dialog__empty">{t("noHighlightsYet")}</p>
        ) : (
          releases.map((release) => (
            <section
              key={release.version}
              className="whats-new-dialog__release"
              aria-label={t("versionTag", { version: release.version })}
            >
              {multipleReleases && (
                <h3 className="whats-new-dialog__release-heading">
                  <span className="whats-new-dialog__badge">
                    {t("versionTag", { version: release.version })}
                  </span>
                  {release.date !== "" && (
                    <span className="whats-new-dialog__date">
                      {release.date}
                    </span>
                  )}
                </h3>
              )}
              <ol className="whats-new-dialog__list">
                {release.highlights.map((highlight, index) => (
                  <li
                    key={`${release.version}-${String(index)}`}
                    className="whats-new-dialog__item"
                  >
                    <span
                      className="whats-new-dialog__bullet"
                      aria-hidden="true"
                    >
                      {index + 1}
                    </span>
                    <div className="whats-new-dialog__item-copy">
                      <p className="whats-new-dialog__item-title">
                        {highlight.title}
                      </p>
                      <p className="whats-new-dialog__item-body">
                        {highlight.body}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ))
        )}

        {extraCount > 0 && (
          <p className="whats-new-dialog__extra">
            {extraCount === 1
              ? t("moreEarlierUpdatesOne")
              : t("moreEarlierUpdatesMany", { count: String(extraCount) })}
          </p>
        )}

        {showOptOut && onToggleOptOut && (
          <div className="whats-new-dialog__optout">
            <label className="whats-new-dialog__checkbox">
              <input
                type="checkbox"
                checked={optedOut}
                onChange={(event) => {
                  onToggleOptOut(event.currentTarget.checked);
                }}
              />
              <span>{t("dontShowAfterUpdates")}</span>
            </label>
          </div>
        )}
      </div>

      <footer className="whats-new-dialog__footer">
        <a
          className="whats-new-dialog__notes-link"
          href={notesHref}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("fullReleaseNotes")} ↗
        </a>
        <ActionButton
          type="button"
          className="whats-new-dialog__confirm"
          onClick={onClose}
        >
          {t("gotIt")}
        </ActionButton>
      </footer>
    </TaskDialog>
  );
}
