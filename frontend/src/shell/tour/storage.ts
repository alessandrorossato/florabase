import {
  createDevicePreferenceAdapter,
  type DevicePreferenceAdapter,
} from "../../whats-new/storage";
import { FIRST_SIGN_IN_TOUR_STATE_KEY } from "./keys";

export { FIRST_SIGN_IN_TOUR_STATE_KEY };

export type FirstSignInTourState = "completed" | "skipped" | "not-empty";

function parseState(raw: string | null): FirstSignInTourState | null {
  if (raw === "completed" || raw === "skipped" || raw === "not-empty") {
    return raw;
  }
  return null;
}

export interface FirstSignInTourStore {
  getState(): Promise<FirstSignInTourState | null>;
  setState(state: FirstSignInTourState): Promise<void>;
}

export function createFirstSignInTourStore(
  adapter: DevicePreferenceAdapter = createDevicePreferenceAdapter(),
): FirstSignInTourStore {
  return {
    async getState() {
      try {
        return parseState(await adapter.get(FIRST_SIGN_IN_TOUR_STATE_KEY));
      } catch {
        return null;
      }
    },
    async setState(state: FirstSignInTourState) {
      try {
        await adapter.set(FIRST_SIGN_IN_TOUR_STATE_KEY, state);
      } catch {
        // Storage failures must never break the application.
      }
    },
  };
}
