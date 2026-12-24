/**
 * Sort key of an Activity row that shows a partial date: the date on the row decides its place.
 * Only a row without a known year falls back, to the day it was entered.
 */
export function activitySortDate(
  shown:
    | { year?: number; month?: number | null; day?: number | null }
    | null
    | undefined,
  enteredAt: string,
): string {
  if (!shown?.year) return enteredAt.slice(0, 10);
  const two = (value?: number | null) => String(value ?? 1).padStart(2, "0");
  return `${String(shown.year)}-${two(shown.month)}-${two(shown.day)}`;
}
