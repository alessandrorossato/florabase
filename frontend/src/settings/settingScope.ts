import { isNativeShell } from "../mobile/runtime";

/** Where a setting is stored, and so who it applies to (SETTINGS-UX-001). */
export type SettingScope = "browser" | "device" | "server" | "account";

/** Scope of a value kept in local storage: the Android app is the device, elsewhere the browser. */
export function localScope(): SettingScope {
  return isNativeShell() ? "device" : "browser";
}
