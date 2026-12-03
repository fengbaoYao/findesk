const INLINE_CITE_CLUSTER_RE =
  /(?:\[\s*\d+(?:\s*[,，、]\s*\d+)*\s*\](?!\s*\())(?:\s*\[\s*\d+(?:\s*[,，、]\s*\d+)*\s*\](?!\s*\())*/g;

/** Deduplicate and ascending-sort positive citation numbers. */
export function normalizeCitationNumbers(
  nums?: ReadonlyArray<number | null | undefined> | null,
): number[] {
  if (!nums || nums.length === 0) return [];
  const unique = new Set<number>();
  for (const item of nums) {
    if (typeof item === "number" && Number.isInteger(item) && item > 0) {
      unique.add(item);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

/**
 * Deduplicate and sort consecutive/grouped inline `[n]` citation markers
 * (e.g. `[8][8][8]` -> `[8]`, `[5][2][5]` -> `[2][5]`, `[8, 8]` -> `[8]`),
 * while leaving Markdown links `[1](https://...)` intact.
 */
export function normalizeStudioInlineCitations(text: string): string {
  if (!text) return "";
  return text.replace(INLINE_CITE_CLUSTER_RE, (cluster) => {
    const matches = cluster.match(/\d+/g);
    if (!matches) return cluster;
    const sorted = normalizeCitationNumbers(matches.map((m) => Number(m)));
    return sorted.length > 0 ? sorted.map((n) => `[${n}]`).join("") : "";
  });
}

/**
 * If 2+ items exist and every item points to the exact same citation number,
 * return that shared citation number so the UI can hoist it once to the section header.
 */
export function getSharedSingleCitation(
  nums: ReadonlyArray<number | null | undefined>,
): number | null {
  if (nums.length < 2) return null;
  let shared: number | null = null;
  for (const item of nums) {
    if (typeof item !== "number" || !Number.isInteger(item) || item <= 0) {
      return null;
    }
    if (shared === null) {
      shared = item;
    } else if (shared !== item) {
      return null;
    }
  }
  return shared;
}
