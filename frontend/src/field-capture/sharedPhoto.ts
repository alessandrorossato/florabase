/**
 * Hand-off of a photo shared into the Android app to a new Field capture (MOBILE-UX-001 c).
 * In memory only: the share sheet stores it right before navigating to #/field-capture and
 * the screen takes it once on mount, so a reload or a later visit never reuses it.
 */
let pending: File | null = null;

export function handOffSharedPhoto(file: File): void {
  pending = file;
}

export function takeSharedPhoto(): File | null {
  const file = pending;
  pending = null;
  return file;
}
