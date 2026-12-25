import { activeLocale } from "./locale";

export function languageName(code: string): string {
  try {
    return (
      new Intl.DisplayNames([activeLocale()], { type: "language" }).of(code) ??
      code
    );
  } catch {
    return code;
  }
}
