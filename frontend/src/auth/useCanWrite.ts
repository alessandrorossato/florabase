import { isPresentationRetainedState } from "./AuthProvider";
import { useOptionalAuth } from "./context";

/**
 * Whether this session can change data: false in the public read-only demo, on every transport,
 * and on a page read without connection (`OfflineReading` presents it as a read-only session).
 *
 * Presentation only: it decides which actions are drawn, the server decides what is allowed. A
 * page kept in the background while its owner signs in again keeps its actions and open forms.
 */
export function useCanWrite(): boolean {
  const state = useOptionalAuth()?.state;
  // Shared components are also drawn without a session, for example in the component gallery.
  if (!state) return true;
  return (
    isPresentationRetainedState(state) &&
    !("session" in state && state.session.demo_readonly)
  );
}
