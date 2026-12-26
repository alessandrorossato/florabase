/** The server itself would answer "not found" with this code: not the same as having no copy. */
export interface KnownAbsent {
  absent: string;
}

export function isKnownAbsent(answer: unknown): answer is KnownAbsent {
  return (
    typeof answer === "object" &&
    answer !== null &&
    Object.keys(answer).join() === "absent"
  );
}
