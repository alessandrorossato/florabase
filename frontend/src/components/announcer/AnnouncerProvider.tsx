import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { AnnouncerContext } from "./context";

/** Long enough for a screen reader to notice the emptied region, so a repeated text is read. */
const GAP_MS = 60;

/**
 * One live region for the whole app. It is in the page before any message, because a region that
 * appears together with its text is often not read.
 */
export function AnnouncerProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState("");
  const waiting = useRef<string[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const announce = useCallback((text: string) => {
    if (!waiting.current.includes(text)) waiting.current.push(text);
    setMessage("");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setMessage(waiting.current.join(" "));
      waiting.current = [];
    }, GAP_MS);
  }, []);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );
  return (
    <AnnouncerContext value={announce}>
      {children}
      <div className="sr-only" aria-live="polite" data-announcer="">
        {message}
      </div>
    </AnnouncerContext>
  );
}
