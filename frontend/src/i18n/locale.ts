/**
 * The one place that decides the interface language and display formats.
 *
 * Florabase ships English only today. A later translations feature reads the operator's choice here
 * (before any screen module is evaluated) and adds catalogs under `locales/<language>/`; changing the
 * language reloads the app, so module-scope `t` calls and labels are always in the active language.
 */
export const APP_LOCALE = "en";

/** Locale for dates and numbers that the app formats in British English today. */
export const DISPLAY_LOCALE = "en-GB";

export function activeLocale(): string {
  return APP_LOCALE;
}
