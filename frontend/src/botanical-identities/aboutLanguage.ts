import { activeLocale } from "../i18n";

export function languageName(code: string): string {
  return (
    new Intl.DisplayNames([activeLocale()], { type: "language" }).of(code) ??
    code
  );
}
