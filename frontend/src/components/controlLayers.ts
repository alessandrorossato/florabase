interface DismissLayer {
  element: HTMLElement;
  priority: number;
  dismiss: () => void;
}
const layers: DismissLayer[] = [];
function topLayer(dialog?: HTMLElement) {
  const activeDialog =
    dialog ?? Array.from(document.querySelectorAll("dialog[open]")).at(-1);
  return layers
    .filter(
      (layer) =>
        layer.element.isConnected &&
        (!activeDialog || activeDialog.contains(layer.element)),
    )
    .sort((a, b) => a.priority - b.priority)
    .at(-1);
}
function escape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  const layer = topLayer();
  if (!layer) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  layer.dismiss();
}
export function registerControlLayer(layer: DismissLayer) {
  if (!layers.length) document.addEventListener("keydown", escape, true);
  layers.push(layer);
  return () => {
    const index = layers.indexOf(layer);
    if (index >= 0) layers.splice(index, 1);
    if (!layers.length) document.removeEventListener("keydown", escape, true);
  };
}
export function dismissDialogControlLayer(dialog: HTMLElement) {
  const layer = topLayer(dialog);
  layer?.dismiss();
  return Boolean(layer);
}
export function controlOverlayHost(trigger: HTMLElement) {
  const parent = trigger.closest("dialog[open]") ?? document.body;
  let host = parent.querySelector<HTMLElement>(
    ":scope > [data-controls-overlay-host]",
  );
  if (!host) {
    host = document.createElement("div");
    host.dataset.controlsOverlayHost = "";
    host.className = "controls-overlay-host";
    parent.append(host);
  }
  return host;
}

/**
 * Android Back (MOBILE-UX-001): closes what Escape would close, innermost first: an open
 * popover or menu, then the topmost dialog or sheet (its own cancel path, so unsaved-change
 * guards still ask), then a non-modal overlay that listens for Escape. False when nothing
 * was open, so the caller navigates instead.
 */
export function dismissTopLayer(): boolean {
  const layer = topLayer();
  if (layer) {
    layer.dismiss();
    return true;
  }
  const dialog = Array.from(
    document.querySelectorAll<HTMLDialogElement>("dialog[open]"),
  ).at(-1);
  if (dialog) {
    dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    return true;
  }
  const escape = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
  document.dispatchEvent(escape);
  return escape.defaultPrevented;
}
