/** MOBILE-UX-001: the phone header's Scan button asks the native scan layer to scan. */
export const SCAN_REQUEST_EVENT = "florabase:scan-label";

export function requestNativeScan(): void {
  window.dispatchEvent(new Event(SCAN_REQUEST_EVENT));
}
