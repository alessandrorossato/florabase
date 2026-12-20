import "./styles/layers.css";
import "./styles/vendor.css";
import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";
import { trackInputModality } from "./focusModality";
import { AppRoot } from "./i18n/AppRoot";
import { isNativeShell } from "./mobile/runtime";
import { registerServiceWorker } from "./pwa/registerServiceWorker";
import { UpdateNotice } from "./pwa/UpdateNotice";
import "@fontsource-variable/source-sans-3";
import "@fontsource-variable/source-sans-3/wght-italic.css";
import "@fontsource-variable/source-serif-4";
import "@fontsource-variable/source-serif-4/wght-italic.css";
// Field Ledger (Florabase Next). Same-origin WOFF2; each face loads only when a palette uses it.
import "@fontsource-variable/instrument-sans/wght.css";
import "@fontsource-variable/instrument-sans/wght-italic.css";
import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/opsz-italic.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/primitives.css";
import "./styles/shell-layout.css";
import "./styles/legacy-identities.css";
import "./styles/legacy-collection.css";
import "./styles/normalization.css";
import "./styles/controls.css";
import "./styles/utilities.css";
// Workbench shell after global sheets, before lazily loaded page CSS.
import "./shell/workbench.css";
import { getT } from "./i18n";
import { shellCatalog } from "./i18n/catalogs/shell";
const t = getT(shellCatalog);

const root = document.getElementById("root");

if (root === null) {
  throw new Error(t("main.applicationRootElementIsMissing"));
}

trackInputModality();
if (isNativeShell()) {
  const reactRoot = createRoot(root);
  void import("./mobile/NativeApp")
    .then(({ NativeApp }) => {
      reactRoot.render(
        <AppRoot>
          <NativeApp />
        </AppRoot>,
      );
    })
    .catch(() => {
      // The static fallback stays outside AppRoot: it must render even if i18n setup failed.
      reactRoot.render(
        <main className="card" role="alert">
          <h1>{t("main.florabaseFailedToStart")}</h1>
          <p>{t("main.closeAndReopenTheApp")}</p>
        </main>,
      );
    });
} else {
  void registerServiceWorker();
  createRoot(root).render(
    <AppRoot>
      <App />
      <UpdateNotice />
    </AppRoot>,
  );
}
