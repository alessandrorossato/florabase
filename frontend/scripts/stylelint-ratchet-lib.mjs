/**
 * Pure comparison helpers for the stylelint ratchet.
 *
 * A baseline maps a file path to the number of current violations per rule. New
 * violations fail the build; violations that disappear also fail so the
 * committed baseline stays tight.
 */

/** @typedef {Record<string, Record<string, number>>} Counts */

function sortedObject(entries) {
  return Object.fromEntries(
    [...entries].sort(([left], [right]) => left.localeCompare(right)),
  );
}

/**
 * Compare the committed baseline with the current violations.
 *
 * @param {Counts} baseline
 * @param {Counts} current
 * @returns {{ up: string[], down: string[], added: string[] }}
 */
export function compareCounts(baseline, current) {
  const up = [];
  const down = [];
  const added = [];
  const files = new Set([...Object.keys(baseline), ...Object.keys(current)]);
  for (const file of [...files].sort()) {
    const before = baseline[file] ?? {};
    const after = current[file] ?? {};
    const rules = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const rule of [...rules].sort()) {
      const previous = before[rule] ?? 0;
      const next = after[rule] ?? 0;
      if (previous === 0 && next > 0) added.push(`${file} ${rule} ${next}`);
      else if (next > previous) {
        up.push(`${file} ${rule} ${previous} -> ${next}`);
      } else if (next < previous) {
        down.push(`${file} ${rule} ${previous} -> ${next}`);
      }
    }
  }
  return { up, down, added };
}

/** Normalize stylelint warnings into a stable, sorted baseline object. */
export function countsFromResults(results, root) {
  /** @type {Counts} */
  const counts = {};
  const base = root?.replace(/\\/g, "/").replace(/\/+$/, "").concat("/");
  for (const result of results) {
    const source = result.source.replace(/\\/g, "/");
    const file =
      base && source.startsWith(base) ? source.slice(base.length) : source;
    for (const warning of result.warnings) {
      const bucket = (counts[file] ??= {});
      bucket[warning.rule] = (bucket[warning.rule] ?? 0) + 1;
    }
  }
  return Object.fromEntries(
    Object.entries(sortedObject(Object.entries(counts))).map(
      ([file, rules]) => [file, sortedObject(Object.entries(rules))],
    ),
  );
}

/** Compare and format a readable report; returns null when the counts match. */
export function ratchetProblems(baseline, current) {
  const { up, down, added } = compareCounts(baseline, current);
  if (up.length === 0 && down.length === 0 && added.length === 0) return null;
  const lines = [];
  if (up.length > 0) {
    lines.push("New or increased stylelint violations (fix them):");
    for (const entry of up) lines.push(`  + ${entry}`);
  }
  if (added.length > 0) {
    lines.push("New baseline files or rules (fix them or run --update):");
    for (const entry of added) lines.push(`  + ${entry}`);
  }
  if (down.length > 0) {
    lines.push(
      "Stylelint violations decreased; lower the baseline with `pnpm lint:css --update`:",
    );
    for (const entry of down) lines.push(`  - ${entry}`);
  }
  return lines.join("\n");
}
