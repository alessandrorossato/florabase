/**
 * Date and number formatting for the interface. Every helper takes the locale choice the call
 * site used before I18N-001, so rendered output is unchanged:
 * - "app": the app's display locale (British English today, `DISPLAY_LOCALE`);
 * - "device": the browser or device locale (call sites that passed `undefined` or nothing).
 * Aligning "device" sites to the app locale is a separate copy/UX decision.
 */
import { APP_LOCALE, DISPLAY_LOCALE } from "./locale";

export type FormatLocale = "app" | "device";

function locales(locale: FormatLocale): string | undefined {
  return locale === "app" ? DISPLAY_LOCALE : undefined;
}

/** `Date#toLocaleDateString` in the chosen locale. */
export function formatDate(
  value: Date,
  options?: Intl.DateTimeFormatOptions,
  locale: FormatLocale = "app",
): string {
  return value.toLocaleDateString(locales(locale), options);
}

/** `Date#toLocaleString` (date and time) in the chosen locale. */
export function formatDateTime(
  value: Date,
  options?: Intl.DateTimeFormatOptions,
  locale: FormatLocale = "app",
): string {
  return value.toLocaleString(locales(locale), options);
}

/** A reusable date formatter, e.g. for `formatToParts` or charts. */
export function dateTimeFormat(
  options?: Intl.DateTimeFormatOptions,
  locale: FormatLocale = "app",
): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locales(locale), options);
}

/** `Number#toLocaleString` in the chosen locale. */
export function formatNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
  locale: FormatLocale = "app",
): string {
  return new Intl.NumberFormat(locales(locale), options).format(value);
}

/** Region names (ISO 3166 codes) in the interface language. */
export function regionNames(): Intl.DisplayNames {
  return new Intl.DisplayNames([APP_LOCALE], { type: "region" });
}

export interface PartialDateParts {
  precision: "year" | "month" | "day";
  year: number;
  month?: number | null;
  day?: number | null;
}

/**
 * A partial date as ISO-style text (`2024`, `2024-05`, `2024-05-17`). It never invents parts the
 * precision does not record (UX-DATE-001); `padYear` pads the year to four digits.
 */
export function formatPartialDate(
  value: PartialDateParts,
  { padYear = false }: { padYear?: boolean } = {},
): string {
  const year = padYear
    ? String(value.year).padStart(4, "0")
    : String(value.year);
  if (value.precision === "year") return year;
  const month = String(value.month ?? 1).padStart(2, "0");
  if (value.precision === "month") return `${year}-${month}`;
  return `${year}-${month}-${String(value.day ?? 1).padStart(2, "0")}`;
}

function currencyFormat(currency: string): Intl.NumberFormat | null {
  try {
    return new Intl.NumberFormat(DISPLAY_LOCALE, {
      style: "currency",
      currency,
    });
  } catch {
    return null;
  }
}

/**
 * Exact money as `€ 1,240.50` (ORDER-002). The amount stays decimal text from the API to the
 * page: recorded decimals are never rounded, only trailing zeros past the currency's own
 * precision are dropped. Currencies without a symbol show their code.
 */
export function formatMoney(amount: string, currency: string | null): string {
  const format = currency ? currencyFormat(currency) : null;
  const symbol =
    format?.formatToParts(0).find((part) => part.type === "currency")?.value ??
    currency;
  const [whole = "0", decimals = ""] = amount.split(".");
  const fraction = decimals
    .replace(/0+$/, "")
    .padEnd(format?.resolvedOptions().minimumFractionDigits ?? 2, "0");
  const units = (whole.replace(/^0+(?=\d)/, "") || "0").replace(
    /\B(?=(\d{3})+$)/g,
    ",",
  );
  const value = fraction ? `${units}.${fraction}` : units;
  return symbol ? `${symbol}\u00a0${value}` : value;
}
