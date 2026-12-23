import { createContext, useContext } from "react";

import type {
  ChangePasswordRequest,
  LoginRequest,
  ProtectedRequestCapability,
  SessionResponse,
} from "./api";
import { getT } from "../i18n";
import { authCatalog } from "../i18n/catalogs/auth";
const t = getT(authCatalog);

export interface RetainedOwnerIdentity {
  user_id: string;
  login_name: string;
  display_name?: string | null;
}

export type AuthState =
  | { status: "restoring" }
  | {
      status: "unauthenticated";
      message?: string;
      retainedIdentity?: RetainedOwnerIdentity;
    }
  | {
      status: "submitting-login";
      retainedIdentity?: RetainedOwnerIdentity;
    }
  | {
      status: "authenticated";
      session: SessionResponse;
      csrfToken: string;
    }
  | {
      status: "offline";
      session: SessionResponse;
    }
  | { status: "logging-out"; session: SessionResponse; csrfToken: string }
  | { status: "recovery-failed"; message: string }
  | {
      status: "logout-failed";
      message: string;
      session: SessionResponse;
      csrfToken: string;
    };

export type LoginSubmission = LoginRequest & {
  device_label?: string;
};

export interface AuthContextValue {
  state: AuthState;
  capability: ProtectedRequestCapability;
  /** Only while offline: reads this device's own copies and nothing else (OFFLINE-READ-001). */
  offlineReading?: ProtectedRequestCapability;
  workspaceKey?: number;
  logIn(payload: LoginSubmission): Promise<void>;
  reauthenticate?: (payload: LoginSubmission) => Promise<void>;
  discardRetainedSession?: () => Promise<void>;
  logOut(): Promise<void>;
  sessionExpired: () => void;
  retryRestoration(): void;
  cancelLogout(): void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (context === null) throw new Error(t("context.useauthMustBeUsedWithin"));
  return context;
}

export const PasswordChangeContext = createContext<{
  pending: boolean;
  submit(payload: ChangePasswordRequest): Promise<boolean>;
} | null>(null);
