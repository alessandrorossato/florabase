import { Icon } from "./Icon";
import "./fullscreen.css";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
const t = getT(componentsCatalog);

/** The toggle for useFullscreen; it names what it enlarges for assistive technology. */
export function FullscreenButton({
  active,
  toggle,
  label,
}: {
  active: boolean;
  toggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      className="button--secondary fullscreen-toggle"
      aria-label={
        active
          ? t("fullscreenButton.exitFullScreen", { label })
          : t("fullscreenButton.fullScreen", { label })
      }
      title={
        active
          ? t("fullscreenButton.exitFullScreenEsc")
          : t("fullscreenButton.fullScreenPlain")
      }
      onClick={toggle}
    >
      <Icon name={active ? "close" : "maximize"} />
      <span>
        {active
          ? t("fullscreenButton.exitFullScreenPlain")
          : t("fullscreenButton.fullScreenPlain")}
      </span>
    </button>
  );
}
