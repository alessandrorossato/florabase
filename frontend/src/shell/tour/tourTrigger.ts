const listeners = new Set<() => void>();

/** Requests starting the active guided tour (demo or first sign-in) from Settings → Help. */
export function requestStartTour(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeStartTour(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
