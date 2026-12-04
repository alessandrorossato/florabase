type ServerErrorListener = (requestId: string) => void;

const listeners = new Set<ServerErrorListener>();

export function extractRequestId(
  headers: Headers,
  body: unknown,
): string | null {
  const fromHeader = headers.get("X-Request-ID")?.trim();
  if (fromHeader) return fromHeader;
  if (typeof body === "object" && body !== null) {
    const candidate = (body as { request_id?: unknown }).request_id;
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

export function notifyServerError(requestId: string): void {
  for (const listener of listeners) {
    listener(requestId);
  }
}

export function subscribeServerError(
  listener: ServerErrorListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
