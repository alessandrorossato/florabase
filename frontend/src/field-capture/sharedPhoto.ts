/**
 * Hand-off of a photo shared into the Android app to a new Field capture (MOBILE-UX-001 c).
 * In memory only: the share sheet stores it right before navigating to #/field-capture and
 * the screen takes it on mount, or at once when it is already open, so a reload never
 * reuses it.
 */
let pending: File | null = null;
const listeners = new Set<() => void>();

export function handOffSharedPhoto(file: File): void {
  pending = file;
  for (const listener of listeners) listener();
}

export function hasSharedPhoto(): boolean {
  return pending !== null;
}

export function takeSharedPhoto(): File | null {
  const file = pending;
  pending = null;
  return file;
}

/** Called after every hand-off; returns the unsubscribe function. */
export function subscribeSharedPhoto(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
