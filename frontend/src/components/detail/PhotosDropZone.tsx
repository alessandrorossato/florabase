import { useState, type DragEvent, type ReactNode } from "react";
import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";
import "./detail-redesign.css";

const t = getT(componentsCatalog);

/**
 * Photos drop zone (UI-POLISH-008):
 * "Drag photos here or" + Choose file / Paste image link / From library,
 * paired with a 4:3 photo grid slot.
 */
export function PhotosDropZone({
  onFilesDropped,
  onChooseFile,
  onPasteLink,
  onFromLibrary,
  disabled = false,
  children,
}: {
  onFilesDropped?: (files: FileList) => void;
  onChooseFile?: () => void;
  onPasteLink?: () => void;
  onFromLibrary?: () => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const [dragging, setDragging] = useState(false);

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (disabled || !onFilesDropped) return;
    event.preventDefault();
    setDragging(true);
  }

  function handleDragLeave() {
    setDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (disabled || !onFilesDropped) return;
    if (event.dataTransfer.files.length > 0) {
      onFilesDropped(event.dataTransfer.files);
    }
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-4)",
      }}
    >
      {!disabled &&
        (Boolean(onChooseFile) ||
          Boolean(onPasteLink) ||
          Boolean(onFromLibrary)) && (
          <div
            className={`photos-dropzone${dragging ? " photos-dropzone--dragging" : ""}`}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <p className="photos-dropzone__prompt">
              {t("detail.photosDragHere")}
            </p>
            <div className="photos-dropzone__actions">
              {onChooseFile && (
                <button
                  type="button"
                  className="button--secondary"
                  onClick={onChooseFile}
                >
                  {t("detail.photosChooseFile")}
                </button>
              )}
              {onPasteLink && (
                <button
                  type="button"
                  className="button--secondary"
                  onClick={onPasteLink}
                >
                  {t("detail.photosPasteLink")}
                </button>
              )}
              {onFromLibrary && (
                <button
                  type="button"
                  className="button--secondary"
                  onClick={onFromLibrary}
                >
                  {t("detail.photosFromLibrary")}
                </button>
              )}
            </div>
          </div>
        )}
      {children}
    </div>
  );
}
