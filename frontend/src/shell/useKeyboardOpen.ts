import { useEffect, useState } from "react";

/** A soft keyboard takes well over this much of a phone's height; browser bars take less. */
const KEYBOARD_PX = 160;

const TEXT_FIELD =
  "textarea, select, [contenteditable='true'], input:not([type='checkbox'], [type='radio'], [type='button'], [type='submit'], [type='file'], [type='range'], [type='color'])";

/**
 * Whether the soft keyboard is open. No event says so: it is open while a text field has the
 * focus and the visible part of the page is much lower than it was at this width.
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let width = window.innerWidth;
    let tallest = viewport.height;
    const update = () => {
      // Pinch zoom also makes the visible part smaller.
      const height = viewport.height * viewport.scale;
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        tallest = height;
      }
      tallest = Math.max(tallest, height);
      setOpen(
        tallest - height > KEYBOARD_PX &&
          Boolean(document.activeElement?.matches(TEXT_FIELD)),
      );
    };
    viewport.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    return () => {
      viewport.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
    };
  }, []);
  return open;
}
