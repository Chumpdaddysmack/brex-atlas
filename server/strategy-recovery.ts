// Recovery and validation for the Strategy section of a Growth Excavation Report.
//
// Failure this guards against (professionalsellingskills.com, 2026-12-09):
// the model returned `positioningGaps` as ONE string that contained the rest of
// the strategy object (`["gap",...],"messagingRecommendations":[...],...`).
// The old salvage code split that string on commas into ~150 fragments, so
// Quick Wins, Messaging Shifts, AEO moves, content pillars, channel mix and the
// 90-day plan all vanished, and the report was still saved as "done".
import { jsonrepair } from "jsonrepair";

export const REQUIRED_STRATEGY_ARRAYS = [
  "positioningGaps",
  "messagingRecommendations",
  "aeoRecommendations",
  "contentPillars",
  "channelMix",
  "quickWins",
  "ninetyDayPlan",
] as const;

const KNOWN_STRATEGY_KEYS = new Set<string>([...REQUIRED_STRATEGY_ARRAYS, "icp"]);

function tryParseObject(text: string): Record<string, any> | null {
  for (const candidate of [text, (() => { try { return jsonrepair(text); } catch { return ""; } })()]) {
    if (!candidate) continue;
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

/**
 * If `text` is the remainder of a JSON object that was emitted inside the value
 * of `field` (e.g. `["a","b"],"nextKey":[...]`), return the recovered object
 * (including `field` itself). Returns null when the text is not such a blob.
 */
export function recoverEmbeddedFields(field: string, text: string): Record<string, any> | null {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  // Only act on blobs that visibly contain another known key, e.g. `"quickWins":`.
  const hasOtherKey = [...KNOWN_STRATEGY_KEYS].some(
    (k) => k !== field && new RegExp(`["']?${k}["']?\\s*:`).test(trimmed),
  );
  if (!hasOtherKey) return null;
  const obj = tryParseObject(`{${JSON.stringify(field)}:${trimmed}}`);
  if (!obj || !Array.isArray(obj[field])) return null;
  return obj;
}

/** Names of strategy parts that are missing or empty. */
export function missingStrategyParts(strategy: any): string[] {
  if (!strategy || typeof strategy !== "object" || Array.isArray(strategy)) {
    return ["icp", ...REQUIRED_STRATEGY_ARRAYS];
  }
  const missing: string[] = [];
  const icp = strategy.icp;
  if (!icp || typeof icp !== "object" || typeof icp.summary !== "string" || !icp.summary.trim()) {
    missing.push("icp");
  }
  for (const key of REQUIRED_STRATEGY_ARRAYS) {
    const v = strategy[key];
    if (!Array.isArray(v) || v.length === 0) missing.push(key);
  }
  // A positioningGaps list this long is a comma-split blob, not 3-5 sharp gaps.
  if (Array.isArray(strategy.positioningGaps) && strategy.positioningGaps.length > 12) {
    if (!missing.includes("positioningGaps")) missing.push("positioningGaps");
  }
  return missing;
}

/**
 * Repair an already-saved strategy whose later sections were swallowed into a
 * comma-split `positioningGaps` array. Lossless when the original text had no
 * semicolon/newline separators inside the blob. Returns null if it cannot
 * produce a complete strategy.
 */
/**
 * The old comma-split salvage trimmed the space after every comma inside the
 * recovered text ("traffic, stand up" became "traffic,stand up"). Put a single
 * space back after a comma that is directly followed by a letter or opening
 * quote/bracket. Numbers such as "$2,295" are untouched. Idempotent.
 */
export function respaceProse<T>(value: T): T {
  if (typeof value === "string") {
    return value.replace(/,(?=[A-Za-z(\u201c"'])/g, ", ") as unknown as T;
  }
  if (Array.isArray(value)) return value.map((v) => respaceProse(v)) as unknown as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, respaceProse(v)])) as T;
  }
  return value;
}

export function recoverBrokenStrategy(strategy: any): Record<string, any> | null {
  if (!strategy || typeof strategy !== "object" || !Array.isArray(strategy.positioningGaps)) return null;
  const rejoined = strategy.positioningGaps.map((p: unknown) => String(p)).join(",");
  const recovered = recoverEmbeddedFields("positioningGaps", rejoined);
  if (!recovered) return null;
  const merged: Record<string, any> = { ...strategy };
  for (const [k, v] of Object.entries(recovered)) merged[k] = respaceProse(v);
  return missingStrategyParts(merged).length === 0 ? merged : null;
}
