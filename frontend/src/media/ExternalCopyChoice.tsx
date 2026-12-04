import { useMediaDefaults } from "./useMediaDefaults";
import { getT } from "../i18n";
import { mediaCatalog } from "../i18n/catalogs/media";
const t = getT(mediaCatalog);

export function ExternalCopyChoice({ disabled }: { disabled: boolean }) {
  const defaults = useMediaDefaults();
  return (
    <div className="external-copy-choice">
      <label className="checkbox-label">
        <input
          // Remount once the saved default arrives so it becomes the initial state.
          key={defaults ? "configured" : "built-in"}
          type="checkbox"
          name="save_local_copy"
          defaultChecked={defaults?.media_save_local_copy_default ?? true}
          disabled={disabled}
        />
        {t("externalCopyChoice.saveALocalCopyIn")}
      </label>
      <p className="field-help">
        {t("externalCopyChoice.florabaseDownloadsAProtectedPersistent")}
      </p>
    </div>
  );
}
